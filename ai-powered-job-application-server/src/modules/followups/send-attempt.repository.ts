import { ObjectId, type Collection } from "mongodb";
import { getCollection } from "../../db/mongo";
import { ownedFilter } from "../../db/ownership";
import { isDuplicateKeyError } from "../jobs/job.repository";
import { DuplicateKeyError } from "../../errors";
import type {
  EmailSendAttemptState,
  EmailSendFailureCode,
  FollowupSequence,
} from "../../contracts/followups";

/**
 * `emailSendAttempts` document (DATABASE_SCHEMA §3.8 + Step 24 additive
 * fields: `sequence`, `version`, `contentHash`, `threadId`, `claimedAt`).
 * One row per approved send intent, inserted **before** Gmail is called;
 * the unique `sendKey` makes a second execution of the same intent
 * impossible.
 */
export type EmailSendAttemptDocument = {
  _id: ObjectId;
  userId: string;
  sendKey: string;
  attemptNonce: string;
  applicationId: ObjectId;
  /** The exact artifact document whose version is approved for sending. */
  artifactVersionId: ObjectId;
  /** Approved artifact version number + its content hash (exact-version binding). */
  version: number;
  contentHash: string;
  sequence: FollowupSequence;
  recipient: { email: string; emailNormalized: string };
  subject: string;
  bodyHash: string;
  attachmentDocumentIds: ObjectId[];
  state: EmailSendAttemptState;
  failureCode: EmailSendFailureCode | null;
  failureMessage: string | null;
  gmailMessageId: string | null;
  threadId: string | null;
  rfcMessageId: string | null;
  approvedAt: Date;
  claimedAt: Date | null;
  sentAt: Date | null;
  reconciledAt: Date | null;
  reconcileChecks: number;
  createdAt: Date;
  updatedAt: Date;
};

export interface EmailSendAttemptRepository {
  /** Insert a pending intent; duplicate `sendKey` returns the existing row. */
  createPending(
    userId: string,
    document: EmailSendAttemptDocument,
  ): Promise<{ document: EmailSendAttemptDocument; created: boolean }>;
  findById(
    userId: string,
    id: ObjectId,
  ): Promise<EmailSendAttemptDocument | null>;
  findBySendKey(
    userId: string,
    sendKey: string,
  ): Promise<EmailSendAttemptDocument | null>;
  listForApplication(
    userId: string,
    applicationId: ObjectId,
  ): Promise<EmailSendAttemptDocument[]>;
  /** Latest attempt for one application + sequence (any state). */
  findLatestForSequence(
    userId: string,
    applicationId: ObjectId,
    sequence: FollowupSequence,
  ): Promise<EmailSendAttemptDocument | null>;
  /** Latest still-pending attempt for one application + sequence. */
  findPendingForSequence(
    userId: string,
    applicationId: ObjectId,
    sequence: FollowupSequence,
  ): Promise<EmailSendAttemptDocument | null>;
  /** Atomic `pending → sending` claim; null when already claimed/finished. */
  claim(
    userId: string,
    id: ObjectId,
    now: Date,
  ): Promise<EmailSendAttemptDocument | null>;
  finishSent(
    userId: string,
    id: ObjectId,
    input: {
      gmailMessageId: string;
      threadId: string | null;
      rfcMessageId: string | null;
      sentAt: Date;
      reconciledAt: Date | null;
      now: Date;
    },
  ): Promise<EmailSendAttemptDocument | null>;
  finishFailed(
    userId: string,
    id: ObjectId,
    input: {
      failureCode: EmailSendFailureCode;
      failureMessage: string;
      reconciledAt?: Date | null;
      now: Date;
    },
  ): Promise<EmailSendAttemptDocument | null>;
  markUnknown(
    userId: string,
    id: ObjectId,
    input: { failureCode: EmailSendFailureCode; failureMessage: string; now: Date },
  ): Promise<EmailSendAttemptDocument | null>;
  incrementReconcileChecks(
    userId: string,
    id: ObjectId,
    now: Date,
  ): Promise<EmailSendAttemptDocument | null>;
  /** Supersede still-pending intents for a sequence (newer approval wins). */
  supersedePendingForSequence(
    userId: string,
    applicationId: ObjectId,
    sequence: FollowupSequence,
    exceptId: ObjectId | null,
    now: Date,
  ): Promise<number>;
}

let indexesReady: Promise<void> | undefined;

