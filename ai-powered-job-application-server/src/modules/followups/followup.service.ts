import { createHash, randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import {
  followupEmailContentSchema,
  type AiArtifactDto,
  type GenerateArtifactResultDto,
} from "../../contracts/ai";
import {
  followUpApproveInputSchema,
  followUpDraftInputSchema,
  followUpGenerateInputSchema,
  followUpListQuerySchema,
  reminderUpdateInputSchema,
  type ApplicationFollowUpsDto,
  type EmailSendAttemptDto,
  type FollowupEligibilityDto,
  type FollowupSequence,
  type FollowupViewDto,
  type FollowUpApprovalDto,
  type FollowUpReconcileDto,
  type FollowUpSendResultDto,
  type ReminderDto,
  type ReminderListDto,
} from "../../contracts/followups";
import { GMAIL_PROVIDER, GMAIL_SEND_SCOPE } from "../../contracts/gmail";
import { getServerEnv } from "../../env/server";
import { AppError } from "../../errors";
import { parseObjectId } from "../../object-id";
import { zodValidationError } from "../../validation";
import { generateFollowUpDraft, type AiServiceDeps } from "../ai/ai.service";
import { createMongoApplicationRepository } from "../applications/application.repository";
import type {
  ApplicationDocument,
  ApplicationRepository,
} from "../applications/application.types";
import { createMongoCommunicationRepository } from "../communications/communication.repository";
import type {
  CommunicationDocument,
  CommunicationRepository,
} from "../communications/communication.types";
import { toCommunicationDto } from "../communications/communication.service";
import { createMongoEmailSyncStateRepository } from "../communications/email-sync.repository";
import type { EmailSyncStateRepository } from "../communications/email-sync.repository";
import { createMongoArtifactRepository } from "../artifacts/artifact.repository";
import type { ArtifactRepository } from "../artifacts/artifact.types";
import {
  buildGmailRawMessage,
  createGmailHttpClient,
  GmailApiError,
  type GmailClient,
} from "../integrations/gmail-api";
import { createMongoIntegrationRepository } from "../integrations/integration.repository";
import type {
  IntegrationDocument,
  IntegrationRepository,
} from "../integrations/integration.types";
import {
  decryptSecret,
  encryptSecret,
  TOKEN_ENCRYPTION_ALG,
  TOKEN_KEY_VERSION,
} from "../integrations/token-crypto";
import { startGmailSendAuthorization } from "../integrations/gmail.service";
import { createMongoJobRepository } from "../jobs/job.repository";
import type { JobDocument, JobRepository } from "../jobs/job.types";
import { createMongoRecruiterRepository } from "../recruiters/recruiter.repository";
import type { RecruiterRepository } from "../recruiters/recruiter.types";
import { applicationListQuerySchema } from "../../contracts/applications";
import {
  evaluateFollowUp,
  nextSequence,
  sentSequences,
  type EligibilityEvaluation,
} from "./eligibility";
import { createMongoReminderRepository } from "./reminder.repository";
import type {
  ReminderDocument,
  ReminderRepository,
} from "./reminder.repository";
import { createMongoEmailSendAttemptRepository } from "./send-attempt.repository";
import type {
  EmailSendAttemptDocument,
  EmailSendAttemptRepository,
} from "./send-attempt.repository";

/**
 * Follow-up orchestration (Step 24): Bangladesh-cadence reminders,
 * eligibility, AI/manual drafts, exact-version approval, and safe Gmail
 * delivery.
 *
 * Safety invariants:
 * - Nothing sends without (a) an approved exact artifact version bound to
 *   a pending send intent and (b) a separate explicit send action.
 * - Editing the draft after approval invalidates the bound hash, so the
 *   pending intent can never send changed content.
 * - A claimed (`sending`) intent executes once; uncertain outcomes become
 *   `unknown` and are never blindly retried — reconciliation against the
 *   Gmail Sent folder decides.
 * - Gmail acceptance (`sent`) is never reported as inbox delivery.
 */
export type FollowUpServiceDeps = {
  env?: ReturnType<typeof getServerEnv>;
  applications?: ApplicationRepository;
  jobs?: JobRepository;
  recruiters?: RecruiterRepository;
  communications?: CommunicationRepository;
  artifacts?: ArtifactRepository;
  reminders?: ReminderRepository;
  sendAttempts?: EmailSendAttemptRepository;
  integrations?: IntegrationRepository;
  syncStates?: EmailSyncStateRepository;
  gmailClient?: GmailClient;
  aiGenerateFollowUp?: (
    userId: string,
    input: {
      jobId: string;
      sequence: FollowupSequence;
      instruction?: string | null;
      previousCommunications?: Array<{
        direction: string;
        subject: string;
        snippet: string;
        internalDate: string;
      }> | null;
    },
    aiDeps?: AiServiceDeps,
  ) => Promise<GenerateArtifactResultDto>;
  aiDeps?: AiServiceDeps;
  now?: () => Date;
};

type ResolvedDeps = Required<Omit<FollowUpServiceDeps, "aiDeps">> & {
  aiDeps?: AiServiceDeps;
};

function resolveDeps(deps: FollowUpServiceDeps): ResolvedDeps {
  return {
    env: deps.env ?? getServerEnv(),
    applications: deps.applications ?? createMongoApplicationRepository(),
    jobs: deps.jobs ?? createMongoJobRepository(),
    recruiters: deps.recruiters ?? createMongoRecruiterRepository(),
    communications:
      deps.communications ?? createMongoCommunicationRepository(),
    artifacts: deps.artifacts ?? createMongoArtifactRepository(),
    reminders: deps.reminders ?? createMongoReminderRepository(),
    sendAttempts:
      deps.sendAttempts ?? createMongoEmailSendAttemptRepository(),
    integrations: deps.integrations ?? createMongoIntegrationRepository(),
    syncStates: deps.syncStates ?? createMongoEmailSyncStateRepository(),
    gmailClient: deps.gmailClient ?? createGmailHttpClient(),
    aiGenerateFollowUp: deps.aiGenerateFollowUp ?? generateFollowUpDraft,
    aiDeps: deps.aiDeps,
    now: deps.now ?? (() => new Date()),
  };
}

function requireUser(userId: string): void {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
}

function hashContent(content: unknown): string {
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function toEligibilityDto(
  evaluation: EligibilityEvaluation,
): FollowupEligibilityDto {
  const { anchorInstant, ...rest } = evaluation;
  void anchorInstant;
  return rest;
}

function toReminderDto(doc: ReminderDocument): ReminderDto {
  return {
    id: doc._id.toHexString(),
    applicationId: doc.applicationId.toHexString(),
    followupSequence: doc.followupSequence,
    dueDate: doc.dueDate.toISOString(),
    state: doc.state,
    suppressionReason: doc.suppressionReason,
    artifactId: doc.artifactId?.toHexString() ?? null,
    sentAt: doc.sentAt?.toISOString() ?? null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export function toEmailSendAttemptDto(
  doc: EmailSendAttemptDocument,
): EmailSendAttemptDto {
  return {
    id: doc._id.toHexString(),
    applicationId: doc.applicationId.toHexString(),
    artifactId: doc.artifactVersionId.toHexString(),
    version: doc.version,
    sequence: doc.sequence,
    recipient: doc.recipient.email,
    subject: doc.subject,
    bodyHash: doc.bodyHash,
    state: doc.state,
    failureCode: doc.failureCode,
    failureMessage: doc.failureMessage,
    gmailMessageId: doc.gmailMessageId,
    threadId: doc.threadId,
    approvedAt: doc.approvedAt.toISOString(),
    sentAt: doc.sentAt?.toISOString() ?? null,
    reconciledAt: doc.reconciledAt?.toISOString() ?? null,
    reconcileChecks: doc.reconcileChecks,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    manualInterventionRequired: doc.state === "unknown",
  };
}

type AppContext = {
  job: JobDocument | null;
  recruiter: Awaited<ReturnType<RecruiterRepository["findById"]>>;
  communications: CommunicationDocument[];
  attempts: EmailSendAttemptDocument[];
  artifact: Awaited<ReturnType<ArtifactRepository["findByType"]>>;
  gmail: { connected: boolean; lastSuccessAt: Date | null };
  integration: IntegrationDocument | null;
};

async function loadContext(
  userId: string,
  application: ApplicationDocument,
  resolved: ResolvedDeps,
): Promise<AppContext> {
  const [job, recruiter, byApplication, byRecruiter, byReview, attempts, artifact, integration] =
    await Promise.all([
      resolved.jobs.findById(userId, application.jobId),
      application.recruiterId
        ? resolved.recruiters.findById(userId, application.recruiterId)
        : Promise.resolve(null),
      resolved.communications.list(userId, {
        applicationId: application._id,
        cursor: null,
        limit: 100,
      }),
      application.recruiterId
        ? resolved.communications.list(userId, {
            recruiterId: application.recruiterId,
            cursor: null,
            limit: 100,
          })
        : Promise.resolve({ items: [], nextCursor: null }),
      // Review-queue rows may be tied only via matchSuggestion — load them
      // so ambiguity can block eligibility (W8.2 manual review).
      resolved.communications.list(userId, {
        matchState: "needs_review",
        cursor: null,
        limit: 100,
      }),
      resolved.sendAttempts.listForApplication(userId, application._id),
      resolved.artifacts.findByType(userId, application._id, "followup_email"),
      resolved.integrations.findByProvider(userId, GMAIL_PROVIDER),
    ]);

  const commSeen = new Map<string, CommunicationDocument>();
  for (const item of [...byApplication.items, ...byRecruiter.items, ...byReview.items]) {
    commSeen.set(item._id.toHexString(), item);
  }

  const syncState = integration
    ? await resolved.syncStates.getByIntegration(userId, integration._id)
    : null;

  return {
    job,
    recruiter,
    communications: [...commSeen.values()],
    attempts,
    artifact,
    gmail: {
      connected: Boolean(
        integration &&
          integration.status === "connected" &&
          integration.accessTokenEncrypted,
      ),
      lastSuccessAt: syncState?.lastSuccessAt ?? integration?.lastSuccessAt ?? null,
    },
    integration,
  };
}

function evaluate(
  application: ApplicationDocument,
  sequence: FollowupSequence,
  ctx: AppContext,
  now: Date,
): EligibilityEvaluation {
  return evaluateFollowUp({
    application,
    sequence,
    communications: ctx.communications,
    attempts: ctx.attempts,
    hasDraft: Boolean(ctx.artifact?.working),
    gmail: ctx.gmail,
    now,
  });
}

async function persistEvaluation(
  userId: string,
  reminder: ReminderDocument,
  evaluation: EligibilityEvaluation,
  ctx: AppContext,
  resolved: ResolvedDeps,
): Promise<ReminderDocument> {
  // A user-dismissed reminder stays dismissed unless the sequence actually
  // sent or the application reached a terminal suppression.
  if (
    reminder.state === "cancelled" &&
    evaluation.state !== "sent" &&
    evaluation.state !== "suppressed"
  ) {
    return reminder;
  }
  const sentAttempt = ctx.attempts.find(
    (attempt) =>
      attempt.sequence === evaluation.sequence && attempt.state === "sent",
  );
  const updated = await resolved.reminders.updateState(
    userId,
    reminder._id,
    {
      state: evaluation.state,
      suppressionReason: evaluation.suppressionReason,
      ...(ctx.artifact ? { artifactId: ctx.artifact._id } : {}),
      ...(evaluation.dueDate ? { dueDate: new Date(evaluation.dueDate) } : {}),
      ...(evaluation.state === "sent"
        ? { sentAt: sentAttempt?.sentAt ?? resolved.now() }
        : {}),
    },
    resolved.now(),
  );
  return updated ?? reminder;
}

async function buildView(
  userId: string,
  reminder: ReminderDocument,
  application: ApplicationDocument,
  resolved: ResolvedDeps,
  ctx?: AppContext,
): Promise<FollowupViewDto> {
  const context = ctx ?? (await loadContext(userId, application, resolved));
  const evaluation = evaluate(
    application,
    reminder.followupSequence,
    context,
    resolved.now(),
  );
  const persisted = await persistEvaluation(
    userId,
    reminder,
    evaluation,
    context,
    resolved,
  );

  const draftParsed = context.artifact?.working
    ? followupEmailContentSchema.safeParse(context.artifact.working.content)
    : null;
  const draft =
    draftParsed?.success
      ? {
          subject: draftParsed.data.subject,
          body: draftParsed.data.body,
        }
      : null;

  const seqAttempts = context.attempts.filter(
    (attempt) => attempt.sequence === reminder.followupSequence,
  );
  const boundAttempt =
    seqAttempts.find((attempt) => attempt.state === "pending") ??
    seqAttempts.find((attempt) => attempt.state === "sending") ??
    seqAttempts.find((attempt) => attempt.state === "unknown") ??
    seqAttempts.find((attempt) => attempt.state === "sent") ??
    null;
  const approvedEntry = boundAttempt
    ? (context.artifact?.versions.find(
        (version) => version.version === boundAttempt.version,
      ) ?? null)
    : null;
  const approvalValid = Boolean(
    boundAttempt &&
      approvedEntry &&
      context.artifact?.working &&
      context.artifact.working.contentHash === boundAttempt.contentHash &&
      hashContent(approvedEntry.content) === boundAttempt.bodyHash &&
      (boundAttempt.state === "pending" || boundAttempt.state === "sent"),
  );

  const previousCommunications = context.communications
    .filter(
      (item) =>
        item.matchState === "confirmed" &&
        (item.applicationId?.equals(application._id) ||
          (application.recruiterId !== null &&
            item.recruiterId?.equals(application.recruiterId))),
    )
    .sort((a, b) => b.internalDate.getTime() - a.internalDate.getTime())
    .slice(0, 5)
    .map((item) => toCommunicationDto(item));

  const eligibility = toEligibilityDto(evaluation);

  return {
    reminder: toReminderDto(persisted),
    eligibility,
    application: {
      id: application._id.toHexString(),
      status: application.status,
      jobId: application.jobId.toHexString(),
      jobTitle: context.job?.title ?? null,
      company: context.job?.company ?? null,
      followupCount: application.followupCount,
      submittedAt: application.submittedAt?.toISOString() ?? null,
    },
    recruiter: context.recruiter
      ? {
          id: context.recruiter._id.toHexString(),
          fullName: context.recruiter.fullName,
          company: context.recruiter.company,
          email: context.recruiter.email,
        }
      : null,
    recipientEmail: context.recruiter?.email ?? null,
    draft,
    artifact: context.artifact
      ? toArtifactDtoFromDoc(context.artifact)
      : null,
    approvedVersion: boundAttempt?.version ?? null,
    approvalValid,
    sendAttempts: seqAttempts.map(toEmailSendAttemptDto),
    previousCommunications,
  };
}

function toArtifactDtoFromDoc(
  doc: NonNullable<Awaited<ReturnType<ArtifactRepository["findByType"]>>>,
): AiArtifactDto {
  return {
    id: doc._id.toHexString(),
    applicationId: doc.applicationId.toHexString(),
    type: doc.type,
    currentVersion: doc.currentVersion,
    working: doc.working
      ? {
          content: doc.working.content,
          contentHash: doc.working.contentHash,
          savedAt: doc.working.savedAt.toISOString(),
          basedOnVersion: doc.working.basedOnVersion,
        }
      : null,
    versions: doc.versions.map((version) => ({
      version: version.version,
      kind: version.kind,
      content: version.content,
      contentHash: version.contentHash,
      evidenceRefs: version.evidenceRefs,
      savedAt: version.savedAt.toISOString(),
      approvedAt: version.approvedAt?.toISOString() ?? null,
      submittedAt: version.submittedAt?.toISOString() ?? null,
      label: version.label,
    })),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

async function loadApplicationContext(
  userId: string,
  applicationId: ObjectId,
  resolved: ResolvedDeps,
) {
  const application = await resolved.applications.findById(userId, applicationId);
  if (!application) {
    throw new AppError("NOT_FOUND", "Application not found.", 404);
  }
  const ctx = await loadContext(userId, application, resolved);
  return { application, ctx };
}

async function ensureReminderForSequence(
  userId: string,
  application: ApplicationDocument,
  sequence: FollowupSequence,
  resolved: ResolvedDeps,
  ctx?: AppContext,
): Promise<{ reminder: ReminderDocument; evaluation: EligibilityEvaluation } | null> {
  const context = ctx ?? (await loadContext(userId, application, resolved));
  const evaluation = evaluate(application, sequence, context, resolved.now());
  if (!evaluation.dueDate) return null;
  const reminder = await resolved.reminders.ensure(
    userId,
    application._id,
    sequence,
    new Date(evaluation.dueDate),
    resolved.now(),
  );
  const persisted = await persistEvaluation(
    userId,
    reminder,
    evaluation,
    context,
    resolved,
  );
  return { reminder: persisted, evaluation };
}

async function loadSubmittedApplications(
  userId: string,
  resolved: ResolvedDeps,
): Promise<ApplicationDocument[]> {
  const applications: ApplicationDocument[] = [];
  let cursor: { v: string | null; i: string } | null = null;
  while (applications.length < 500) {
    const page = await resolved.applications.list(userId, {
      query: applicationListQuerySchema.parse({ limit: 50 }),
      jobIds: null,
      cursor,
    });
    applications.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return applications.filter(
    (application) =>
      application.submittedAt !== null ||
      application.status === "applied" ||
      application.status === "assessment" ||
      application.status === "interview" ||
      application.status === "offer" ||
      application.status === "rejected" ||
      application.status === "withdrawn",
  );
}

/* ------------------------------------------------------------------ *
 * Follow-up reads
 * ------------------------------------------------------------------ */

export async function listFollowUps(
  userId: string,
  rawQuery: unknown = {},
  deps: FollowUpServiceDeps = {},
): Promise<{ items: FollowupViewDto[] }> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const parsed = followUpListQuerySchema.safeParse(rawQuery ?? {});
  if (!parsed.success) throw zodValidationError(parsed.error, "follow-up query");
  const query = parsed.data;

  const applications = query.applicationId
    ? [
        await resolved.applications.findById(
          userId,
          parseObjectId(query.applicationId, "applicationId"),
        ),
      ].filter((value): value is ApplicationDocument => Boolean(value))
    : await loadSubmittedApplications(userId, resolved);

  const items: FollowupViewDto[] = [];
  for (const application of applications) {
    const ctx = await loadContext(userId, application, resolved);
    const sequences: FollowupSequence[] = sentSequences(application, ctx.attempts).has(1)
      ? [1, 2]
      : [1];
    for (const sequence of sequences) {
      const ensured = await ensureReminderForSequence(
        userId,
        application,
        sequence,
        resolved,
        ctx,
      );
      if (!ensured) continue;
      const view = await buildView(
        userId,
        ensured.reminder,
        application,
        resolved,
        ctx,
      );
      if (query.state && view.reminder.state !== query.state) continue;
      items.push(view);
    }
  }
  items.sort((a, b) => a.reminder.dueDate.localeCompare(b.reminder.dueDate));
  return { items };
}

export async function getFollowUp(
  userId: string,
  followUpId: string,
  deps: FollowUpServiceDeps = {},
): Promise<FollowupViewDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const reminderId = parseObjectId(followUpId, "followUpId");
  const reminder = await resolved.reminders.findById(userId, reminderId);
  if (!reminder) throw new AppError("NOT_FOUND", "Follow-up not found.", 404);
  const { application, ctx } = await loadApplicationContext(
    userId,
    reminder.applicationId,
    resolved,
  );
  return buildView(userId, reminder, application, resolved, ctx);
}

export async function getApplicationFollowUps(
  userId: string,
  applicationIdInput: string,
  deps: FollowUpServiceDeps = {},
): Promise<ApplicationFollowUpsDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const applicationId = parseObjectId(applicationIdInput, "applicationId");
  const { application, ctx } = await loadApplicationContext(
    userId,
    applicationId,
    resolved,
  );
  const items: FollowupViewDto[] = [];
  const sequences: FollowupSequence[] = sentSequences(application, ctx.attempts).has(1)
    ? [1, 2]
    : [1];
  for (const sequence of sequences) {
    const ensured = await ensureReminderForSequence(
      userId,
      application,
      sequence,
      resolved,
      ctx,
    );
    if (!ensured) continue;
    items.push(
      await buildView(userId, ensured.reminder, application, resolved, ctx),
    );
  }
  return { applicationId: application._id.toHexString(), items };
}

async function loadReminderAndContext(
  userId: string,
  followUpId: string,
  resolved: ResolvedDeps,
) {
  const reminderId = parseObjectId(followUpId, "followUpId");
  const reminder = await resolved.reminders.findById(userId, reminderId);
  if (!reminder) throw new AppError("NOT_FOUND", "Follow-up not found.", 404);
  const { application, ctx } = await loadApplicationContext(
    userId,
    reminder.applicationId,
    resolved,
  );
  const evaluation = evaluate(
    application,
    reminder.followupSequence,
    ctx,
    resolved.now(),
  );
  const persisted = await persistEvaluation(
    userId,
    reminder,
    evaluation,
    ctx,
    resolved,
  );
  return { reminder: persisted, application, ctx, evaluation };
}

/* ------------------------------------------------------------------ *
 * Draft generation + manual editing
 * ------------------------------------------------------------------ */

export async function generateFollowUp(
  userId: string,
  followUpId: string,
  rawBody: unknown = {},
  deps: FollowUpServiceDeps = {},
): Promise<FollowupViewDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const parsed = followUpGenerateInputSchema.safeParse(rawBody ?? {});
  if (!parsed.success) throw zodValidationError(parsed.error, "generate fields");

  const { reminder, application, ctx, evaluation } =
    await loadReminderAndContext(userId, followUpId, resolved);

  if (ctx.artifact?.working && !parsed.data.regenerate) {
    // Duplicate prevention: an existing working draft is returned as-is.
    return buildView(userId, reminder, application, resolved, ctx);
  }
  if (!evaluation.eligible) {
    const eligibility = toEligibilityDto(evaluation);
    throw new AppError(
      "CONFLICT",
      "This follow-up is not eligible for generation right now.",
      409,
      { eligibility },
    );
  }

  const previousCommunications = ctx.communications
    .filter(
      (item) =>
        item.matchState === "confirmed" &&
        (item.applicationId?.equals(application._id) ||
          (application.recruiterId !== null &&
            item.recruiterId?.equals(application.recruiterId))),
    )
    .sort((a, b) => a.internalDate.getTime() - b.internalDate.getTime())
    .slice(-5)
    .map((item) => ({
      direction: item.direction,
      subject: item.subject.slice(0, 200),
      snippet: item.snippet.slice(0, 500),
      internalDate: item.internalDate.toISOString(),
    }));

  await resolved.reminders.updateState(
    userId,
    reminder._id,
    { state: "generating", suppressionReason: null },
    resolved.now(),
  );

  try {
    await resolved.aiGenerateFollowUp(
      userId,
      {
        jobId: application.jobId.toHexString(),
        sequence: reminder.followupSequence,
        instruction: parsed.data.instruction ?? null,
        previousCommunications,
      },
      resolved.aiDeps,
    );
  } catch (error) {
    // Revert the transient generating state; AI failures never break the
    // follow-up surface (manual editing remains available).
    await resolved.reminders
      .updateState(
        userId,
        reminder._id,
        {
          state: evaluation.state === "draft_ready" ? "draft_ready" : "due",
          suppressionReason: null,
        },
        resolved.now(),
      )
      .catch(() => undefined);
    throw error;
  }

  const fresh = await loadContext(userId, application, resolved);
  if (fresh.artifact) {
    await resolved.reminders.updateState(
      userId,
      reminder._id,
      {
        state: "draft_ready",
        suppressionReason: null,
        artifactId: fresh.artifact._id,
      },
      resolved.now(),
    );
  }
  const updatedReminder =
    (await resolved.reminders.findById(userId, reminder._id)) ?? reminder;
  return buildView(userId, updatedReminder, application, resolved, fresh);
}

export async function saveFollowUpDraft(
  userId: string,
  followUpId: string,
  rawBody: unknown,
  deps: FollowUpServiceDeps = {},
): Promise<FollowupViewDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const parsed = followUpDraftInputSchema.safeParse(rawBody ?? {});
  if (!parsed.success) throw zodValidationError(parsed.error, "draft fields");

  const { reminder, application, ctx, evaluation } =
    await loadReminderAndContext(userId, followUpId, resolved);

  if (evaluation.state === "sent") {
    throw new AppError("CONFLICT", "This follow-up was already sent.", 409);
  }
  if (
    evaluation.state === "suppressed" ||
    evaluation.state === "cancelled"
  ) {
    const eligibility = toEligibilityDto(evaluation);
    throw new AppError(
      "CONFLICT",
      "This follow-up is currently suppressed and cannot be drafted.",
      409,
      { eligibility },
    );
  }

  const content = { subject: parsed.data.subject, body: parsed.data.body };
  const now = resolved.now();
  const working = {
    content,
    contentHash: hashContent(content),
    savedAt: now,
    basedOnVersion: ctx.artifact?.currentVersion ?? null,
  };

  let artifact = ctx.artifact;
  if (artifact?.working || artifact) {
    const updated = await resolved.artifacts.replaceWorking(
      userId,
      artifact!._id,
      working,
      artifact!.updatedAt,
    );
    if (!updated) {
      throw new AppError(
        "CONFLICT",
        "The draft changed while saving. Reload and try again.",
        409,
      );
    }
    artifact = updated;
  } else {
    artifact = await resolved.artifacts.upsertWorking(
      userId,
      application._id,
      "followup_email",
      working,
      now,
    );
  }

  await resolved.reminders.updateState(
    userId,
    reminder._id,
    { state: "draft_ready", suppressionReason: null, artifactId: artifact._id },
    now,
  );
  const updatedReminder =
    (await resolved.reminders.findById(userId, reminder._id)) ?? reminder;
  const freshCtx = await loadContext(userId, application, resolved);
  return buildView(userId, updatedReminder, application, resolved, freshCtx);
}

/* ------------------------------------------------------------------ *
 * Approval (exact-version binding)
 * ------------------------------------------------------------------ */

export async function approveFollowUp(
  userId: string,
  followUpId: string,
  rawBody: unknown = {},
  deps: FollowUpServiceDeps = {},
): Promise<FollowUpApprovalDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const parsed = followUpApproveInputSchema.safeParse(rawBody ?? {});
  if (!parsed.success) throw zodValidationError(parsed.error, "approve fields");

  const { reminder, application, ctx, evaluation } =
    await loadReminderAndContext(userId, followUpId, resolved);
  const sequence = reminder.followupSequence;

  if (evaluation.state === "sent") {
    const sentAttempt = ctx.attempts.find(
      (attempt) => attempt.sequence === sequence && attempt.state === "sent",
    );
    if (sentAttempt) {
      return { attempt: toEmailSendAttemptDto(sentAttempt), newlyApproved: false };
    }
    throw new AppError("CONFLICT", "This follow-up was already sent.", 409);
  }
  if (evaluation.state === "suppressed" || evaluation.state === "cancelled") {
    const eligibility = toEligibilityDto(evaluation);
    throw new AppError(
      "CONFLICT",
      "This follow-up is currently suppressed and cannot be approved.",
      409,
      { eligibility },
    );
  }
  if (ctx.attempts.some((a) => a.sequence === sequence && a.state === "unknown")) {
    throw new AppError(
      "CONFLICT",
      "A previous send attempt has an uncertain outcome. Reconcile it before approving again.",
      409,
      { manualInterventionRequired: true },
    );
  }

  const artifact = ctx.artifact;
  if (!artifact?.working) {
    throw new AppError(
      "CONFLICT",
      "Generate or write a draft before approving.",
      409,
      { requiresDraft: true },
    );
  }
  const contentParsed = followupEmailContentSchema.safeParse(artifact.working.content);
  if (!contentParsed.success) {
    throw new AppError("CONFLICT", "The current draft is invalid. Fix it before approving.", 409);
  }
  const content = contentParsed.data;
  const contentHash = hashContent(content);

  const recipientRaw = parsed.data.recipientEmail ?? ctx.recruiter?.email ?? null;
  if (!recipientRaw) {
    throw new AppError(
      "CONFLICT",
      "No recipient is available. Link a recruiter with an email address first.",
      409,
      { requiresRecruiter: true },
    );
  }
  const recipientNormalized = recipientRaw.trim().toLowerCase();
  if (!EMAIL_RE.test(recipientNormalized)) {
    throw new AppError("VALIDATION_ERROR", "Recipient email is invalid.", 400, {
      field: "recipientEmail",
    });
  }

  // Idempotent re-approval of the exact same working content.
  const pending = ctx.attempts.find(
    (attempt) => attempt.sequence === sequence && attempt.state === "pending",
  );
  if (
    pending &&
    pending.contentHash === contentHash &&
    pending.recipient.emailNormalized === recipientNormalized
  ) {
    return { attempt: toEmailSendAttemptDto(pending), newlyApproved: false };
  }

  const now = resolved.now();
  // Bind approval to an exact version: reuse the latest approved version
  // when its hash matches, otherwise append a new approved version.
  let artifactDoc = artifact;
  let versionNumber: number;
  const latestApproved = [...artifactDoc.versions]
    .reverse()
    .find((version) => version.kind === "approved");
  if (latestApproved && latestApproved.contentHash === contentHash) {
    versionNumber = latestApproved.version;
  } else {
    let appended = null;
    for (let attemptTry = 0; attemptTry < 2 && !appended; attemptTry += 1) {
      const current =
        (await resolved.artifacts.findByType(
          userId,
          application._id,
          "followup_email",
        )) ?? artifactDoc;
      appended = await resolved.artifacts.appendVersion(
        userId,
        current._id,
        {
          version: current.currentVersion + 1,
          kind: "approved",
          content,
          contentHash,
          evidenceRefs: ["profile", "job", "communications"],
          savedAt: now,
          approvedAt: now,
          submittedAt: null,
          label: `Follow-up ${sequence} approved`,
        },
        current.currentVersion,
        now,
      );
      artifactDoc = appended ?? current;
    }
    if (!appended) {
      throw new AppError(
        "CONFLICT",
        "The draft changed while approving. Reload and try again.",
        409,
      );
    }
    versionNumber = appended.currentVersion;
  }

  await resolved.sendAttempts.supersedePendingForSequence(
    userId,
    application._id,
    sequence,
    null,
    now,
  );

  const nonce = randomBytes(8).toString("hex");
  const sendKey = `${application._id.toHexString()}:${artifactDoc._id.toHexString()}:${recipientNormalized}:${nonce}`;
  const document: EmailSendAttemptDocument = {
    _id: new ObjectId(),
    userId,
    sendKey,
    attemptNonce: nonce,
    applicationId: application._id,
    artifactVersionId: artifactDoc._id,
    version: versionNumber,
    contentHash,
    sequence,
    recipient: {
      email: recipientRaw.trim(),
      emailNormalized: recipientNormalized,
    },
    subject: content.subject,
    bodyHash: contentHash,
    attachmentDocumentIds: [],
    state: "pending",
    failureCode: null,
    failureMessage: null,
    gmailMessageId: null,
    threadId: null,
    rfcMessageId: null,
    approvedAt: now,
    claimedAt: null,
    sentAt: null,
    reconciledAt: null,
    reconcileChecks: 0,
    createdAt: now,
    updatedAt: now,
  };
  const created = await resolved.sendAttempts.createPending(userId, document);

  await resolved.reminders.updateState(
    userId,
    reminder._id,
    { state: "draft_ready", suppressionReason: null, artifactId: artifactDoc._id },
    now,
  );

  return {
    attempt: toEmailSendAttemptDto(created.document),
    newlyApproved: created.created,
  };
}

/* ------------------------------------------------------------------ *
 * Sending (explicit, claimed, duplicate-safe)
 * ------------------------------------------------------------------ */

type TokenResolver = {
  getToken: (forceRefresh?: boolean) => Promise<string>;
  integration: IntegrationDocument;
};

async function createTokenResolver(
  userId: string,
  resolved: ResolvedDeps,
): Promise<TokenResolver> {
  const env = resolved.env as unknown as {
    GMAIL_OAUTH_CLIENT_ID?: string;
    GMAIL_OAUTH_CLIENT_SECRET?: string;
    APP_ENCRYPTION_KEY?: string;
  };
  const integration = await resolved.integrations.findByProvider(
    userId,
    GMAIL_PROVIDER,
  );
  if (!integration) {
    throw new AppError("CONFLICT", "Gmail is not connected.", 409, {
      requiresReconnect: true,
    });
  }

  let doc: IntegrationDocument = integration;
  let cachedToken: string | null = null;
  let cachedExpiry: Date | null = null;

  const reauth = async (): Promise<never> => {
    await resolved.integrations
      .markDisconnected(userId, GMAIL_PROVIDER, resolved.now())
      .catch(() => undefined);
    throw new AppError(
      "INTEGRATION_REAUTH_REQUIRED",
      "Google credentials are no longer valid. Reconnect Gmail to continue.",
      409,
    );
  };

  const getToken = async (forceRefresh = false): Promise<string> => {
    const at = resolved.now();
    if (
      !forceRefresh &&
      cachedToken &&
      (!cachedExpiry || cachedExpiry.getTime() > at.getTime() + 5 * 60_000)
    ) {
      return cachedToken;
    }
    const key = env.APP_ENCRYPTION_KEY;
    if (!key || key.length < 32) return reauth();
    const notExpired =
      !doc.tokenExpiresAt || doc.tokenExpiresAt.getTime() > at.getTime() + 5 * 60_000;
    if (!forceRefresh && doc.accessTokenEncrypted && notExpired) {
      try {
        cachedToken = decryptSecret(doc.accessTokenEncrypted, key);
        cachedExpiry = doc.tokenExpiresAt;
        return cachedToken;
      } catch {
        // fall through to refresh
      }
    }
    if (!doc.refreshTokenEncrypted) return reauth();
    if (!env.GMAIL_OAUTH_CLIENT_ID || !env.GMAIL_OAUTH_CLIENT_SECRET) {
      return reauth();
    }
    let refreshToken: string;
    try {
      refreshToken = decryptSecret(doc.refreshTokenEncrypted, key);
    } catch {
      return reauth();
    }
    let rotated;
    try {
      rotated = await resolved.gmailClient.refreshAccessToken({
        clientId: env.GMAIL_OAUTH_CLIENT_ID,
        clientSecret: env.GMAIL_OAUTH_CLIENT_SECRET,
        refreshToken,
      });
    } catch (error) {
      if (error instanceof GmailApiError && error.kind === "network") {
        throw new AppError(
          "UPSTREAM_ERROR",
          "Google could not be reached while refreshing the connection.",
          502,
        );
      }
      return reauth();
    }
    const accessEncrypted = encryptSecret(rotated.accessToken, key);
    const refreshEncrypted = rotated.refreshToken
      ? encryptSecret(rotated.refreshToken, key)
      : doc.refreshTokenEncrypted;
    const expiresAt = rotated.expiresIn
      ? new Date(resolved.now().getTime() + rotated.expiresIn * 1000)
      : null;
    await resolved.integrations.updateTokens(userId, GMAIL_PROVIDER, {
      accessTokenEncrypted: accessEncrypted,
      refreshTokenEncrypted: refreshEncrypted,
      tokenExpiresAt: expiresAt,
      encryptionMeta: { alg: TOKEN_ENCRYPTION_ALG, keyVersion: TOKEN_KEY_VERSION },
    });
    doc = {
      ...doc,
      accessTokenEncrypted: accessEncrypted,
      refreshTokenEncrypted: refreshEncrypted,
      tokenExpiresAt: expiresAt,
    };
    cachedToken = rotated.accessToken;
    cachedExpiry = expiresAt;
    return rotated.accessToken;
  };

  return {
    getToken,
    get integration() {
      return doc;
    },
  };
}

async function callGmail<T>(
  resolver: TokenResolver,
  fn: (token: string) => Promise<T>,
): Promise<T> {
  const token = await resolver.getToken(false);
  try {
    return await fn(token);
  } catch (error) {
    if (error instanceof GmailApiError && error.kind === "unauthorized") {
      const refreshed = await resolver.getToken(true);
      return fn(refreshed);
    }
    throw error;
  }
}

function mapGmailSendError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof GmailApiError) {
    if (error.kind === "rate_limited") {
      return new AppError(
        "RATE_LIMITED",
        "Google is rate limiting requests right now. Please try again later.",
        429,
        error.retryAfterSeconds !== null
          ? { retryAfterSeconds: error.retryAfterSeconds }
          : undefined,
      );
    }
    if (error.kind === "unauthorized" || error.kind === "invalid_grant") {
      return new AppError(
        "INTEGRATION_REAUTH_REQUIRED",
        "Google credentials are no longer valid. Reconnect Gmail to continue.",
        409,
      );
    }
  }
  return new AppError(
    "UPSTREAM_ERROR",
    "Gmail could not send the message. Please try again later.",
    502,
  );
}

