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
import type { RecruiterListQuery } from "../../contracts/recruiters";
import { isDuplicateKeyError } from "../jobs/job.repository";
import type {
  RecruiterDocument,
  RecruiterListPage,
  RecruiterRepository,
} from "./recruiter.types";

let indexesReady: Promise<void> | undefined;

function ensureIndexes(collection: Collection<RecruiterDocument>) {
  if (!indexesReady) {
    // Approved indexes — DATABASE_SCHEMA §5.4 (created lazily, D-02).
    indexesReady = Promise.all([
      collection.createIndex(
        { userId: 1, emailNormalized: 1 },
        {
          unique: true,
          name: "uniq_recruiter_email_per_user",
          partialFilterExpression: { emailNormalized: { $exists: true } },
        },
      ),
      collection.createIndex(
        { userId: 1, company: 1 },
        { name: "idx_recruiter_company" },
      ),
      collection.createIndex(
        { userId: 1, createdAt: -1 },
        { name: "idx_recruiter_created" },
      ),
    ])
      .then(() => undefined)
      .catch(() => undefined); // never block reads on an index build failure
  }
  return indexesReady;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsRx(value: string): RegExp {
  return new RegExp(escapeRegex(value), "i");
}

function exactRx(value: string): RegExp {
  return new RegExp(`^${escapeRegex(value)}$`, "i");
}

type SortField = "createdAt" | "fullName" | "company" | "lastContactedAt";

function sortSpec(sort: RecruiterListQuery["sort"]): {
  sort: Sort;
  field: SortField;
  direction: 1 | -1;
} {
  switch (sort) {
    case "created_asc":
      return { sort: { createdAt: 1, _id: 1 }, field: "createdAt", direction: 1 };
    case "name_asc":
      return { sort: { fullName: 1, _id: 1 }, field: "fullName", direction: 1 };
    case "company_asc":
      return { sort: { company: 1, _id: 1 }, field: "company", direction: 1 };
    case "last_contacted_desc":
      return {
        sort: { lastContactedAt: -1, _id: -1 },
        field: "lastContactedAt",
        direction: -1,
      };
    default:
      return { sort: { createdAt: -1, _id: -1 }, field: "createdAt", direction: -1 };
  }
}

/** MongoDB implementation. A collection can be injected for testing. */
export function createMongoRecruiterRepository(
  collectionProvider: () => Promise<Collection<RecruiterDocument>> = () =>
    getCollection<RecruiterDocument>("recruiters"),
): RecruiterRepository {
  return {
    async insert(userId, document) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      try {
        await collection.insertOne({ ...document, userId });
      } catch (error) {
        // W7.3 hard duplicate: the unique partial index is the backstop.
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

    async findByNormalizedEmail(userId, emailNormalized) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(
        ownedFilter(userId, { emailNormalized }),
      );
    },

    async findSoftDuplicate(userId, fullName, company) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(
        ownedFilter(userId, {
          fullName: exactRx(fullName),
          company: exactRx(company),
        }),
      );
    },

    async list(userId, params): Promise<RecruiterListPage> {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const { query, cursor } = params;

      const filter: Filter<RecruiterDocument> = { userId };

      // §5.16: no text index by design — user-scoped regex matching over the
      // 10²-scale collection is the approved Release 1 approach.
      if (query.search) {
        const rx = containsRx(query.search);
        filter.$or = [
          { fullName: rx },
          { designation: rx },
          { company: rx },
          { email: rx },
        ];
      }
      if (query.company) filter.company = exactRx(query.company);
      if (query.verificationStatus) {
        filter.verificationStatus = query.verificationStatus;
      }

      const { sort, field, direction } = sortSpec(query.sort);

      if (cursor) {
        const condition = cursorCondition(field, direction, cursor);
        filter.$and = [condition];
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
        hasMore && last
          ? { v: cursorValue(last, field), i: last._id.toHexString() }
          : null;
      return { items, nextCursor };
    },

    async update(userId, id, patch, expectedUpdatedAt, historyEntry) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const now = new Date();
      const set: Record<string, unknown> = { ...patch, updatedAt: now };
      let unset: Record<string, string> | undefined;

      // Email + derived normalization move together (§3.4 / §1.4).
      if (patch.email !== undefined) {
        if (patch.email) {
          set.email = patch.email;
          set.emailNormalized = patch.email.trim().toLowerCase();
        } else {
          set.email = null;
          unset = { emailNormalized: "" };
        }
      }

      const update = {
        $set: set,
        // Append-only: verification history rows are never rewritten (§4.11).
        ...(historyEntry ? { $push: { verificationHistory: historyEntry } } : {}),
        ...(unset ? { $unset: unset } : {}),
      } as UpdateFilter<RecruiterDocument>;

      try {
        return await collection.findOneAndUpdate(
          ownedFilter(userId, { _id: id, updatedAt: expectedUpdatedAt }),
          update,
          { returnDocument: "after" },
        );
      } catch (error) {
        // Unique index backstop when a patch re-uses another recruiter's email.
        if (isDuplicateKeyError(error)) throw new DuplicateKeyError();
        throw error;
      }
    },

    async delete(userId, id) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const result = await collection.deleteOne(ownedFilter(userId, { _id: id }));
      return result.deletedCount === 1;
    },

    async recordConfirmedContact(userId, id, at, recipientEmailNormalized) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const document = await collection.findOne(ownedFilter(userId, { _id: id }));
      if (!document) return null;
      // Evidence gate: only a send to the recruiter's exact recorded email
      // counts as contacting (and verifying) that recruiter.
      const recipient = recipientEmailNormalized.trim().toLowerCase();
      if (!document.emailNormalized || document.emailNormalized !== recipient) {
        return document;
      }
      const contactedAt =
        document.lastContactedAt && document.lastContactedAt > at
          ? document.lastContactedAt
          : at;
      const verify = document.verificationStatus !== "verified_work_email";
      const set: Record<string, unknown> = {
        lastContactedAt: contactedAt,
        updatedAt: new Date(),
      };
      if (verify) set.verificationStatus = "verified_work_email";
      const update = {
        $set: set,
        ...(verify
          ? {
              $push: {
                verificationHistory: {
                  status: "verified_work_email",
                  at: contactedAt,
                  reason: "Confirmed successful email sent to this address",
                },
              },
            }
          : {}),
      } as UpdateFilter<RecruiterDocument>;
      // CAS on the snapshot we read: a concurrent edit wins and this
      // best-effort evidence write simply does not apply (returns null).
      return collection.findOneAndUpdate(
        ownedFilter(userId, { _id: id, updatedAt: document.updatedAt }),
        update,
        { returnDocument: "after" },
      );
    },
  };
}