function ensureIndexes(collection: Collection<EmailSendAttemptDocument>) {
  if (!indexesReady) {
    // Approved indexes — DATABASE_SCHEMA §5.8 (created lazily, D-02).
    indexesReady = (async () => {
      await collection.createIndex(
        { sendKey: 1 },
        { unique: true, name: "uniq_send_key" },
      );
      await collection.createIndex(
        { userId: 1, applicationId: 1, createdAt: -1 },
        { name: "idx_send_attempt_app" },
      );
      await collection.createIndex(
        { state: 1, createdAt: 1 },
        { name: "idx_send_attempt_state" },
      );
    })().catch(() => undefined);
  }
  return indexesReady;
}

export function createMongoEmailSendAttemptRepository(
  collectionProvider: () => Promise<Collection<EmailSendAttemptDocument>> = () =>
    getCollection<EmailSendAttemptDocument>("emailSendAttempts"),
): EmailSendAttemptRepository {
  return {
    async createPending(userId, document) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      try {
        await collection.insertOne({ ...document, userId });
        return { document, created: true };
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        const existing = await collection.findOne(
          ownedFilter(userId, { sendKey: document.sendKey }),
        );
        if (!existing) throw new DuplicateKeyError();
        return { document: existing, created: false };
      }
    },

    async findById(userId, id) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(ownedFilter(userId, { _id: id }));
    },

    async findBySendKey(userId, sendKey) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(ownedFilter(userId, { sendKey }));
    },

    async listForApplication(userId, applicationId) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection
        .find(ownedFilter(userId, { applicationId }))
        .sort({ createdAt: -1, _id: -1 })
        .toArray();
    },

    async findLatestForSequence(userId, applicationId, sequence) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const rows = await collection
        .find(ownedFilter(userId, { applicationId, sequence }))
        .sort({ createdAt: -1, _id: -1 })
        .limit(1)
        .toArray();
      return rows[0] ?? null;
    },

    async findPendingForSequence(userId, applicationId, sequence) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const rows = await collection
        .find(ownedFilter(userId, { applicationId, sequence, state: "pending" }))
        .sort({ createdAt: -1, _id: -1 })
        .limit(1)
        .toArray();
      return rows[0] ?? null;
    },

    async claim(userId, id, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOneAndUpdate(
        ownedFilter(userId, { _id: id, state: "pending" }),
        { $set: { state: "sending", claimedAt: now, updatedAt: now } },
        { returnDocument: "after" },
      );
    },

    async finishSent(userId, id, input) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOneAndUpdate(
        ownedFilter(userId, {
          _id: id,
          state: { $in: ["sending", "unknown"] },
        }),
        {
          $set: {
            state: "sent",
            gmailMessageId: input.gmailMessageId,
            threadId: input.threadId,
            rfcMessageId: input.rfcMessageId,
            sentAt: input.sentAt,
            reconciledAt: input.reconciledAt,
            failureCode: null,
            failureMessage: null,
            updatedAt: input.now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async finishFailed(userId, id, input) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOneAndUpdate(
        ownedFilter(userId, {
          _id: id,
          state: { $in: ["pending", "sending", "unknown"] },
        }),
        {
          $set: {
            state: "failed",
            failureCode: input.failureCode,
            failureMessage: input.failureMessage.slice(0, 1000),
            ...(input.reconciledAt !== undefined
              ? { reconciledAt: input.reconciledAt }
              : {}),
            updatedAt: input.now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async markUnknown(userId, id, input) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOneAndUpdate(
        ownedFilter(userId, { _id: id, state: "sending" }),
        {
          $set: {
            state: "unknown",
            failureCode: input.failureCode,
            failureMessage: input.failureMessage.slice(0, 1000),
            updatedAt: input.now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async incrementReconcileChecks(userId, id, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOneAndUpdate(
        ownedFilter(userId, { _id: id }),
        { $inc: { reconcileChecks: 1 }, $set: { updatedAt: now } },
        { returnDocument: "after" },
      );
    },

    async supersedePendingForSequence(userId, applicationId, sequence, exceptId, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const filter = ownedFilter(userId, {
        applicationId,
        sequence,
        state: "pending",
        ...(exceptId ? { _id: { $ne: exceptId } } : {}),
      });
      const result = await collection.updateMany(filter, {
        $set: {
          state: "failed",
          failureCode: "precheck_failed",
          failureMessage: "Superseded by a newer approved draft.",
          updatedAt: now,
        },
      });
      return result.modifiedCount;
    },
  };
}
