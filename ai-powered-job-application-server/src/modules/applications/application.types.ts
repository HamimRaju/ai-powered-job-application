import type { ObjectId } from "mongodb";
import type {
  ApplicationDetailDto,
  ApplicationJobDto,
  ApplicationListQuery,
  ApplicationRecruiterDto,
  ApplicationStatus,
  ApplicationSummaryDto,
  StatusHistoryEntryDto,
  SubmittedDocumentVersionDto,
} from "../../contracts/applications";
import { APPLICATION_STATUS_LABELS } from "../../contracts/applications";
import type { JobDocument } from "../jobs/job.types";

/** Append-only history row (DATABASE_SCHEMA §3.3) — never rewritten. */
export type StatusHistoryEntry = {
  from: ApplicationStatus | null;
  to: ApplicationStatus;
  at: Date;
  note?: string;
};

/** Immutable submitted snapshot ref (D-12) — populated by later steps. */
export type SubmittedDocumentVersion = {
  documentId: ObjectId;
  format: "pdf" | "docx";
  sha256: string;
  submittedAt: Date;
};

export type FollowupHistoryEntry = {
  sequence: 1 | 2;
  at: Date;
  artifactId?: ObjectId;
  outcome: "sent" | "suppressed";
  reason?: string;
};

/** `applications` document (DATABASE_SCHEMA §3.3). */
export type ApplicationDocument = {
  _id: ObjectId;
  userId: string;
  jobId: ObjectId;
  /** `"{userId}:{jobId}"` — present only while non-terminal (§1.10.2). */
  activeJobKey?: string;
  status: ApplicationStatus;
  statusHistory: StatusHistoryEntry[];
  recruiterId: ObjectId | null;
  submittedDocumentVersions: SubmittedDocumentVersion[];
  submittedAt: Date | null;
  appliedVia: "email" | "portal" | null;
  followupCount: number;
  followupHistory: FollowupHistoryEntry[];
  lastCommunicationAt: Date | null;
  lastOutboundAt: Date | null;
  lastInboundAt: Date | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ApplicationListParams = {
  query: ApplicationListQuery;
  /** Resolved job ids for text filters; null when no job-side filter applies. */
  jobIds: ObjectId[] | null;
  /** Only applications whose primary recruiter matches (Step 19). */
  recruiterId?: ObjectId | null;
  cursor: { v: string | null; i: string } | null;
};

export type ApplicationListPage = {
  items: ApplicationDocument[];
  nextCursor: { v: string | null; i: string } | null;
};

/** Status-change write performed as one compare-and-swap on `status`. */
export type StatusChangeWrite = {
  userId: string;
  id: ObjectId;
  from: ApplicationStatus;
  to: ApplicationStatus;
  entry: StatusHistoryEntry;
  /** Non-null sets the key; null unsets it (terminal transition, §1.10.2). */
  activeJobKey: string | null;
  /** Non-null records the first submission instant (W5.1). */
  submittedAt: Date | null;
  now: Date;
};

export interface ApplicationRepository {
  insert(userId: string, document: ApplicationDocument): Promise<ApplicationDocument>;
  findById(userId: string, id: ObjectId): Promise<ApplicationDocument | null>;
  findActiveByJob(userId: string, jobId: ObjectId): Promise<ApplicationDocument | null>;
  list(
    userId: string,
    params: ApplicationListParams,
  ): Promise<ApplicationListPage>;
  /**
   * Optimistic-concurrency write (W1.6) for the user-editable fields:
   * `notes` and the primary `recruiterId` link. The CAS token must match
   * the stored `updatedAt`.
   */
  update(
    userId: string,
    id: ObjectId,
    patch: { notes?: string | null; recruiterId?: ObjectId | null },
    expectedUpdatedAt: Date,
  ): Promise<ApplicationDocument | null>;
  changeStatus(
    write: StatusChangeWrite,
  ): Promise<ApplicationDocument | null>;
  delete(userId: string, id: ObjectId): Promise<boolean>;

  /** Batch application counts per recruiter (recruiter list/detail/delete). */
  countByRecruiterIds(
    userId: string,
    recruiterIds: ObjectId[],
  ): Promise<Map<string, number>>;

  /** Batch application lookup (document library joins, no N+1). */
  findByIds(userId: string, ids: ObjectId[]): Promise<ApplicationDocument[]>;

  /**
   * Step 24: atomically record one sent follow-up (count + append-only
   * history + last-outbound helpers). Null when the application is missing
   * or the 2-follow-up cap is already reached.
   */
  recordFollowUpSent(
    userId: string,
    id: ObjectId,
    entry: FollowupHistoryEntry,
    now: Date,
  ): Promise<ApplicationDocument | null>;

  /**
   * True when any listed document id appears in a submitted snapshot
   * (`submittedDocumentVersions`, D-12 immutability guard for delete/replace).
   */
  referencesSubmittedDocument(
    userId: string,
    documentIds: ObjectId[],
  ): Promise<boolean>;
}

export function toApplicationJobDto(job: JobDocument): ApplicationJobDto {
  return {
    id: job._id.toHexString(),
    title: job.title,
    company: job.company,
    location: job.location,
    employmentType: job.employmentType,
    workMode: job.workMode,
    deadline: job.deadline ? job.deadline.toISOString() : null,
  };
}

export function toStatusHistoryDto(
  entries: StatusHistoryEntry[],
): StatusHistoryEntryDto[] {
  return entries.map((entry) => ({
    from: entry.from,
    to: entry.to,
    at: entry.at.toISOString(),
    note: entry.note ?? null,
  }));
}

export function toApplicationSummaryDto(
  document: ApplicationDocument,
  job: ApplicationJobDto | null,
): ApplicationSummaryDto {
  return {
    id: document._id.toHexString(),
    jobId: document.jobId.toHexString(),
    status: document.status,
    statusLabel: APPLICATION_STATUS_LABELS[document.status],
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    submittedAt: document.submittedAt ? document.submittedAt.toISOString() : null,
    lastCommunicationAt: document.lastCommunicationAt
      ? document.lastCommunicationAt.toISOString()
      : null,
    job,
  };
}

export function toApplicationDetailDto(
  document: ApplicationDocument,
  job: ApplicationJobDto | null,
  recruiter: ApplicationRecruiterDto | null = null,
): ApplicationDetailDto {
  return {
    ...toApplicationSummaryDto(document, job),
    recruiterId: document.recruiterId ? document.recruiterId.toHexString() : null,
    recruiter,
    notes: document.notes,
    appliedVia: document.appliedVia,
    followupCount: document.followupCount,
    submittedDocumentVersions: document.submittedDocumentVersions.map(
      (version): SubmittedDocumentVersionDto => ({
        documentId: version.documentId.toHexString(),
        format: version.format,
        sha256: version.sha256,
        submittedAt: version.submittedAt.toISOString(),
      }),
    ),
    statusHistory: toStatusHistoryDto(document.statusHistory),
  };
}
