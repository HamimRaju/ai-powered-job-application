import { ObjectId, type Collection } from "mongodb";
import { getCollection } from "../../db/mongo";
import { ownedFilter } from "../../db/ownership";
import { isDuplicateKeyError } from "../jobs/job.repository";
import type {
  GmailCursorState,
  GmailSyncOutcome,
  GmailSyncRunType,
  GmailSyncTrigger,
} from "../../contracts/gmail";

/**
 * `emailSyncStates` (§3.11) + `syncRuns` (§3.12) persistence.
 *
 * The sync lock is a single-document atomic compare-and-swap on
 * `lockOwner`/`lockExpiresAt` — no transactions, no Redis (D-01). The
 * cursor is only ever advanced by a write filtered on the lock owner, and
 * only after the corresponding messages were processed (W6.4).
 *
 * ⚠️ No TTL index may ever be placed on this collection (§5.17).
 */
export type EmailSyncStateDocument = {
  _id: ObjectId;
  userId: string;
  integrationId: ObjectId;
  cursorState: GmailCursorState;
  historyId: string | null;
  lastSyncAt: Date | null;
  lastSuccessAt: Date | null;
  lastOutcome: string | null;
  initialSyncCompleted: boolean;
  lockOwner: string | null;
  lockExpiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type SyncRunCounters = {
  messagesSeen: number;
  added: number;
  deduped: number;
  matched: number;
  needsReview: number;
  batches: number;
};

export const ZERO_SYNC_COUNTERS: SyncRunCounters = {
  messagesSeen: 0,
  added: 0,
  deduped: 0,
  matched: 0,
  needsReview: 0,
  batches: 0,
};

export type SyncRunDocument = {
  _id: ObjectId;
  userId: string;
  integrationId: ObjectId;
  type: GmailSyncRunType;
  trigger: GmailSyncTrigger;
  startedAt: Date;
  finishedAt: Date | null;
  outcome: GmailSyncOutcome;
  counters: SyncRunCounters;
  error: { code: string | null; message: string | null } | null;
  durationMs: number | null;
};

export type SyncSuccessPatch = {
  cursorState: GmailCursorState;
  historyId: string | null;
  lastSyncAt: Date;
  /** Null for partial runs — leaves the previous success timestamp untouched. */
  lastSuccessAt: Date | null;
  lastOutcome: string;
  initialSyncCompleted: boolean;
  now: Date;
};

export type SyncFailurePatch = {
  lastSyncAt: Date;
  lastOutcome: string;
  /** Set only when the cursor itself is known invalid (expired). */
  cursorState?: GmailCursorState;
  now: Date;
};

export interface EmailSyncStateRepository {
  ensureState(
    userId: string,
    integrationId: ObjectId,
    now: Date,
  ): Promise<EmailSyncStateDocument>;
  getByIntegration(
    userId: string,
    integrationId: ObjectId,
  ): Promise<EmailSyncStateDocument | null>;
  /** Atomic lock acquire; null when another live run holds it. */
  acquireLock(
    userId: string,
    integrationId: ObjectId,
    owner: string,
    expiresAt: Date,
    now: Date,
  ): Promise<EmailSyncStateDocument | null>;
  releaseLock(
    userId: string,
    integrationId: ObjectId,
    owner: string,
    now: Date,
  ): Promise<void>;
  /** Advance cursor + release lock — only while we still own the lock. */
  finishSuccess(
    userId: string,
    integrationId: ObjectId,
    owner: string,
    patch: SyncSuccessPatch,
  ): Promise<boolean>;
  /** Record a failed/partial run + release lock; cursor untouched unless stated. */
  finishFailure(
    userId: string,
    integrationId: ObjectId,
    owner: string,
    patch: SyncFailurePatch,
  ): Promise<boolean>;
  clearLockForIntegration(
    userId: string,
    integrationId: ObjectId,
    now: Date,
  ): Promise<void>;
  deleteForIntegration(
    userId: string,
    integrationId: ObjectId,
  ): Promise<boolean>;
}

export interface SyncRunRepository {
  create(
    userId: string,
    integrationId: ObjectId,
    input: { type: GmailSyncRunType; trigger: GmailSyncTrigger; startedAt: Date },
  ): Promise<SyncRunDocument>;
  /** Correct the type when an expired cursor converts a run to a resync. */
  updateType(
    userId: string,
    runId: ObjectId,
    type: GmailSyncRunType,
  ): Promise<void>;
  finish(
    userId: string,
    runId: ObjectId,
    outcome: Exclude<GmailSyncOutcome, "running">,
    counters: SyncRunCounters,
    error: { code: string | null; message: string | null } | null,
    durationMs: number,
    finishedAt: Date,
  ): Promise<void>;
  latest(
    userId: string,
    integrationId: ObjectId,
  ): Promise<SyncRunDocument | null>;
  listRecent(
    userId: string,
    integrationId: ObjectId,
    limit: number,
  ): Promise<SyncRunDocument[]>;
  deleteForIntegration(
    userId: string,
    integrationId: ObjectId,
  ): Promise<number>;
}

let stateIndexesReady: Promise<void> | undefined;
let runIndexesReady: Promise<void> | undefined;

function ensureStateIndexes(collection: Collection<EmailSyncStateDocument>) {
  if (!stateIndexesReady) {
    stateIndexesReady = collection
      .createIndex(
        { integrationId: 1 },
        { unique: true, name: "uniq_sync_state_integration" },
      )
      .then(() => undefined)
      .catch(() => undefined);
  }
  return stateIndexesReady;
}

function ensureRunIndexes(collection: Collection<SyncRunDocument>) {
  if (!runIndexesReady) {
    runIndexesReady = (async () => {
      await collection.createIndex(
        { integrationId: 1, startedAt: -1 },
        { name: "idx_syncrun_integration_started" },
      );
      await collection.createIndex(
        { userId: 1, startedAt: -1 },
        { name: "idx_syncrun_user_started" },
      );
    })().catch(() => undefined);
  }
  return runIndexesReady;
}

export function blankSyncState(
  userId: string,
  integrationId: ObjectId,
  now: Date,
): EmailSyncStateDocument {
  return {
    _id: new ObjectId(),
    userId,
    integrationId,
    cursorState: "none",
    historyId: null,
    lastSyncAt: null,
    lastSuccessAt: null,
    lastOutcome: null,
    initialSyncCompleted: false,
    lockOwner: null,
    lockExpiresAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function createMongoEmailSyncStateRepository(
  collectionProvider: () => Promise<Collection<EmailSyncStateDocument>> = () =>
    getCollection<EmailSyncStateDocument>("emailSyncStates"),
): EmailSyncStateRepository {
  return {
    async ensureState(userId, integrationId, now) {
      const collection = await collectionProvider();
      await ensureStateIndexes(collection);
      const existing = await collection.findOne(
        ownedFilter(userId, { integrationId }),
      );
      if (existing) return existing;
      const document = blankSyncState(userId, integrationId, now);
      try {
        await collection.insertOne(document);
        return document;
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        const raced = await collection.findOne(
          ownedFilter(userId, { integrationId }),
        );
        if (!raced) throw error;
        return raced;
      }
    },

    async getByIntegration(userId, integrationId) {
      const collection = await collectionProvider();
      await ensureStateIndexes(collection);
      return collection.findOne(ownedFilter(userId, { integrationId }));
    },

    async acquireLock(userId, integrationId, owner, expiresAt, now) {
      const collection = await collectionProvider();
      await ensureStateIndexes(collection);
      return collection.findOneAndUpdate(
        ownedFilter(userId, {
          integrationId,
          $or: [
            { lockOwner: null },
            { lockOwner: { $exists: false } },
            { lockExpiresAt: { $lte: now } },
            { lockOwner: owner },
          ],
        }),
        {
          $set: { lockOwner: owner, lockExpiresAt: expiresAt, updatedAt: now },
        },
        { returnDocument: "after" },
      );
    },

    async releaseLock(userId, integrationId, owner, now) {
      const collection = await collectionProvider();
      await ensureStateIndexes(collection);
      await collection.updateOne(
        ownedFilter(userId, { integrationId, lockOwner: owner }),
        { $set: { lockOwner: null, lockExpiresAt: null, updatedAt: now } },
      );
    },

    async finishSuccess(userId, integrationId, owner, patch) {
      const collection = await collectionProvider();
      await ensureStateIndexes(collection);
      const result = await collection.updateOne(
        ownedFilter(userId, { integrationId, lockOwner: owner }),
        {
          $set: {
            cursorState: patch.cursorState,
            historyId: patch.historyId,
            lastSyncAt: patch.lastSyncAt,
            ...(patch.lastSuccessAt ? { lastSuccessAt: patch.lastSuccessAt } : {}),
            lastOutcome: patch.lastOutcome,
            initialSyncCompleted: patch.initialSyncCompleted,
            lockOwner: null,
            lockExpiresAt: null,
            updatedAt: patch.now,
          },
        },
      );
      return result.modifiedCount === 1;
    },

    async finishFailure(userId, integrationId, owner, patch) {
      const collection = await collectionProvider();
      await ensureStateIndexes(collection);
      const set: Record<string, unknown> = {
        lastSyncAt: patch.lastSyncAt,
        lastOutcome: patch.lastOutcome,
        lockOwner: null,
        lockExpiresAt: null,
        updatedAt: patch.now,
      };
      if (patch.cursorState) set.cursorState = patch.cursorState;
      const result = await collection.updateOne(
        ownedFilter(userId, { integrationId, lockOwner: owner }),
        { $set: set },
      );
      return result.modifiedCount === 1;
    },

    async clearLockForIntegration(userId, integrationId, now) {
      const collection = await collectionProvider();
      await ensureStateIndexes(collection);
      await collection.updateOne(ownedFilter(userId, { integrationId }), {
        $set: { lockOwner: null, lockExpiresAt: null, updatedAt: now },
      });
    },

    async deleteForIntegration(userId, integrationId) {
      const collection = await collectionProvider();
      await ensureStateIndexes(collection);
      const result = await collection.deleteOne(
        ownedFilter(userId, { integrationId }),
      );
      return result.deletedCount === 1;
    },
  };
}

export function createMongoSyncRunRepository(
  collectionProvider: () => Promise<Collection<SyncRunDocument>> = () =>
    getCollection<SyncRunDocument>("syncRuns"),
): SyncRunRepository {
  return {
    async create(userId, integrationId, input) {
      const collection = await collectionProvider();
      await ensureRunIndexes(collection);
      const document: SyncRunDocument = {
        _id: new ObjectId(),
        userId,
        integrationId,
        type: input.type,
        trigger: input.trigger,
        startedAt: input.startedAt,
        finishedAt: null,
        outcome: "running",
        counters: { ...ZERO_SYNC_COUNTERS },
        error: null,
        durationMs: null,
      };
      await collection.insertOne(document);
      return document;
    },

    async updateType(userId, runId, type) {
      const collection = await collectionProvider();
      await ensureRunIndexes(collection);
      await collection.updateOne(ownedFilter(userId, { _id: runId }), {
        $set: { type },
      });
    },

    async finish(userId, runId, outcome, counters, error, durationMs, finishedAt) {
      const collection = await collectionProvider();
      await ensureRunIndexes(collection);
      await collection.updateOne(ownedFilter(userId, { _id: runId }), {
        $set: {
          outcome,
          counters,
          error,
          durationMs,
          finishedAt,
        },
      });
    },

    async latest(userId, integrationId) {
      const collection = await collectionProvider();
      await ensureRunIndexes(collection);
      const rows = await collection
        .find(ownedFilter(userId, { integrationId }))
        .sort({ startedAt: -1, _id: -1 })
        .limit(1)
        .toArray();
      return rows[0] ?? null;
    },

    async listRecent(userId, integrationId, limit) {
      const collection = await collectionProvider();
      await ensureRunIndexes(collection);
      return collection
        .find(ownedFilter(userId, { integrationId }))
        .sort({ startedAt: -1, _id: -1 })
        .limit(limit)
        .toArray();
    },

    async deleteForIntegration(userId, integrationId) {
      const collection = await collectionProvider();
      await ensureRunIndexes(collection);
      const result = await collection.deleteMany(
        ownedFilter(userId, { integrationId }),
      );
      return result.deletedCount;
    },
  };
}
