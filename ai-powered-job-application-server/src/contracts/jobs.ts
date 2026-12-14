import { z } from "zod";
import type { ApplicationStatus } from "./applications";

/**
 * Browser-safe job contracts. Shared by both workspaces via
 * `@careerpilot/server/contracts` — no server-only imports here.
 *
 * Field set follows DATABASE_SCHEMA.md §3.2 exactly; fields that belong to
 * later steps (AI analysis, recruiter links, required skills, company website)
 * are deliberately absent.
 */

export const JOB_EMPLOYMENT_TYPES = [
  "full_time",
  "part_time",
  "contract",
  "internship",
  "temporary",
  "other",
] as const;

export const JOB_WORK_MODES = ["remote", "hybrid", "onsite"] as const;

/** Release 1 accepts manual entry only (D-08); kept as an enum for forward compatibility. */
export const JOB_SOURCES = ["manual"] as const;

export const JOB_SORT_OPTIONS = [
  "created_desc",
  "created_asc",
  "deadline_asc",
  "company_asc",
] as const;

export type JobEmploymentType = (typeof JOB_EMPLOYMENT_TYPES)[number];
export type JobWorkMode = (typeof JOB_WORK_MODES)[number];
export type JobSource = (typeof JOB_SOURCES)[number];
export type JobSort = (typeof JOB_SORT_OPTIONS)[number];

const dayString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Use a valid calendar date");

const optionalText = (max: number) =>
  z.string().trim().max(max).nullable().optional();

/** Fields a user may edit. `userId`, timestamps, `analysis` and `source` are excluded. */
const editableFields = {
  title: z.string().trim().min(1).max(200),
  company: z.string().trim().min(1).max(160),
  location: optionalText(200),
  employmentType: z.enum(JOB_EMPLOYMENT_TYPES),
  workMode: z.enum(JOB_WORK_MODES),
  salaryRange: optionalText(200),
  url: z.url().max(2000).nullable().optional(),
  deadline: dayString.nullable().optional(),
  description: z.string().trim().min(10).max(100_000),
};

/**
 * Strict create payload. `acknowledgeDuplicate` is a request-only control for
 * W1.3 soft duplicates; it is never persisted on the job document.
 */
export const jobCreateInputSchema = z
  .object({
    ...editableFields,
    source: z.literal("manual").default("manual"),
    acknowledgeDuplicate: z.boolean().optional(),
  })
  .strict();

/**
 * Strict PATCH payload. `expectedUpdatedAt` is the optimistic-concurrency
 * token (W1.6): the job is only patched if its stored `updatedAt` matches.
 */
export const jobUpdateInputSchema = z
  .object({
    title: editableFields.title.optional(),
    company: editableFields.company.optional(),
    location: editableFields.location.optional(),
    employmentType: editableFields.employmentType.optional(),
    workMode: editableFields.workMode.optional(),
    salaryRange: editableFields.salaryRange.optional(),
    url: editableFields.url.optional(),
    deadline: editableFields.deadline.optional(),
    description: editableFields.description.optional(),
    expectedUpdatedAt: z
      .string()
      .min(1)
      .refine((value) => !Number.isNaN(Date.parse(value)), "Use an ISO date"),
  })
  .strict()
  .refine(
    (value) =>
      value.title !== undefined ||
      value.company !== undefined ||
      value.location !== undefined ||
      value.employmentType !== undefined ||
      value.workMode !== undefined ||
      value.salaryRange !== undefined ||
      value.url !== undefined ||
      value.deadline !== undefined ||
      value.description !== undefined,
    { message: "No editable fields were supplied" },
  );

/** Query string contract for GET /api/v1/jobs — all filters are explicit scalars. */
export const jobListQuerySchema = z
  .object({
    search: z.string().trim().max(200).optional(),
    company: z.string().trim().max(160).optional(),
    location: z.string().trim().max(200).optional(),
    employmentType: z.enum(JOB_EMPLOYMENT_TYPES).optional(),
    workMode: z.enum(JOB_WORK_MODES).optional(),
    source: z.enum(JOB_SOURCES).optional(),
    createdFrom: dayString.optional(),
    createdTo: dayString.optional(),
    sort: z.enum(JOB_SORT_OPTIONS).default("created_desc"),
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
  .refine(
    (value) =>
      !value.createdFrom || !value.createdTo || value.createdFrom <= value.createdTo,
    { message: "createdFrom must not be later than createdTo", path: ["createdFrom"] },
  );

export type JobInput = z.infer<typeof jobCreateInputSchema>;
export type JobUpdateInput = z.infer<typeof jobUpdateInputSchema>;
export type JobListQuery = z.infer<typeof jobListQuerySchema>;

/** Derived URL used by the approved per-user partial unique index (§5.2). */
export type PossibleDuplicate = {
  id: string;
  title: string;
  company: string;
};

export type JobSummaryDto = {
  id: string;
  title: string;
  company: string;
  location: string | null;
  employmentType: JobEmploymentType;
  workMode: JobWorkMode;
  salaryRange: string | null;
  url: string | null;
  deadline: string | null;
  source: JobSource;
  createdAt: string;
  updatedAt: string;
  /**
   * Active application for this job, if any (D-09: one active application per
   * job). Terminal applications are not shown — re-application is permitted
   * after Rejected/Withdrawn. Batch-resolved for lists (no N+1).
   */
  application: { id: string; status: ApplicationStatus } | null;
};

export type JobDto = JobSummaryDto & {
  description: string;
};

export type JobListDto = {
  items: JobSummaryDto[];
  nextCursor: string | null;
  total: number | null;
};
