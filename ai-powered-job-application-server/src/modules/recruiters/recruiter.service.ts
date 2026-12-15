import { ObjectId } from "mongodb";
import {
  recruiterCreateInputSchema,
  recruiterListQuerySchema,
  recruiterUpdateInputSchema,
  RECRUITER_VERIFICATION_LABELS,
  type RecruiterCreateInput,
  type RecruiterDetailDto,
  type RecruiterListDto,
  type RecruiterUpdateInput,
} from "../../contracts/recruiters";
import { decodeCursor, encodeCursor } from "../../cursor";
import type { ApplicationListDto } from "../../contracts/applications";
import { AppError, DuplicateKeyError } from "../../errors";
import { parseObjectId } from "../../object-id";
import { zodValidationError } from "../../validation";
import { createMongoApplicationRepository } from "../applications/application.repository";
import { listApplications } from "../applications/application.service";
import type { ApplicationRepository } from "../applications/application.types";
import { createMongoJobRepository } from "../jobs/job.repository";
import type { JobRepository } from "../jobs/job.types";
import { createMongoRecruiterRepository } from "./recruiter.repository";
import {
  toRecruiterDetailDto,
  toRecruiterSummaryDto,
  type RecruiterDocument,
  type RecruiterPatch,
  type RecruiterRepository,
  type VerificationHistoryEntry,
} from "./recruiter.types";

function requireUser(userId: string): void {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
}

