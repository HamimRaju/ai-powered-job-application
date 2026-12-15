import { ObjectId } from "mongodb";
import {
  GITHUB_CALLBACK_PATH,
  GITHUB_LANDING_PATH,
  GITHUB_OAUTH_COOKIE_NAME,
  GITHUB_PROVIDER,
  githubConnectQuerySchema,
  githubRepositoryListQuerySchema,
  githubRepositoryPatchSchema,
  type GitHubAccess,
  type GitHubCallbackOutcome,
  type GitHubConnectionDto,
  type GitHubConnectQuery,
  type GitHubEvidenceDto,
  type GitHubEvidenceItemDto,
  type GitHubRepositoryDto,
  type GitHubRepositoryListDto,
  type GitHubRepositoryPatch,
  type GitHubSyncResultDto,
} from "../../contracts/integrations";
import { decodeCursor, encodeCursor } from "../../cursor";
import { getServerEnv } from "../../env/server";
import { AppError, DuplicateKeyError } from "../../errors";
import { parseObjectId } from "../../object-id";
import { zodValidationError } from "../../validation";
import {
  createGitHubHttpClient,
  GitHubApiError,
  type GitHubClient,
  type GitHubRepoPayload,
  type GitHubRepositoryPage,
} from "./github-api";
import { createMongoGitHubRepositoryRepository } from "./github-repository.repository";
import type {
  GitHubRepositoryDocument,
  GitHubRepositoryRepository,
  GitHubRepositorySyncRow,
} from "./github-repository.types";
import { createMongoIntegrationRepository } from "./integration.repository";
import type {
  IntegrationDocument,
  IntegrationRepository,
} from "./integration.types";
import {
  createGitHubOAuthState,
  matchesStateNonce,
  verifyGitHubOAuthState,
} from "./oauth-state";
import {
  decryptSecret,
  encryptSecret,
  TOKEN_ENCRYPTION_ALG,
  TOKEN_KEY_VERSION,
} from "./token-crypto";

/**
 * GitHub connection service (INTEGRATIONS §4).
 *
 * Everything credential-bearing happens here, server-side: the OAuth code
 * exchange, the AES-256-GCM envelopes, the API calls and the revocation.
 * The route handlers only ever see outcomes, DTOs and redirect codes —
 * never a token (SECURITY §6.2).
 */
export type GithubServiceEnv = {
  NODE_ENV: string;
  BETTER_AUTH_SECRET: string;
  NEXT_PUBLIC_APP_URL: string;
  GITHUB_OAUTH_CLIENT_ID?: string;
  GITHUB_OAUTH_CLIENT_SECRET?: string;
  APP_ENCRYPTION_KEY?: string;
};

export type GithubServiceDeps = {
  env?: GithubServiceEnv;
  integrationRepository?: IntegrationRepository;
  githubRepository?: GitHubRepositoryRepository;
  githubClient?: GitHubClient;
  now?: () => Date;
};

export type GitHubCallbackInput = {
  /** Session-derived CareerPilot user; null when the session is gone. */
  userId: string | null;
  params: {
    code?: string | null;
    state?: string | null;
    error?: string | null;
  };
  /** Raw one-time state cookie value (null when absent/expired). */
  cookieValue: string | null;
};

export type GitHubCallbackResult = {
  outcome: GitHubCallbackOutcome;
  sync: GitHubSyncResultDto | null;
};

/** Cookie attributes for the one-time OAuth state (route applies them). */
export type GitHubOAuthCookieOptions = {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  path: string;
  maxAge: number;
};

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

function requireUser(userId: string): void {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
}

function isConfigured(env: GithubServiceEnv): boolean {
  return Boolean(
    env.GITHUB_OAUTH_CLIENT_ID &&
      env.GITHUB_OAUTH_CLIENT_SECRET &&
      env.APP_ENCRYPTION_KEY &&
      env.APP_ENCRYPTION_KEY.length >= 32,
  );
}

