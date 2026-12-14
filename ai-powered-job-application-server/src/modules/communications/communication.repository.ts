import { ObjectId, type Collection, type Filter, type Sort } from "mongodb";
import { getCollection } from "../../db/mongo";
import { ownedFilter } from "../../db/ownership";
import { isDuplicateKeyError } from "../jobs/job.repository";
import type {
  CommunicationDocument,
  CommunicationListPage,
  CommunicationRepository,
} from "./communication.types";

let indexesReady: Promise<void> | undefined;

function ensureIndexes(collection: Collection<CommunicationDocument>) {
  if (!indexesReady) {
    // Approved indexes — DATABASE_SCHEMA §5.7 (created lazily, D-02).
    indexesReady = (async () => {
      await collection.createIndex(
        { integrationId: 1, gmailMessageId: 1 },
        { unique: true, name: "uniq_gmail_msg_per_integration" },
      );
      await collection.createIndex(
        { userId: 1, internalDate: -1 },
        { name: "idx_comm_user_date" },
      );
      await collection.createIndex(
        { userId: 1, threadId: 1 },
        { name: "idx_comm_thread" },
      );
      await collection.createIndex(
        { userId: 1, recruiterId: 1, internalDate: -1 },
        { name: "idx_comm_recruiter" },
      );
      await collection.createIndex(
        { userId: 1, applicationId: 1, internalDate: -1 },
        { name: "idx_comm_application" },
      );
      await collection.createIndex(
        { userId: 1, internalDate: -1 },
        {
          name: "idx_comm_review_queue",
          partialFilterExpression: { matchState: "needs_review" },
        },
      );
    })().catch(() => undefined);
  }
  return indexesReady;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function createMongoCommunicationRepository(
  collectionProvider: () => Promise<Collection<CommunicationDocument>> = () =>
    getCollection<CommunicationDocument>("communications"),
): CommunicationRepository {
  return {
    async insertIfAbsent(userId, document) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      try {
        await collection.insertOne({ ...document, userId });
        return { inserted: true, document };
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        const existing = await collection.findOne(
          ownedFilter(userId, {
            integrationId: document.integrationId,
            gmailMessageId: document.gmailMessageId,
          }),
        );
        if (!existing) throw error;
        return { inserted: false, document: existing };
      }
    },

    async findById(userId, id) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(ownedFilter(userId, { _id: id }));
    },

    async findByGmailMessageId(userId, integrationId, gmailMessageId) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(
        ownedFilter(userId, { integrationId, gmailMessageId }),
      );
    },

    async findExistingGmailIds(userId, integrationId, gmailMessageIds) {
      if (gmailMessageIds.length === 0) return new Set<string>();
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const rows = await collection
        .find(
          ownedFilter(userId, {
            integrationId,
            gmailMessageId: { $in: gmailMessageIds },
          }),
          { projection: { gmailMessageId: 1 } },
        )
        .toArray();
      return new Set(rows.map((row) => row.gmailMessageId));
    },

    async list(userId, params): Promise<CommunicationListPage> {
      const collection = await collectionProvider();
      await ensureIndexes(collection);

      const filter: Filter<CommunicationDocument> = {};
      if (params.direction) filter.direction = params.direction;
      if (params.matchStates?.length) {
        filter.matchState = { $in: params.matchStates };
      } else if (params.matchState) {
        filter.matchState = params.matchState;
      }
      if (params.applicationId) filter.applicationId = params.applicationId;
      if (params.recruiterId) filter.recruiterId = params.recruiterId;
      if (params.threadId) filter.threadId = params.threadId;
      if (params.search) {
        const pattern = new RegExp(escapeRegExp(params.search), "i");
        filter.$or = [
          { subject: pattern },
          { from: pattern },
          { fromName: pattern },
          { snippet: pattern },
        ];
      }
      if (params.cursor) {
        const cursorDate = params.cursor.v ? new Date(params.cursor.v) : null;
        const cursorId = new ObjectId(params.cursor.i);
        const page: Filter<CommunicationDocument> = cursorDate
          ? {
              $or: [
                { internalDate: { $lt: cursorDate } },
                { internalDate: cursorDate, _id: { $lt: cursorId } },
              ],
            }
          : { _id: { $lt: cursorId } };
        if (filter.$or) {
          filter.$and = [{ $or: filter.$or }, page];
          delete filter.$or;
        } else {
          Object.assign(filter, page);
        }
      }

      const sort: Sort = { internalDate: -1, _id: -1 };
      const rows = await collection
        .find(ownedFilter(userId, filter))
        .sort(sort)
        .limit(params.limit + 1)
        .toArray();

      const hasMore = rows.length > params.limit;
      const items = hasMore ? rows.slice(0, params.limit) : rows;
      const last = items[items.length - 1];
      return {
        items,
        nextCursor:
          hasMore && last
            ? { v: last.internalDate.toISOString(), i: last._id.toHexString() }
            : null,
      };
    },

    async listThread(userId, threadId) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection
        .find(ownedFilter(userId, { threadId }))
        .sort({ internalDate: 1, _id: 1 })
        .toArray();
    },

    async findRecentConfirmed(userId, limit) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection
        .find(ownedFilter(userId, { matchState: "confirmed" }))
        .sort({ internalDate: -1, _id: -1 })
        .limit(limit)
        .toArray();
    },

    async countByMatchState(userId, matchState) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.countDocuments(ownedFilter(userId, { matchState }));
    },

    async countForUser(userId) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.countDocuments(ownedFilter(userId, {}));
    },

    async updateMatch(userId, id, patch, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOneAndUpdate(
        ownedFilter(userId, { _id: id }),
        {
          $set: {
            recruiterId: patch.recruiterId,
            applicationId: patch.applicationId,
            matchState: patch.matchState,
            matchSource: patch.matchSource,
            matchSuggestion: patch.matchSuggestion,
            processedAt: now,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async markDeletedInGmail(userId, integrationId, gmailMessageId, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const result = await collection.updateOne(
        ownedFilter(userId, { integrationId, gmailMessageId }),
        { $set: { deletedInGmail: true, updatedAt: now } },
      );
      return result.modifiedCount === 1;
    },

    async deleteAllForUser(userId) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const result = await collection.deleteMany(ownedFilter(userId, {}));
      return result.deletedCount;
    },
  };
}
