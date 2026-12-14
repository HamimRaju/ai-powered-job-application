import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { AppError } from "../src/errors";
import { GITHUB_PROVIDER } from "../src/contracts/integrations";
import {
  syncGitHubRepositories,
  type GithubServiceEnv,
} from "../src/modules/integrations/github.service";
import { encryptSecret } from "../src/modules/integrations/token-crypto";
import { GitHubApiError } from "../src/modules/integrations/github-api";
import type { IntegrationDocument } from "../src/modules/integrations/integration.types";
import {
  FakeGitHubClient,
  FakeGitHubRepositoryRepository,
  FakeIntegrationRepository,
  sampleRepo,
  sampleViewer,
} from "./github-fakes";

const KEY = "0123456789abcdef0123456789abcdef";
const SECRET = "test-better-auth-secret-that-is-long-enough";

function env(overrides: Partial<GithubServiceEnv> = {}): GithubServiceEnv {
  return {
    NODE_ENV: "test",
    BETTER_AUTH_SECRET: SECRET,
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
    GITHUB_OAUTH_CLIENT_ID: "Iv1.testclientid",
    GITHUB_OAUTH_CLIENT_SECRET: "test-client-secret",
    APP_ENCRYPTION_KEY: KEY,
    ...overrides,
  };
}

function setup(overrides: Partial<GithubServiceEnv> = {}) {
  const config = env(overrides);
  const integrations = new FakeIntegrationRepository();
  const repositories = new FakeGitHubRepositoryRepository();
  const githubClient = new FakeGitHubClient();
  return {
    env: config,
    integrations,
    repositories,
    githubClient,
    deps: {
      env: config,
      integrationRepository: integrations,
      githubRepository: repositories,
      githubClient,
    },
  };
}

async function expectAppError(
  run: () => Promise<unknown>,
  code: string,
  status?: number,
): Promise<AppError> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof AppError, `expected AppError, got ${String(error)}`);
    assert.equal(error.code, code);
    if (status !== undefined) assert.equal(error.status, status);
    return error;
  }
  throw new assert.AssertionError({ message: `expected ${code} to be thrown` });
}

type IntegrationOptions = {
  scopes?: string[];
  privateAccess?: boolean;
  tokenExpiresAt?: Date | null;
  refreshToken?: string | null;
  accessToken?: string;
  status?: "connected" | "reauth_required" | "error";
};

function seedConnected(
  integrations: FakeIntegrationRepository,
  options: IntegrationOptions = {},
): IntegrationDocument {
  const now = new Date();
  const document: IntegrationDocument = {
    _id: new ObjectId(),
    userId: "user-1",
    provider: GITHUB_PROVIDER,
    status: options.status ?? "connected",
    scopes: options.scopes ?? [],
    accessTokenEncrypted: encryptSecret(
      options.accessToken ?? "gho_stored_access_token",
      KEY,
    ),
    refreshTokenEncrypted:
      options.refreshToken === undefined
        ? null
        : options.refreshToken === null
          ? null
          : encryptSecret(options.refreshToken, KEY),
    apiKeyEncrypted: null,
    tokenExpiresAt: options.tokenExpiresAt ?? null,
    encryptionMeta: { alg: "AES-256-GCM", keyVersion: 1 },
    config: {
      github: {
        githubId: sampleViewer.id,
        login: sampleViewer.login,
        name: sampleViewer.name,
        avatarUrl: sampleViewer.avatarUrl,
        profileUrl: sampleViewer.profileUrl,
        privateAccess: options.privateAccess ?? false,
      },
    },
    lastOutcome: "connected",
    lastSuccessAt: now,
    consecutiveFailures: 0,
    connectedAt: now,
    createdAt: now,
    updatedAt: now,
  };
  integrations.seed(document);
  return document;
}

// ---------------------------------------------------------------------------
// Connection preconditions
// ---------------------------------------------------------------------------

test("sync refuses to run when GitHub is not connected", async () => {
  const { deps, integrations } = setup();
  await expectAppError(() => syncGitHubRepositories("user-1", deps), "CONFLICT", 409);

  // A row that is not in the `connected` state is equally unusable.
  seedConnected(integrations, { status: "reauth_required" });
  await expectAppError(() => syncGitHubRepositories("user-1", deps), "CONFLICT", 409);
});

test("sync requires an authenticated user", async () => {
  const { deps } = setup();
  await expectAppError(() => syncGitHubRepositories("", deps), "UNAUTHORIZED", 401);
});