function requireCredentials(env: GithubServiceEnv): {
  clientId: string;
  clientSecret: string;
} {
  if (!env.GITHUB_OAUTH_CLIENT_ID || !env.GITHUB_OAUTH_CLIENT_SECRET) {
    throw new AppError(
      "CONFIGURATION_ERROR",
      "GitHub connection is not configured on this deployment.",
      503,
    );
  }
  return {
    clientId: env.GITHUB_OAUTH_CLIENT_ID,
    clientSecret: env.GITHUB_OAUTH_CLIENT_SECRET,
  };
}

function requireEncryptionKey(env: GithubServiceEnv): string {
  if (!env.APP_ENCRYPTION_KEY || env.APP_ENCRYPTION_KEY.length < 32) {
    throw new AppError(
      "CONFIGURATION_ERROR",
      "Token encryption is not configured on this deployment.",
      503,
    );
  }
  return env.APP_ENCRYPTION_KEY;
}

/** Fixed callback URL — derived from the app URL, never from a request. */
function callbackUri(env: GithubServiceEnv): string {
  return new URL(GITHUB_CALLBACK_PATH, env.NEXT_PUBLIC_APP_URL).toString();
}

function resolveDeps(deps: GithubServiceDeps): {
  env: GithubServiceEnv;
  integrations: IntegrationRepository;
  repositories: GitHubRepositoryRepository;
  client: GitHubClient;
  now: () => Date;
} {
  return {
    env: deps.env ?? getServerEnv(),
    integrations:
      deps.integrationRepository ?? createMongoIntegrationRepository(),
    repositories: deps.githubRepository ?? createMongoGitHubRepositoryRepository(),
    client: deps.githubClient ?? createGitHubHttpClient(),
    now: deps.now ?? (() => new Date()),
  };
}

/**
 * Private access requires **both** an explicit `access=private` opt-in during
 * this connection *and* an actual `repo` grant in the stored scopes — GitHub
 * may silently carry older, broader scopes into a later flow, and the app
 * never treats an inherited grant as fresh consent (INTEGRATIONS §4.3).
 */
function privateAccessGranted(integration: IntegrationDocument | null): boolean {
  if (!integration || integration.status !== "connected") return false;
  return (
    integration.config?.github?.privateAccess === true &&
    integration.scopes.includes("repo")
  );
}

/**
 * Evidence text is provider-supplied and therefore untrusted: strip control
 * characters (keeping newlines/tabs) and enforce the schema's length caps so
 * a hostile description cannot smuggle instructions or break a prompt.
 */
function sanitizeEvidenceText(value: string | null, max: number): string | null {
  if (value === null) return null;
  const cleaned = value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
  if (!cleaned) return null;
  return cleaned.slice(0, max);
}

function toRepositoryDto(
  document: GitHubRepositoryDocument,
  lastSuccessAt: Date | null,
): GitHubRepositoryDto {
  const stale =
    lastSuccessAt !== null && document.lastSyncedAt.getTime() < lastSuccessAt.getTime();
  return {
    id: document._id.toHexString(),
    githubId: document.githubId,
    fullName: document.fullName,
    name: document.name,
    description: document.description,
    htmlUrl: document.htmlUrl,
    language: document.language,
    topics: document.topics,
    stars: document.stars,
    isPrivate: document.isPrivate,
    isFork: document.isFork,
    isArchived: document.isArchived,
    defaultBranch: document.defaultBranch,
    selected: document.selected,
    selectedAt: document.selectedAt ? document.selectedAt.toISOString() : null,
    lastSyncedAt: document.lastSyncedAt.toISOString(),
    githubUpdatedAt: document.githubUpdatedAt
      ? document.githubUpdatedAt.toISOString()
      : null,
    stale,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  };
}

function mapGitHubError(error: unknown, fallbackMessage: string): AppError {
  if (error instanceof GitHubApiError) {
    switch (error.kind) {
      case "rate_limited":
        return new AppError(
          "RATE_LIMITED",
          "GitHub is rate limiting requests right now. Please try again later.",
          429,
          {
            resetAt: error.resetAt ? error.resetAt.toISOString() : null,
            remaining: error.remaining,
          },
        );
      case "unauthorized":
        return new AppError(
          "INTEGRATION_REAUTH_REQUIRED",
          "GitHub no longer accepts this connection. Reconnect to continue.",
          409,
        );
      case "network":
      case "provider_error":
      case "invalid_response":
        return new AppError("UPSTREAM_ERROR", fallbackMessage, 502);
      default:
        return new AppError("UPSTREAM_ERROR", fallbackMessage, 502);
    }
  }
  return new AppError("UPSTREAM_ERROR", fallbackMessage, 502);
}

