import { ObjectId } from "mongodb";
import {
  applicationCreateInputSchema,
  applicationListQuerySchema,
  applicationStatusInputSchema,
  applicationUpdateInputSchema,
  APPLICATION_ALLOWED_TRANSITIONS,
  APPLICATION_STATUS_LABELS,
  isTerminalStatus,
  type ApplicationDetailDto,
  type ApplicationHistoryDto,
  type ApplicationListDto,
  type ApplicationRecruiterDto,
  type ApplicationStatus,
} from "../../contracts/applications";
import { RECRUITER_VERIFICATION_LABELS } from "../../contracts/recruiters";
import { decodeCursor, encodeCursor } from "../../cursor";
import { AppError, DuplicateKeyError } from "../../errors";
import { parseObjectId } from "../../object-id";
import { zodValidationError } from "../../validation";
import { createMongoJobRepository } from "../jobs/job.repository";
import type { JobRepository } from "../jobs/job.types";
import { createMongoRecruiterRepository } from "../recruiters/recruiter.repository";
import type {
  RecruiterDocument,
  RecruiterRepository,
} from "../recruiters/recruiter.types";
import { createMongoApplicationRepository } from "./application.repository";
import {
  toApplicationDetailDto,
  toApplicationJobDto,
  toApplicationSummaryDto,
  toStatusHistoryDto,
  type ApplicationDocument,
  type ApplicationRepository,
  type StatusHistoryEntry,
} from "./application.types";

function label(status: ApplicationStatus): string {
  return APPLICATION_STATUS_LABELS[status];
}

function requireUser(userId: string): void {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
}

/** Read-side recruiter reference for the application detail view (§1.9). */
function toApplicationRecruiterDto(
  document: RecruiterDocument,
): ApplicationRecruiterDto {
  return {
    id: document._id.toHexString(),
    fullName: document.fullName,
    designation: document.designation,
    company: document.company,
    verificationStatus: document.verificationStatus,
    verificationStatusLabel:
      RECRUITER_VERIFICATION_LABELS[document.verificationStatus],
  };
}

/** W3: an application always references an existing, user-owned job. */
async function loadOwnedJob(
  userId: string,
  jobId: ObjectId,
  jobs: JobRepository,
): Promise<NonNullable<Awaited<ReturnType<JobRepository["findById"]>>>> {
  const job = await jobs.findById(userId, jobId);
  // Identical 404 for "does not exist" and "belongs to someone else" (§7.2).
  if (!job) throw new AppError("NOT_FOUND", "Job not found.", 404);
  return job;
}

/** Step 19: recruiter links must reference an existing, user-owned recruiter. */
async function loadOwnedRecruiter(
  userId: string,
  recruiterId: ObjectId,
  recruiters: RecruiterRepository,
): Promise<RecruiterDocument> {
  const recruiter = await recruiters.findById(userId, recruiterId);
  if (!recruiter) throw new AppError("NOT_FOUND", "Recruiter not found.", 404);
  return recruiter;
}

/** Resolves the linked recruiter for a detail response, if any (no N+1 in lists). */
async function resolveRecruiter(
  userId: string,
  document: ApplicationDocument,
  recruiters: RecruiterRepository,
): Promise<ApplicationRecruiterDto | null> {
  if (!document.recruiterId) return null;
  const recruiter = await recruiters.findById(userId, document.recruiterId);
  return recruiter ? toApplicationRecruiterDto(recruiter) : null;
}

export async function createApplication(
  userId: string,
  rawInput: unknown,
  repository: ApplicationRepository = createMongoApplicationRepository(),
  jobs: JobRepository = createMongoJobRepository(),
): Promise<ApplicationDetailDto> {
  requireUser(userId);
  const parsed = applicationCreateInputSchema.safeParse(rawInput);
  if (!parsed.success) throw zodValidationError(parsed.error, "application fields");
  const jobId = parseObjectId(parsed.data.jobId, "job id");
  const job = await loadOwnedJob(userId, jobId, jobs);

  const now = new Date();
  const document: ApplicationDocument = {
    _id: new ObjectId(),
    userId,
    jobId,
    // D-09: one active application per job, enforced by the unique partial
    // index; removed again on a terminal transition (§1.10.2).
    activeJobKey: `${userId}:${jobId.toHexString()}`,
    status: "saved",
    statusHistory: [{ from: null, to: "saved", at: now, note: "created" }],
    recruiterId: null,
    submittedDocumentVersions: [],
    submittedAt: null,
    appliedVia: null,
    followupCount: 0,
    followupHistory: [],
    lastCommunicationAt: null,
    lastOutboundAt: null,
    lastInboundAt: null,
    notes: null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await repository.insert(userId, document);
  } catch (error) {
    if (error instanceof DuplicateKeyError) {
      // Double-click / retry: 409 with the existing application id (W3.3).
      const existing = await repository.findActiveByJob(userId, jobId);
      throw new AppError(
        "CONFLICT",
        "This job already has an active application.",
        409,
        existing ? { existingId: existing._id.toHexString() } : undefined,
      );
    }
    throw error;
  }

  return toApplicationDetailDto(document, toApplicationJobDto(job));
}

