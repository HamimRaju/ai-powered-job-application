import { z } from "zod";

/**
 * Browser-safe recruiter contracts. Shared by both workspaces via
 * `@careerpilot/server/contracts` — no server-only imports here.
 *
 * Field set follows DATABASE_SCHEMA.md §3.4 exactly. Identity/contact fields
 * are always user-entered (W7.1) — the app never generates or enriches them.
 * Verification follows DATA_LIFECYCLE.md W7.2 as narrowed by D-42: only
 * transitions with an actual evidence mechanism exist — explicit user
 * confirmation (PATCH) and `verified_work_email`, which is set ONLY by the
 * confirmed-send evidence path (never by any client request). The former
 * `stale` status was removed: no staleness rule exists to set it truthfully.
 */

/** Storage values (DATABASE_SCHEMA §3.4 / W7.2, narrowed by D-42). */
export const RECRUITER_VERIFICATION_STATUSES = [
  "unverified",
  "user_confirmed",
  "verified_work_email",
] as const;

export type RecruiterVerificationStatus =
  (typeof RECRUITER_VERIFICATION_STATUSES)[number];

export const RECRUITER_VERIFICATION_LABELS: Record<
  RecruiterVerificationStatus,
  string
> = {
  unverified: "Unverified",
  user_confirmed: "User confirmed",
  verified_work_email: "Verified work email",
};

/** §3.4 `createdVia`. Only `manual` exists in this step (W7.1 manual path). */
export const RECRUITER_CREATED_VIAS = ["manual", "gmail_prefill"] as const;

export type RecruiterCreatedVia = (typeof RECRUITER_CREATED_VIAS)[number];

const optionalText = (max: number) =>
  z.string().trim().max(max).nullable().optional();

/**
 * LinkedIn URL: an http(s) absolute URL ≤ 500 chars (§3.4). The protocol
 * restriction keeps `javascript:`-style values out of `href` attributes.
 */
const linkedinUrlSchema = z
  .url()
  .max(500)
  .refine((value) => {
    try {
      const protocol = new URL(value).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }, "Use an http(s) URL")
  .nullable()
  .optional();

/** Fields a user may edit. `userId`, provenance and verification stay server-owned. */
const editableFields = {
  fullName: z.string().trim().min(1).max(120),
  designation: optionalText(160),
  company: z.string().trim().min(1).max(160),
  email: z
    .string()
    .trim()
    .email()
    .max(320)
    .nullable()
    .optional(),
  linkedinUrl: linkedinUrlSchema,
  contactSource: z.string().trim().min(1).max(300),
  notes: optionalText(5000),
};

/**
 * Strict create payload (W7.1 manual path). `acknowledgeDuplicate` is a
 * request-only control for the W7.3 soft-duplicate warning; it is never
 * persisted. `createdVia` is fixed to `manual` — the Gmail prefill path
 * arrives with the integrations step.
 */
export const recruiterCreateInputSchema = z
  .object({
    ...editableFields,
    createdVia: z.literal("manual").default("manual"),
    acknowledgeDuplicate: z.boolean().optional(),
  })
  .strict();

/**
 * Strict PATCH payload. `expectedUpdatedAt` is the optimistic-concurrency
 * token (W1.6 convention): the recruiter is only patched when the stored
 * `updatedAt` matches.
 *
 * `verificationStatus` is accepted only for the transition PATCH can
 * honestly back: `unverified → user_confirmed` (the user explicitly
 * confirming the details). `verified_work_email` is evidence-only — set
 * server-side by `recordConfirmedContact` after a confirmed successful
 * send to the recruiter's exact email — and is rejected here (400). The
 * former `stale` value no longer exists in the contract (D-42).
 */
export const recruiterUpdateInputSchema = z
  .object({
    fullName: editableFields.fullName.optional(),
    designation: editableFields.designation.optional(),
    company: editableFields.company.optional(),
    email: editableFields.email.optional(),
    linkedinUrl: editableFields.linkedinUrl.optional(),
    contactSource: editableFields.contactSource.optional(),
    notes: editableFields.notes.optional(),
    // Evidence-only statuses are not settable via PATCH (D-42).
    verificationStatus: z.enum(["unverified", "user_confirmed"]).optional(),
    verificationReason: z.string().trim().max(200).optional(),
    expectedUpdatedAt: z
      .string()
      .min(1)
      .refine((value) => !Number.isNaN(Date.parse(value)), "Use an ISO date"),
  })
  .strict()
  .refine(
    (value) =>
      value.fullName !== undefined ||
      value.designation !== undefined ||
      value.company !== undefined ||
      value.email !== undefined ||
      value.linkedinUrl !== undefined ||
      value.contactSource !== undefined ||
      value.notes !== undefined ||
      value.verificationStatus !== undefined,
    { message: "No editable fields were supplied" },
  )
  .refine(
    (value) =>
      value.verificationReason === undefined ||
      value.verificationStatus !== undefined,
    {
      message: "verificationReason requires verificationStatus",
      path: ["verificationReason"],
    },
  );

/** Query string contract for GET /api/v1/recruiters — explicit scalars only. */
export const recruiterListQuerySchema = z
  .object({
    /** Free text matched against name, designation, company and email. */
    search: z.string().trim().max(200).optional(),
    /** Exact company (case-insensitive). */
    company: z.string().trim().max(160).optional(),
    verificationStatus: z.enum(RECRUITER_VERIFICATION_STATUSES).optional(),
    sort: z.enum([
      "created_desc",
      "created_asc",
      "name_asc",
      "company_asc",
      "last_contacted_desc",
    ]).default("created_desc"),
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export type RecruiterCreateInput = z.infer<typeof recruiterCreateInputSchema>;
export type RecruiterUpdateInput = z.infer<typeof recruiterUpdateInputSchema>;
export type RecruiterListQuery = z.infer<typeof recruiterListQuerySchema>;

export type RecruiterSort = RecruiterListQuery["sort"];

export type RecruiterVerificationHistoryEntryDto = {
  status: RecruiterVerificationStatus;
  at: string;
  reason: string | null;
};

export type RecruiterSummaryDto = {
  id: string;
  fullName: string;
  designation: string | null;
  company: string;
  email: string | null;
  linkedinUrl: string | null;
  contactSource: string;
  createdVia: RecruiterCreatedVia;
  verificationStatus: RecruiterVerificationStatus;
  verificationStatusLabel: string;
  lastContactedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Linked applications for this recruiter (batch-resolved, no N+1). */
  applicationCount: number;
};

export type RecruiterDetailDto = RecruiterSummaryDto & {
  notes: string | null;
  verificationHistory: RecruiterVerificationHistoryEntryDto[];
};

export type RecruiterListDto = {
  items: RecruiterSummaryDto[];
  nextCursor: string | null;
};