async function recordOutcomeSilently(
  integrations: IntegrationRepository,
  userId: string,
  outcome: { lastOutcome: string; success: boolean; at: Date; status?: "connected" | "reauth_required" | "error" },
): Promise<void> {
  try {
    await integrations.recordOutcome(userId, GITHUB_PROVIDER, outcome);
  } catch {
    // Outcome bookkeeping must never mask the real error.
  }
}

/* ------------------------------------------------------------------ *
 * Cookie helpers (applied by the route handlers)
 * ------------------------------------------------------------------ */

export function githubOAuthCookieName(): string {
  return GITHUB_OAUTH_COOKIE_NAME;
}

export function githubOAuthCookieOptions(
  env: GithubServiceEnv = getServerEnv(),
): GitHubOAuthCookieOptions {
  return {
    httpOnly: true,
    // `lax` is required: the cookie must survive GitHub's top-level redirect.
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    // Scoped to the callback path so it is never sent to any other route.
    path: GITHUB_CALLBACK_PATH,
    maxAge: 600,
  };
}

export function githubOAuthClearCookieOptions(
  env: GithubServiceEnv = getServerEnv(),
): GitHubOAuthCookieOptions {
  return { ...githubOAuthCookieOptions(env), maxAge: 0 };
}

/**
 * Fixed landing screen with only whitelisted query keys (never user input).
 * The app URL comes from the server env — a request can never influence it,
 * so this can never become an open redirect.
 */
export function githubLandingUrl(
  outcome: GitHubCallbackOutcome,
  extra: Record<string, string> = {},
): URL {
  const env = getServerEnv();
  const url = new URL(GITHUB_LANDING_PATH, env.NEXT_PUBLIC_APP_URL);
  url.searchParams.set("github", outcome);
  for (const [key, value] of Object.entries(extra)) {
    url.searchParams.set(key, value);
  }
  return url;
}

/* ------------------------------------------------------------------ *
 * Connection status
 * ------------------------------------------------------------------ */

export async function getGitHubConnection(
  userId: string,
  deps: GithubServiceDeps = {},
): Promise<GitHubConnectionDto> {
  requireUser(userId);
  const { env, integrations, repositories } = resolveDeps(deps);
  const integration = await integrations.findByProvider(userId, GITHUB_PROVIDER);
  const includePrivate = privateAccessGranted(integration);
  const counts = await repositories.counts(userId, {
    includePrivate,
    lastSyncedAt: integration?.lastSuccessAt ?? null,
  });

  const account = integration?.config?.github;
  return {
    configured: isConfigured(env),
    connected: Boolean(integration && integration.status === "connected"),
    status: integration?.status ?? null,
    account: account
      ? {
          githubId: account.githubId,
          login: account.login,
          name: account.name,
          avatarUrl: account.avatarUrl,
          profileUrl: account.profileUrl,
        }
      : null,
    scopes: integration?.scopes ?? [],
    privateAccess: includePrivate,
    connectedAt: integration?.connectedAt
      ? integration.connectedAt.toISOString()
      : null,
    lastSuccessAt: integration?.lastSuccessAt
      ? integration.lastSuccessAt.toISOString()
      : null,
    lastOutcome: integration?.lastOutcome ?? null,
    consecutiveFailures: integration?.consecutiveFailures ?? 0,
    repositoryCount: counts.total,
    selectedCount: counts.selected,
    staleCount: counts.stale,
  };
}

/* ------------------------------------------------------------------ *
 * OAuth: start
 * ------------------------------------------------------------------ */

export type GitHubAuthorizeSession = {
  authorizeUrl: string;
  access: GitHubAccess;
  cookie: {
    name: string;
    value: string;
    options: GitHubOAuthCookieOptions;
  };
};