function isUncertainSendError(error: unknown): boolean {
  if (!(error instanceof GmailApiError)) return false;
  return (
    error.kind === "network" ||
    error.kind === "invalid_response" ||
    (error.status !== null && error.status >= 500)
  );
}

async function recordSentSideEffects(
  userId: string,
  application: ApplicationDocument,
  reminder: ReminderDocument,
  attempt: EmailSendAttemptDocument,
  resolved: ResolvedDeps,
): Promise<void> {
  const sentAt = attempt.sentAt ?? resolved.now();
  await resolved.artifacts
    .markVersionSnapshot(userId, attempt.artifactVersionId, attempt.version, sentAt)
    .catch(() => null);
  const alreadyRecorded = application.followupHistory.some(
    (entry) => entry.sequence === attempt.sequence && entry.outcome === "sent",
  );
  if (!alreadyRecorded) {
    await resolved.applications
      .recordFollowUpSent(userId, application._id, {
        sequence: attempt.sequence,
        at: sentAt,
        artifactId: attempt.artifactVersionId,
        outcome: "sent",
      }, sentAt)
      .catch(() => null);
  }
  await resolved.reminders
    .updateState(
      userId,
      reminder._id,
      { state: "sent", suppressionReason: null, sentAt },
      resolved.now(),
    )
    .catch(() => undefined);
  // D-42 evidence: this function runs ONLY on a confirmed send (Gmail
  // acceptance or Sent-folder reconciliation). Record the contact — and
  // work-email verification when the recipient matches — on the linked
  // recruiter. Drafts/approvals never reach here, so opening or saving a
  // follow-up can never move `lastContactedAt`.
  if (application.recruiterId) {
    await resolved.recruiters
      .recordConfirmedContact(
        userId,
        application.recruiterId,
        sentAt,
        attempt.recipient.emailNormalized,
      )
      .catch(() => null);
  }
}

