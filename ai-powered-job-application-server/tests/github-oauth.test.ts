import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { AppError } from "../src/errors";
import {
  GITHUB_OAUTH_COOKIE_NAME,
  GITHUB_PROVIDER,
} from "../src/contracts/integrations";
import {
  createGitHubOAuthState,
  createPkcePair,
  derivePkceChallenge,
  matchesStateNonce,
  verifyGitHubOAuthState,
} from "../src/modules/integrations/oauth-state";
import {
  disconnectGitHub,
  getGitHubConnection,
  githubOAuthCookieOptions,
  handleGitHubCallback,
  startGitHubOAuth,
  type GithubServiceEnv,
} from "../src/modules/integrations/github.service";
import { encryptSecret } from "../src/modules/integrations/token-crypto";
import type { IntegrationDocument } from "../src/modules/integrations/integration.types";
import {
  FakeGitHubClient,
  FakeGitHubRepositoryRepository,
  FakeIntegrationRepository,
  sampleViewer,
} from "./github-fakes";

const SECRET = "test-better-auth-secret-that-is-long-enough";
const KEY = "0123456789abcdef0123456789abcdef";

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

/** Builds a valid one-time state cookie for a callback simulation. */
function issueState(userId: string, access: "public" | "private" = "public") {
  return createGitHubOAuthState({ userId, access, secret: SECRET });
}

