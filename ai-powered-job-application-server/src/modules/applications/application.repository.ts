import {
  ObjectId,
  type Collection,
  type Filter,
  type Sort,
  type UpdateFilter,
} from "mongodb";
import { getCollection } from "../../db/mongo";
import { ownedFilter } from "../../db/ownership";
import { AppError, DuplicateKeyError } from "../../errors";
import type {
  ApplicationListQuery,
  ApplicationStatus,
} from "../../contracts/applications";import { isDuplicateKeyError } from "../jobs/job.repository";
import type {
  ApplicationDocument,
  ApplicationListPage,
  ApplicationRepository,
} from "./application.types";

let indexesReady: Promise<void> | undefined;

function ensureIndexes(collection: Collection<ApplicationDocument>) {
  if (!indexesReady) {
    // Approved indexes — DATABASE_SCHEMA §5.3 (created lazily, D-02).
    indexesReady = Promise.all([
      collection.createIndex(
        { activeJobKey: 1 },
        {
          unique: true,
          name: "uniq_active_app_per_job",
          partialFilterExpression: { activeJobKey: { $exists: true } },
        },
      ),
      collection.createIndex({ userId: 1, status: 1 }, { name: "idx_app_user_status" }),
      collection.createIndex(
        { userId: 1, updatedAt: -1 },
        { name: "idx_app_user_updated" },
      ),
      collection.createIndex({ userId: 1, jobId: 1 }, { name: "idx_app_job" }),
      // Step 25: dashboard/analytics submitted-in-period ranges.
      collection.createIndex(
        { userId: 1, submittedAt: -1 },
        {
          name: "idx_app_user_submitted",
          partialFilterExpression: { submittedAt: { $exists: true } },
        },
      ),
    ])
      .then(() => undefined)
      .catch(() => undefined); // never block reads on an index build failure
  }
  return indexesReady;
}

