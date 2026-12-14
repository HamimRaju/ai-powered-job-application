import { z } from "zod";
import type { AiArtifactDto } from "./ai";
import type { CommunicationDto } from "./communications";

/**
 * Browser-safe follow-up, reminder, and email-delivery contracts (Step 24).
 *
 * Core invariant (D-11): nothing here can send mail by itself. A draft must
 * be explicitly approved for an exact artifact version, and sending is a
 * separate explicit action against that approval. Gmail acceptance is
 * reported as `sent` (accepted by Gmail) — never as inbox delivery proof.
 */

export const FOLLOWUP_SEQUENCES = [1, 2] as const;
export type FollowupSequence = (typeof FOLLOWUP_SEQUENCES)[number];

/** `reminders.state` (DATABASE_SCHEMA §3.13). */
export const REMINDER_STATES = [
  "active",
  "due",
  "generating",
  "draft_ready",
  "sent",
  "suppressed",
  "cancelled",
] as const;
export type ReminderState = (typeof REMINDER_STATES)[number];

/** Persisted `reminders.suppressionReason` (§3.13 enum). */
export const REMINDER_SUPPRESSION_REASONS = [
  "recruiter_replied",
  "rejected",
  "interview_scheduled",
  "stale_sync",
] as const;
export type ReminderSuppressionReason =
  (typeof REMINDER_SUPPRESSION_REASONS)[number];

/** Wider evaluation-only reason codes (not all are persisted). */
export const FOLLOWUP_BLOCK_REASONS = [
  "not_due",
  "not_submitted",
  "recruiter_replied",
  "rejected",
  "interview_scheduled",
  "withdrawn",
  "closed",
  "stale_sync",
  "ambiguous_communication",
  "unknown_send_attempt",
  "already_sent",
  "max_followups",
  "no_recruiter",
] as const;
export type FollowupBlockReason = (typeof FOLLOWUP_BLOCK_REASONS)[number];