function cursorValue(
  document: RecruiterDocument,
  field: SortField,
): string | null {
  switch (field) {
    case "fullName":
      return document.fullName;
    case "company":
      return document.company;
    case "lastContactedAt":
      return document.lastContactedAt
        ? document.lastContactedAt.toISOString()
        : null;
    default:
      return document.createdAt.toISOString();
  }
}

/**
 * Stable continuation predicate for the tuple (sortKey, _id). The nullable
 * `lastContactedAt` sort places null/missing last in descending order, so the
 * predicate explicitly re-includes them once the non-null window is consumed.
 */
function cursorCondition(
  field: SortField,
  direction: 1 | -1,
  cursor: { v: string | null; i: string },
): Filter<RecruiterDocument> {
  const id = new ObjectId(cursor.i);

  if (field === "lastContactedAt") {
    if (cursor.v === null) {
      return { lastContactedAt: null, _id: { $lt: id } };
    }
    const value = new Date(cursor.v);
    if (Number.isNaN(value.getTime())) {
      throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
    }
    return {
      $or: [
        { lastContactedAt: { $lt: value } },
        { lastContactedAt: value, _id: { $lt: id } },
        { lastContactedAt: null },
      ],
    };
  }

  if (cursor.v === null) {
    throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
  }

  if (field === "fullName" || field === "company") {
    const value = cursor.v;
    return {
      $or: [
        { [field]: { $gt: value } },
        { [field]: value, _id: { $gt: id } },
      ],
    } as Filter<RecruiterDocument>;
  }

  const value = new Date(cursor.v);
  if (Number.isNaN(value.getTime())) {
    throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
  }
  return {
    $or: [
      { [field]: direction === -1 ? { $lt: value } : { $gt: value } },
      { [field]: value, _id: direction === -1 ? { $lt: id } : { $gt: id } },
    ],
  } as Filter<RecruiterDocument>;
}