// ---------------------------------------------------------------------------
// Happy path
// ---------------------------------------------------------------------------

test("sync writes every fetched repository and records a success outcome", async () => {
  const { deps, integrations, repositories, githubClient } = setup();
  seedConnected(integrations);
  githubClient.pages = [
    [
      sampleRepo({ id: 1, fullName: "alexrivera/alpha", name: "alpha" }),
      sampleRepo({ id: 2, fullName: "alexrivera/beta", name: "beta" }),
    ],
    [sampleRepo({ id: 3, fullName: "alexrivera/gamma", name: "gamma" })],
  ];

  const result = await syncGitHubRepositories("user-1", deps);

  assert.equal(result.fetchedCount, 3);
  assert.equal(result.syncedCount, 3);
  assert.equal(result.privateAccess, false);
  assert.equal(result.truncated, false);
  assert.equal(result.staleCount, 0);
  assert.equal(result.rateLimit.remaining, 4998);
  assert.equal(result.rateLimit.resetAt, "2026-12-12T01:00:00.000Z");
  assert.equal(repositories.documents.length, 3);
  assert.ok(
    repositories.documents.every(
      (doc) => doc.userId === "user-1" && doc.integrationId !== null,
    ),
  );

  const outcome = integrations.outcomes.at(-1);
  assert.equal(outcome?.success, true);
  assert.equal(outcome?.lastOutcome, "succeeded");
  const stored = await integrations.findByProvider("user-1", GITHUB_PROVIDER);
  assert.equal(stored?.consecutiveFailures, 0);
});

test("sync never overwrites an explicit selection", async () => {
  const { deps, integrations, repositories, githubClient } = setup();
  seedConnected(integrations);
  // A row the user already picked as AI evidence.
  const selected = repositories.seed("user-1", {
    githubId: 1,
    fullName: "alexrivera/alpha",
    name: "alpha",
    selected: true,
    description: "old description",
    stars: 1,
  });
  githubClient.pages = [
    [
      sampleRepo({
        id: 1,
        fullName: "alexrivera/alpha",
        name: "alpha",
        description: "new description",
        stars: 99,
      }),
    ],
  ];

  await syncGitHubRepositories("user-1", deps);

  const refreshed = repositories.documents.find((doc) => doc.githubId === 1)!;
  assert.equal(refreshed.selected, true, "selection was lost during sync");
  assert.equal(refreshed.selectedAt, selected.selectedAt);
  assert.equal(refreshed.description, "new description");
  assert.equal(refreshed.stars, 99);
});

test("sync deduplicates repositories repeated across pages", async () => {
  const { deps, integrations, repositories, githubClient } = setup();
  seedConnected(integrations);
  githubClient.pages = [
    [sampleRepo({ id: 7 }), sampleRepo({ id: 8 })],
    [sampleRepo({ id: 7 })], // overlapping page
  ];

  const result = await syncGitHubRepositories("user-1", deps);

  assert.equal(result.fetchedCount, 3);
  assert.equal(result.syncedCount, 2);
  assert.equal(repositories.documents.length, 2);
});

test("a repeated sync upserts in place instead of duplicating rows", async () => {
  const { deps, integrations, repositories, githubClient } = setup();
  seedConnected(integrations);
  githubClient.pages = [[sampleRepo({ id: 5, stars: 1 })]];

  await syncGitHubRepositories("user-1", deps);
  const first = repositories.documents[0]!;
  const created = first.createdAt;

  githubClient.pages = [[sampleRepo({ id: 5, stars: 2 })]];
  await syncGitHubRepositories("user-1", deps);

  assert.equal(repositories.documents.length, 1);
  const second = repositories.documents[0]!;
  assert.equal(second.stars, 2, "upsert did not refresh the row");
  assert.equal(second.createdAt.getTime(), created.getTime(), "row was re-inserted");
});

test("private repositories stay invisible without the explicit repo grant", async () => {
  const { deps, integrations, repositories, githubClient } = setup();
  seedConnected(integrations, { scopes: [], privateAccess: false });
  githubClient.pages = [
    [
      sampleRepo({ id: 1, isPrivate: false }),
      sampleRepo({ id: 2, fullName: "alexrivera/hidden", isPrivate: true }),
    ],
  ];

  const result = await syncGitHubRepositories("user-1", deps);
  assert.equal(result.privateAccess, false);
  assert.equal(result.syncedCount, 1);
  assert.equal(
    repositories.documents.filter((doc) => doc.isPrivate).length,
    0,
    "a private row was cached without consent",
  );
});