export async function sendFollowUp(
  userId: string,
  followUpId: string,
  deps: FollowUpServiceDeps = {},
): Promise<FollowUpSendResultDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const { reminder, application, ctx, evaluation } =
    await loadReminderAndContext(userId, followUpId, resolved);
  const sequence = reminder.followupSequence;

  const sentAttempt = ctx.attempts.find(
    (attempt) => attempt.sequence === sequence && attempt.state === "sent",
  );
  if (sentAttempt) {
    return { outcome: "duplicate", attempt: toEmailSendAttemptDto(sentAttempt) };
  }
  const unknownAttempt = ctx.attempts.find(
    (attempt) => attempt.sequence === sequence && attempt.state === "unknown",
  );
  if (unknownAttempt) {
    throw new AppError(
      "CONFLICT",
      "A previous send has an uncertain outcome. Reconcile it before sending again.",
      409,
      { manualInterventionRequired: true, attemptId: unknownAttempt._id.toHexString() },
    );
  }

  const pending = await resolved.sendAttempts.findPendingForSequence(
    userId,
    application._id,
    sequence,
  );
  if (!pending) {
    throw new AppError(
      "CONFLICT",
      "Approve this exact draft before sending.",
      409,
      { requiresApproval: true },
    );
  }

  const now = resolved.now();
  const failPending = async (message: string) => {
    await resolved.sendAttempts.finishFailed(userId, pending._id, {
      failureCode: "precheck_failed",
      failureMessage: message,
      now: resolved.now(),
    });
  };

  // Approval binding: the approved version must still exist and hash-match,
  // and the recipient must be unchanged. Any drift invalidates approval.
  const artifact = ctx.artifact;
  const approvedEntry = artifact?.versions.find(
    (version) => version.version === pending.version,
  );
  if (
    !artifact ||
    !approvedEntry ||
    !artifact.working ||
    artifact.working.contentHash !== pending.contentHash ||
    hashContent(approvedEntry.content) !== pending.bodyHash
  ) {
    await failPending("The approved draft changed after approval. Approve again before sending.");
    throw new AppError(
      "CONFLICT",
      "The approved draft changed after approval. Review and approve again before sending.",
      409,
      { approvalInvalidated: true },
    );
  }
  const currentRecipient = ctx.recruiter?.email?.trim().toLowerCase() ?? null;
  if (!currentRecipient || currentRecipient !== pending.recipient.emailNormalized) {
    await failPending("The recipient changed after approval. Approve again before sending.");
    throw new AppError(
      "CONFLICT",
      "The recipient changed after approval. Review and approve again before sending.",
      409,
      { approvalInvalidated: true },
    );
  }

  const hardBlock = evaluation.reasons.some((reason) =>
    [
      "recruiter_replied",
      "rejected",
      "interview_scheduled",
      "withdrawn",
      "closed",
      "not_submitted",
    ].includes(reason),
  );
  if (hardBlock || evaluation.state === "suppressed" || evaluation.state === "cancelled") {
    await failPending("This follow-up is no longer eligible to send.");
    const eligibility = toEligibilityDto(evaluation);
    throw new AppError(
      "CONFLICT",
      "This follow-up is no longer eligible to send.",
      409,
      { eligibility },
    );
  }
  if (evaluation.gmailStale || evaluation.manualReviewRequired) {
    const eligibility = toEligibilityDto(evaluation);
    throw new AppError(
      "CONFLICT",
      evaluation.gmailStale
        ? "Gmail history could not be verified as current. Sync Gmail before sending."
        : "Ambiguous email activity needs your review before sending.",
      409,
      { eligibility },
    );
  }

  const integration = ctx.integration;
  if (!integration || integration.status !== "connected") {
    throw new AppError("CONFLICT", "Gmail is not connected.", 409, {
      requiresReconnect: true,
    });
  }
  if (!integration.scopes.includes(GMAIL_SEND_SCOPE)) {
    throw new AppError(
      "CONFLICT",
      "Sending permission (gmail.send) has not been granted yet.",
      409,
      { requiresSendAuthorization: true },
    );
  }

  const claimed = await resolved.sendAttempts.claim(userId, pending._id, now);
  if (!claimed) {
    const latest = await resolved.sendAttempts.findLatestForSequence(
      userId,
      application._id,
      sequence,
    );
    if (latest) {
      return { outcome: "duplicate", attempt: toEmailSendAttemptDto(latest) };
    }
    throw new AppError("CONFLICT", "This send is already in progress.", 409);
  }

  const contentParsed = followupEmailContentSchema.safeParse(approvedEntry.content);
  if (!contentParsed.success) {
    await resolved.sendAttempts.finishFailed(userId, pending._id, {
      failureCode: "precheck_failed",
      failureMessage: "The approved draft is invalid.",
      now: resolved.now(),
    });
    throw new AppError("CONFLICT", "The approved draft is invalid.", 409);
  }

  const resolver = await createTokenResolver(userId, resolved);
  const fromEmail =
    resolver.integration.config?.gmail?.emailAddress ?? "me";
  const raw = buildGmailRawMessage({
    from: fromEmail,
    to: pending.recipient.email,
    subject: contentParsed.data.subject,
    body: contentParsed.data.body,
  });

  let sentId: string;
  let threadId: string | null;
  try {
    const sent = await callGmail(resolver, (token) =>
      resolved.gmailClient.sendMessage(token, { raw }),
    );
    sentId = sent.id;
    threadId = sent.threadId;
  } catch (error) {
    if (isUncertainSendError(error)) {
      await resolved.sendAttempts.markUnknown(userId, pending._id, {
        failureCode:
          error instanceof GmailApiError && error.kind === "network"
            ? "timeout"
            : "unknown_error",
        failureMessage:
          "Gmail send outcome is uncertain. Reconcile against Sent mail before trying again.",
        now: resolved.now(),
      });
      throw new AppError(
        "UPSTREAM_ERROR",
        "The send outcome is uncertain. Check Sent mail / reconcile before trying again.",
        502,
        { attemptId: pending._id.toHexString(), manualInterventionRequired: true },
      );
    }
    const mapped = mapGmailSendError(error);
    await resolved.sendAttempts.finishFailed(userId, pending._id, {
      failureCode: "gmail_error",
      failureMessage: mapped.message,
      now: resolved.now(),
    });
    if (mapped.code === "INTEGRATION_REAUTH_REQUIRED") {
      await resolved.integrations
        .markDisconnected(userId, GMAIL_PROVIDER, resolved.now())
        .catch(() => undefined);
    }
    throw mapped;
  }

  const sentAt = resolved.now();
  const finished = await resolved.sendAttempts.finishSent(userId, pending._id, {
    gmailMessageId: sentId,
    threadId,
    rfcMessageId: null,
    sentAt,
    reconciledAt: null,
    now: sentAt,
  });
  const attemptDoc = finished ?? pending;
  await recordSentSideEffects(userId, application, reminder, attemptDoc, resolved);
  return { outcome: "sent", attempt: toEmailSendAttemptDto(attemptDoc) };
}