export async function listApplications(
  userId: string,
  rawQuery: unknown,
  repository: ApplicationRepository = createMongoApplicationRepository(),
  jobs: JobRepository = createMongoJobRepository(),
): Promise<ApplicationListDto> {
  requireUser(userId);
  const parsed = applicationListQuerySchema.safeParse(rawQuery);
  if (!parsed.success) throw zodValidationError(parsed.error, "application query");

  const cursor = parsed.data.cursor ? decodeCursor(parsed.data.cursor) : null;
  if (parsed.data.cursor && !cursor) {
    throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
  }

  // Company / job-title / free-text filters live on `jobs`: resolve them to
  // an id set first (one indexed pass), then page over `applications`.
  let jobIds: ObjectId[] | null = null;
  if (parsed.data.search || parsed.data.company || parsed.data.jobTitle) {
    jobIds = await jobs.findIdsByFilters(userId, {
      search: parsed.data.search,
      company: parsed.data.company,
      jobTitle: parsed.data.jobTitle,
    });
    if (jobIds.length === 0) return { items: [], nextCursor: null };
  }

  const page = await repository.list(userId, {
    query: parsed.data,
    jobIds,
    recruiterId: parsed.data.recruiterId
      ? new ObjectId(parsed.data.recruiterId)
      : null,
    cursor,
  });

  // Batch-join the page's jobs in a single query — never one per row.
  const jobDocuments = await jobs.findByIds(
    userId,
    page.items.map((document) => document.jobId),
  );
  const jobById = new Map(
    jobDocuments.map((document) => [document._id.toHexString(), document]),
  );

  return {
    items: page.items.map((document) => {
      const job = jobById.get(document.jobId.toHexString());
      return toApplicationSummaryDto(document, job ? toApplicationJobDto(job) : null);
    }),
    nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
  };
}

export async function getApplication(
  userId: string,
  rawId: string,
  repository: ApplicationRepository = createMongoApplicationRepository(),
  jobs: JobRepository = createMongoJobRepository(),
  recruiters: RecruiterRepository = createMongoRecruiterRepository(),
): Promise<ApplicationDetailDto> {
  requireUser(userId);
  const id = parseObjectId(rawId, "application id");
  const document = await repository.findById(userId, id);
  if (!document) throw new AppError("NOT_FOUND", "Application not found.", 404);
  const job = await jobs.findById(userId, document.jobId);
  const recruiter = await resolveRecruiter(userId, document, recruiters);
  return toApplicationDetailDto(
    document,
    job ? toApplicationJobDto(job) : null,
    recruiter,
  );
}

export async function getApplicationHistory(
  userId: string,
  rawId: string,
  repository: ApplicationRepository = createMongoApplicationRepository(),
): Promise<ApplicationHistoryDto> {
  requireUser(userId);
  const id = parseObjectId(rawId, "application id");
  const document = await repository.findById(userId, id);
  if (!document) throw new AppError("NOT_FOUND", "Application not found.", 404);
  return {
    applicationId: document._id.toHexString(),
    items: toStatusHistoryDto(document.statusHistory),
  };
}

