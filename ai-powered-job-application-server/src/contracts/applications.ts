import { z } from "zod";
import type { JobEmploymentType, JobWorkMode } from "./jobs";
import type { RecruiterVerificationStatus } from "./recruiters";

/**
 * Browser-safe application contracts. Shared by both workspaces via
 * `@careerpilot/server/contracts` — no server-only imports here.
 *
 * Field set follows DATABASE_SCHEMA.md §3.3 exactly; fields that belong to
 * later steps (recruiter links, document snapshots, follow-ups, AI analysis
 * references) are deliberately absent from write contracts. The lifecycle
 * follows DATA_LIFECYCLE.md Diagram 1 and the status enum of
 * DATABASE_SCHEMA.md §1.3 (lowercase snake_case storage values).
 */

/** Storage values (DATABASE_SCHEMA §1.3). */
export const APPLICATION_STATUSES = [
  "saved",
  "preparing",
  "ready_for_review",
  "applied",
  "assessment",
  "interview",
  "offer",
  "rejected",
  "withdrawn",
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** Terminal statuses (DATABASE_SCHEMA §1.3): no outgoing transitions. */
export const APPLICATION_TERMINAL_STATUSES = [
  "rejected",
  "withdrawn",
] as const;

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  saved: "Saved",
  preparing: "Preparing",
  ready_for_review: "Ready for Review",
  applied: "Applied",
  assessment: "Assessment",
  interview: "Interview",
  offer: "Offer",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

/**
 * Approved lifecycle transitions — DATA_LIFECYCLE.md Diagram 1, verbatim.
 * Anything not listed (including terminal→X and same-status) is rejected
 * server-side with 400 VALIDATION_ERROR.
 */
export const APPLICATION_ALLOWED_TRANSITIONS: Record<
  ApplicationStatus,
  readonly ApplicationStatus[]
> = {
  saved: ["preparing", "withdrawn"],
  preparing: ["ready_for_review", "withdrawn"],
  ready_for_review: ["applied", "withdrawn"],
  applied: ["assessment", "interview", "rejected", "withdrawn"],
  assessment: ["interview", "rejected"],
  interview: ["offer", "rejected"],
  offer: ["withdrawn"],
  rejected: [],
  withdrawn: [],
};

export function isTerminalStatus(status: ApplicationStatus): boolean {
  return (APPLICATION_TERMINAL_STATUSES as readonly string[]).includes(status);
}

/** 24-hex ObjectId string — validated before any query (DATABASE_SCHEMA §7.2). */
export const objectIdString = z
  .string()
  .regex(/^[0-9a-fA-F]{24}$/, "Use a 24-character object id");

const dayString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Use a valid calendar date");

/** Strict create payload: an application is always created for one job (W3.1). */
export const applicationCreateInputSchema = z
  .object({
    jobId: objectIdString,
  })
  .strict();

/**
 * Strict PATCH payload. `notes` and the optional primary recruiter link are
 * user-editable; submission metadata and follow-up fields belong to later
 * steps. `expectedUpdatedAt` is the optimistic-concurrency token (W1.6
 * convention). `recruiterId` changes/removes the application's primary
 * recruiter (Step 19); the target recruiter must exist and belong to the
 * session user — validated server-side.
 */
export const applicationUpdateInputSchema = z
  .object({
    notes: z.string().max(5000).nullable().optional(),
    recruiterId: objectIdString.nullable().optional(),
    expectedUpdatedAt: z
      .string()
      .min(1)
      .refine((value) => !Number.isNaN(Date.parse(value)), "Use an ISO date"),
  })
  .strict()
  .refine(
    (value) => value.notes !== undefined || value.recruiterId !== undefined,
    {
      message: "No editable fields were supplied",
    },
  );

/**
 * Status-change payload. The transition itself is validated against
 * APPLICATION_ALLOWED_TRANSITIONS; the server compares against the status it
 * read (compare-and-swap) so a concurrent change yields 409, never a
 * silently skipped history entry.
 */
export const applicationStatusInputSchema = z
  .object({
    status: z.enum(APPLICATION_STATUSES),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

/** Sort options limited to fields that exist on `applications` (§3.3). */
export const APPLICATION_SORT_OPTIONS = [
  "updated_desc",
  "created_desc",
  "last_comm_desc",
  "status_asc",
] as const;

export type ApplicationSort = (typeof APPLICATION_SORT_OPTIONS)[number];

/** Query string contract for GET /api/v1/applications — explicit scalars only. */
export const applicationListQuerySchema = z
  .object({
    /** Free text matched against job title, company and location (resolved via `jobs`). */
    search: z.string().trim().max(200).optional(),
    status: z.enum(APPLICATION_STATUSES).optional(),
    /** Exact job company (case-insensitive), resolved via `jobs`. */
    company: z.string().trim().max(160).optional(),
    /** Job title contains-match, resolved via `jobs`. */
    jobTitle: z.string().trim().max(200).optional(),
    /** Application date filter — `createdAt` (record creation), UTC day bounds. */
    createdFrom: dayString.optional(),
    createdTo: dayString.optional(),
    /** Only applications whose primary recruiter matches (Step 19). */
    recruiterId: objectIdString.optional(),
    sort: z.enum(APPLICATION_SORT_OPTIONS).default("updated_desc"),
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
  .refine(
    (value) =>
      !value.createdFrom || !value.createdTo || value.createdFrom <= value.createdTo,
    { message: "createdFrom must not be later than createdTo", path: ["createdFrom"] },
  );

export type ApplicationCreateInput = z.infer<typeof applicationCreateInputSchema>;
export type ApplicationUpdateInput = z.infer<typeof applicationUpdateInputSchema>;
export type ApplicationStatusInput = z.infer<typeof applicationStatusInputSchema>;
export type ApplicationListQuery = z.infer<typeof applicationListQuerySchema>;

/** Denormalized job display reference — read-side join, never stored (§1.9). */
export type ApplicationJobDto = {
  id: string;
  title: string;
  company: string;
  location: string | null;
  employmentType: JobEmploymentType;
  workMode: JobWorkMode;
  deadline: string | null;
};

/** Denormalized recruiter display reference — read-side join, never stored (§1.9). */
export type ApplicationRecruiterDto = {
  id: string;
  fullName: string;
  designation: string | null;
  company: string;
  verificationStatus: RecruiterVerificationStatus;
  verificationStatusLabel: string;
};

export type StatusHistoryEntryDto = {
  from: ApplicationStatus | null;
  to: ApplicationStatus;
  at: string;
  note: string | null;
};

/** Immutable snapshot reference (D-12) — empty until documents land. */
export type SubmittedDocumentVersionDto = {
  documentId: string;
  format: "pdf" | "docx";
  sha256: string;
  submittedAt: string;
};

export type ApplicationSummaryDto = {
  id: string;
  jobId: string;
  status: ApplicationStatus;
  statusLabel: string;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  lastCommunicationAt: string | null;
  job: ApplicationJobDto | null;
};

export type ApplicationDetailDto = ApplicationSummaryDto & {
  recruiterId: string | null;
  /** Primary recruiter resolved by id for this view (§1.9) — null until linked. */
  recruiter: ApplicationRecruiterDto | null;
  notes: string | null;
  appliedVia: string | null;
  followupCount: number;
  submittedDocumentVersions: SubmittedDocumentVersionDto[];
  statusHistory: StatusHistoryEntryDto[];
};

export type ApplicationListDto = {
  items: ApplicationSummaryDto[];
  nextCursor: string | null;
};

export type ApplicationHistoryDto = {
  applicationId: string;
  items: StatusHistoryEntryDto[];
};