export async function startFollowUpSendAuthorization(
  userId: string,
  followUpId: string,
  deps: FollowUpServiceDeps = {},
) {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const reminderId = parseObjectId(followUpId, "followUpId");
  const reminder = await resolved.reminders.findById(userId, reminderId);
  if (!reminder) throw new AppError("NOT_FOUND", "Follow-up not found.", 404);
  return startGmailSendAuthorization(userId, {
    env: resolved.env,
    integrations: resolved.integrations,
    gmailClient: resolved.gmailClient,
    now: resolved.now,
  });
}

/* ------------------------------------------------------------------ *
 * Reconciliation of uncertain sends
 * ------------------------------------------------------------------ */

export async function reconcileSendAttempt(
  userId: string,
  attemptIdInput: string,
  deps: FollowUpServiceDeps = {},
): Promise<FollowUpReconcileDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const attemptId = parseObjectId(attemptIdInput, "attemptId");
  const attempt = await resolved.sendAttempts.findById(userId, attemptId);
  if (!attempt) {
    throw new AppError("NOT_FOUND", "Send attempt not found.", 404);
  }
  if (attempt.state === "sent") {
    return {
      outcome: "sent",
      attempt: toEmailSendAttemptDto(attempt),
      manualInterventionRequired: false,
    };
  }
  if (attempt.state === "failed") {
    return {
      outcome: "not_found",
      attempt: toEmailSendAttemptDto(attempt),
      manualInterventionRequired: false,
    };
  }
  if (attempt.state === "pending" || attempt.state === "sending") {
    throw new AppError(
      "CONFLICT",
      "This send attempt has not reached an uncertain outcome yet.",
      409,
    );
  }

  const application = await resolved.applications.findById(
    userId,
    attempt.applicationId,
  );
  if (!application) {
    throw new AppError("NOT_FOUND", "Application not found.", 404);
  }
  const reminder = await resolved.reminders.findByApplicationAndSequence(
    userId,
    application._id,
    attempt.sequence,
  );

  const incremented = await resolved.sendAttempts.incrementReconcileChecks(
    userId,
    attempt._id,
    resolved.now(),
  );
  const current = incremented ?? attempt;

  const resolver = await createTokenResolver(userId, resolved);
  const claimedAt = attempt.claimedAt ?? attempt.createdAt;
  const afterEpoch = Math.floor((claimedAt.getTime() - 86_400_000) / 1000);
  const query = `in:sent to:${attempt.recipient.emailNormalized} after:${afterEpoch}`;

  const candidates: Array<{ id: string; threadId: string; internalDate: Date | null }> = [];
  let pageToken: string | null = null;
  for (let page = 0; page < 5; page += 1) {
    const result = await callGmail(resolver, (token) =>
      resolved.gmailClient.listMessages(token, {
        query,
        maxResults: 100,
        pageToken,
      }),
    );
    for (const ref of result.messages) {
      const metadata = await callGmail(resolver, (token) =>
        resolved.gmailClient.fetchMessageMetadata(token, ref.id),
      );
      const recipients = [...metadata.to, ...metadata.cc].map((value) =>
        value.trim().toLowerCase(),
      );
      const withinWindow =
        metadata.internalDate &&
        metadata.internalDate.getTime() >= claimedAt.getTime() - 5 * 60_000 &&
        metadata.internalDate.getTime() <= resolved.now().getTime() + 5 * 60_000;
      if (
        metadata.subject === attempt.subject &&
        recipients.includes(attempt.recipient.emailNormalized) &&
        withinWindow
      ) {
        candidates.push({
          id: metadata.id,
          threadId: metadata.threadId,
          internalDate: metadata.internalDate,
        });
      }
    }
    if (!result.nextPageToken) break;
    pageToken = result.nextPageToken;
  }

  if (candidates.length === 1) {
    const candidate = candidates[0];
    const finished = await resolved.sendAttempts.finishSent(userId, attempt._id, {
      gmailMessageId: candidate.id,
      threadId: candidate.threadId,
      rfcMessageId: null,
      sentAt: candidate.internalDate ?? resolved.now(),
      reconciledAt: resolved.now(),
      now: resolved.now(),
    });
    const doc = finished ?? current;
    if (reminder) {
      await recordSentSideEffects(userId, application, reminder, doc, resolved);
    }
    return {
      outcome: "sent",
      attempt: toEmailSendAttemptDto(doc),
      manualInterventionRequired: false,
    };
  }

  if (candidates.length === 0) {
    const finished = await resolved.sendAttempts.finishFailed(userId, attempt._id, {
      failureCode: "not_found",
      failureMessage:
        "No matching sent message was found. The send can be approved again.",
      reconciledAt: resolved.now(),
      now: resolved.now(),
    });
    return {
      outcome: "not_found",
      attempt: toEmailSendAttemptDto(finished ?? current),
      manualInterventionRequired: false,
    };
  }

  return {
    outcome: "inconclusive",
    attempt: toEmailSendAttemptDto(current),
    manualInterventionRequired: true,
  };
}

