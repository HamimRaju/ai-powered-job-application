import { ObjectId, type Collection, type Filter } from "mongodb";
import { getCollection } from "../../db/mongo";
import { ownedFilter } from "../../db/ownership";
import { isDuplicateKeyError } from "../jobs/job.repository";
import type {
  FollowupSequence,
  ReminderState,
  ReminderSuppressionReason,
} from "../../contracts/followups";

/** `reminders` document (DATABASE_SCHEMA §3.13). */
export type ReminderDocument = {
  _id: ObjectId;
  userId: string;
  applicationId: ObjectId;
  followupSequence: FollowupSequence;
  dueDate: Date;
  state: ReminderState;
  suppressionReason: ReminderSuppressionReason | null;
  artifactId: ObjectId | null;
  sentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ReminderStatePatch = {
  state: ReminderState;
  suppressionReason?: ReminderSuppressionReason | null;
  artifactId?: ObjectId | null;
  sentAt?: Date | null;
  dueDate?: Date;
};

export interface ReminderRepository {
  /** Insert-or-return the single `(userId, applicationId, sequence)` row. */
  ensure(
    userId: string,
    applicationId: ObjectId,
    sequence: FollowupSequence,
    dueDate: Date,
    now: Date,
  ): Promise<ReminderDocument>;
  findById(userId: string, id: ObjectId): Promise<ReminderDocument | null>;
  findByApplicationAndSequence(
    userId: string,
    applicationId: ObjectId,
    sequence: FollowupSequence,
  ): Promise<ReminderDocument | null>;
  listByUser(
    userId: string,
    params: {
      state?: ReminderState;
      applicationId?: ObjectId | null;
      limit: number;
    },
  ): Promise<ReminderDocument[]>;
  updateState(
    userId: string,
    id: ObjectId,
    patch: ReminderStatePatch,
    now: Date,
  ): Promise<ReminderDocument | null>;
}

let indexesReady: Promise<void> | undefined;

function ensureIndexes(collection: Collection<ReminderDocument>) {
  if (!indexesReady) {
    // Approved indexes — DATABASE_SCHEMA §5.13 (created lazily, D-02).
    indexesReady = (async () => {
      await collection.createIndex(
        { userId: 1, applicationId: 1, followupSequence: 1 },
        { unique: true, name: "uniq_reminder_seq_per_app" },
      );
      await collection.createIndex(
        { state: 1, dueDate: 1 },
        { name: "idx_reminder_due" },
      );
    })().catch(() => undefined);
  }
  return indexesReady;
}

export function createMongoReminderRepository(
  collectionProvider: () => Promise<Collection<ReminderDocument>> = () =>
    getCollection<ReminderDocument>("reminders"),
): ReminderRepository {
  return {
    async ensure(userId, applicationId, sequence, dueDate, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const filter = ownedFilter(userId, { applicationId, followupSequence: sequence });
      const existing = await collection.findOne(filter);
      if (existing) return existing;
      const document: ReminderDocument = {
        _id: new ObjectId(),
        userId,
        applicationId,
        followupSequence: sequence,
        dueDate,
        state: "active",
        suppressionReason: null,
        artifactId: null,
        sentAt: null,
        createdAt: now,
        updatedAt: now,
      };
      try {
        await collection.insertOne(document);
        return document;
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        const raced = await collection.findOne(filter);
        if (!raced) throw error;
        return raced;
      }
    },

    async findById(userId, id) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(ownedFilter(userId, { _id: id }));
    },

    async findByApplicationAndSequence(userId, applicationId, sequence) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(
        ownedFilter(userId, { applicationId, followupSequence: sequence }),
      );
    },

    async listByUser(userId, params) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const filter: Filter<ReminderDocument> = {};
      if (params.state) filter.state = params.state;
      if (params.applicationId) filter.applicationId = params.applicationId;
      return collection
        .find(ownedFilter(userId, filter))
        .sort({ dueDate: 1, _id: 1 })
        .limit(params.limit)
        .toArray();
    },

    async updateState(userId, id, patch, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const set: Record<string, unknown> = {
        state: patch.state,
        updatedAt: now,
      };
      if (patch.suppressionReason !== undefined) {
        set.suppressionReason = patch.suppressionReason;
      }
      if (patch.artifactId !== undefined) set.artifactId = patch.artifactId;
      if (patch.sentAt !== undefined) set.sentAt = patch.sentAt;
      if (patch.dueDate !== undefined) set.dueDate = patch.dueDate;
      return collection.findOneAndUpdate(
        ownedFilter(userId, { _id: id }),
        { $set: set },
        { returnDocument: "after" },
      );
    },
  };
}