export async function updateApplication(
  userId: string,
  rawId: string,
  rawInput: unknown,
  repository: ApplicationRepository = createMongoApplicationRepository(),
  jobs: JobRepository = createMongoJobRepository(),
  recruiters: RecruiterRepository = createMongoRecruiterRepository(),
): Promise<ApplicationDetailDto> {
  requireUser(userId);
  const id = parseObjectId(rawId, "application id");
  const parsed = applicationUpdateInputSchema.safeParse(rawInput);
  if (!parsed.success) throw zodValidationError(parsed.error, "application fields");
  const { expectedUpdatedAt, notes, recruiterId } = parsed.data;

  // Step 19: the primary recruiter link is validated against owned records
  // before any write — a foreign or unknown recruiter can never be linked.
  if (recruiterId) {
    await loadOwnedRecruiter(userId, new ObjectId(recruiterId), recruiters);
  }

  const patch: { notes?: string | null; recruiterId?: ObjectId | null } = {};
  if (notes !== undefined) patch.notes = notes;
  if (recruiterId !== undefined) {
    patch.recruiterId = recruiterId ? new ObjectId(recruiterId) : null;
  }

  const updated = await repository.update(
    userId,
    id,
    patch,
    new Date(expectedUpdatedAt),
  );
  if (!updated) {
    const fresh = await repository.findById(userId, id);
    if (!fresh) throw new AppError("NOT_FOUND", "Application not found.", 404);
    // Optimistic concurrency (W1.6 convention): never silently overwrite.
    throw new AppError(
      "CONFLICT",
      "This application was modified in another session. Reload and try again.",
      409,
      { updatedAt: fresh.updatedAt.toISOString() },
    );
  }
  const job = await jobs.findById(userId, updated.jobId);
  const recruiter = await resolveRecruiter(userId, updated, recruiters);
  return toApplicationDetailDto(
    updated,
    job ? toApplicationJobDto(job) : null,
    recruiter,
  );
}

export async function changeApplicationStatus(
  userId: string,
  rawId: string,
  rawInput: unknown,
  repository: ApplicationRepository = createMongoApplicationRepository(),
  jobs: JobRepository = createMongoJobRepository(),
  recruiters: RecruiterRepository = createMongoRecruiterRepository(),
): Promise<ApplicationDetailDto> {
  requireUser(userId);
  const id = parseObjectId(rawId, "application id");
  const parsed = applicationStatusInputSchema.safeParse(rawInput);
  if (!parsed.success) throw zodValidationError(parsed.error, "status fields");

  const document = await repository.findById(userId, id);
  if (!document) throw new AppError("NOT_FOUND", "Application not found.", 404);

  const from = document.status;
  const to = parsed.data.status;
  if (from === to) {
    throw new AppError(
      "VALIDATION_ERROR",
      `Application is already "${label(to)}".`,
      400,
    );
  }
  const allowed = APPLICATION_ALLOWED_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    const allowedLabels = allowed.length
      ? allowed.map(label).join(", ")
      : "none — this is a terminal status";
    throw new AppError(
      "VALIDATION_ERROR",
      `Cannot change status from "${label(from)}" to "${label(to)}". Allowed: ${allowedLabels}.`,
      400,
    );
  }

  const now = new Date();
  const entry: StatusHistoryEntry = { from, to, at: now };
  if (parsed.data.note) entry.note = parsed.data.note;

  const updated = await repository.changeStatus({
    userId,
    id,
    from,
    to,
    entry,
    activeJobKey: isTerminalStatus(to) ? null : `${userId}:${document.jobId.toHexString()}`,
    // W5.1: the first transition to Applied records the submission instant.
    // No document, communication or AI record is fabricated here.
    submittedAt: to === "applied" && !document.submittedAt ? now : null,
    now,
  });
  if (!updated) {
    // Compare-and-swap missed: another change landed between read and write.
    throw new AppError(
      "CONFLICT",
      "The application status changed in another session. Reload and try again.",
      409,
    );
  }

  const job = await jobs.findById(userId, updated.jobId);
  const recruiter = await resolveRecruiter(userId, updated, recruiters);
  return toApplicationDetailDto(
    updated,
    job ? toApplicationJobDto(job) : null,
    recruiter,
  );
}

export type ApplicationDeleteResult = { deleted: true };

export async function deleteApplication(
  userId: string,
  rawId: string,
  options: { confirmed?: boolean } = {},
  repository: ApplicationRepository = createMongoApplicationRepository(),
): Promise<ApplicationDeleteResult> {
  requireUser(userId);
  const id = parseObjectId(rawId, "application id");
  const document = await repository.findById(userId, id);
  if (!document) throw new AppError("NOT_FOUND", "Application not found.", 404);

  // §4.11: deletion of an application that holds submitted snapshots needs an
  // explicit confirmation (D-12). Snapshots cannot exist yet in this step,
  // but the precondition is enforced for when they do.
  if (document.submittedDocumentVersions.length > 0 && !options.confirmed) {
    throw new AppError(
      "CONFLICT",
      "This application holds submitted document snapshots. Confirm deletion to remove them too.",
      409,
      { requiresConfirmation: true },
    );
  }

  const deleted = await repository.delete(userId, id);
  if (!deleted) throw new AppError("NOT_FOUND", "Application not found.", 404);
  return { deleted: true };
}
