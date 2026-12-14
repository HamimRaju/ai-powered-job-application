import type { ObjectId } from "mongodb";
import type { GitHubRepositoryListQuery } from "../../contracts/integrations";

/**
 * `githubRepositories` document (DATABASE_SCHEMA §3.10).
 *
 * Cache of provider metadata + the user's explicit evidence selection
 * (W2.3). Rows are upserted by the stable provider id `(userId, githubId)`
 * so a refresh can never duplicate a repository, and `selected` is only ever
 * written by an explicit user PATCH — a sync never touches it.
 *
 * The Step 22 metadata columns (`topics`, `isFork`, `isArchived`,
 * `defaultBranch`, `githubUpdatedAt`) are the additive D-32 extension.
 */
export type GitHubRepositoryDocument = {
  _id: ObjectId;
  userId: string;
  /**
   * Nullable so a cached list survives disconnect (§3.10); nulled by the
   * disconnect teardown so no stale pointer outlives its integration.
   */
  integrationId: ObjectId | null;
  /** Provider's numeric repository id — stable identity for upserts. */
  githubId: number;
  fullName: string;
  name: string;
  description: string | null;
  htmlUrl: string;
  language: string | null;
  topics: string[];
  stars: number;
  /** Private rows are consent-gated S3 data (§3.10 / PROJECT_OVERVIEW §4E). */
  isPrivate: boolean;
  isFork: boolean;
  isArchived: boolean;
  defaultBranch: string | null;
  githubUpdatedAt: Date | null;
  selected: boolean;
  selectedAt: Date | null;
  lastSyncedAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

/** One validated provider row ready for upsert (service → repository). */
export type GitHubRepositorySyncRow = {
  githubId: number;
  fullName: string;
  name: string;
  description: string | null;
  htmlUrl: string;
  language: string | null;
  topics: string[];
  stars: number;
  isPrivate: boolean;
  isFork: boolean;
  isArchived: boolean;
  defaultBranch: string | null;
  githubUpdatedAt: Date | null;
};

export type GitHubRepositoryListParams = {
  query: GitHubRepositoryListQuery;
  /**
   * Private rows are invisible unless the current grant allows them
   * (§4.3 / §4.9). Applied by the repository as an extra predicate.
   */
  includePrivate: boolean;
  cursor: { v: string | null; i: string } | null;
};

export type GitHubRepositoryListPage = {
  items: GitHubRepositoryDocument[];
  nextCursor: { v: string | null; i: string } | null;
};

export type GitHubRepositoryCounts = {
  total: number;
  selected: number;
  /** Cached rows (of any visibility) not refreshed by the latest sync. */
  stale: number;
};

export interface GitHubRepositoryRepository {
  findById(
    userId: string,
    id: ObjectId,
    options: { includePrivate: boolean },
  ): Promise<GitHubRepositoryDocument | null>;
  list(
    userId: string,
    params: GitHubRepositoryListParams,
  ): Promise<GitHubRepositoryListPage>;
  /** Distinct primary languages over the *visible* cache (filter dropdown). */
  listLanguages(
    userId: string,
    options: { includePrivate: boolean },
  ): Promise<string[]>;
  counts(
    userId: string,
    options: { includePrivate: boolean; lastSyncedAt: Date | null },
  ): Promise<GitHubRepositoryCounts>;
  listSelected(
    userId: string,
    options: { includePrivate: boolean },
  ): Promise<GitHubRepositoryDocument[]>;
  /**
   * Upsert every fetched row by `(userId, githubId)` with one shared
   * `lastSyncedAt`. `$setOnInsert` owns `selected: false`, and `$set` never
   * mentions `selected`/`selectedAt` — selections survive every sync.
   */
  upsertSynced(
    userId: string,
    integrationId: ObjectId | null,
    rows: GitHubRepositorySyncRow[],
    syncedAt: Date,
  ): Promise<number>;
  setSelected(
    userId: string,
    id: ObjectId,
    selected: boolean,
    expectedUpdatedAt: Date | null,
  ): Promise<GitHubRepositoryDocument | null>;
  /** Disconnect teardown: drop the pointer, keep cache + selections (§4.7). */
  clearIntegrationRef(userId: string): Promise<number>;
  /**
   * Privacy teardown: removes every cached row of a *different* GitHub
   * account so one account's private repository names never survive into
   * another account's session (documented in DECISIONS.md D-32).
   */
  deleteAllForUser(userId: string): Promise<number>;
}
