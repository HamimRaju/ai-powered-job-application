import {
  ObjectId,
  type Collection,
  type Filter,
  type UpdateFilter,
} from "mongodb";
import { getCollection } from "../../db/mongo";
import { ownedFilter } from "../../db/ownership";
import { AppError } from "../../errors";
import { isDuplicateKeyError } from "../jobs/job.repository";
import type {
  GitHubRepositoryCounts,
  GitHubRepositoryDocument,
  GitHubRepositoryListPage,
  GitHubRepositoryListParams,
  GitHubRepositoryRepository,
  GitHubRepositorySyncRow,
} from "./github-repository.types";

let indexesReady: Promise<void> | undefined;

function ensureIndexes(collection: Collection<GitHubRepositoryDocument>) {
  if (!indexesReady) {
    // Approved indexes — DATABASE_SCHEMA §5.10 (created lazily, D-02).
    indexesReady = Promise.all([
      collection.createIndex(
        { userId: 1, githubId: 1 },
        { unique: true, name: "uniq_github_repo_per_user" },
      ),
      collection.createIndex(
        { userId: 1, fullName: 1 },
        {
          name: "idx_github_selected",
          partialFilterExpression: { selected: true },
        },
      ),
      // List ordering + keyset pagination for the unfiltered cache walk.
      collection.createIndex(
        { userId: 1, fullName: 1, _id: 1 },
        { name: "idx_github_repo_list" },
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

/**
 * Private rows are consent-gated S3 data: they only become visible while the
 * stored grant actually allows them (INTEGRATIONS §4.3 / §4.9).
 */
function visibilityGate(includePrivate: boolean): Filter<GitHubRepositoryDocument> {
  return includePrivate ? {} : { isPrivate: false };
}

function listFilter(
  userId: string,
  params: GitHubRepositoryListParams,
): Filter<GitHubRepositoryDocument> {
  const { query } = params;
  const filter: Filter<GitHubRepositoryDocument> = {
    ...ownedFilter(userId, visibilityGate(params.includePrivate)),
  };
  if (query.search) {
    const rx = containsRx(query.search);
    filter.$or = [{ fullName: rx }, { name: rx }, { description: rx }];
  }
  if (query.language) filter.language = exactRx(query.language);
  if (query.selected !== undefined) filter.selected = query.selected === "true";
  return filter;
}

/** Keyset continuation on the (fullName, _id) tuple — stable under renames. */
function cursorCondition(
  cursor: { v: string | null; i: string },
): Filter<GitHubRepositoryDocument> {
  if (cursor.v === null) {
    throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
  }
  let id: ObjectId;
  try {
    id = new ObjectId(cursor.i);
  } catch {
    throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
  }
  return {
    $or: [
      { fullName: { $gt: cursor.v } },
      { fullName: cursor.v, _id: { $gt: id } },
    ],
  };
}

/** MongoDB implementation. A collection can be injected for testing. */
export function createMongoGitHubRepositoryRepository(
  collectionProvider: () => Promise<Collection<GitHubRepositoryDocument>> = () =>
    getCollection<GitHubRepositoryDocument>("githubRepositories"),
): GitHubRepositoryRepository {
  return {
    async findById(userId, id, options) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(
        ownedFilter(userId, {
          _id: id,
          ...visibilityGate(options.includePrivate),
        }),
      );
    },

    async list(userId, params) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const filter = listFilter(userId, params);
      if (params.cursor) {
        filter.$and = [cursorCondition(params.cursor)];
      }
      // The partial §5.10 index serves the selected-only walk; everything
      // else orders by fullName for stable display + keyset paging.
      const documents = await collection
        .find(filter)
        .sort({ fullName: 1, _id: 1 })
        .limit(params.query.limit + 1)
        .toArray();

      const hasMore = documents.length > params.query.limit;
      const items = hasMore ? documents.slice(0, params.query.limit) : documents;
      const last = items[items.length - 1];
      const nextCursor =
        hasMore && last ? { v: last.fullName, i: last._id.toHexString() } : null;
      return { items, nextCursor } satisfies GitHubRepositoryListPage;
    },

    async listLanguages(userId, options) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const values = await collection.distinct(
        "language",
        ownedFilter(userId, {
          ...visibilityGate(options.includePrivate),
          language: { $ne: null },
        }),
      );
      return (values as Array<string | null>)
        .filter((value): value is string => typeof value === "string" && value.length > 0)
        .sort((a, b) => a.localeCompare(b));
    },

    async counts(userId, options) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const cutoff = options.lastSyncedAt;
      const [row] = await collection
        .aggregate<{
          total: number;
          selected: number;
          stale: number;
        }>([
          {
            $match: ownedFilter(userId, visibilityGate(options.includePrivate)),
          },
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              selected: { $sum: { $cond: ["$selected", 1, 0] } },
              stale: {
                $sum: {
                  $cond: [
                    cutoff
                      ? { $lt: ["$lastSyncedAt", cutoff] }
                      : false,
                    1,
                    0,
                  ],
                },
              },
            },
          },
        ])
        .toArray();
      if (!row) return { total: 0, selected: 0, stale: 0 };
      return {
        total: row.total,
        selected: row.selected,
        stale: row.stale,
      } satisfies GitHubRepositoryCounts;
    },

    async listSelected(userId, options) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection
        .find(
          ownedFilter(userId, {
            ...visibilityGate(options.includePrivate),
            selected: true,
          }),
        )
        .sort({ fullName: 1, _id: 1 })
        .toArray();
    },

    async upsertSynced(userId, integrationId, rows, syncedAt) {
      if (rows.length === 0) return 0;
      const collection = await collectionProvider();
      await ensureIndexes(collection);

      const operations = rows.map((row: GitHubRepositorySyncRow) => ({
        updateOne: {
          filter: ownedFilter(userId, { githubId: row.githubId }),
          update: {
            $set: {
              integrationId,
              fullName: row.fullName,
              name: row.name,
              description: row.description,
              htmlUrl: row.htmlUrl,
              language: row.language,
              topics: row.topics,
              stars: row.stars,
              isPrivate: row.isPrivate,
              isFork: row.isFork,
              isArchived: row.isArchived,
              defaultBranch: row.defaultBranch,
              githubUpdatedAt: row.githubUpdatedAt,
              lastSyncedAt: syncedAt,
              updatedAt: syncedAt,
            },
            // `selected`/`selectedAt` are deliberately absent from $set:
            // an explicit user selection survives every synchronization.
            $setOnInsert: {
              selected: false,
              selectedAt: null,
              createdAt: syncedAt,
            },
          } as UpdateFilter<GitHubRepositoryDocument>,
          upsert: true,
        },
      }));

      try {
        await collection.bulkWrite(operations, { ordered: false });
        return rows.length;
      } catch (error) {
        // A concurrent sync inserting the same (userId, githubId) is a
        // duplicate of an upsert we already own — treat as success and let
        // the follow-up write settle the row.
        if (isDuplicateKeyError(error)) return rows.length;
        throw error;
      }
    },

    async setSelected(userId, id, selected, expectedUpdatedAt) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const now = new Date();
      const filter: Filter<GitHubRepositoryDocument> = ownedFilter(userId, {
        _id: id,
      });
      if (expectedUpdatedAt) filter.updatedAt = expectedUpdatedAt;

      return collection.findOneAndUpdate(
        filter,
        {
          $set: {
            selected,
            selectedAt: selected ? now : null,
            updatedAt: now,
          },
        },
        { returnDocument: "after" },
      );
    },

    async clearIntegrationRef(userId) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const result = await collection.updateMany(
        ownedFilter(userId, { integrationId: { $ne: null } }),
        { $set: { integrationId: null, updatedAt: new Date() } },
      );
      return result.modifiedCount;
    },

    async deleteAllForUser(userId) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const result = await collection.deleteMany(ownedFilter(userId));
      return result.deletedCount;
    },
  };
}
