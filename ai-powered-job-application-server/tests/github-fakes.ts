import { ObjectId } from "mongodb";
import {
  createGitHubHttpClient,
  GitHubApiError,
  type GitHubClient,
  type GitHubRepositoryPage,
  type GitHubTokenResponse,
  type GitHubViewer,
  type GitHubRepoPayload,
} from "../src/modules/integrations/github-api";
import type {
  IntegrationDocument,
  IntegrationOutcome,
  IntegrationProvider,
  IntegrationRepository,
} from "../src/modules/integrations/integration.types";
import type {
  GitHubRepositoryCounts,
  GitHubRepositoryDocument,
  GitHubRepositoryListPage,
  GitHubRepositoryListParams,
  GitHubRepositoryRepository,
  GitHubRepositorySyncRow,
} from "../src/modules/integrations/github-repository.types";

/* ------------------------------------------------------------------ *
 * `integrations` fake
 * ------------------------------------------------------------------ */

export class FakeIntegrationRepository implements IntegrationRepository {
  documents = new Map<string, IntegrationDocument>();
  outcomes: IntegrationOutcome[] = [];
  tokenWrites: Array<{
    userId: string;
    accessTokenEncrypted: string;
    refreshTokenEncrypted: string | null;
    tokenExpiresAt: Date | null;
  }> = [];
  removed: Array<{ userId: string; provider: string }> = [];
  failUpsert = false;

  private key(userId: string, provider: string): string {
    return `${userId}::${provider}`;
  }

  seed(document: IntegrationDocument): IntegrationDocument {
    this.documents.set(this.key(document.userId, document.provider), document);
    return document;
  }

  async findByProvider(userId: string, provider: IntegrationProvider) {
    return this.documents.get(this.key(userId, provider)) ?? null;
  }

  async findConnectedByProvider(provider: IntegrationProvider) {
    return [...this.documents.values()].filter(
      (document) =>
        document.provider === provider && document.status === "connected",
    );
  }

  async upsertConnected(userId: string, document: IntegrationDocument) {
    if (this.failUpsert) throw new Error("storage down");
    const stored: IntegrationDocument = { ...document, _id: document._id };
    this.documents.set(this.key(userId, document.provider), stored);
    return stored;
  }

  async recordOutcome(
    userId: string,
    provider: IntegrationProvider,
    outcome: IntegrationOutcome,
  ) {
    this.outcomes.push(outcome);
    const existing = this.documents.get(this.key(userId, provider));
    if (!existing) return;
    existing.lastOutcome = outcome.lastOutcome;
    existing.updatedAt = outcome.at;
    if (outcome.success) {
      existing.lastSuccessAt = outcome.at;
      existing.consecutiveFailures = 0;
    } else {
      existing.consecutiveFailures += 1;
    }
    if (outcome.status) existing.status = outcome.status;
  }

  async updateTokens(
    userId: string,
    provider: IntegrationProvider,
    tokens: {
      accessTokenEncrypted: string;
      refreshTokenEncrypted: string | null;
      tokenExpiresAt: Date | null;
      encryptionMeta: { alg: string; keyVersion: number };
    },
  ) {
    this.tokenWrites.push({ userId, ...tokens });
    const existing = this.documents.get(this.key(userId, provider));
    if (!existing) return;
    existing.accessTokenEncrypted = tokens.accessTokenEncrypted;
    existing.refreshTokenEncrypted = tokens.refreshTokenEncrypted;
    existing.tokenExpiresAt = tokens.tokenExpiresAt;
    existing.encryptionMeta = tokens.encryptionMeta;
    existing.updatedAt = new Date();
  }

  async markDisconnected(userId: string, provider: IntegrationProvider, now: Date) {
    const existing = this.documents.get(this.key(userId, provider));
    if (!existing) return;
    existing.status = "reauth_required";
    existing.scopes = [];
    existing.accessTokenEncrypted = null;
    existing.refreshTokenEncrypted = null;
    existing.tokenExpiresAt = null;
    existing.encryptionMeta = null;
    existing.lastOutcome = "disconnected";
    existing.consecutiveFailures += 1;
    existing.updatedAt = now;
  }