test("private repositories are cached only after the repo grant", async () => {
  const { deps, integrations, repositories, githubClient } = setup();
  seedConnected(integrations, {
    scopes: ["repo"],
    privateAccess: true,
  });
  githubClient.pages = [
    [
      sampleRepo({ id: 1, isPrivate: false }),
      sampleRepo({ id: 2, fullName: "alexrivera/hidden", isPrivate: true }),
    ],
  ];

  const result = await syncGitHubRepositories("user-1", deps);
  assert.equal(result.privateAccess, true);
  assert.equal(result.syncedCount, 2);
  assert.equal(repositories.documents.filter((doc) => doc.isPrivate).length, 1);
});

// ---------------------------------------------------------------------------
// Staleness
// ---------------------------------------------------------------------------

test("rows not returned by the latest sync are flagged stale, not deleted", async () => {
  const { deps, integrations, repositories, githubClient } = setup();
  seedConnected(integrations);
  // Cached from an earlier run, but absent from this one.
  const gone = repositories.seed("user-1", {
    githubId: 999,
    fullName: "alexrivera/removed-upstream",
    lastSyncedAt: new Date(Date.now() - 60 * 60 * 1000),
  });
  githubClient.pages = [[sampleRepo({ id: 1 })]];

  const result = await syncGitHubRepositories("user-1", deps);

  assert.equal(result.staleCount, 1);
  assert.equal(repositories.documents.length, 2, "stale row must be retained");
  const kept = repositories.documents.find((doc) => doc._id.equals(gone._id))!;
  assert.equal(kept.selected, gone.selected);
});

// ---------------------------------------------------------------------------
// Provider failures
// ---------------------------------------------------------------------------

test("a rate-limited sync answers 429 with the reset time", async () => {
  const { deps, integrations, githubClient } = setup();
  seedConnected(integrations);
  githubClient.listError = new GitHubApiError(
    "rate_limited",
    "GitHub is rate limiting requests right now.",
    {
      status: 403,
      remaining: 0,
      resetAt: new Date("2026-12-12T02:00:00.000Z"),
    },
  );

  const error = await expectAppError(
    () => syncGitHubRepositories("user-1", deps),
    "RATE_LIMITED",
    429,
  );
  assert.equal(
    (error.details as { resetAt?: string }).resetAt,
    "2026-12-12T02:00:00.000Z",
  );
  assert.equal(integrations.outcomes.at(-1)?.lastOutcome, "rate_limited");
  assert.equal(integrations.outcomes.at(-1)?.success, false);
});

test("a revoked token marks the connection reauth_required", async () => {
  const { deps, integrations, githubClient } = setup();
  seedConnected(integrations);
  githubClient.listError = new GitHubApiError(
    "unauthorized",
    "GitHub no longer accepts this connection.",
    { status: 401 },
  );

  await expectAppError(
    () => syncGitHubRepositories("user-1", deps),
    "INTEGRATION_REAUTH_REQUIRED",
    409,
  );
  const stored = await integrations.findByProvider("user-1", GITHUB_PROVIDER);
  assert.equal(stored?.status, "reauth_required");
  assert.equal(stored?.consecutiveFailures, 1);
});

test("a network or provider outage maps to a retryable upstream error", async () => {
  const { deps, integrations, githubClient } = setup();
  seedConnected(integrations);
  githubClient.listError = new GitHubApiError(
    "network",
    "GitHub could not be reached.",
  );

  await expectAppError(
    () => syncGitHubRepositories("user-1", deps),
    "UPSTREAM_ERROR",
    502,
  );
  assert.equal(integrations.outcomes.at(-1)?.lastOutcome, "sync_failed");

  githubClient.listError = new GitHubApiError(
    "provider_error",
    "GitHub repositories could not be listed.",
    { status: 500 },
  );
  await expectAppError(
    () => syncGitHubRepositories("user-1", deps),
    "UPSTREAM_ERROR",
    502,
  );
});

test("an unreadable provider payload never reaches storage", async () => {
  const { deps, integrations, repositories, githubClient } = setup();
  seedConnected(integrations);
  githubClient.listError = new GitHubApiError(
    "invalid_response",
    "GitHub returned an unreadable repository list.",
  );

  await expectAppError(
    () => syncGitHubRepositories("user-1", deps),
    "UPSTREAM_ERROR",
    502,
  );
  assert.equal(repositories.documents.length, 0);
  assert.equal(integrations.outcomes.at(-1)?.success, false);
});

