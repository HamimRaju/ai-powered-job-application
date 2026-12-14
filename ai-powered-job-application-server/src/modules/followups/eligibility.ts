import type {
  FollowupBlockReason,
  FollowupEligibilityDto,
  FollowupSequence,
  ReminderState,
  ReminderSuppressionReason,
} from "../../contracts/followups";
import type { ApplicationDocument } from "../applications/application.types";
import type { CommunicationDocument } from "../communications/communication.types";
import {
  addBangladeshBusinessDays,
  isBangladeshDue,
} from "./business-days";
import type { EmailSendAttemptDocument } from "./send-attempt.repository";

/**
 * Smart follow-up eligibility (Step 24, DATA_LIFECYCLE W8.2).
 *
 * Pure evaluation over already-loaded facts — persistence/side effects live
 * in `followup.service.ts`. Rules:
 *
 * - Anchors: sequence 1 anchors on the application date (`submittedAt`,
 *   falling back to record creation); sequence 2 anchors on the actual
 *   send instant of follow-up #1. Due dates use Bangladesh business days
 *   (Sun–Thu working; Fri/Sat excluded; no holiday calendar in R1).
 * - Eligible statuses: `applied`, `assessment`. `interview` suppresses
 *   (interview_scheduled); `rejected` suppresses (rejected); `withdrawn`
 *   and `offer` close the application (cancelled); not-yet-submitted
 *   statuses are not eligible.
 * - A confirmed inbound reply after the anchor suppresses with
 *   `recruiter_replied`. A reply never changes application status here.
 * - Ambiguous inbound mail (needs_review tied to this application or its
 *   recruiter, after the anchor) blocks generation for manual review
 *   without suppressing outright.
 * - Gmail freshness: when due, a disconnected account or a last-success
 *   older than the freshness window reports `stale_sync` — the email
 *   history could not be verified, so nothing is generated/sent.
 * - An `unknown` send attempt for the sequence blocks everything until
 *   reconciliation resolves it.
 * - Maximum two follow-ups; already-sent sequences are never re-eligible.
 */

export const GMAIL_FRESHNESS_MS = 2 * 3_600_000;

export type EligibilityInput = {
  application: ApplicationDocument;
  sequence: FollowupSequence;
  /** Confirmed + needs-review communications relevant to this application. */
  communications: CommunicationDocument[];
  /** All send attempts for this application. */
  attempts: EmailSendAttemptDocument[];
  hasDraft: boolean;
  gmail: {
    connected: boolean;
    lastSuccessAt: Date | null;
  };
  now: Date;
};

export type EligibilityEvaluation = FollowupEligibilityDto & {
  anchorInstant: Date | null;
};

function applicationAnchor(application: ApplicationDocument): Date {
  return application.submittedAt ?? application.createdAt;
}

function firstSentAt(
  application: ApplicationDocument,
  attempts: EmailSendAttemptDocument[],
): Date | null {
  const fromAttempts = attempts
    .filter((attempt) => attempt.sequence === 1 && attempt.state === "sent")
    .map((attempt) => attempt.sentAt)
    .filter((value): value is Date => Boolean(value))
    .sort((a, b) => a.getTime() - b.getTime())[0];
  if (fromAttempts) return fromAttempts;
  const fromHistory = application.followupHistory
    .filter((entry) => entry.sequence === 1 && entry.outcome === "sent")
    .map((entry) => entry.at)
    .sort((a, b) => a.getTime() - b.getTime())[0];
  return fromHistory ?? null;
}

export function sentSequences(
  application: ApplicationDocument,
  attempts: EmailSendAttemptDocument[],
): Set<FollowupSequence> {
  const sent = new Set<FollowupSequence>();
  for (const attempt of attempts) {
    if (attempt.state === "sent") sent.add(attempt.sequence);
  }
  for (const entry of application.followupHistory) {
    if (entry.outcome === "sent") sent.add(entry.sequence);
  }
  // The counter is the durable fallback if attempt rows were reconciled
  // before this collection existed — sequences are sent strictly in order.
  if (application.followupCount >= 1) sent.add(1);
  if (application.followupCount >= 2) sent.add(2);
  return sent;
}

function isRecruiterReply(
  input: EligibilityInput,
  anchor: Date,
): CommunicationDocument | null {
  const { application } = input;
  const replies = input.communications.filter(
    (item) =>
      item.direction === "inbound" &&
      item.matchState === "confirmed" &&
      !item.deletedInGmail &&
      item.internalDate.getTime() > anchor.getTime() &&
      (item.applicationId?.equals(application._id) ||
        (application.recruiterId !== null &&
          item.recruiterId?.equals(application.recruiterId))),
  );
  replies.sort((a, b) => b.internalDate.getTime() - a.internalDate.getTime());
  return replies[0] ?? null;
}