function conflict(
  message: string,
  existingId: string | undefined,
  kind: "hard" | "soft",
): AppError {
  return new AppError(
    "CONFLICT",
    message,
    409,
    existingId ? { existingId, kind } : { kind },
  );
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function createRecruiter(
  userId: string,
  rawInput: unknown,
  repository: RecruiterRepository = createMongoRecruiterRepository(),
): Promise<RecruiterDetailDto> {
  requireUser(userId);
  const parsed = recruiterCreateInputSchema.safeParse(rawInput);
  if (!parsed.success) throw zodValidationError(parsed.error, "recruiter fields");
  const { acknowledgeDuplicate, ...input }: RecruiterCreateInput = parsed.data;

  const emailNormalized = input.email ? normalizeEmail(input.email) : null;

  // Hard duplicate (W7.3): normalized email unique per user (§5.4).
  if (emailNormalized) {
    const existing = await repository.findByNormalizedEmail(userId, emailNormalized);
    if (existing) {
      throw conflict(
        "A recruiter with this email already exists.",
        existing._id.toHexString(),
        "hard",
      );
    }
  }

  // Soft duplicate (W7.3): identical normalized (name, company) — only
  // proceeds when the user explicitly confirmed the warning (W7.3).
  const softDuplicate = await repository.findSoftDuplicate(
    userId,
    input.fullName,
    input.company,
  );
  if (softDuplicate && !acknowledgeDuplicate) {
    throw conflict(
      "This looks like a duplicate of an existing recruiter. Confirm to save it anyway.",
      softDuplicate._id.toHexString(),
      "soft",
    );
  }

  const now = new Date();
  const document: RecruiterDocument = {
    _id: new ObjectId(),
    userId,
    fullName: input.fullName,
    designation: input.designation ?? null,
    company: input.company,
    email: input.email ?? null,
    ...(emailNormalized ? { emailNormalized } : {}),
    linkedinUrl: input.linkedinUrl ?? null,
    contactSource: input.contactSource,
    createdVia: "manual",
    sourceMessageId: null,
    // W7.2: manual entry starts unverified — entering data is not verification.
    verificationStatus: "unverified",
    // §3.4 default; status changes append history rows from here on (§4.11).
    verificationHistory: [],
    lastContactedAt: null,
    notes: input.notes ?? null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await repository.insert(userId, document);
  } catch (error) {
    if (error instanceof DuplicateKeyError) {
      // Unique-index backstop for a concurrent create with the same email.
      const existing = emailNormalized
        ? await repository.findByNormalizedEmail(userId, emailNormalized)
        : undefined;
      throw conflict(
        "A recruiter with this email already exists.",
        existing?._id.toHexString(),
        "hard",
      );
    }
    throw error;
  }

  return toRecruiterDetailDto(document, 0);
}

export async function listRecruiters(
  userId: string,
  rawQuery: unknown,
  repository: RecruiterRepository = createMongoRecruiterRepository(),
  applications: ApplicationRepository = createMongoApplicationRepository(),
): Promise<RecruiterListDto> {
  requireUser(userId);
  const parsed = recruiterListQuerySchema.safeParse(rawQuery);
  if (!parsed.success) throw zodValidationError(parsed.error, "recruiter query");

  const cursor = parsed.data.cursor ? decodeCursor(parsed.data.cursor) : null;
  if (parsed.data.cursor && !cursor) {
    throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
  }

  const page = await repository.list(userId, { query: parsed.data, cursor });

  // One batched lookup for the whole page — never one query per row.
  const counts = await applications.countByRecruiterIds(
    userId,
    page.items.map((document) => document._id),
  );

  return {
    items: page.items.map((document) =>
      toRecruiterSummaryDto(
        document,
        counts.get(document._id.toHexString()) ?? 0,
      ),
    ),
    nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
  };
}

export async function getRecruiter(
  userId: string,
  rawId: string,
  repository: RecruiterRepository = createMongoRecruiterRepository(),
  applications: ApplicationRepository = createMongoApplicationRepository(),
): Promise<RecruiterDetailDto> {
  requireUser(userId);
  const id = parseObjectId(rawId, "recruiter id");
  const document = await repository.findById(userId, id);
  // Identical response for "does not exist" and "belongs to someone else".
  if (!document) throw new AppError("NOT_FOUND", "Recruiter not found.", 404);
  const counts = await applications.countByRecruiterIds(userId, [id]);
  return toRecruiterDetailDto(document, counts.get(id.toHexString()) ?? 0);
}

/**
 * W7.2 verification rules enforced here (D-42): the only PATCH-settable
 * transition is `unverified → user_confirmed` — an explicit user
 * confirmation. `verified_work_email` is evidence-only (set by
 * `recordRecruiterConfirmedContact` after a confirmed successful send)
 * and reaching this validator via PATCH is rejected with 400. The former
 * `stale` status was removed from the contract entirely.
 */
function validateVerificationTransition(
  current: string,
  requested: string,
): "noop" | "ok" {
  if (requested === current) return "noop";
  if (current === "unverified" && requested === "user_confirmed") return "ok";
  if (requested === "verified_work_email") {
    throw new AppError(
      "VALIDATION_ERROR",
      'Only an actual successful communication can set "Verified work email", and that is recorded automatically — it cannot be set manually.',
      400,
    );
  }
  throw new AppError(
    "VALIDATION_ERROR",
    `Verification cannot move from "${RECRUITER_VERIFICATION_LABELS[current as keyof typeof RECRUITER_VERIFICATION_LABELS]}" to "${RECRUITER_VERIFICATION_LABELS[requested as keyof typeof RECRUITER_VERIFICATION_LABELS]}". Only "unverified → user confirmed" is allowed.`,
    400,
  );
}

export async function updateRecruiter(
  userId: string,
  rawId: string,
  rawInput: unknown,
  repository: RecruiterRepository = createMongoRecruiterRepository(),
  applications: ApplicationRepository = createMongoApplicationRepository(),
): Promise<RecruiterDetailDto> {
  requireUser(userId);
  const id = parseObjectId(rawId, "recruiter id");
  const parsed = recruiterUpdateInputSchema.safeParse(rawInput);
  if (!parsed.success) throw zodValidationError(parsed.error, "recruiter fields");
  const { expectedUpdatedAt, verificationReason, ...fields }: RecruiterUpdateInput =
    parsed.data;

  const document = await repository.findById(userId, id);
  if (!document) throw new AppError("NOT_FOUND", "Recruiter not found.", 404);

  // Strip undefined keys so the CAS $set only touches supplied fields.
  const patch: RecruiterPatch = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      (patch as Record<string, unknown>)[key] = value;
    }
  }

  if (patch.email) {
    // Hard duplicate on update (W7.3): another recruiter owns this email.
    const emailNormalized = normalizeEmail(patch.email);
    const existing = await repository.findByNormalizedEmail(userId, emailNormalized);
    if (existing && !existing._id.equals(id)) {
      throw conflict(
        "A recruiter with this email already exists.",
        existing._id.toHexString(),
        "hard",
      );
    }
  }

  let historyEntry: VerificationHistoryEntry | undefined;
  if (patch.verificationStatus !== undefined) {
    const outcome = validateVerificationTransition(
      document.verificationStatus,
      patch.verificationStatus,
    );
    if (outcome === "noop") {
      delete patch.verificationStatus; // same status: no write, no history row
    } else {
      historyEntry = {
        status: patch.verificationStatus,
        at: new Date(),
        ...(verificationReason ? { reason: verificationReason } : {}),
      };
    }
  }

  const updated = await repository.update(
    userId,
    id,
    patch,
    new Date(expectedUpdatedAt),
    historyEntry,
  );
  if (!updated) {
    const fresh = await repository.findById(userId, id);
    if (!fresh) throw new AppError("NOT_FOUND", "Recruiter not found.", 404);
    // Optimistic concurrency (W1.6): report the fresh copy, never overwrite.
    throw new AppError(
      "CONFLICT",
      "This recruiter was modified in another session. Reload and try again.",
      409,
      { updatedAt: fresh.updatedAt.toISOString() },
    );
  }

  const counts = await applications.countByRecruiterIds(userId, [id]);
  return toRecruiterDetailDto(updated, counts.get(id.toHexString()) ?? 0);
}

