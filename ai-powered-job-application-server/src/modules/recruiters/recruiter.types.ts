import type { ObjectId } from "mongodb";
import { RECRUITER_VERIFICATION_LABELS } from "../../contracts/recruiters";
import type {
  RecruiterDetailDto,
  RecruiterListQuery,
  RecruiterSummaryDto,
  RecruiterUpdateInput,
  RecruiterVerificationHistoryEntryDto,
  RecruiterVerificationStatus,
} from "../../contracts/recruiters";

/** Append-only verification row (DATABASE_SCHEMA §3.4) — never rewritten. */
export type VerificationHistoryEntry = {
  status: RecruiterVerificationStatus;
  at: Date;
  reason?: string;
};

/** `recruiters` document (DATABASE_SCHEMA §3.4). */
export type RecruiterDocument = {
  _id: ObjectId;
  userId: string;
  fullName: string;
  designation: string | null;
  company: string;
  email: string | null;
  /** Present iff `email`; equals `email.trim().toLowerCase()` (§1.4 / §3.4). */
  emailNormalized?: string;
  linkedinUrl: string | null;
  contactSource: string;
  createdVia: "manual" | "gmail_prefill";
  sourceMessageId: string | null;
  verificationStatus: RecruiterVerificationStatus;
  verificationHistory: VerificationHistoryEntry[];
  lastContactedAt: Date | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type RecruiterListParams = {
  query: RecruiterListQuery;
  cursor: { v: string | null; i: string } | null;
};

export type RecruiterListPage = {
  items: RecruiterDocument[];
  nextCursor: { v: string | null; i: string } | null;
};

/** Field patch produced by the validated update contract. */
export type RecruiterPatch = Partial<
  Omit<
    RecruiterUpdateInput,
    "expectedUpdatedAt" | "verificationReason" | "verificationStatus"
  >
> & {
  /** Set only for an approved verification transition (W7.2). */
  verificationStatus?: RecruiterVerificationStatus;
  /** Server-owned: set only by the confirmed-contact evidence path (D-42). */
  lastContactedAt?: Date | null;
};

export interface RecruiterRepository {
  insert(userId: string, document: RecruiterDocument): Promise<RecruiterDocument>;
  findById(userId: string, id: ObjectId): Promise<RecruiterDocument | null>;
  findByNormalizedEmail(
    userId: string,
    emailNormalized: string,
  ): Promise<RecruiterDocument | null>;
  /** W7.3 soft duplicate: identical normalized (fullName, company). */
  findSoftDuplicate(
    userId: string,
    fullName: string,
    company: string,
  ): Promise<RecruiterDocument | null>;
  list(userId: string, params: RecruiterListParams): Promise<RecruiterListPage>;
  /**
   * CAS on `updatedAt` (W1.6). `historyEntry`, when provided, is appended to
   * the immutable `verificationHistory` in the same atomic write.
   */
  update(
    userId: string,
    id: ObjectId,
    patch: RecruiterPatch,
    expectedUpdatedAt: Date,
    historyEntry?: VerificationHistoryEntry,
  ): Promise<RecruiterDocument | null>;
  delete(userId: string, id: ObjectId): Promise<boolean>;
  /**
   * Evidence path (D-42): after a CONFIRMED successful send to
   * `recipientEmailNormalized`, advance `lastContactedAt` (monotonic) and,
   * when the recipient exactly matches the recruiter's email, set
   * `verified_work_email` with an append-only history row. No-op (returns
   * the current doc or null for foreign/missing) when the recipient does
   * not match — drafts, approvals and UI opens never call this.
   */
  recordConfirmedContact(
    userId: string,
    id: ObjectId,
    at: Date,
    recipientEmailNormalized: string,
  ): Promise<RecruiterDocument | null>;
}

export function toRecruiterSummaryDto(
  document: RecruiterDocument,
  applicationCount: number,
): RecruiterSummaryDto {
  return {
    id: document._id.toHexString(),
    fullName: document.fullName,
    designation: document.designation,
    company: document.company,
    email: document.email,
    linkedinUrl: document.linkedinUrl,
    contactSource: document.contactSource,
    createdVia: document.createdVia,
    verificationStatus: document.verificationStatus,
    verificationStatusLabel:
      RECRUITER_VERIFICATION_LABELS[document.verificationStatus],
    lastContactedAt: document.lastContactedAt
      ? document.lastContactedAt.toISOString()
      : null,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    applicationCount,
  };
}

export function toVerificationHistoryDto(
  entries: VerificationHistoryEntry[],
): RecruiterVerificationHistoryEntryDto[] {
  return entries.map((entry) => ({
    status: entry.status,
    at: entry.at.toISOString(),
    reason: entry.reason ?? null,
  }));
}

export function toRecruiterDetailDto(
  document: RecruiterDocument,
  applicationCount: number,
): RecruiterDetailDto {
  return {
    ...toRecruiterSummaryDto(document, applicationCount),
    notes: document.notes,
    verificationHistory: toVerificationHistoryDto(document.verificationHistory),
  };
}
