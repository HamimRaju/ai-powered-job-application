import {
  ObjectId,
  type Collection,
  type Filter,
  type Sort,
  type UpdateFilter,
} from "mongodb";
import { getCollection } from "../../db/mongo";
import { ownedFilter } from "../../db/ownership";
import type {
  DocumentListPage,
  DocumentRepository,
  DocumentRow,
} from "./document.types";

let indexesReady: Promise<void> | undefined;

function ensureIndexes(collection: Collection<DocumentRow>) {
  if (!indexesReady) {
    // Approved indexes — DATABASE_SCHEMA §5.5 (created lazily, D-02), plus
    // the two partial indexes added by D-30 for association + version-chain
    // lookups. The export/idempotency indexes of §5.5 arrive with the
    // artifact-export step.
    indexesReady = Promise.all([
      collection.createIndex(
        { userId: 1, kind: 1, updatedAt: -1 },
        { name: "idx_doc_user_kind_updated" },
      ),
      collection.createIndex(
        { userId: 1, applicationId: 1 },
        {
          name: "idx_doc_user_application",
          partialFilterExpression: { applicationId: { $exists: true } },
        },
      ),
      collection.createIndex(
        { userId: 1, replacedBy: 1 },
        {
          name: "idx_doc_replaced_by",
          partialFilterExpression: { replacedBy: { $exists: true } },
        },
      ),
    ])
      .then(() => undefined)
      .catch(() => undefined); // never block reads on an index build failure
  }
  return indexesReady;
}

/** Keyset continuation on `(updatedAt DESC, _id DESC)` — stable across pages. */
function cursorCondition(cursor: { v: string | null; i: string }): Filter<DocumentRow> {
  const id = new ObjectId(cursor.i);
  if (cursor.v === null) {
    // `updatedAt` is never absent on §3.5 rows, so a null sort key can only
    // arrive via a forged cursor — continue with nothing rather than
    // everything (which would restart the loop).
    return { _id: { $lt: id }, updatedAt: { $exists: false } };
  }
  const value = new Date(cursor.v);
  if (Number.isNaN(value.getTime())) {
    // Unparseable cursor values are rejected by the service before this runs;
    // treat defensively as "no continuation" rather than matching everything.
    return { _id: { $lt: id } };
  }
  return {
    $or: [{ updatedAt: { $lt: value } }, { updatedAt: value, _id: { $lt: id } }],
  };
}

/** MongoDB implementation. A collection can be injected for testing. */
export function createMongoDocumentRepository(
  collectionProvider: () => Promise<Collection<DocumentRow>> = () =>
    getCollection<DocumentRow>("documents"),
): DocumentRepository {
  return {
    async list(userId, params): Promise<DocumentListPage> {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const { query, cursor, latestMasterCvVersion } = params;

      // Only committed rows are library-visible (§3.5 state machine).
      const filter: Filter<DocumentRow> = {
        userId,
        state: { $in: ["stored", "ready"] },
      };
      if (query.kind) filter.kind = query.kind;
      if (query.applicationId) filter.applicationId = new ObjectId(query.applicationId);

      const conditions: Filter<DocumentRow>[] = [];
      if (query.category && !(query.kind && query.kind !== "upload" && query.category !== "master_cv")) {
        // D-43 category semantics (legacy rows have no stored category):
        //  master_cv → kind-derived; tailored_cv/cover_letter → stored value
        //  on uploads; other → non-master rows with stored `other` OR absent.
        const categoryCondition: Filter<DocumentRow> =
          query.category === "master_cv"
            ? { kind: "master_cv" }
            : query.category === "other"
              ? ({
                  kind: { $ne: "master_cv" },
                  // `$in: [.., null]` also matches rows where category is absent (legacy).
                  category: { $in: ["other", null] },
                } as unknown as Filter<DocumentRow>)
              : { kind: "upload", category: query.category };
        conditions.push(categoryCondition);
      }
      if (cursor) conditions.push(cursorCondition(cursor));
      // The library shows the current version only: Master CV rows must carry
      // the highest stored version (W9.1), and superseded upload rows
      // (`replacedBy` set) are hidden — history lives on /versions.
      conditions.push({
        $or: [
          { kind: { $ne: "upload" } },
          { replacedBy: null }, // matches null AND missing (Mongo semantics)
        ],
      });
      if (latestMasterCvVersion !== undefined) {
        conditions.push({
          $or: [
            { kind: { $ne: "master_cv" } },
            { masterCvVersion: latestMasterCvVersion ?? -1 },
          ],
        });
      }
      if (conditions.length) filter.$and = conditions;

      const sort: Sort = { updatedAt: -1, _id: -1 };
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
          ? { v: last.updatedAt ? last.updatedAt.toISOString() : null, i: last._id.toHexString() }
          : null;
      return { items, nextCursor };
    },

    async findById(userId, id) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(ownedFilter(userId, { _id: id }));
    },

    async insert(document) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      await collection.insertOne(document);
    },

    async update(userId, id, patch, expectedUpdatedAt) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const set: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.originalName !== undefined) set.originalName = patch.originalName;
      if (patch.applicationId !== undefined) set.applicationId = patch.applicationId;
      if (patch.category !== undefined) set.category = patch.category;
      // CAS: token must match and the row must still be the current version —
      // editing a superseded version is a 409, never a silent no-op.
      return collection.findOneAndUpdate(
        ownedFilter(userId, {
          _id: id,
          updatedAt: expectedUpdatedAt,
          replacedBy: null,
        }),
        { $set: set },
        { returnDocument: "after" },
      );
    },

    async markReplaced(userId, id, successorId, expectedUpdatedAt) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      // Compare-and-swap on "still current": a concurrent replace (or a
      // stale token) yields null → the caller rolls the successor back.
      return collection.findOneAndUpdate(
        ownedFilter(userId, {
          _id: id,
          updatedAt: expectedUpdatedAt,
          replacedBy: null,
        }),
        {
          $set: { replacedBy: successorId, updatedAt: new Date() },
        },
        { returnDocument: "after" },
      );
    },

    async findPredecessors(userId, ids) {
      if (!ids.length) return [];
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection
        .find(ownedFilter(userId, { replacedBy: { $in: ids } }))
        .toArray();
    },

    async patchFamily(userId, ids, patch) {
      if (!ids.length) return;
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const set: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.originalName !== undefined) set.originalName = patch.originalName;
      if (patch.applicationId !== undefined) set.applicationId = patch.applicationId;
      if (patch.category !== undefined) set.category = patch.category;
      const update: UpdateFilter<DocumentRow> = { $set: set };
      await collection.updateMany(ownedFilter(userId, { _id: { $in: ids } }), update);
    },

    async delete(userId, id) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const result = await collection.deleteOne(ownedFilter(userId, { _id: id }));
      return result.deletedCount === 1;
    },

    async deleteMany(userId, ids) {
      if (!ids.length) return 0;
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const result = await collection.deleteMany(ownedFilter(userId, { _id: { $in: ids } }));
      return result.deletedCount;
    },

    async findAllGridFsFileIds() {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const rows = await collection
        .find({ gridFsFileId: { $ne: null, $exists: true } }, { projection: { gridFsFileId: 1 } })
        .toArray();
      return rows.flatMap((row) => (row.gridFsFileId ? [row.gridFsFileId] : []));
    },

    async latestMasterCvVersion(userId) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const row = await collection.findOne(
        ownedFilter(userId, { kind: "master_cv", state: "stored" }),
        { sort: { masterCvVersion: -1 }, projection: { masterCvVersion: 1 } },
      );
      return row?.masterCvVersion ?? null;
    },
  };
}
