import type { ObjectId } from "mongodb";
import type {
  AttachmentMetaDto,
  CommunicationDirection,
  CommunicationMatchSource,
  CommunicationMatchState,
} from "../../contracts/communications";

/** `communications` document (DATABASE_SCHEMA §3.7) — minimal Gmail cache. */
export type CommunicationDocument = {
  _id: ObjectId;
  userId: string;
  integrationId: ObjectId;
  gmailMessageId: string;
  threadId: string;
  internalDate: Date;
  direction: CommunicationDirection;
  from: string;
  fromName: string | null;
  to: string[];
  cc: string[];
  subject: string;
  snippet: string;
  rfcMessageId: string | null;
  attachmentMeta: AttachmentMetaDto[];
  recruiterId: ObjectId | null;
  applicationId: ObjectId | null;
  matchState: CommunicationMatchState;
  matchSource: CommunicationMatchSource | null;
  matchSuggestion: {
    recruiterId: ObjectId | null;
    applicationId: ObjectId | null;
    confidence: number;
    reason: string;
    suggestedAt: Date;
  } | null;
  sendAttemptId: ObjectId | null;
  deletedInGmail: boolean;
  processedAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

export type CommunicationListParams = {
  search?: string;
  direction?: CommunicationDirection;
  /** Single-state filter, or an explicit set (the unmatched queue). */
  matchState?: CommunicationMatchState;
  matchStates?: CommunicationMatchState[];
  applicationId?: ObjectId | null;
  recruiterId?: ObjectId | null;
  threadId?: string;
  cursor: { v: string | null; i: string } | null;
  limit: number;
};

export type CommunicationListPage = {
  items: CommunicationDocument[];
  nextCursor: { v: string | null; i: string } | null;
};

export type CommunicationMatchPatch = {
  recruiterId: ObjectId | null;
  applicationId: ObjectId | null;
  matchState: CommunicationMatchState;
  matchSource: CommunicationMatchSource | null;
  matchSuggestion: CommunicationDocument["matchSuggestion"];
};

export interface CommunicationRepository {
  insertIfAbsent(
    userId: string,
    document: CommunicationDocument,
  ): Promise<{ inserted: boolean; document: CommunicationDocument }>;
  findById(
    userId: string,
    id: ObjectId,
  ): Promise<CommunicationDocument | null>;
  findByGmailMessageId(
    userId: string,
    integrationId: ObjectId,
    gmailMessageId: string,
  ): Promise<CommunicationDocument | null>;
  /** Existing Gmail ids for this integration — lets sync skip re-fetching. */
  findExistingGmailIds(
    userId: string,
    integrationId: ObjectId,
    gmailMessageIds: string[],
  ): Promise<Set<string>>;
  list(userId: string, params: CommunicationListParams): Promise<CommunicationListPage>;
  /** Whole thread, oldest first (detail view). */
  listThread(userId: string, threadId: string): Promise<CommunicationDocument[]>;
  /** Recent confirmed rows used by matching steps 2–3 (newest first). */
  findRecentConfirmed(
    userId: string,
    limit: number,
  ): Promise<CommunicationDocument[]>;
  countByMatchState(
    userId: string,
    matchState: CommunicationMatchState,
  ): Promise<number>;
  countForUser(userId: string): Promise<number>;
  updateMatch(
    userId: string,
    id: ObjectId,
    patch: CommunicationMatchPatch,
    now: Date,
  ): Promise<CommunicationDocument | null>;
  markDeletedInGmail(
    userId: string,
    integrationId: ObjectId,
    gmailMessageId: string,
    now: Date,
  ): Promise<boolean>;
  /** Different-account reconnect / erase path: drop every cached message. */
  deleteAllForUser(userId: string): Promise<number>;
}