  async remove(userId: string, provider: IntegrationProvider) {
    this.removed.push({ userId, provider });
    return this.documents.delete(this.key(userId, provider));
  }
}

/* ------------------------------------------------------------------ *
 * `githubRepositories` fake (real filtering/paging semantics)
 * ------------------------------------------------------------------ */

function cmp(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function hex(id: ObjectId): string {
  return id.toHexString();
}

export class FakeGitHubRepositoryRepository implements GitHubRepositoryRepository {
  documents: GitHubRepositoryDocument[] = [];
  failUpsert = false;
  seenUserIds: string[] = [];

  seed(
    userId: string,
    overrides: Partial<GitHubRepositoryDocument> = {},
  ): GitHubRepositoryDocument {
    const now = new Date();
    const document: GitHubRepositoryDocument = {
      _id: new ObjectId(),
      userId,
      integrationId: new ObjectId(),
      githubId: Math.floor(Math.random() * 1_000_000) + 1,
      fullName: "alexrivera/design-tokens",
      name: "design-tokens",
      description: "Open-source token pipeline.",
      htmlUrl: "https://github.com/alexrivera/design-tokens",
      language: "TypeScript",
      topics: ["design-systems"],
      stars: 42,
      isPrivate: false,
      isFork: false,
      isArchived: false,
      defaultBranch: "main",
      githubUpdatedAt: now,
      selected: false,
      selectedAt: null,
      lastSyncedAt: now,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
    this.documents.push(document);
    return document;
  }

  private visible(
    userId: string,
    includePrivate: boolean,
  ): GitHubRepositoryDocument[] {
    this.seenUserIds.push(userId);
    return this.documents.filter(
      (doc) =>
        doc.userId === userId && (includePrivate || !doc.isPrivate),
    );
  }

  private sorted(rows: GitHubRepositoryDocument[]): GitHubRepositoryDocument[] {
    return [...rows].sort((a, b) =>
      a.fullName === b.fullName
        ? cmp(hex(a._id), hex(b._id))
        : cmp(a.fullName, b.fullName),
    );
  }

  async findById(
    userId: string,
    id: ObjectId,
    options: { includePrivate: boolean },
  ) {
    return (
      this.visible(userId, options.includePrivate).find((doc) =>
        doc._id.equals(id),
      ) ?? null
    );
  }

  async list(
    userId: string,
    params: GitHubRepositoryListParams,
  ): Promise<GitHubRepositoryListPage> {
    const { query, cursor, includePrivate } = params;
    let rows = this.visible(userId, includePrivate);
    if (query.search) {
      const needle = query.search.toLowerCase();
      rows = rows.filter(
        (doc) =>
          doc.fullName.toLowerCase().includes(needle) ||
          doc.name.toLowerCase().includes(needle) ||
          (doc.description ?? "").toLowerCase().includes(needle),
      );
    }
    if (query.language) {
      const wanted = query.language.toLowerCase();
      rows = rows.filter(
        (doc) => (doc.language ?? "").toLowerCase() === wanted,
      );
    }
    if (query.selected !== undefined) {
      const wanted = query.selected === "true";
      rows = rows.filter((doc) => doc.selected === wanted);
    }
    let ordered = this.sorted(rows);
    if (cursor) {
      if (cursor.v === null) throw new Error("invalid cursor");
      ordered = ordered.filter(
        (doc) =>
          cmp(doc.fullName, cursor.v as string) > 0 ||
          (doc.fullName === cursor.v && cmp(hex(doc._id), cursor.i) > 0),
      );
    }
    const page = ordered.slice(0, query.limit);
    const hasMore = ordered.length > query.limit;
    const last = page[page.length - 1];
    return {
      items: page,
      nextCursor:
        hasMore && last ? { v: last.fullName, i: hex(last._id) } : null,
    };
  }

  async listLanguages(
    userId: string,
    options: { includePrivate: boolean },
  ): Promise<string[]> {
    const values = new Set<string>();
    for (const doc of this.visible(userId, options.includePrivate)) {
      if (doc.language) values.add(doc.language);
    }
    return [...values].sort((a, b) => a.localeCompare(b));
  }

  async counts(
    userId: string,
    options: { includePrivate: boolean; lastSyncedAt: Date | null },
  ): Promise<GitHubRepositoryCounts> {
    const rows = this.visible(userId, options.includePrivate);
    const cutoff = options.lastSyncedAt;
    return {
      total: rows.length,
      selected: rows.filter((row) => row.selected).length,
      stale: cutoff
        ? rows.filter((row) => row.lastSyncedAt.getTime() < cutoff.getTime())
            .length
        : 0,
    };
  }

  async listSelected(
    userId: string,
    options: { includePrivate: boolean },
  ): Promise<GitHubRepositoryDocument[]> {
    return this.sorted(
      this.visible(userId, options.includePrivate).filter(
        (doc) => doc.selected,
      ),
    );
  }

  async upsertSynced(
    userId: string,
    integrationId: ObjectId | null,
    rows: GitHubRepositorySyncRow[],
    syncedAt: Date,
  ): Promise<number> {
    if (this.failUpsert) throw new Error("storage down");
    for (const row of rows) {
      const existing = this.documents.find(
        (doc) => doc.userId === userId && doc.githubId === row.githubId,
      );
      if (existing) {
        Object.assign(existing, row, {
          integrationId,
          lastSyncedAt: syncedAt,
          updatedAt: syncedAt,
        });
        // `selected`/`selectedAt` untouched — mirrors the real $set/$setOnInsert.
      } else {
        this.documents.push({
          _id: new ObjectId(),
          userId,
          integrationId,
          ...row,
          selected: false,
          selectedAt: null,
          lastSyncedAt: syncedAt,
          createdAt: syncedAt,
          updatedAt: syncedAt,
        });
      }
    }
    return rows.length;
  }

  async setSelected(
    userId: string,
    id: ObjectId,
    selected: boolean,
    expectedUpdatedAt: Date | null,
  ): Promise<GitHubRepositoryDocument | null> {
    const target = this.documents.find(
      (doc) => doc.userId === userId && doc._id.equals(id),
    );
    if (!target) return null;
    if (
      expectedUpdatedAt &&
      target.updatedAt.getTime() !== expectedUpdatedAt.getTime()
    ) {
      return null;
    }
    const now = new Date();
    target.selected = selected;
    target.selectedAt = selected ? now : null;
    target.updatedAt = now;
    return target;
  }

  async clearIntegrationRef(userId: string): Promise<number> {
    let cleared = 0;
    for (const doc of this.documents) {
      if (doc.userId === userId && doc.integrationId !== null) {
        doc.integrationId = null;
        doc.updatedAt = new Date();
        cleared += 1;
      }
    }
    return cleared;
  }

  async deleteAllForUser(userId: string): Promise<number> {
    const before = this.documents.length;
    this.documents = this.documents.filter((doc) => doc.userId !== userId);
    return before - this.documents.length;
  }
}

/* ------------------------------------------------------------------ *
 * GitHub API fake (mocked provider — no real quota is consumed)
 * ------------------------------------------------------------------ */

export const sampleViewer: GitHubViewer = {
  id: 812345678,
  login: "alexrivera",
  name: "Alex Rivera",
  avatarUrl: "https://avatars.githubusercontent.com/u/812345678",
  profileUrl: "https://github.com/alexrivera",
};

export function sampleRepo(
  overrides: Partial<GitHubRepoPayload> = {},
): GitHubRepoPayload {
  return {
    id: 9001,
    name: "design-tokens",
    fullName: "alexrivera/design-tokens",
    description: "Open-source token pipeline.",
    htmlUrl: "https://github.com/alexrivera/design-tokens",
    language: "TypeScript",
    topics: ["design-systems"],
    stars: 42,
    isPrivate: false,
    isFork: false,
    isArchived: false,
    defaultBranch: "main",
    updatedAt: new Date("2026-11-01T00:00:00.000Z"),
    ...overrides,
  };
}

export class FakeGitHubClient implements GitHubClient {
  token: GitHubTokenResponse = {
    accessToken: "gho_plaintext_token_value_do_not_leak",
    tokenType: "bearer",
    scope: [],
    refreshToken: null,
    expiresIn: null,
    refreshTokenExpiresIn: null,
  };
  exchangeError: GitHubApiError | null = null;
  viewer: GitHubViewer | null = sampleViewer;
  viewerError: GitHubApiError | null = null;
  /** One array entry = one API page. */
  pages: GitHubRepoPayload[][] = [];
  listError: GitHubApiError | null = null;
  /** Mirrors the provider telling us the page cap stopped the walk. */
  truncated = false;
  rateLimit = { limit: 5000, remaining: 4998, resetAt: new Date("2026-12-12T01:00:00.000Z") };
  refreshError: GitHubApiError | null = null;
  refreshCount = 0;
  exchangeCalls: Array<{
    code: string;
    redirectUri: string;
    codeVerifier: string;
    clientId: string;
  }> = [];
  refreshCalls: Array<{ refreshToken: string }> = [];
  revokeCalls: Array<{
    clientId: string;
    clientSecret: string;
    accessToken: string;
  }> = [];
  revokeResult = true;

  buildAuthorizeUrl = realClient.buildAuthorizeUrl;

  async exchangeCode(input: {
    clientId: string;
    clientSecret: string;
    code: string;
    redirectUri: string;
    codeVerifier: string;
  }): Promise<GitHubTokenResponse> {
    this.exchangeCalls.push({
      code: input.code,
      redirectUri: input.redirectUri,
      codeVerifier: input.codeVerifier,
      clientId: input.clientId,
    });
    if (this.exchangeError) throw this.exchangeError;
    return this.token;
  }

  async refreshAccessToken(input: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  }): Promise<GitHubTokenResponse> {
    this.refreshCount += 1;
    this.refreshCalls.push({ refreshToken: input.refreshToken });
    if (this.refreshError) throw this.refreshError;
    return {
      accessToken: "gho_rotated_access_token",
      tokenType: "bearer",
      scope: this.token.scope,
      refreshToken: "ghr_rotated_refresh_token",
      expiresIn: 28800,
      refreshTokenExpiresIn: 15897600,
    };
  }

  async fetchViewer(): Promise<GitHubViewer> {
    if (this.viewerError) throw this.viewerError;
    if (!this.viewer) {
      throw new GitHubApiError("invalid_response", "no viewer configured");
    }
    return this.viewer;
  }

  async listRepositories(
    _accessToken: string,
    options: { includePrivate: boolean },
  ): Promise<GitHubRepositoryPage> {
    if (this.listError) throw this.listError;
    const items = this.pages
      .flat()
      .filter((repo) => options.includePrivate || !repo.isPrivate);
    return {
      items,
      rateLimit: this.rateLimit,
      truncated: this.truncated,
    };
  }

  async revokeToken(
    clientId: string,
    clientSecret: string,
    accessToken: string,
  ): Promise<boolean> {
    this.revokeCalls.push({ clientId, clientSecret, accessToken });
    return this.revokeResult;
  }
}

/**
 * The URL builder is pure (no network), so tests assert the *real*
 * authorize URL while every network call stays mocked.
 */
const realClient: GitHubClient = createGitHubHttpClient({
  fetchImpl: () => Promise.reject(new Error("no network in tests")),
});