function hasAmbiguousInbound(
  input: EligibilityInput,
  anchor: Date,
): boolean {
  const { application } = input;
  return input.communications.some((item) => {
    if (item.direction !== "inbound") return false;
    if (item.matchState !== "needs_review") return false;
    if (item.internalDate.getTime() <= anchor.getTime()) return false;
    const suggestionApplication = item.matchSuggestion?.applicationId;
    return Boolean(
      suggestionApplication?.equals(application._id) ||
        (application.recruiterId !== null &&
          item.recruiterId?.equals(application.recruiterId)),
    );
  });
}

export function evaluateFollowUp(input: EligibilityInput): EligibilityEvaluation {
  const { application, sequence, now } = input;
  const reasons: FollowupBlockReason[] = [];
  let state: ReminderState = "active";
  let suppressionReason: ReminderSuppressionReason | null = null;

  const anchorInstant =
    sequence === 1
      ? applicationAnchor(application)
      : firstSentAt(application, input.attempts);
  const dueDate = anchorInstant
    ? addBangladeshBusinessDays(anchorInstant, sequence === 1 ? 5 : 7)
    : null;

  const sent = sentSequences(application, input.attempts);
  const gmailVerified = Boolean(
    input.gmail.connected &&
      input.gmail.lastSuccessAt &&
      now.getTime() - input.gmail.lastSuccessAt.getTime() <= GMAIL_FRESHNESS_MS,
  );
  const gmailStale = !gmailVerified;

  const reply = anchorInstant ? isRecruiterReply(input, anchorInstant) : null;
  const ambiguous = anchorInstant
    ? hasAmbiguousInbound(input, anchorInstant)
    : false;
  const unknownAttempt = input.attempts.some(
    (attempt) => attempt.sequence === sequence && attempt.state === "unknown",
  );
  const due = dueDate ? isBangladeshDue(dueDate, now) : false;

  let eligible = true;
  const block = (
    nextState: ReminderState,
    reason: FollowupBlockReason,
    persistedReason?: ReminderSuppressionReason | null,
  ) => {
    eligible = false;
    state = nextState;
    reasons.push(reason);
    if (persistedReason !== undefined) suppressionReason = persistedReason;
  };

  if (sent.has(sequence)) {
    block("sent", "already_sent");
  } else if (application.followupCount >= 2 || sequence > 2) {
    block("sent", "max_followups");
  } else if (!anchorInstant) {
    // Sequence 2 before follow-up #1 was sent.
    block("active", "not_due");
  } else if (application.status === "rejected") {
    block("suppressed", "rejected", "rejected");
  } else if (application.status === "withdrawn") {
    block("cancelled", "withdrawn");
  } else if (application.status === "offer") {
    block("cancelled", "closed");
  } else if (application.status === "interview") {
    block("suppressed", "interview_scheduled", "interview_scheduled");
  } else if (
    application.status === "saved" ||
    application.status === "preparing" ||
    application.status === "ready_for_review"
  ) {
    block("cancelled", "not_submitted");
  } else if (reply) {
    block("suppressed", "recruiter_replied", "recruiter_replied");
  } else if (unknownAttempt) {
    block(input.hasDraft ? "draft_ready" : "due", "unknown_send_attempt");
  } else if (!due) {
    block("active", "not_due");
    if (gmailStale) reasons.push("stale_sync");
  } else if (gmailStale) {
    block(
      input.hasDraft ? "draft_ready" : "suppressed",
      "stale_sync",
      input.hasDraft ? null : "stale_sync",
    );
  } else if (ambiguous) {
    block(input.hasDraft ? "draft_ready" : "due", "ambiguous_communication");
  } else if (input.hasDraft) {
    state = "draft_ready";
  } else {
    state = "due";
  }

  if (sent.has(sequence)) state = "sent";

  return {
    eligible,
    sequence,
    anchorDate: anchorInstant?.toISOString() ?? null,
    dueDate: dueDate?.toISOString() ?? null,
    state,
    suppressionReason,
    reasons,
    gmailVerified,
    gmailStale,
    lastRecruiterReplyAt: reply?.internalDate.toISOString() ?? null,
    manualReviewRequired: ambiguous && !reply,
    manualInterventionRequired: unknownAttempt,
    anchorInstant,
  };
}

/** Next sequence to schedule for an application, or null when complete. */
export function nextSequence(
  application: ApplicationDocument,
  attempts: EmailSendAttemptDocument[],
): FollowupSequence | null {
  const sent = sentSequences(application, attempts);
  if (!sent.has(1)) return 1;
  if (!sent.has(2)) return 2;
  return null;
}

export function anchorForSequence(
  application: ApplicationDocument,
  sequence: FollowupSequence,
  attempts: EmailSendAttemptDocument[],
): Date | null {
  return sequence === 1
    ? applicationAnchor(application)
    : firstSentAt(application, attempts);
}

export function dueDateForSequence(
  application: ApplicationDocument,
  sequence: FollowupSequence,
  attempts: EmailSendAttemptDocument[],
): Date | null {
  const anchor = anchorForSequence(application, sequence, attempts);
  if (!anchor) return null;
  return addBangladeshBusinessDays(anchor, sequence === 1 ? 5 : 7);
}
