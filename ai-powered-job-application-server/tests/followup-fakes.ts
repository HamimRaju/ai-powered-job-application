import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import type { GenerateArtifactResultDto } from "../src/contracts/ai";
import type { FollowupSequence } from "../src/contracts/followups";
import { GMAIL_READONLY_SCOPE, GMAIL_SEND_SCOPE } from "../src/contracts/gmail";
import type {
  ReminderDocument,
  ReminderRepository,
  ReminderStatePatch,
} from "../src/modules/followups/reminder.repository";
import type {
  EmailSendAttemptDocument,
  EmailSendAttemptRepository,
} from "../src/modules/followups/send-attempt.repository";
import { toArtifactDto } from "../src/modules/artifacts/artifact.types";
import {
  FakeIntegrationRepository,
} from "./github-fakes";
import {
  FakeApplicationRepository,
  FakeJobRepository,
  FakeRecruiterRepository,
} from "./fakes";
import { FakeArtifactRepository } from "./ai-fakes";
import {
  FakeCommunicationRepository,
  FakeEmailSyncStateRepository,
  FakeGmailClient,
  FakeSyncRunRepository,
  connectedIntegration,
  gmailEnv,
  TEST_NOW,
  TEST_USER,
} from "./gmail-fakes";

export class FakeReminderRepository implements ReminderRepository {
  documents: ReminderDocument[] = [];

  seed(document: ReminderDocument): ReminderDocument {
    this.documents.push(document);
    return document;
  }

  async ensure(
    userId: string,
    applicationId: ObjectId,
    sequence: FollowupSequence,
    dueDate: Date,
    now: Date,
  ) {
    const existing = this.documents.find(
      (row) =>
        row.userId === userId &&
        row.applicationId.equals(applicationId) &&
        row.followupSequence === sequence,
    );
    if (existing) return existing;
    const document: ReminderDocument = {
      _id: new ObjectId(),
      userId,
      applicationId,
      followupSequence: sequence,
      dueDate,
      state: "active",
      suppressionReason: null,
      artifactId: null,
      sentAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.documents.push(document);
    return document;
  }

  async findById(userId: string, id: ObjectId) {
    return (
      this.documents.find((row) => row.userId === userId && row._id.equals(id)) ??
      null
    );
  }

  async findByApplicationAndSequence(
    userId: string,
    applicationId: ObjectId,
    sequence: FollowupSequence,
  ) {
    return (
      this.documents.find(
        (row) =>
          row.userId === userId &&
          row.applicationId.equals(applicationId) &&
          row.followupSequence === sequence,
      ) ?? null
    );
  }

  async listByUser(
    userId: string,
    params: { state?: ReminderDocument["state"]; applicationId?: ObjectId | null; limit: number },
  ) {
    return this.documents
      .filter(
        (row) =>
          row.userId === userId &&
          (!params.state || row.state === params.state) &&
          (!params.applicationId || row.applicationId.equals(params.applicationId)),
      )
      .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())
      .slice(0, params.limit);
  }

  async updateState(
    userId: string,
    id: ObjectId,
    patch: ReminderStatePatch,
    now: Date,
  ) {
    const document = this.documents.find(
      (row) => row.userId === userId && row._id.equals(id),
    );
    if (!document) return null;
    document.state = patch.state;
    if (patch.suppressionReason !== undefined) {
      document.suppressionReason = patch.suppressionReason;
    }
    if (patch.artifactId !== undefined) document.artifactId = patch.artifactId;
    if (patch.sentAt !== undefined) document.sentAt = patch.sentAt;
    if (patch.dueDate !== undefined) document.dueDate = patch.dueDate;
    document.updatedAt = now;
    return document;
  }
}

export class FakeEmailSendAttemptRepository implements EmailSendAttemptRepository {
  documents: EmailSendAttemptDocument[] = [];

  seed(document: EmailSendAttemptDocument): EmailSendAttemptDocument {
    this.documents.push(document);
    return document;
  }

  async createPending(userId: string, document: EmailSendAttemptDocument) {
    const existing = this.documents.find(
      (row) => row.userId === userId && row.sendKey === document.sendKey,
    );
    if (existing) return { document: existing, created: false };
    this.documents.push({ ...document, userId });
    return { document, created: true };
  }

  async findById(userId: string, id: ObjectId) {
    return (
      this.documents.find((row) => row.userId === userId && row._id.equals(id)) ??
      null
    );
  }