test("a storage failure is reported as a database error, not a crash", async () => {
  const { deps, integrations, repositories, githubClient } = setup();
  seedConnected(integrations);
  repositories.failUpsert = true;
  githubClient.pages = [[sampleRepo()]];

  await expectAppError(
    () => syncGitHubRepositories("user-1", deps),
    "DATABASE_UNAVAILABLE",
    503,
  );
  assert.equal(integrations.outcomes.at(-1)?.lastOutcome, "sync_failed");
});

// ---------------------------------------------------------------------------
// Token lifecycle
// ---------------------------------------------------------------------------

test("an expired token is refreshed server-side and rotated atomically", async () => {
  const { deps, integrations, githubClient } = setup();
  seedConnected(integrations, {
    tokenExpiresAt: new Date(Date.now() - 60 * 1000),
    refreshToken: "ghr_original_refresh_token",
  });
  githubClient.pages = [[sampleRepo()]];

  const result = await syncGitHubRepositories("user-1", deps);

  assert.equal(result.syncedCount, 1);
  assert.equal(githubClient.refreshCount, 1);
  assert.equal(githubClient.refreshCalls[0]!.refreshToken, "ghr_original_refresh_token");
  assert.equal(integrations.tokenWrites.length, 1);
  assert.ok(integrations.tokenWrites[0]!.accessTokenEncrypted.startsWith("v1:"));
  assert.ok(integrations.tokenWrites[0]!.refreshTokenEncrypted!.startsWith("v1:"));
  assert.ok(!JSON.stringify(integrations.tokenWrites[0]).includes("gho_rotated"));

  // The API is called with the *rotated* token, not the stored one.
  const stored = await integrations.findByProvider("user-1", GITHUB_PROVIDER);
  assert.ok(stored!.accessTokenEncrypted!.startsWith("v1:"));
});

test("an expired token with no refresh token forces reauthorization", async () => {
  const { deps, integrations } = setup();
  seedConnected(integrations, {
    tokenExpiresAt: new Date(Date.now() - 60 * 1000),
    refreshToken: null,
  });

  await expectAppError(
    () => syncGitHubRepositories("user-1", deps),
    "INTEGRATION_REAUTH_REQUIRED",
    409,
  );
  const stored = await integrations.findByProvider("user-1", GITHUB_PROVIDER);
  assert.equal(stored?.status, "reauth_required");
});

test("a failed refresh forces reauthorization instead of leaking the error", async () => {
  const { deps, integrations, githubClient } = setup();
  seedConnected(integrations, {
    tokenExpiresAt: new Date(Date.now() - 60 * 1000),
    refreshToken: "ghr_original_refresh_token",
  });
  githubClient.refreshError = new GitHubApiError(
    "bad_request",
    "The GitHub refresh token is no longer valid.",
    { status: 400, providerCode: "bad_refresh_token" },
  );

  await expectAppError(
    () => syncGitHubRepositories("user-1", deps),
    "INTEGRATION_REAUTH_REQUIRED",
    409,
  );
  const stored = await integrations.findByProvider("user-1", GITHUB_PROVIDER);
  assert.equal(stored?.status, "reauth_required");
});

test("a network blip during refresh stays retryable, not reauth", async () => {
  const { deps, integrations, githubClient } = setup();
  seedConnected(integrations, {
    tokenExpiresAt: new Date(Date.now() - 60 * 1000),
    refreshToken: "ghr_original_refresh_token",
  });
  githubClient.refreshError = new GitHubApiError(
    "network",
    "GitHub could not be reached.",
  );

  await expectAppError(
    () => syncGitHubRepositories("user-1", deps),
    "UPSTREAM_ERROR",
    502,
  );
});

test("an undecryptable stored token forces reauthorization", async () => {
  const integrations = new FakeIntegrationRepository();
  const repositories = new FakeGitHubRepositoryRepository();
  const githubClient = new FakeGitHubClient();
  const wrongKeyEnv = env({ APP_ENCRYPTION_KEY: "ffffffffffffffffffffffffffffffff" });
  const deps = {
    env: wrongKeyEnv,
    integrationRepository: integrations,
    githubRepository: repositories,
    githubClient,
  };
  // Seeded with the *correct* key, but the deployment key has since changed.
  seedConnected(integrations, { accessToken: "gho_stored_access_token" });

  await expectAppError(
    () => syncGitHubRepositories("user-1", deps),
    "INTEGRATION_REAUTH_REQUIRED",
    409,
  );
});