export async function startGitHubOAuth(
  userId: string,
  rawQuery: unknown,
  deps: GithubServiceDeps = {},
): Promise<GitHubAuthorizeSession> {
  requireUser(userId);
  const { env, client } = resolveDeps(deps);
  const parsed = githubConnectQuerySchema.safeParse(rawQuery);
  if (!parsed.success) throw zodValidationError(parsed.error, "connect query");
  const query: GitHubConnectQuery = parsed.data;

  const { clientId } = requireCredentials(env);
  if (!env.APP_ENCRYPTION_KEY || env.APP_ENCRYPTION_KEY.length < 32) {
    throw new AppError(
      "CONFIGURATION_ERROR",
      "Token encryption is not configured on this deployment.",
      503,
    );
  }

  const { state, cookieValue, codeChallenge } = createGitHubOAuthState({
    userId,
    access: query.access,
    secret: env.BETTER_AUTH_SECRET,
    now: deps.now ? deps.now() : undefined,
  });

  const authorizeUrl = client.buildAuthorizeUrl({
    clientId,
    redirectUri: callbackUri(env),
    state,
    codeChallenge,
    access: query.access,
  });

  return {
    authorizeUrl,
    access: query.access,
    cookie: {
      name: GITHUB_OAUTH_COOKIE_NAME,
      value: cookieValue,
      options: githubOAuthCookieOptions(env),
    },
  };
}

/* ------------------------------------------------------------------ *
 * OAuth: callback
 * ------------------------------------------------------------------ */