  async findBySendKey(userId: string, sendKey: string) {
    return (
      this.documents.find(
        (row) => row.userId === userId && row.sendKey === sendKey,
      ) ?? null
    );
  }

  async listForApplication(userId: string, applicationId: ObjectId) {
    return this.documents
      .filter(
        (row) => row.userId === userId && row.applicationId.equals(applicationId),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async findLatestForSequence(
    userId: string,
    applicationId: ObjectId,
    sequence: FollowupSequence,
  ) {
    const rows = await this.listForApplication(userId, applicationId);
    return rows.find((row) => row.sequence === sequence) ?? null;
  }

  async findPendingForSequence(
    userId: string,
    applicationId: ObjectId,
    sequence: FollowupSequence,
  ) {
    const rows = await this.listForApplication(userId, applicationId);
    return (
      rows.find(
        (row) => row.sequence === sequence && row.state === "pending",
      ) ?? null
    );
  }

  async claim(userId: string, id: ObjectId, now: Date) {
    const document = await this.findById(userId, id);
    if (!document || document.state !== "pending") return null;
    document.state = "sending";
    document.claimedAt = now;
    document.updatedAt = now;
    return document;
  }

  async finishSent(
    userId: string,
    id: ObjectId,
    input: Parameters<EmailSendAttemptRepository["finishSent"]>[2],
  ) {
    const document = await this.findById(userId, id);
    if (
      !document ||
      (document.state !== "sending" && document.state !== "unknown")
    ) {
      return null;
    }
    document.state = "sent";
    document.gmailMessageId = input.gmailMessageId;
    document.threadId = input.threadId;
    document.rfcMessageId = input.rfcMessageId;
    document.sentAt = input.sentAt;
    document.reconciledAt = input.reconciledAt;
    document.failureCode = null;
    document.failureMessage = null;
    document.updatedAt = input.now;
    return document;
  }

  async finishFailed(
    userId: string,
    id: ObjectId,
    input: Parameters<EmailSendAttemptRepository["finishFailed"]>[2],
  ) {
    const document = await this.findById(userId, id);
    if (
      !document ||
      !["pending", "sending", "unknown"].includes(document.state)
    ) {
      return null;
    }
    document.state = "failed";
    document.failureCode = input.failureCode;
    document.failureMessage = input.failureMessage.slice(0, 1000);
    if (input.reconciledAt !== undefined) {
      document.reconciledAt = input.reconciledAt;
    }
    document.updatedAt = input.now;
    return document;
  }

  async markUnknown(
    userId: string,
    id: ObjectId,
    input: Parameters<EmailSendAttemptRepository["markUnknown"]>[2],
  ) {
    const document = await this.findById(userId, id);
    if (!document || document.state !== "sending") return null;
    document.state = "unknown";
    document.failureCode = input.failureCode;
    document.failureMessage = input.failureMessage.slice(0, 1000);
    document.updatedAt = input.now;
    return document;
  }

  async incrementReconcileChecks(userId: string, id: ObjectId, now: Date) {
    const document = await this.findById(userId, id);
    if (!document) return null;
    document.reconcileChecks += 1;
    document.updatedAt = now;
    return document;
  }

  async supersedePendingForSequence(
    userId: string,
    applicationId: ObjectId,
    sequence: FollowupSequence,
    exceptId: ObjectId | null,
    now: Date,
  ) {
    let count = 0;
    for (const document of this.documents) {
      if (
        document.userId === userId &&
        document.applicationId.equals(applicationId) &&
        document.sequence === sequence &&
        document.state === "pending" &&
        (!exceptId || !document._id.equals(exceptId))
      ) {
        document.state = "failed";
        document.failureCode = "precheck_failed";
        document.failureMessage = "Superseded by a newer approved draft.";
        document.updatedAt = now;
        count += 1;
      }
    }
    return count;
  }
}

export type FollowUpHarness = {
  env: ReturnType<typeof gmailEnv>;
  integrations: FakeIntegrationRepository;
  communications: FakeCommunicationRepository;
  syncStates: FakeEmailSyncStateRepository;
  syncRuns: FakeSyncRunRepository;
  client: FakeGmailClient;
  recruiters: FakeRecruiterRepository;
  applications: FakeApplicationRepository;
  jobs: FakeJobRepository;
  artifacts: FakeArtifactRepository;
  reminders: FakeReminderRepository;
  sendAttempts: FakeEmailSendAttemptRepository;
  aiCalls: Array<{ jobId: string; sequence: number }>;
  deps: Record<string, unknown>;
  integration: ReturnType<typeof connectedIntegration>;
};

function hashContent(content: unknown): string {
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

export function makeFollowUpHarness(
  options: {
    env?: Record<string, unknown>;
    sendScope?: boolean;
    gmailConnected?: boolean;
    lastSyncAt?: Date | null;
    now?: Date;
  } = {},
): FollowUpHarness {
  const now = options.now ?? TEST_NOW;
  const env = gmailEnv({
    SYNC_TOKEN: "test-sync-token-at-least-32-chars-long",
    ...(options.env ?? {}),
  });
  const integrations = new FakeIntegrationRepository();
  const communications = new FakeCommunicationRepository();
  const syncStates = new FakeEmailSyncStateRepository();
  const syncRuns = new FakeSyncRunRepository();
  const client = new FakeGmailClient();
  const recruiters = new FakeRecruiterRepository();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const artifacts = new FakeArtifactRepository();
  const reminders = new FakeReminderRepository();
  const sendAttempts = new FakeEmailSendAttemptRepository();
  const aiCalls: Array<{ jobId: string; sequence: number }> = [];

  const integration = connectedIntegration({
    scopes: options.sendScope
      ? [GMAIL_READONLY_SCOPE, GMAIL_SEND_SCOPE]
      : [GMAIL_READONLY_SCOPE],
    ...(options.gmailConnected === false ? { status: "reauth_required" as const } : {}),
  });
  integrations.seed(integration);

  const state = syncStates.blank(TEST_USER, integration._id, now);
  state.cursorState = "valid";
  state.historyId = "9000";
  state.initialSyncCompleted = true;
  state.lastSuccessAt =
    options.lastSyncAt === undefined ? now : options.lastSyncAt;
  state.lastSyncAt = state.lastSuccessAt;
  syncStates.seed(state);

  const aiGenerateFollowUp = async (
    _userId: string,
    input: { jobId: string; sequence: FollowupSequence },
    _aiDeps?: unknown,
  ): Promise<GenerateArtifactResultDto> => {
    void _aiDeps;
    aiCalls.push({ jobId: input.jobId, sequence: input.sequence });
    const application = [...applications.documents.values()].find(
      (doc) => doc.jobId.toHexString() === input.jobId,
    );
    if (!application) throw new Error("no application for job in stub");
    const content = {
      subject: "Following up on my application",
      body: "Hello,\n\nI wanted to follow up on my application.\n\nBest regards",
    };
    const document = await artifacts.upsertWorking(
      TEST_USER,
      application._id,
      "followup_email",
      {
        content,
        contentHash: hashContent(content),
        savedAt: now,
        basedOnVersion: null,
      },
      now,
    );
    return {
      artifact: toArtifactDto(document),
      cached: false,
      usage: { promptTokens: 10, completionTokens: 5, latencyMs: 3 },
    };
  };

  const deps = {
    env,
    applications,
    jobs,
    recruiters,
    communications,
    artifacts,
    reminders,
    sendAttempts,
    integrations,
    syncStates,
    syncRuns,
    gmailClient: client,
    aiGenerateFollowUp,
    now: () => now,
  };

  return {
    env,
    integrations,
    communications,
    syncStates,
    syncRuns,
    client,
    recruiters,
    applications,
    jobs,
    artifacts,
    reminders,
    sendAttempts,
    aiCalls,
    deps,
    integration,
  };
}

/** Seed a submitted application (+job, optional recruiter) for follow-ups. */
export function seedSubmittedApplication(
  harness: FollowUpHarness,
  options: {
    status?: string;
    submittedAt?: Date | null;
    recruiter?: boolean;
    followupCount?: number;
  } = {},
) {
  const recruiter = options.recruiter === false
    ? null
    : harness.recruiters.seed(TEST_USER, { email: "elena@stripe.com" });
  const job = harness.jobs.seed(TEST_USER, {
    title: "Staff Product Designer",
    company: "Linear",
  });
  const application = harness.applications.seed(TEST_USER, job._id, {
    status: (options.status ?? "applied") as never,
    submittedAt:
      options.submittedAt === undefined
        ? new Date("2026-12-03T06:00:00.000Z") // Thu Dec 3 in Dhaka is Dec 2? Dec 3 06Z = Dec 3 12:00 Dhaka (Thu)
        : options.submittedAt,
    recruiterId: recruiter?._id ?? null,
    followupCount: options.followupCount ?? 0,
  });
  return { recruiter, job, application };
}