function dayStart(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function dayEnd(value: string): Date {
  return new Date(`${value}T23:59:59.999Z`);
}

type SortField = "createdAt" | "updatedAt" | "lastCommunicationAt" | "status";

function sortSpec(sort: ApplicationListQuery["sort"]): {
  sort: Sort;
  field: SortField;
  direction: 1 | -1;
} {
  switch (sort) {
    case "created_desc":
      return { sort: { createdAt: -1, _id: -1 }, field: "createdAt", direction: -1 };
    case "last_comm_desc":
      return {
        sort: { lastCommunicationAt: -1, _id: -1 },
        field: "lastCommunicationAt",
        direction: -1,
      };
    case "status_asc":
      return { sort: { status: 1, _id: 1 }, field: "status", direction: 1 };
    default:
      return { sort: { updatedAt: -1, _id: -1 }, field: "updatedAt", direction: -1 };
  }
}

/** MongoDB implementation. A collection can be injected for testing. */
export function createMongoApplicationRepository(
  collectionProvider: () => Promise<Collection<ApplicationDocument>> = () =>
    getCollection<ApplicationDocument>("applications"),
): ApplicationRepository {
  return {
    async insert(userId, document) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      try {
        await collection.insertOne({ ...document, userId });
      } catch (error) {
        // D-09: the unique partial index on activeJobKey is the backstop.
        if (isDuplicateKeyError(error)) throw new DuplicateKeyError();
        throw error;
      }
      return document;
    },

    async findById(userId, id) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(ownedFilter(userId, { _id: id }));
    },

    async findActiveByJob(userId, jobId) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(
        ownedFilter(userId, { jobId, activeJobKey: { $exists: true } }),
      );
    },

    async list(userId, params): Promise<ApplicationListPage> {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const { query, jobIds, cursor } = params;

      const filter: Filter<ApplicationDocument> = { userId };
      if (query.status) filter.status = query.status;
      if (jobIds) filter.jobId = { $in: jobIds };
      if (params.recruiterId) filter.recruiterId = params.recruiterId;

      const range: { $gte?: Date; $lte?: Date } = {};
      if (query.createdFrom) range.$gte = dayStart(query.createdFrom);
      if (query.createdTo) range.$lte = dayEnd(query.createdTo);

      const { sort, field, direction } = sortSpec(query.sort);

      if (cursor) {
        const condition = cursorCondition(field, direction, cursor);
        mergeRange(condition, range);
        filter.$and = [condition];
      } else if (field === "createdAt" && (range.$gte || range.$lte)) {
        filter.createdAt = range;
      }

      const documents = await collection
        .find(filter)
        .sort(sort)
        .limit(query.limit + 1)
        .toArray();

      const hasMore = documents.length > query.limit;
      const items = hasMore ? documents.slice(0, query.limit) : documents;
      const last = items[items.length - 1];
      const nextCursor =
        hasMore && last ? { v: cursorValue(last, field), i: last._id.toHexString() } : null;
      return { items, nextCursor };
    },

    async update(userId, id, patch, expectedUpdatedAt) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      // Optimistic concurrency: the token must match the stored updatedAt.
      const set: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.notes !== undefined) set.notes = patch.notes;
      if (patch.recruiterId !== undefined) set.recruiterId = patch.recruiterId;
      return collection.findOneAndUpdate(
        ownedFilter(userId, { _id: id, updatedAt: expectedUpdatedAt }),
        { $set: set },
        { returnDocument: "after" },
      );
    },

    async changeStatus(write) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const set: Record<string, unknown> = {
        status: write.to,
        updatedAt: write.now,
      };
      if (write.activeJobKey) set.activeJobKey = write.activeJobKey;
      if (write.submittedAt) set.submittedAt = write.submittedAt;
      const update: UpdateFilter<ApplicationDocument> = {
        $set: set,
        // Append-only: history rows are never rewritten (§4.11).
        $push: { statusHistory: write.entry },
      };
      if (!write.activeJobKey) update.$unset = { activeJobKey: "" };
      // Compare-and-swap on the status that was validated: a concurrent
      // change yields null → 409, never a silently skipped history entry.
      return collection.findOneAndUpdate(
        ownedFilter(write.userId, { _id: write.id, status: write.from }),
        update,
        { returnDocument: "after" },
      );
    },

    async delete(userId, id) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const result = await collection.deleteOne(ownedFilter(userId, { _id: id }));
      return result.deletedCount === 1;
    },

    async countByRecruiterIds(userId, recruiterIds) {
      const map = new Map<string, number>();
      if (!recruiterIds.length) return map;
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const rows = await collection
        .aggregate<{ _id: ObjectId; count: number }>([
          { $match: { userId, recruiterId: { $in: recruiterIds } } },
          { $group: { _id: "$recruiterId", count: { $sum: 1 } } },
        ])
        .toArray();
      for (const row of rows) {
        map.set(row._id.toHexString(), row.count);
      }
      return map;
    },

    async findByIds(userId, ids) {
      if (!ids.length) return [];
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.find(ownedFilter(userId, { _id: { $in: ids } })).toArray();
    },

    async recordFollowUpSent(userId, id, entry, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOneAndUpdate(
        ownedFilter(userId, { _id: id, followupCount: { $lt: 2 } }),
        {
          $inc: { followupCount: 1 },
          $push: { followupHistory: entry },
          $set: {
            lastOutboundAt: entry.at,
            lastCommunicationAt: entry.at,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async referencesSubmittedDocument(userId, documentIds) {
      if (!documentIds.length) return false;
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const match = await collection.findOne(
        ownedFilter(userId, {
          "submittedDocumentVersions.documentId": { $in: documentIds },
        }),
        { projection: { _id: 1 } },
      );
      return match !== null;
    },
  };
}

function cursorValue(
  document: ApplicationDocument,
  field: SortField,
): string | null {
  switch (field) {
    case "status":
      return document.status;
    case "lastCommunicationAt":
      return document.lastCommunicationAt
        ? document.lastCommunicationAt.toISOString()
        : null;
    case "createdAt":
      return document.createdAt.toISOString();
    default:
      return document.updatedAt.toISOString();
  }
}

/**
 * Stable continuation predicate for the tuple (sortKey, _id). For the
 * nullable `lastCommunicationAt` sort, null/missing values legitimately sort
 * last in descending order, so the predicate explicitly re-includes them
 * once the non-null window has been consumed.
 */
function cursorCondition(
  field: SortField,
  direction: 1 | -1,
  cursor: { v: string | null; i: string },
): Filter<ApplicationDocument> {
  const id = new ObjectId(cursor.i);
  if (cursor.v === null) {
    if (field !== "lastCommunicationAt") {
      throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
    }
    return { lastCommunicationAt: null, _id: { $lt: id } };
  }

  if (field === "status") {
    const statusValue = cursor.v as ApplicationStatus;
    return {
      $or: [
        { status: direction === -1 ? { $lt: statusValue } : { $gt: statusValue } },
        { status: statusValue, _id: direction === -1 ? { $lt: id } : { $gt: id } },
      ],
    };
  }

  const value = new Date(cursor.v);
  if (Number.isNaN(value.getTime())) {
    throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
  }

  if (field === "lastCommunicationAt") {
    return {
      $or: [
        { lastCommunicationAt: { $lt: value } },
        { lastCommunicationAt: value, _id: { $lt: id } },
        { lastCommunicationAt: null },
      ],
    };
  }

  return {
    $or: [
      { [field]: direction === -1 ? { $lt: value } : { $gt: value } },
      { [field]: value, _id: direction === -1 ? { $lt: id } : { $gt: id } },
    ],
  };
}

/**
 * Keeps the application-date range inside both cursor branches so a tie at
 * the cursor value can never step outside the requested window.
 */
function mergeRange(
  condition: Filter<ApplicationDocument>,
  range: { $gte?: Date; $lte?: Date },
): void {
  if (!range.$gte && !range.$lte) return;
  const clause = condition as { $or?: Filter<ApplicationDocument>[] };
  if (!Array.isArray(clause.$or)) return;
  clause.$or = clause.$or.map((branch) => {
    const record = branch as Record<string, unknown>;
    if (!("createdAt" in record)) return branch;
    const current = record.createdAt;
    const merged =
      current instanceof Date
        ? { $eq: current, ...range }
        : typeof current === "object" && current !== null
          ? { ...(current as Record<string, unknown>), ...range }
          : current;
    return { ...record, createdAt: merged } as Filter<ApplicationDocument>;
  });
}