/* ------------------------------------------------------------------ *
 * Reminders
 * ------------------------------------------------------------------ */

export async function getEmailSendAttempt(
  userId: string,
  attemptIdInput: string,
  deps: FollowUpServiceDeps = {},
): Promise<EmailSendAttemptDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const attemptId = parseObjectId(attemptIdInput, "attemptId");
  const attempt = await resolved.sendAttempts.findById(userId, attemptId);
  if (!attempt) throw new AppError("NOT_FOUND", "Send attempt not found.", 404);
  return toEmailSendAttemptDto(attempt);
}

export async function listReminders(
  userId: string,
  rawQuery: unknown = {},
  deps: FollowUpServiceDeps = {},
): Promise<ReminderListDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const parsed = followUpListQuerySchema.safeParse(rawQuery ?? {});
  if (!parsed.success) throw zodValidationError(parsed.error, "reminder query");

  // Ensure next-sequence reminders exist for every submitted application,
  // then read the persisted rows (idempotent by the unique index).
  const applications = parsed.data.applicationId
    ? [
        await resolved.applications.findById(
          userId,
          parseObjectId(parsed.data.applicationId, "applicationId"),
        ),
      ].filter((value): value is ApplicationDocument => Boolean(value))
    : await loadSubmittedApplications(userId, resolved);
  for (const application of applications) {
    const ctx = await loadContext(userId, application, resolved);
    const next = nextSequence(application, ctx.attempts);
    if (next) {
      await ensureReminderForSequence(userId, application, next, resolved, ctx);
    }
  }

  const docs = await resolved.reminders.listByUser(userId, {
    state: parsed.data.state,
    applicationId: parsed.data.applicationId
      ? parseObjectId(parsed.data.applicationId, "applicationId")
      : null,
    limit: 200,
  });
  return { items: docs.map(toReminderDto) };
}