function connectedIntegration(
  overrides: Partial<IntegrationDocument> = {},
): IntegrationDocument {
  const now = new Date();
  return {
    _id: new ObjectId(),
    userId: "user-1",
    provider: GITHUB_PROVIDER,
    status: "connected",
    scopes: [],
    accessTokenEncrypted: encryptSecret("gho_stored_token", KEY),
    refreshTokenEncrypted: null,
    apiKeyEncrypted: null,
    tokenExpiresAt: null,
    encryptionMeta: { alg: "AES-256-GCM", keyVersion: 1 },
    config: {
      github: {
        githubId: sampleViewer.id,
        login: sampleViewer.login,
        name: sampleViewer.name,
        avatarUrl: sampleViewer.avatarUrl,
        profileUrl: sampleViewer.profileUrl,
        privateAccess: false,
      },
    },
    lastOutcome: "connected",
    lastSuccessAt: now,
    consecutiveFailures: 0,
    connectedAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

/** GitHub payload used by the mocked refresh-on-connect sync. */
function portfolioPayload() {
  return {
    id: 4242,
    name: "portfolio",
    fullName: "alexrivera/portfolio",
    description: "Personal site",
    htmlUrl: "https://github.com/alexrivera/portfolio",
    language: "TypeScript",
    topics: ["portfolio"],
    stars: 3,
    isPrivate: false,
    isFork: false,
    isArchived: false,
    defaultBranch: "main",
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
  };
}

// ---------------------------------------------------------------------------
// PKCE (RFC 7636)
// ---------------------------------------------------------------------------

test("PKCE verifier is 43 chars and the challenge matches the S256 vector", () => {
  const { verifier, challenge } = createPkcePair();
  assert.equal(verifier.length, 43);
  assert.equal(challenge, derivePkceChallenge(verifier));
  // Base64url only — no characters that need escaping in a URL.
  assert.match(verifier, /^[A-Za-z0-9_-]+$/);

  // Official RFC 7636 Appendix B test vector.
  assert.equal(
    derivePkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
    "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  );
});

// ---------------------------------------------------------------------------
// One-time state cookie
// ---------------------------------------------------------------------------

test("state cookie verifies, and each issue produces a fresh nonce", () => {
  const first = issueState("user-1");
  const second = issueState("user-1");
  assert.notEqual(first.state, second.state);
  assert.notEqual(first.cookieValue, second.cookieValue);

  const verified = verifyGitHubOAuthState(first.cookieValue, SECRET);
  assert.equal(verified.ok, true);
  if (!verified.ok) return;
  assert.equal(verified.state.u, "user-1");
  assert.equal(verified.state.access, "public");
  assert.equal(verified.state.n, first.state);
  assert.ok(verified.state.verifier.length > 40);
});

test("state cookie rejects tampering, wrong secret, expiry and garbage", () => {
  const { cookieValue } = issueState("user-1");

  // Tampered payload — the signature no longer matches.
  const [body, signature] = cookieValue.split(".") as [string, string];
  const payload = JSON.parse(
    Buffer.from(body, "base64url").toString("utf8"),
  ) as { u: string };
  const forged = Buffer.from(
    JSON.stringify({ ...payload, u: "attacker" }),
    "utf8",
  ).toString("base64url");
  const forgedResult = verifyGitHubOAuthState(`${forged}.${signature}`, SECRET);
  assert.equal(forgedResult.ok, false);
  if (!forgedResult.ok) assert.equal(forgedResult.reason, "bad_signature");

  // Signed with a different server secret.
  const wrongSecret = verifyGitHubOAuthState(
    cookieValue,
    "a-completely-different-secret-value",
  );
  assert.equal(wrongSecret.ok, false);
  if (!wrongSecret.ok) assert.equal(wrongSecret.reason, "bad_signature");

  // Expired (issued an hour ago against a 10-minute lifetime).
  const old = createGitHubOAuthState({
    userId: "user-1",
    access: "public",
    secret: SECRET,
    now: new Date(Date.now() - 60 * 60 * 1000),
  });
  const expired = verifyGitHubOAuthState(old.cookieValue, SECRET);
  assert.equal(expired.ok, false);
  if (!expired.ok) assert.equal(expired.reason, "expired");

  // Missing / malformed values never verify.
  for (const value of [null, undefined, "", "no-separator", "a.b"]) {
    assert.equal(verifyGitHubOAuthState(value, SECRET).ok, false);
  }
});

test("state nonce comparison is exact and null-safe", () => {
  const { state } = issueState("user-1");
  assert.equal(matchesStateNonce(state, state), true);
  assert.equal(matchesStateNonce(state, `${state}x`), false);
  assert.equal(matchesStateNonce("other", state), false);
  assert.equal(matchesStateNonce(null, state), false);
  assert.equal(matchesStateNonce("", state), false);
});

// ---------------------------------------------------------------------------
// Connect (authorize URL)
// ---------------------------------------------------------------------------

test("public connect sends no scope and includes state + PKCE", async () => {
  const { deps } = setup();
  const session = await startGitHubOAuth("user-1", {}, deps);

  const url = new URL(session.authorizeUrl);
  assert.equal(
    url.origin + url.pathname,
    "https://github.com/login/oauth/authorize",
  );
  assert.equal(url.searchParams.get("client_id"), "Iv1.testclientid");
  assert.equal(
    url.searchParams.get("redirect_uri"),
    "http://localhost:3000/api/v1/integrations/github/callback",
  );
  assert.ok(url.searchParams.get("state"), "state parameter missing");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("code_challenge")?.length, 43);
  assert.equal(
    url.searchParams.has("scope"),
    false,
    "public connect must not request any scope",
  );
  assert.equal(session.access, "public");
});

test("private connect is the explicit second consent and requests repo", async () => {
  const { deps } = setup();
  const session = await startGitHubOAuth("user-1", { access: "private" }, deps);
  const url = new URL(session.authorizeUrl);
  assert.equal(url.searchParams.get("scope"), "repo");
  assert.equal(session.access, "private");
});

test("connect is refused when the deployment has no GitHub credentials", async () => {
  const { deps } = setup({
    GITHUB_OAUTH_CLIENT_ID: undefined,
    GITHUB_OAUTH_CLIENT_SECRET: undefined,
  });
  await expectAppError(
    () => startGitHubOAuth("user-1", {}, deps),
    "CONFIGURATION_ERROR",
    503,
  );
});

test("connect validates the query and requires a session", async () => {
  const { deps } = setup();
  await expectAppError(
    () => startGitHubOAuth("user-1", { access: "nonsense" }, deps),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () => startGitHubOAuth("", {}, deps),
    "UNAUTHORIZED",
    401,
  );
});

test("the state cookie is HttpOnly, SameSite=Lax and callback-scoped", async () => {
  const { deps } = setup();
  const session = await startGitHubOAuth("user-1", {}, deps);
  const options = session.cookie.options;

  assert.equal(session.cookie.name, GITHUB_OAUTH_COOKIE_NAME);
  assert.equal(options.httpOnly, true);
  assert.equal(options.sameSite, "lax");
  assert.equal(options.path, "/api/v1/integrations/github/callback");
  assert.equal(options.maxAge, 600);
  // Plain HTTP locally, Secure only in production.
  assert.equal(options.secure, false);
  assert.equal(githubOAuthCookieOptions(env({ NODE_ENV: "production" })).secure, true);
});

// ---------------------------------------------------------------------------
// Callback
// ---------------------------------------------------------------------------

test("callback refuses to finish without a session (GitHub is never a login)", async () => {
  const { deps } = setup();
  const { cookieValue, state } = issueState("user-1");
  const result = await handleGitHubCallback(
    { userId: null, params: { state, code: "code-1" }, cookieValue },
    deps,
  );
  assert.equal(result.outcome, "session_required");
});

test("callback reports a missing deployment configuration", async () => {
  const { deps } = setup({ GITHUB_OAUTH_CLIENT_ID: undefined });
  const { cookieValue, state } = issueState("user-1");
  const result = await handleGitHubCallback(
    { userId: "user-1", params: { state, code: "code-1" }, cookieValue },
    deps,
  );
  assert.equal(result.outcome, "not_configured");
});

test("callback distinguishes user denial from other provider errors", async () => {
  const { deps } = setup();
  const { cookieValue } = issueState("user-1");

  const denied = await handleGitHubCallback(
    {
      userId: "user-1",
      params: { error: "access_denied", state: "whatever" },
      cookieValue,
    },
    deps,
  );
  assert.equal(denied.outcome, "denied");

  const other = await handleGitHubCallback(
    {
      userId: "user-1",
      params: { error: "server_error", state: "whatever" },
      cookieValue,
    },
    deps,
  );
  assert.equal(other.outcome, "error");
});

test("callback rejects a missing, mismatched, expired or foreign state", async () => {
  const { deps } = setup();
  const { cookieValue, state } = issueState("user-1");

  const missing = await handleGitHubCallback(
    { userId: "user-1", params: { code: "c" }, cookieValue: null },
    deps,
  );
  assert.equal(missing.outcome, "missing_state");

  const mismatched = await handleGitHubCallback(
    { userId: "user-1", params: { code: "c", state: "attacker-state" }, cookieValue },
    deps,
  );
  assert.equal(mismatched.outcome, "state_mismatch");

  // A different signed-in user cannot finish someone else's flow.
  const foreign = await handleGitHubCallback(
    { userId: "user-2", params: { code: "c", state }, cookieValue },
    deps,
  );
  assert.equal(foreign.outcome, "state_mismatch");

  const oldState = createGitHubOAuthState({
    userId: "user-1",
    access: "public",
    secret: SECRET,
    now: new Date(Date.now() - 60 * 60 * 1000),
  });
  const expired = await handleGitHubCallback(
    {
      userId: "user-1",
      params: { code: "c", state: oldState.state },
      cookieValue: oldState.cookieValue,
    },
    deps,
  );
  assert.equal(expired.outcome, "expired_state");
});

test("callback reports a missing authorization code", async () => {
  const { deps } = setup();
  const { cookieValue, state } = issueState("user-1");
  const result = await handleGitHubCallback(
    { userId: "user-1", params: { state }, cookieValue },
    deps,
  );
  assert.equal(result.outcome, "missing_code");
});

test("callback maps an exchange failure to exchange_failed (replay/expired code)", async () => {
  const { deps, githubClient } = setup();
  githubClient.exchangeError = new Error("bad_verification_code") as never;
  const { cookieValue, state } = issueState("user-1");

  const result = await handleGitHubCallback(
    { userId: "user-1", params: { state, code: "used-code" }, cookieValue },
    deps,
  );
  assert.equal(result.outcome, "exchange_failed");
  assert.equal(githubClient.exchangeCalls.length, 1);
  // The PKCE verifier carried in the cookie is what gets exchanged.
  assert.ok(githubClient.exchangeCalls[0]!.codeVerifier.length > 40);
  assert.equal(githubClient.exchangeCalls[0]!.code, "used-code");
});

test("callback maps an identity failure to identity_failed", async () => {
  const { deps, githubClient } = setup();
  githubClient.viewerError = new Error("boom") as never;
  const { cookieValue, state } = issueState("user-1");

  const result = await handleGitHubCallback(
    { userId: "user-1", params: { state, code: "c" }, cookieValue },
    deps,
  );
  assert.equal(result.outcome, "identity_failed");
});

test("successful callback stores an encrypted token and never a plaintext one", async () => {
  const { deps, integrations, repositories, githubClient } = setup();
  githubClient.pages = [[portfolioPayload()]];
  const { cookieValue, state } = issueState("user-1");

  const result = await handleGitHubCallback(
    { userId: "user-1", params: { state, code: "c" }, cookieValue },
    deps,
  );
  assert.equal(result.outcome, "connected");

  const stored = await integrations.findByProvider("user-1", GITHUB_PROVIDER);
  assert.ok(stored);
  assert.equal(stored.status, "connected");
  assert.ok(stored.accessTokenEncrypted!.startsWith("v1:"));
  assert.ok(!stored.accessTokenEncrypted!.includes("gho_"));
  assert.ok(!JSON.stringify(stored).includes(githubClient.token.accessToken));
  assert.equal(stored.config?.github?.login, sampleViewer.login);
  assert.equal(stored.config?.github?.privateAccess, false);

  // Refresh-on-connect ran against the mocked API.
  assert.equal(repositories.documents.length, 1);
  assert.ok(result.sync);
  assert.equal(result.sync!.syncedCount, 1);
});

test("private connect only grants private access when GitHub returns repo", async () => {
  // No `repo` in the response → privateAccess stays false even if requested.
  const withoutGrant = setup();
  withoutGrant.githubClient.token = { ...withoutGrant.githubClient.token, scope: [] };
  const firstState = issueState("user-1", "private");
  const first = await handleGitHubCallback(
    {
      userId: "user-1",
      params: { state: firstState.state, code: "c" },
      cookieValue: firstState.cookieValue,
    },
    withoutGrant.deps,
  );
  assert.equal(first.outcome, "connected");
  const row = await withoutGrant.integrations.findByProvider("user-1", GITHUB_PROVIDER);
  assert.equal(row!.config?.github?.privateAccess, false);

  // `repo` granted → private access is enabled for this connection only.
  const withGrant = setup();
  withGrant.githubClient.token = { ...withGrant.githubClient.token, scope: ["repo"] };
  const secondState = issueState("user-1", "private");
  const second = await handleGitHubCallback(
    {
      userId: "user-1",
      params: { state: secondState.state, code: "c" },
      cookieValue: secondState.cookieValue,
    },
    withGrant.deps,
  );
  assert.equal(second.outcome, "connected");
  const granted = await withGrant.integrations.findByProvider("user-1", GITHUB_PROVIDER);
  assert.equal(granted!.config?.github?.privateAccess, true);
  assert.deepEqual(granted!.scopes, ["repo"]);
});

test("a public connect never inherits an earlier private grant", async () => {
  const { deps, integrations } = setup();
  integrations.seed(
    connectedIntegration({
      scopes: ["repo"],
      config: {
        github: {
          githubId: sampleViewer.id,
          login: sampleViewer.login,
          name: null,
          avatarUrl: null,
          profileUrl: null,
          privateAccess: true,
        },
      },
    }),
  );

  const { cookieValue, state } = issueState("user-1", "public");
  const result = await handleGitHubCallback(
    { userId: "user-1", params: { state, code: "c" }, cookieValue },
    deps,
  );
  assert.equal(result.outcome, "connected");

  const stored = await integrations.findByProvider("user-1", GITHUB_PROVIDER);
  assert.equal(stored!.config?.github?.privateAccess, false);
  assert.deepEqual(stored!.scopes, []);
});

test("callback reports connected_sync_failed when the first refresh fails", async () => {
  const { deps, githubClient } = setup();
  githubClient.listError = new Error("rate limited") as never;
  const { cookieValue, state } = issueState("user-1");

  const result = await handleGitHubCallback(
    { userId: "user-1", params: { state, code: "c" }, cookieValue },
    deps,
  );
  assert.equal(result.outcome, "connected_sync_failed");
  assert.equal(result.sync, null);
});

test("reconnecting as a different GitHub account drops the old cached rows", async () => {
  const { deps, integrations, repositories, githubClient } = setup();
  repositories.seed("user-1", { fullName: "oldowner/secret-project" });
  integrations.seed(
    connectedIntegration({
      config: {
        github: {
          githubId: 111,
          login: "oldowner",
          name: null,
          avatarUrl: null,
          profileUrl: null,
          privateAccess: false,
        },
      },
    }),
  );
  githubClient.pages = [[portfolioPayload()]];

  const { cookieValue, state } = issueState("user-1");
  const result = await handleGitHubCallback(
    { userId: "user-1", params: { state, code: "c" }, cookieValue },
    deps,
  );
  assert.equal(result.outcome, "connected");
  // The previous account's rows are gone; only the new sync rows remain.
  assert.equal(
    repositories.documents.filter(
      (doc) => doc.fullName === "oldowner/secret-project",
    ).length,
    0,
  );
  assert.ok(result.sync);
});

// ---------------------------------------------------------------------------
// Status + disconnect
// ---------------------------------------------------------------------------

test("connection status exposes only non-secret fields", async () => {
  const { deps, integrations, repositories } = setup();
  integrations.seed(connectedIntegration());
  repositories.seed("user-1", { selected: true });
  repositories.seed("user-1", { selected: false });

  const status = await getGitHubConnection("user-1", deps);
  assert.equal(status.configured, true);
  assert.equal(status.connected, true);
  assert.equal(status.account?.login, sampleViewer.login);
  assert.equal(status.repositoryCount, 2);
  assert.equal(status.selectedCount, 1);

  const serialized = JSON.stringify(status);
  assert.ok(!serialized.includes("gho_stored_token"));
  assert.ok(!serialized.includes("accessToken"));
  assert.ok(!serialized.includes("refreshToken"));
  assert.ok(!serialized.includes(KEY));
});

test("status reports an unconfigured deployment without leaking env values", async () => {
  const { deps } = setup({ GITHUB_OAUTH_CLIENT_SECRET: undefined });
  const status = await getGitHubConnection("user-1", deps);
  assert.equal(status.configured, false);
  assert.equal(status.connected, false);
  assert.equal(status.account, null);
});

test("disconnect revokes at GitHub, deletes the row and keeps the cache", async () => {
  const { deps, integrations, repositories, githubClient } = setup();
  integrations.seed(connectedIntegration());
  repositories.seed("user-1", { selected: true });
  repositories.seed("user-1", { selected: false });

  const result = await disconnectGitHub("user-1", deps);
  assert.equal(result.disconnected, true);
  assert.equal(result.revokedAtGitHub, true);
  assert.equal(result.retainedRepositoryCount, 2);
  assert.equal(await integrations.findByProvider("user-1", GITHUB_PROVIDER), null);
  assert.equal(githubClient.revokeCalls.length, 1);
  assert.equal(githubClient.revokeCalls[0]!.clientId, "Iv1.testclientid");
  // The plaintext token is what gets revoked — never the envelope.
  assert.ok(!githubClient.revokeCalls[0]!.accessToken.startsWith("v1:"));

  // Cache and selections survive; only the pointer is cleared.
  assert.equal(repositories.documents.length, 2);
  assert.ok(repositories.documents.every((doc) => doc.integrationId === null));
  assert.ok(repositories.documents.some((doc) => doc.selected));
});

test("disconnect is idempotent and survives a failed revocation", async () => {
  const { deps, integrations, githubClient } = setup();
  integrations.seed(connectedIntegration());
  githubClient.revokeResult = false;

  const first = await disconnectGitHub("user-1", deps);
  assert.equal(first.disconnected, true);
  assert.equal(first.revokedAtGitHub, false);

  const second = await disconnectGitHub("user-1", deps);
  assert.equal(second.disconnected, true);
  assert.equal(integrations.removed.length, 1); // only one real row existed
});