export type ReminderDto = {
  id: string;
  applicationId: string;
  followupSequence: FollowupSequence;
  dueDate: string;
  state: ReminderState;
  suppressionReason: ReminderSuppressionReason | null;
  artifactId: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type FollowupEligibilityDto = {
  eligible: boolean;
  sequence: FollowupSequence;
  anchorDate: string | null;
  dueDate: string | null;
  state: ReminderState;
  suppressionReason: ReminderSuppressionReason | null;
  /** Machine-readable block/notice codes explaining the outcome. */
  reasons: FollowupBlockReason[];
  /** True when Gmail is connected and synced within the freshness window. */
  gmailVerified: boolean;
  gmailStale: boolean;
  lastRecruiterReplyAt: string | null;
  manualReviewRequired: boolean;
  /** True when an `unknown` send attempt needs reconciliation first. */
  manualInterventionRequired: boolean;
};

export const EMAIL_SEND_ATTEMPT_STATES = [
  "pending",
  "sending",
  "sent",
  "failed",
  "unknown",
] as const;
export type EmailSendAttemptState =
  (typeof EMAIL_SEND_ATTEMPT_STATES)[number];

export const EMAIL_SEND_FAILURE_CODES = [
  "precheck_failed",
  "gmail_error",
  "not_found",
  "timeout",
  "unknown_error",
] as const;
export type EmailSendFailureCode =
  (typeof EMAIL_SEND_FAILURE_CODES)[number];

export type EmailSendAttemptDto = {
  id: string;
  applicationId: string;
  artifactId: string;
  /** Approved artifact version number (exact version being sent). */
  version: number;
  sequence: FollowupSequence;
  recipient: string;
  subject: string;
  bodyHash: string;
  state: EmailSendAttemptState;
  failureCode: EmailSendFailureCode | null;
  failureMessage: string | null;
  gmailMessageId: string | null;
  threadId: string | null;
  approvedAt: string;
  sentAt: string | null;
  reconciledAt: string | null;
  reconcileChecks: number;
  createdAt: string;
  updatedAt: string;
  /** True while state is `unknown` (delivery cannot be determined yet). */
  manualInterventionRequired: boolean;
};

export type FollowupApplicationRefDto = {
  id: string;
  status: string;
  jobId: string;
  jobTitle: string | null;
  company: string | null;
  followupCount: number;
  submittedAt: string | null;
};

export type FollowupRecruiterRefDto = {
  id: string;
  fullName: string;
  company: string;
  email: string | null;
};

export type FollowupDraftSummaryDto = {
  subject: string;
  body: string;
} | null;

export type FollowupViewDto = {
  reminder: ReminderDto;
  eligibility: FollowupEligibilityDto;
  application: FollowupApplicationRefDto;
  recruiter: FollowupRecruiterRefDto | null;
  /** Recipient derived from the linked recruiter (never invented). */
  recipientEmail: string | null;
  draft: FollowupDraftSummaryDto;
  /** Full followup_email artifact (working copy + versions), when present. */
  artifact: AiArtifactDto | null;
  /** Approved version number bound to the latest pending/sent attempt. */
  approvedVersion: number | null;
  /** True only when the working copy still matches the approved version. */
  approvalValid: boolean;
  sendAttempts: EmailSendAttemptDto[];
  /** Recent confirmed communications for context (newest first, capped). */
  previousCommunications: CommunicationDto[];
};

export type FollowupListDto = {
  items: FollowupViewDto[];
};

export type ApplicationFollowUpsDto = {
  applicationId: string;
  items: FollowupViewDto[];
};

export type ReminderListDto = {
  items: ReminderDto[];
};

export type FollowUpApprovalDto = {
  attempt: EmailSendAttemptDto;
  /** False when an equivalent pending approval already existed. */
  newlyApproved: boolean;
};

export type FollowUpSendResultDto = {
  outcome: "sent" | "duplicate";
  attempt: EmailSendAttemptDto;
};

export type FollowUpReconcileDto = {
  outcome: "sent" | "not_found" | "inconclusive";
  attempt: EmailSendAttemptDto;
  manualInterventionRequired: boolean;
};

/* ------------------------------------------------------------------ *
 * Request schemas (strict — unknown keys rejected)
 * ------------------------------------------------------------------ */

export const followUpGenerateInputSchema = z
  .object({
    instruction: z.string().trim().max(2000).optional(),
    /** Force a fresh AI draft instead of returning the existing working copy. */
    regenerate: z.boolean().optional(),
  })
  .strict();
export type FollowUpGenerateInput = z.infer<
  typeof followUpGenerateInputSchema
>;

export const followUpDraftInputSchema = z
  .object({
    subject: z.string().trim().min(1).max(200),
    body: z.string().min(1).max(6000),
  })
  .strict();
export type FollowUpDraftInput = z.infer<typeof followUpDraftInputSchema>;

export const followUpApproveInputSchema = z
  .object({
    /** Optional recipient override; defaults to the linked recruiter email. */
    recipientEmail: z.string().trim().email().max(320).optional(),
  })
  .strict();
export type FollowUpApproveInput = z.infer<
  typeof followUpApproveInputSchema
>;

export const followUpSendInputSchema = z.object({}).strict();

export const followUpSendAuthorizationInputSchema = z.object({}).strict();

export const reminderUpdateInputSchema = z
  .object({
    status: z.enum(["cancelled", "active"]),
  })
  .strict();
export type ReminderUpdateInput = z.infer<typeof reminderUpdateInputSchema>;

export const reconcileInputSchema = z.object({}).strict();

export const followUpListQuerySchema = z
  .object({
    state: z.enum(REMINDER_STATES).optional(),
    applicationId: z
      .string()
      .regex(/^[0-9a-fA-F]{24}$/, "Must be a 24-character id")
      .optional(),
  })
  .strict();

export const reminderListQuerySchema = followUpListQuerySchema;