export async function updateReminder(
  userId: string,
  reminderIdInput: string,
  rawBody: unknown,
  deps: FollowUpServiceDeps = {},
): Promise<ReminderDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const reminderId = parseObjectId(reminderIdInput, "reminderId");
  const parsed = reminderUpdateInputSchema.safeParse(rawBody ?? {});
  if (!parsed.success) throw zodValidationError(parsed.error, "reminder fields");

  const reminder = await resolved.reminders.findById(userId, reminderId);
  if (!reminder) throw new AppError("NOT_FOUND", "Reminder not found.", 404);
  if (reminder.state === "sent") {
    throw new AppError("CONFLICT", "A sent follow-up reminder cannot be changed.", 409);
  }

  if (parsed.data.status === "active") {
    const { application, ctx, evaluation } = await loadReminderAndContext(
      userId,
      reminderId.toHexString(),
      resolved,
    );
    void ctx;
    if (
      evaluation.state === "suppressed" ||
      evaluation.state === "cancelled"
    ) {
      const eligibility = toEligibilityDto(evaluation);
      throw new AppError(
        "CONFLICT",
        "This reminder cannot be reactivated while it is suppressed.",
        409,
        { eligibility },
      );
    }
    void application;
  }

  const updated = await resolved.reminders.updateState(
    userId,
    reminderId,
    {
      state: parsed.data.status,
      suppressionReason: null,
    },
    resolved.now(),
  );
  if (!updated) throw new AppError("NOT_FOUND", "Reminder not found.", 404);
  return toReminderDto(updated);
}

export { sentSequences };