export async function handleGitHubCallback(
  input: GitHubCallbackInput,
  deps: GithubServiceDeps = {},
): Promise<GitHubCallbackResult> {
  const { env, integrations, repositories, client, now } = resolveDeps(deps);
  const noSync: GitHubSyncResultDto | null = null;

  // 1. The flow is only ever finished by the session that started it —
  //    GitHub is an integration, never a sign-in method (§4.1).
  if (!input.userId) return { outcome: "session_required", sync: noSync };
  const userId = input.userId;

  // 2. Missing deployment configuration never reaches GitHub.
  if (!isConfigured(env)) return { outcome: "not_configured", sync: noSync };

  // 3. A denied authorization is a normal, safe outcome.
  if (input.params.error) {
    return {
      outcome: input.params.error === "access_denied" ? "denied" : "error",
      sync: noSync,
    };
  }

  // 4. One-time state: the HttpOnly cookie must be present, well formed,
  //    unexpired and must match the `state` GitHub echoed back.
  if (!input.cookieValue) return { outcome: "missing_state", sync: noSync };
  const verification = verifyGitHubOAuthState(
    input.cookieValue,
    env.BETTER_AUTH_SECRET,
    deps.now ? deps.now() : undefined,
  );
  if (!verification.ok) {
    return {
      outcome: verification.reason === "expired" ? "expired_state" : "state_mismatch",
      sync: noSync,
    };
  }
  if (!matchesStateNonce(input.params.state, verification.state.n)) {
    return { outcome: "state_mismatch", sync: noSync };
  }
  if (verification.state.u !== input.userId) {
    return { outcome: "state_mismatch", sync: noSync };
  }

  // 5. Authorization code → token, exchanged server-side only.
  if (!input.params.code) return { outcome: "missing_code", sync: noSync };
  const { clientId, clientSecret } = requireCredentials(env);
  const encryptionKey = requireEncryptionKey(env);

  let accessToken: string;
  let refreshToken: string | null;
  let expiresIn: number | null;
  let grantedScopes: string[];
  try {
    const token = await client.exchangeCode({
      clientId,
      clientSecret,
      code: input.params.code,
      redirectUri: callbackUri(env),
      codeVerifier: verification.state.verifier,
    });
    accessToken = token.accessToken;
    refreshToken = token.refreshToken;
    expiresIn = token.expiresIn;
    grantedScopes = token.scope;
  } catch {
    // Codes are single-use at GitHub; a replay or an expired code lands here.
    return { outcome: "exchange_failed", sync: noSync };
  }

  // 6. Revalidate the identity with every new token (GitHub's guidance) so
  //    account data can never be mixed up between sign-ins.
  let viewer: Awaited<ReturnType<GitHubClient["fetchViewer"]>>;
  try {
    viewer = await client.fetchViewer(accessToken);
  } catch {
    return { outcome: "identity_failed", sync: noSync };
  }

  const timestamp = now();
  const existing = await integrations.findByProvider(userId, GITHUB_PROVIDER);
  const previousAccount = existing?.config?.github;

  // 7. Privacy: a *different* GitHub account never inherits the previous
  //    account's cached repository rows (D-32 lifecycle decision).
  if (previousAccount && previousAccount.githubId !== viewer.id) {
    try {
      await repositories.deleteAllForUser(userId);
    } catch {
      // A failed cache reset must not block the connection itself.
    }
  }

  const privateAccess =
    verification.state.access === "private" && grantedScopes.includes("repo");

  const document: IntegrationDocument = {
    _id: new ObjectId(),
    userId,
    provider: GITHUB_PROVIDER,
    status: "connected",
    scopes: grantedScopes,
    accessTokenEncrypted: encryptSecret(accessToken, encryptionKey),
    refreshTokenEncrypted: refreshToken
      ? encryptSecret(refreshToken, encryptionKey)
      : null,
    apiKeyEncrypted: null,
    tokenExpiresAt: expiresIn
      ? new Date(timestamp.getTime() + expiresIn * 1000)
      : null,
    encryptionMeta: { alg: TOKEN_ENCRYPTION_ALG, keyVersion: TOKEN_KEY_VERSION },
    config: {
      github: {
        githubId: viewer.id,
        login: viewer.login,
        name: viewer.name,
        avatarUrl: viewer.avatarUrl,
        profileUrl: viewer.profileUrl,
        privateAccess,
      },
    },
    lastOutcome: "connected",
    lastSuccessAt: existing?.lastSuccessAt ?? null,
    consecutiveFailures: 0,
    connectedAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  try {
    await integrations.upsertConnected(userId, document);
  } catch (error) {
    if (error instanceof DuplicateKeyError) {
      throw new AppError(
        "CONFLICT",
        "The GitHub connection changed while it was being saved. Please try again.",
        409,
      );
    }
    throw error;
  }

  // 8. Refresh on connect (INTEGRATIONS §4.4) — best effort: the
  //    connection is already valid even if this first sync fails.
  try {
    const sync = await syncGitHubRepositories(userId, deps);
    return { outcome: "connected", sync };
  } catch {
    await recordOutcomeSilently(integrations, userId, {
      lastOutcome: "sync_failed",
      success: false,
      at: now(),
    });
    return { outcome: "connected_sync_failed", sync: noSync };
  }
}

/* ------------------------------------------------------------------ *
 * Synchronization
 * ------------------------------------------------------------------ */

function toSyncRow(payload: GitHubRepoPayload): GitHubRepositorySyncRow {
  return {
    githubId: payload.id,
    fullName: payload.fullName.slice(0, 200),
    name: payload.name.slice(0, 100),
    description: payload.description
      ? payload.description.slice(0, 1000)
      : null,
    htmlUrl: payload.htmlUrl.slice(0, 500),
    language: payload.language ? payload.language.slice(0, 50) : null,
    topics: payload.topics.slice(0, 50).map((topic) => topic.slice(0, 100)),
    stars: Math.max(0, payload.stars),
    isPrivate: payload.isPrivate,
    isFork: payload.isFork,
    isArchived: payload.isArchived,
    defaultBranch: payload.defaultBranch
      ? payload.defaultBranch.slice(0, 255)
      : null,
    githubUpdatedAt: payload.updatedAt,
  };
}

/** Decrypts the stored access token, refreshing first when it has expired. */
async function resolveAccessToken(
  userId: string,
  integration: IntegrationDocument,
  deps: GithubServiceDeps,
): Promise<string> {
  const { env, integrations, client, now } = resolveDeps(deps);
  const encryptionKey = requireEncryptionKey(env);
  const { clientId, clientSecret } = requireCredentials(env);

  const unusable = async (): Promise<never> => {
    await recordOutcomeSilently(integrations, userId, {
      lastOutcome: "reauth_required",
      success: false,
      at: now(),
      status: "reauth_required",
    });
    throw new AppError(
      "INTEGRATION_REAUTH_REQUIRED",
      "GitHub credentials are no longer valid. Reconnect to continue.",
      409,
    );
  };

  if (!integration.accessTokenEncrypted) return unusable();

  const notExpired =
    !integration.tokenExpiresAt || integration.tokenExpiresAt.getTime() > now().getTime();

  let accessToken: string;
  try {
    accessToken = decryptSecret(integration.accessTokenEncrypted, encryptionKey);
  } catch {
    return unusable();
  }
  if (notExpired) return accessToken;

  // Expiring-token path: rotate server-side and store the new pair
  // atomically because GitHub refresh tokens rotate on every use.
  if (!integration.refreshTokenEncrypted) return unusable();
  let refreshToken: string;
  try {
    refreshToken = decryptSecret(integration.refreshTokenEncrypted, encryptionKey);
  } catch {
    return unusable();
  }

  try {
    const rotated = await client.refreshAccessToken({
      clientId,
      clientSecret,
      refreshToken,
    });
    await integrations.updateTokens(userId, GITHUB_PROVIDER, {
      accessTokenEncrypted: encryptSecret(rotated.accessToken, encryptionKey),
      refreshTokenEncrypted: rotated.refreshToken
        ? encryptSecret(rotated.refreshToken, encryptionKey)
        : integration.refreshTokenEncrypted,
      tokenExpiresAt: rotated.expiresIn
        ? new Date(now().getTime() + rotated.expiresIn * 1000)
        : null,
      encryptionMeta: { alg: TOKEN_ENCRYPTION_ALG, keyVersion: TOKEN_KEY_VERSION },
    });
    return rotated.accessToken;
  } catch (error) {
    if (error instanceof GitHubApiError && error.kind === "network") {
      // A network blip is not a credential failure — do not force reauth.
      throw mapGitHubError(error, "GitHub could not be reached while refreshing the connection.");
    }
    return unusable();
  }
}

export async function syncGitHubRepositories(
  userId: string,
  deps: GithubServiceDeps = {},
): Promise<GitHubSyncResultDto> {
  requireUser(userId);
  const { integrations, repositories, client, now } = resolveDeps(deps);

  const integration = await integrations.findByProvider(userId, GITHUB_PROVIDER);
  if (!integration || integration.status !== "connected") {
    throw new AppError("CONFLICT", "GitHub is not connected.", 409);
  }

  const includePrivate = privateAccessGranted(integration);
  const accessToken = await resolveAccessToken(userId, integration, deps);

  const startedAt = now();
  let page: GitHubRepositoryPage;
  try {
    page = await client.listRepositories(accessToken, { includePrivate });
  } catch (error) {
    await recordOutcomeSilently(integrations, userId, {
      lastOutcome:
        error instanceof GitHubApiError && error.kind === "rate_limited"
          ? "rate_limited"
          : "sync_failed",
      success: false,
      at: startedAt,
      ...(error instanceof GitHubApiError && error.kind === "unauthorized"
        ? { status: "reauth_required" as const }
        : {}),
    });
    throw mapGitHubError(error, "GitHub repositories could not be synchronized.");
  }

  // One shared timestamp per run: a row refreshed by this sync always has
  // `lastSyncedAt === lastSuccessAt`, which is exactly the staleness rule.
  const syncedAt = now();
  // Defensive dedupe by the stable provider id: a provider quirk (or an
  // overlapping page) must never create two rows for one repository.
  const seenIds = new Set<number>();
  const rows: GitHubRepositorySyncRow[] = [];
  for (const payload of page.items) {
    if (seenIds.has(payload.id)) continue;
    seenIds.add(payload.id);
    rows.push(toSyncRow(payload));
  }
  try {
    await repositories.upsertSynced(userId, integration._id, rows, syncedAt);
  } catch {
    await recordOutcomeSilently(integrations, userId, {
      lastOutcome: "sync_failed",
      success: false,
      at: startedAt,
    });
    throw new AppError(
      "DATABASE_UNAVAILABLE",
      "Repositories could not be saved. Please try again.",
      503,
    );
  }

  await integrations.recordOutcome(userId, GITHUB_PROVIDER, {
    lastOutcome: "succeeded",
    success: true,
    at: syncedAt,
  });

  const counts = await repositories.counts(userId, {
    includePrivate,
    lastSyncedAt: syncedAt,
  });

  return {
    syncedCount: rows.length,
    fetchedCount: page.items.length,
    staleCount: counts.stale,
    lastSyncedAt: syncedAt.toISOString(),
    privateAccess: includePrivate,
    rateLimit: {
      remaining: page.rateLimit.remaining,
      resetAt: page.rateLimit.resetAt ? page.rateLimit.resetAt.toISOString() : null,
    },
    truncated: page.truncated,
  };
}

/* ------------------------------------------------------------------ *
 * Repository list / selection
 * ------------------------------------------------------------------ */

export async function listGitHubRepositories(
  userId: string,
  rawQuery: unknown,
  deps: GithubServiceDeps = {},
): Promise<GitHubRepositoryListDto> {
  requireUser(userId);
  const { integrations, repositories } = resolveDeps(deps);

  const parsed = githubRepositoryListQuerySchema.safeParse(rawQuery);
  if (!parsed.success) throw zodValidationError(parsed.error, "repository query");

  let cursor: { v: string | null; i: string } | null = null;
  if (parsed.data.cursor) {
    cursor = decodeCursor(parsed.data.cursor);
    if (!cursor) {
      throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
    }
  }

  const integration = await integrations.findByProvider(userId, GITHUB_PROVIDER);
  const includePrivate = privateAccessGranted(integration);

  const page = await repositories.list(userId, {
    query: parsed.data,
    includePrivate,
    cursor,
  });
  const [languages, counts] = await Promise.all([
    repositories.listLanguages(userId, { includePrivate }),
    repositories.counts(userId, {
      includePrivate,
      lastSyncedAt: integration?.lastSuccessAt ?? null,
    }),
  ]);

  const lastSuccessAt = integration?.lastSuccessAt ?? null;
  return {
    items: page.items.map((document) => toRepositoryDto(document, lastSuccessAt)),
    nextCursor: page.nextCursor
      ? encodeCursor({ v: page.nextCursor.v, i: page.nextCursor.i })
      : null,
    languages,
    totalCount: counts.total,
    selectedCount: counts.selected,
    connected: Boolean(integration && integration.status === "connected"),
    privateAccess: includePrivate,
  };
}

export async function setGitHubRepositorySelection(
  userId: string,
  repositoryId: string,
  rawBody: unknown,
  deps: GithubServiceDeps = {},
): Promise<GitHubRepositoryDto> {
  requireUser(userId);
  const { integrations, repositories } = resolveDeps(deps);
  const id = parseObjectId(repositoryId, "repositoryId");

  const parsed = githubRepositoryPatchSchema.safeParse(rawBody);
  if (!parsed.success) throw zodValidationError(parsed.error, "repository fields");
  const patch: GitHubRepositoryPatch = parsed.data;

  const integration = await integrations.findByProvider(userId, GITHUB_PROVIDER);
  const includePrivate = privateAccessGranted(integration);

  const existing = await repositories.findById(userId, id, { includePrivate });
  if (!existing) {
    // Identical 404 for missing and foreign rows — no existence oracle.
    throw new AppError("NOT_FOUND", "Repository not found.", 404);
  }

  const updated = await repositories.setSelected(
    userId,
    id,
    patch.selected,
    patch.expectedUpdatedAt ? new Date(patch.expectedUpdatedAt) : null,
  );

  if (!updated) {
    const fresh = await repositories.findById(userId, id, { includePrivate });
    if (!fresh) throw new AppError("NOT_FOUND", "Repository not found.", 404);
    throw new AppError(
      "CONFLICT",
      "This repository changed while you were editing. Refresh and try again.",
      409,
      { updatedAt: fresh.updatedAt.toISOString() },
    );
  }

  return toRepositoryDto(updated, integration?.lastSuccessAt ?? null);
}

/* ------------------------------------------------------------------ *
 * Disconnect
 * ------------------------------------------------------------------ */

export type GitHubDisconnectResult = {
  disconnected: true;
  /** Cached rows kept by the §4.7 default-disconnect decision. */
  retainedRepositoryCount: number;
  /** True when GitHub's own revocation endpoint accepted the token. */
  revokedAtGitHub: boolean;
};

export async function disconnectGitHub(
  userId: string,
  deps: GithubServiceDeps = {},
): Promise<GitHubDisconnectResult> {
  requireUser(userId);
  const { env, integrations, repositories, client } = resolveDeps(deps);

  const integration = await integrations.findByProvider(userId, GITHUB_PROVIDER);
  const counts = await repositories.counts(userId, {
    includePrivate: false,
    lastSyncedAt: null,
  });
  if (!integration) {
    // Idempotent: "already disconnected" is a successful teardown.
    return {
      disconnected: true,
      retainedRepositoryCount: counts.total,
      revokedAtGitHub: false,
    };
  }

  // Provider-side revocation (INTEGRATIONS §4.7 step 2) — best effort and
  // never allowed to block the local teardown.
  let revokedAtGitHub = false;
  if (isConfigured(env) && integration.accessTokenEncrypted) {
    try {
      const { clientId, clientSecret } = requireCredentials(env);
      const encryptionKey = requireEncryptionKey(env);
      const accessToken = decryptSecret(
        integration.accessTokenEncrypted,
        encryptionKey,
      );
      revokedAtGitHub = await client.revokeToken(
        clientId,
        clientSecret,
        accessToken,
      );
    } catch {
      revokedAtGitHub = false;
    }
  }

  await integrations.remove(userId, GITHUB_PROVIDER);
  await repositories.clearIntegrationRef(userId);

  const retained = await repositories.counts(userId, {
    includePrivate: false,
    lastSyncedAt: null,
  });

  return {
    disconnected: true,
    retainedRepositoryCount: retained.total,
    revokedAtGitHub,
  };
}

/* ------------------------------------------------------------------ *
 * AI evidence boundary (consumed by the Step 21 AI layer)
 * ------------------------------------------------------------------ */

export const GITHUB_EVIDENCE_MAX_DESCRIPTION = 1000;
export const GITHUB_EVIDENCE_MAX_NAME = 100;

/**
 * Selected-repository evidence for AI workflows (W2.3 / W2.5; consumed by
 * the AI service behind the separate D-47 sharing consent as unverified
 * supplementary context — never as verified profile evidence).
 *
 * Privacy boundary, enforced here so no caller can bypass it:
 *
 * - only rows with `selected = true` are ever returned;
 * - private rows require an active, explicitly granted `repo` consent;
 * - an absent/disconnected integration returns an empty list, so AI
 *   proceeds with profile + CV only (DATA_LIFECYCLE W2.3);
 * - nothing is inferred: no responsibilities, no ownership claims, no
 *   popularity signals beyond the raw metadata fields themselves.
 */
export async function getSelectedGitHubEvidence(
  userId: string,
  deps: GithubServiceDeps = {},
): Promise<GitHubEvidenceDto> {
  requireUser(userId);
  const { integrations, repositories } = resolveDeps(deps);

  const integration = await integrations.findByProvider(userId, GITHUB_PROVIDER);
  const connected = Boolean(integration && integration.status === "connected");
  const includePrivate = privateAccessGranted(integration);

  if (!connected) {
    return {
      items: [],
      connected: false,
      privateAccess: false,
      untrustedSource: true,
    };
  }

  const rows = await repositories.listSelected(userId, { includePrivate });
  const items: GitHubEvidenceItemDto[] = rows.map((row) => ({
    evidenceId: `G-${row.githubId}`,
    githubId: row.githubId,
    fullName: sanitizeEvidenceText(row.fullName, 200) ?? row.fullName,
    name: sanitizeEvidenceText(row.name, GITHUB_EVIDENCE_MAX_NAME) ?? row.name,
    description: sanitizeEvidenceText(
      row.description,
      GITHUB_EVIDENCE_MAX_DESCRIPTION,
    ),
    language: sanitizeEvidenceText(row.language, 50),
    topics: row.topics
      .map((topic) => sanitizeEvidenceText(topic, 100))
      .filter((topic): topic is string => topic !== null)
      .slice(0, 50),
    stars: row.stars,
    isPrivate: row.isPrivate,
    htmlUrl: row.htmlUrl,
    selectedAt: row.selectedAt ? row.selectedAt.toISOString() : null,
  }));

  return {
    items,
    connected,
    privateAccess: includePrivate,
    untrustedSource: true,
  };
}
