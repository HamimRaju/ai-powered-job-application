import {
  jobCreateInputSchema,
  jobListQuerySchema,
  jobUpdateInputSchema,
  type JobDto,
  type JobInput,
  type JobListDto,
  type JobUpdateInput,
} from "../../contracts/jobs";
import { decodeCursor, encodeCursor } from "../../cursor";
import { AppError, DuplicateKeyError } from "../../errors";
import { parseObjectId } from "../../object-id";
import { zodValidationError } from "../../validation";
import { createMongoJobRepository } from "./job.repository";
import { toJobDto, toJobSummaryDto, type JobRepository } from "./job.types";

/**
 * URL normalization for the approved per-user partial unique index
 * (DATABASE_SCHEMA §5.2). Implements the documented proposal — lowercase
 * host, drop `www.`, drop tracking params (`ref`, `utm_*`), drop fragment,
 * drop trailing slash. The exact rules are marked PENDING owner sign-off in
 * §5.2; changing them later requires a backfill of `urlNormalized`.
 */
export function normalizeJobUrl(raw: string): string {
  const url = new URL(raw);
  url.protocol = url.protocol.toLowerCase();
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
  const params = url.searchParams;
  for (const key of [...params.keys()]) {
    const lower = key.toLowerCase();
    if (lower === "ref" || lower.startsWith("utm_")) params.delete(key);
  }
  url.search = params.toString();
  url.hash = "";
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  }
  return url.toString();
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

export async function createJob(
  userId: string,
  rawInput: unknown,
  repository: JobRepository = createMongoJobRepository(),
): Promise<JobDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const parsed = jobCreateInputSchema.safeParse(rawInput);
  if (!parsed.success) throw zodValidationError(parsed.error, "job fields");
  const { acknowledgeDuplicate, ...input }: JobInput = parsed.data;

  const urlNormalized = input.url ? normalizeJobUrl(input.url) : null;

  // Hard duplicate: normalized URL already exists for this user (W1.3).
  if (urlNormalized) {
    const existing = await repository.findByNormalizedUrl(userId, urlNormalized);
    if (existing) {
      throw conflict(
        "A job with this URL already exists.",
        existing._id.toHexString(),
        "hard",
      );
    }
  }

  // Soft duplicate: exact normalized (title, company) — only proceeds when
  // the user explicitly confirmed the warning in the entry form (W1.3).
  const softDuplicate = await repository.findSoftDuplicate(
    userId,
    input.title,
    input.company,
  );
  if (softDuplicate && !acknowledgeDuplicate) {
    throw conflict(
      "This looks like a duplicate of an existing job. Confirm to save it anyway.",
      softDuplicate._id.toHexString(),
      "soft",
    );
  }

  try {
    const document = await repository.insert(userId, input, urlNormalized);
    return { ...toJobDto(document), application: null };
  } catch (error) {
    if (error instanceof DuplicateKeyError) {
      // Unique-index backstop for a concurrent create with the same URL.
      const existing = urlNormalized
        ? await repository.findByNormalizedUrl(userId, urlNormalized)
        : undefined;
      throw conflict(
        "A job with this URL already exists.",
        existing?._id.toHexString(),
        "hard",
      );
    }
    throw error;
  }
}

export async function listJobs(
  userId: string,
  rawQuery: unknown,
  repository: JobRepository = createMongoJobRepository(),
): Promise<JobListDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const parsed = jobListQuerySchema.safeParse(rawQuery);
  if (!parsed.success) throw zodValidationError(parsed.error, "job query");

  const cursor = parsed.data.cursor ? decodeCursor(parsed.data.cursor) : null;
  if (parsed.data.cursor && !cursor) {
    throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
  }

  const page = await repository.list(userId, { query: parsed.data, cursor });

  // One batched lookup for the whole page — never one query per row.
  const linked = await repository.findActiveApplicationsByJobIds(
    userId,
    page.items.map((document) => document._id),
  );

  return {
    items: page.items.map((document) => ({
      ...toJobSummaryDto(document),
      application: linked.get(document._id.toHexString()) ?? null,
    })),
    nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
    total: null,
  };
}

export async function getJob(
  userId: string,
  rawId: string,
  repository: JobRepository = createMongoJobRepository(),
): Promise<JobDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const id = parseObjectId(rawId, "job id");
  const document = await repository.findById(userId, id);
  // Identical response for "does not exist" and "belongs to someone else".
  if (!document) throw new AppError("NOT_FOUND", "Job not found.", 404);
  const application = await repository.findActiveApplication(userId, id);
  return { ...toJobDto(document), application };
}

export async function updateJob(
  userId: string,
  rawId: string,
  rawInput: unknown,
  repository: JobRepository = createMongoJobRepository(),
): Promise<JobDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const id = parseObjectId(rawId, "job id");
  const parsed = jobUpdateInputSchema.safeParse(rawInput);
  if (!parsed.success) throw zodValidationError(parsed.error, "job fields");
  const { expectedUpdatedAt, ...patch }: JobUpdateInput = parsed.data;

  let urlNormalized: string | null = null;
  if (patch.url) {
    urlNormalized = normalizeJobUrl(patch.url);
    const existing = await repository.findByNormalizedUrl(userId, urlNormalized);
    if (existing && !existing._id.equals(id)) {
      throw conflict(
        "A job with this URL already exists.",
        existing._id.toHexString(),
        "hard",
      );
    }
  }

  let updated: Awaited<ReturnType<JobRepository["update"]>> = null;
  try {
    updated = await repository.update(
      userId,
      id,
      patch,
      new Date(expectedUpdatedAt),
      urlNormalized,
    );
  } catch (error) {
    if (error instanceof DuplicateKeyError) {
      throw conflict("A job with this URL already exists.", id.toHexString(), "hard");
    }
    throw error;
  }

  if (!updated) {
    const fresh = await repository.findById(userId, id);
    if (!fresh) throw new AppError("NOT_FOUND", "Job not found.", 404);
    // Optimistic concurrency (W1.6): report the fresh copy, never overwrite.
    throw new AppError(
      "CONFLICT",
      "This job was modified in another session. Reload and try again.",
      409,
      { updatedAt: fresh.updatedAt.toISOString() },
    );
  }

  const application = await repository.findActiveApplication(userId, id);
  return { ...toJobDto(updated), application };
}

export type JobDeleteResult = { deletedApplications: number };

export async function deleteJob(
  userId: string,
  rawId: string,
  options: { cascade?: boolean } = {},
  repository: JobRepository = createMongoJobRepository(),
): Promise<JobDeleteResult> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const id = parseObjectId(rawId, "job id");
  const document = await repository.findById(userId, id);
  if (!document) throw new AppError("NOT_FOUND", "Job not found.", 404);

  // W1.7 / §4.11: refuse while applications reference the job unless the
  // user explicitly confirmed "delete job and its applications".
  const applicationCount = await repository.countApplications(userId, id);
  if (applicationCount > 0 && !options.cascade) {
    throw new AppError(
      "CONFLICT",
      `This job has ${applicationCount} application(s). Confirm deletion to remove them too.`,
      409,
      { applicationCount, requiresCascade: true },
    );
  }

  // Parent first, children after (§4.11 cascade order).
  await repository.delete(userId, id);
  const deletedApplications =
    applicationCount > 0 ? await repository.deleteApplications(userId, id) : 0;
  return { deletedApplications };
}