/**
 * D-42 evidence path: record a CONFIRMED successful communication with
 * this recruiter. Advances `lastContactedAt` and sets
 * `verified_work_email` ONLY when the confirmed recipient exactly matches
 * the recruiter's recorded email. Never called for drafts, approvals, or
 * page opens. Returns the updated detail DTO, or `null` when the recruiter
 * is missing/foreign (callers treat this as best-effort evidence).
 */
export async function recordRecruiterConfirmedContact(
  userId: string,
  rawId: string,
  at: Date,
  recipientEmailNormalized: string,
  repository: RecruiterRepository = createMongoRecruiterRepository(),
): Promise<RecruiterDetailDto | null> {
  requireUser(userId);
  const id = parseObjectId(rawId, "recruiter id");
  if (Number.isNaN(at.getTime()) || !recipientEmailNormalized.trim()) {
    return null;
  }
  const updated = await repository.recordConfirmedContact(
    userId,
    id,
    at,
    recipientEmailNormalized,
  );
  if (!updated) return null;
  return toRecruiterDetailDto(updated, 0);
}

export type RecruiterDeleteResult = { deleted: true };

/**
 * §4.11 / W7.4: deletion is blocked while applications reference the
 * recruiter — the approved rule requires unlinking first. No application,
 * job, document or communication record is ever touched here.
 */
export async function deleteRecruiter(
  userId: string,
  rawId: string,
  repository: RecruiterRepository = createMongoRecruiterRepository(),
  applications: ApplicationRepository = createMongoApplicationRepository(),
): Promise<RecruiterDeleteResult> {
  requireUser(userId);
  const id = parseObjectId(rawId, "recruiter id");
  const document = await repository.findById(userId, id);
  if (!document) throw new AppError("NOT_FOUND", "Recruiter not found.", 404);

  const counts = await applications.countByRecruiterIds(userId, [id]);
  const applicationCount = counts.get(id.toHexString()) ?? 0;
  if (applicationCount > 0) {
    throw new AppError(
      "CONFLICT",
      `This recruiter is linked to ${applicationCount} application(s). Remove the recruiter from each application first, then delete.`,
      409,
      { applicationCount, requiresUnlink: true },
    );
  }

  await repository.delete(userId, id);
  return { deleted: true };
}

/**
 * GET /api/v1/recruiters/:recruiterId/applications — verifies recruiter
 * ownership first (404 for missing/foreign), then reuses the application
 * list pipeline with the `recruiterId` filter (server-side, cursor-paged,
 * batched job join — no duplicated listing logic).
 */
export async function listRecruiterApplications(
  userId: string,
  rawId: string,
  rawQuery: unknown,
  repository: RecruiterRepository = createMongoRecruiterRepository(),
  applications: ApplicationRepository = createMongoApplicationRepository(),
  jobs: JobRepository = createMongoJobRepository(),
): Promise<ApplicationListDto> {
  requireUser(userId);
  const id = parseObjectId(rawId, "recruiter id");
  const document = await repository.findById(userId, id);
  if (!document) throw new AppError("NOT_FOUND", "Recruiter not found.", 404);

  const query: Record<string, unknown> =
    typeof rawQuery === "object" && rawQuery !== null
      ? { ...(rawQuery as Record<string, unknown>) }
      : {};
  query.recruiterId = id.toHexString();
  return listApplications(userId, query, applications, jobs);
}
