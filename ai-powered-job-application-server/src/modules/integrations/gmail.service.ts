import { randomBytes, timingSafeEqual } from "node:crypto";
import { ObjectId } from "mongodb";
import { applicationListQuerySchema } from "../../contracts/applications";
import {
  GMAIL_CALLBACK_OUTCOMES,
  GMAIL_CALLBACK_PATH,
  GMAIL_LANDING_PATH,
  GMAIL_OAUTH_COOKIE_NAME,
  GMAIL_OAUTH_STATE_TTL_SECONDS,
  GMAIL_PROVIDER,
  GMAIL_READONLY_SCOPE,
  GMAIL_SEND_SCOPE,
  type GmailCallbackOutcome,
  type GmailConnectionDto,
  type GmailCursorState,
  type GmailDisconnectResultDto,
  type GmailSyncResultDto,
  type GmailSyncRunDto,
  type GmailSyncStateDto,
  type GmailSyncStatusDto,
  type GmailSyncTrigger,
  type GmailSyncRunType,
  type ScheduledGmailSyncResultDto,
} from "../../contracts/gmail";
import { getServerEnv } from "../../env/server";
import { AppError, DuplicateKeyError } from "../../errors";
import { createMongoApplicationRepository } from "../applications/application.repository";
import type { ApplicationRepository } from "../applications/application.types";
import { createMongoJobRepository } from "../jobs/job.repository";
import type { JobRepository } from "../jobs/job.types";
import {
  createMongoCommunicationRepository,
} from "../communications/communication.repository";
import type {
  CommunicationDocument,
  CommunicationRepository,
} from "../communications/communication.types";
import {
  createMongoEmailSyncStateRepository,
  createMongoSyncRunRepository,
  ZERO_SYNC_COUNTERS,
  type EmailSyncStateDocument,
  type SyncRunCounters,
  type SyncRunDocument,
  type EmailSyncStateRepository,
  type SyncRunRepository,
} from "../communications/email-sync.repository";
import {
  matchMessage,
  normalizeEmail,
  type MatchingContext,
} from "../communications/matching";
import { createMongoRecruiterRepository } from "../recruiters/recruiter.repository";
import type { RecruiterRepository } from "../recruiters/recruiter.types";
import {
  createGmailHttpClient,
  GmailApiError,
  GMAIL_HISTORY_PAGE_SIZE,
  GMAIL_INITIAL_QUERY,
  GMAIL_LIST_PAGE_SIZE,
  GMAIL_MAX_HISTORY_PAGES,
  GMAIL_MAX_LIST_PAGES,
  type GmailClient,
  type GmailMessagePayload,
  type GmailMessageRef,
  type GmailProfile,
} from "./gmail-api";
import { createMongoIntegrationRepository } from "./integration.repository";
import type {
  IntegrationDocument,
  IntegrationRepository,
} from "./integration.types";
import {
  createGmailOAuthState,
  matchesStateNonce,
  verifyGmailOAuthState,
} from "./oauth-state";
import {
  decryptSecret,
  encryptSecret,
  TOKEN_ENCRYPTION_ALG,
  TOKEN_KEY_VERSION,
} from "./token-crypto";

/**
 * Gmail connection + synchronization service (INTEGRATIONS §3/§8, Step 23).
 *
 * Everything credential-bearing happens here, server-side: the OAuth code
 * exchange, AES-256-GCM token envelopes (D-17), token refresh, paginated
 * initial/incremental sync under the `emailSyncStates` lock, dedupe by
 * `(integrationId, gmailMessageId)`, deterministic matching, and revocation.
 * Route handlers only ever see outcomes and DTOs — never a token.
 *
 * Scheduling is deliberately absent: sync is manual or post-OAuth only.
 * The 15-minute external scheduler belongs to Step 24 (D-06).
 */
export type GmailServiceEnv = {
  NODE_ENV: string;
  BETTER_AUTH_SECRET: string;
  NEXT_PUBLIC_APP_URL: string;
  GMAIL_OAUTH_CLIENT_ID?: string;
  GMAIL_OAUTH_CLIENT_SECRET?: string;
  APP_ENCRYPTION_KEY?: string;
  SYNC_TOKEN?: string;
};

export type GmailServiceDeps = {
  env?: GmailServiceEnv;
  integrations?: IntegrationRepository;
  communications?: CommunicationRepository;
  syncStates?: EmailSyncStateRepository;
  syncRuns?: SyncRunRepository;
  gmailClient?: GmailClient;
  recruiters?: RecruiterRepository;
  applications?: ApplicationRepository;
  jobs?: JobRepository;
  now?: () => Date;
};

export type GmailCallbackInput = {
  userId: string | null;
  params: {
    code?: string | null;
    state?: string | null;
    error?: string | null;
  };
  cookieValue: string | null;
};

export type GmailCallbackResult = {
  outcome: GmailCallbackOutcome;
  sync: GmailSyncResultDto | null;
  /** Whitelisted post-flow path (Step 24 send authorization → /communications). */
  landingPath?: string;
};

export type GmailOAuthCookieOptions = {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  path: string;
  maxAge: number;
};

export type GmailAuthorizeSession = {
  authorizeUrl: string;
  cookie: {
    name: string;
    value: string;
    options: GmailOAuthCookieOptions;
  };
};

/** Per-account sync lock TTL (10 minutes; stale locks self-expire, W6.4). */
export const GMAIL_SYNC_LOCK_TTL_MS = 10 * 60_000;
/** Refresh proactively when the access token expires within this window. */
export const GMAIL_TOKEN_REFRESH_SKEW_MS = 5 * 60_000;
/** Bound on match-candidate loading per sync run (single-user volumes). */
const MATCHING_APPLICATION_CAP = 500;

function requireUser(userId: string): void {
  if (!userId) {
    throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  }
}

function isConfigured(env: GmailServiceEnv): boolean {
  return Boolean(
    env.GMAIL_OAUTH_CLIENT_ID &&
      env.GMAIL_OAUTH_CLIENT_SECRET &&
      env.APP_ENCRYPTION_KEY &&
      env.APP_ENCRYPTION_KEY.length >= 32,
  );
}

function requireCredentials(env: GmailServiceEnv): {
  clientId: string;
  clientSecret: string;
} {
  if (!env.GMAIL_OAUTH_CLIENT_ID || !env.GMAIL_OAUTH_CLIENT_SECRET) {
    throw new AppError(
      "CONFIGURATION_ERROR",
      "Gmail connection is not configured on this deployment.",
      503,
    );
  }
  return {
    clientId: env.GMAIL_OAUTH_CLIENT_ID,
    clientSecret: env.GMAIL_OAUTH_CLIENT_SECRET,
  };
}

function requireEncryptionKey(env: GmailServiceEnv): string {
  if (!env.APP_ENCRYPTION_KEY || env.APP_ENCRYPTION_KEY.length < 32) {
    throw new AppError(
      "CONFIGURATION_ERROR",
      "Token encryption is not configured on this deployment.",
      503,
    );
  }
  return env.APP_ENCRYPTION_KEY;
}

function callbackUri(env: GmailServiceEnv): string {
  return new URL(GMAIL_CALLBACK_PATH, env.NEXT_PUBLIC_APP_URL).toString();
}

type ResolvedDeps = {
  env: GmailServiceEnv;
  integrations: IntegrationRepository;
  communications: CommunicationRepository;
  syncStates: EmailSyncStateRepository;
  syncRuns: SyncRunRepository;
  client: GmailClient;
  recruiters: RecruiterRepository;
  applications: ApplicationRepository;
  jobs: JobRepository;
  now: () => Date;
};

function resolveDeps(deps: GmailServiceDeps): ResolvedDeps {
  return {
    env: deps.env ?? getServerEnv(),
    integrations: deps.integrations ?? createMongoIntegrationRepository(),
    communications:
      deps.communications ?? createMongoCommunicationRepository(),
    syncStates:
      deps.syncStates ?? createMongoEmailSyncStateRepository(),
    syncRuns: deps.syncRuns ?? createMongoSyncRunRepository(),
    client: deps.gmailClient ?? createGmailHttpClient(),
    recruiters: deps.recruiters ?? createMongoRecruiterRepository(),
    applications: deps.applications ?? createMongoApplicationRepository(),
    jobs: deps.jobs ?? createMongoJobRepository(),
    now: deps.now ?? (() => new Date()),
  };
}

function toSyncStateDto(
  state: EmailSyncStateDocument | null,
  now: Date,
): GmailSyncStateDto {
  if (!state) {
    return {
      cursorState: "none",
      historyId: null,
      lastSyncAt: null,
      lastSuccessAt: null,
      lastOutcome: null,
      initialSyncCompleted: false,
      locked: false,
    };
  }
  return {
    cursorState: state.cursorState,
    historyId: state.historyId,
    lastSyncAt: state.lastSyncAt?.toISOString() ?? null,
    lastSuccessAt: state.lastSuccessAt?.toISOString() ?? null,
    lastOutcome: state.lastOutcome,
    initialSyncCompleted: state.initialSyncCompleted,
    locked: Boolean(
      state.lockOwner &&
        state.lockExpiresAt &&
        state.lockExpiresAt.getTime() > now.getTime(),
    ),
  };
}

function toRunDto(run: SyncRunDocument): GmailSyncRunDto {
  return {
    id: run._id.toHexString(),
    type: run.type,
    trigger: run.trigger,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    outcome: run.outcome,
    counters: { ...run.counters },
    error: run.error ? { ...run.error } : null,
    durationMs: run.durationMs,
  };
}

async function recordOutcomeSilently(
  resolved: ResolvedDeps,
  userId: string,
  outcome: {
    lastOutcome: string;
    success: boolean;
    at: Date;
    status?: "connected" | "reauth_required" | "error";
  },
): Promise<void> {
  try {
    await resolved.integrations.recordOutcome(userId, GMAIL_PROVIDER, outcome);
  } catch {
    // Bookkeeping must never mask the real error.
  }
}

async function markDisconnectedSilently(
  resolved: ResolvedDeps,
  userId: string,
  now: Date,
): Promise<void> {
  try {
    await resolved.integrations.markDisconnected(userId, GMAIL_PROVIDER, now);
  } catch {
    // Best effort — the caller still surfaces the reauth error.
  }
}

/* ------------------------------------------------------------------ *
 * Cookie + landing helpers (applied by the route handlers)
 * ------------------------------------------------------------------ */

export function gmailOAuthCookieName(): string {
  return GMAIL_OAUTH_COOKIE_NAME;
}

export function gmailOAuthCookieOptions(
  env: GmailServiceEnv = getServerEnv(),
): GmailOAuthCookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    path: GMAIL_CALLBACK_PATH,
    maxAge: GMAIL_OAUTH_STATE_TTL_SECONDS,
  };
}

export function gmailOAuthClearCookieOptions(
  env: GmailServiceEnv = getServerEnv(),
): GmailOAuthCookieOptions {
  return { ...gmailOAuthCookieOptions(env), maxAge: 0 };
}

/** Fixed landing screen with only the whitelisted `gmail` outcome key. */
export function gmailLandingUrl(outcome: GmailCallbackOutcome, path?: string): URL {
  const env = getServerEnv();
  const landingPath = path === "/communications" ? "/communications" : GMAIL_LANDING_PATH;
  const url = new URL(landingPath, env.NEXT_PUBLIC_APP_URL);
  url.searchParams.set(
    "gmail",
    GMAIL_CALLBACK_OUTCOMES.includes(outcome) ? outcome : "error",
  );
  return url;
}

/* ------------------------------------------------------------------ *
 * Connection status
 * ------------------------------------------------------------------ */

export async function getGmailConnection(
  userId: string,
  deps: GmailServiceDeps = {},
): Promise<GmailConnectionDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const now = resolved.now();
  const integration = await resolved.integrations.findByProvider(
    userId,
    GMAIL_PROVIDER,
  );
  const connected = Boolean(
    integration &&
      integration.status === "connected" &&
      integration.accessTokenEncrypted,
  );
  const state = integration
    ? await resolved.syncStates.getByIntegration(userId, integration._id)
    : null;
  const [communicationCount, needsReviewCount] = await Promise.all([
    resolved.communications.countForUser(userId),
    resolved.communications.countByMatchState(userId, "needs_review"),
  ]);

  const account = integration?.config?.gmail;
  return {
    configured: isConfigured(resolved.env),
    scheduledSyncConfigured: Boolean(
      resolved.env.SYNC_TOKEN && resolved.env.SYNC_TOKEN.length >= 32,
    ),
    connected,
    status: integration?.status ?? null,
    account: account
      ? {
          emailAddress: account.emailAddress,
          messagesTotal: account.messagesTotal,
          threadsTotal: account.threadsTotal,
        }
      : null,
    scopes: connected ? (integration?.scopes ?? []) : [],
    connectedAt: integration?.connectedAt?.toISOString() ?? null,
    lastSuccessAt: integration?.lastSuccessAt?.toISOString() ?? null,
    lastOutcome: integration?.lastOutcome ?? null,
    consecutiveFailures: integration?.consecutiveFailures ?? 0,
    communicationCount,
    needsReviewCount,
    sync: toSyncStateDto(state, now),
  };
}

export async function getGmailSyncStatus(
  userId: string,
  deps: GmailServiceDeps = {},
): Promise<GmailSyncStatusDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const connection = await getGmailConnection(userId, deps);
  const integration = await resolved.integrations.findByProvider(
    userId,
    GMAIL_PROVIDER,
  );
  if (!integration) {
    return { connection, lastRun: null, recentRuns: [] };
  }
  const [lastRun, recentRuns] = await Promise.all([
    resolved.syncRuns.latest(userId, integration._id),
    resolved.syncRuns.listRecent(userId, integration._id, 5),
  ]);
  return {
    connection,
    lastRun: lastRun ? toRunDto(lastRun) : null,
    recentRuns: recentRuns.map(toRunDto),
  };
}

/* ------------------------------------------------------------------ *
 * OAuth: start
 * ------------------------------------------------------------------ */

export async function startGmailOAuth(
  userId: string,
  deps: GmailServiceDeps = {},
): Promise<GmailAuthorizeSession> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const { clientId } = requireCredentials(resolved.env);
  requireEncryptionKey(resolved.env);

  const { state, cookieValue } = createGmailOAuthState({
    userId,
    secret: resolved.env.BETTER_AUTH_SECRET,
    ttlSeconds: GMAIL_OAUTH_STATE_TTL_SECONDS,
    now: resolved.now(),
  });

  const authorizeUrl = resolved.client.buildAuthorizeUrl({
    clientId,
    redirectUri: callbackUri(resolved.env),
    state,
  });

  return {
    authorizeUrl,
    cookie: {
      name: GMAIL_OAUTH_COOKIE_NAME,
      value: cookieValue,
      options: gmailOAuthCookieOptions(resolved.env),
    },
  };
}

export type GmailSendAuthorizationSession = {
  authorized: boolean;
  authorizeUrl: string | null;
  cookie: {
    name: string;
    value: string;
    options: GmailOAuthCookieOptions;
  } | null;
};

/**
 * Step 24 incremental authorization for `gmail.send`.
 *
 * Connect stays readonly-only (D-23). Only when the user actually tries to
 * send an approved follow-up do we request the additional send scope —
 * with `include_granted_scopes=true` so the existing readonly grant is
 * preserved in the same flow. The callback lands back on /communications.
 */
export async function startGmailSendAuthorization(
  userId: string,
  deps: GmailServiceDeps = {},
): Promise<GmailSendAuthorizationSession> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const { clientId } = requireCredentials(resolved.env);
  requireEncryptionKey(resolved.env);

  const integration = await resolved.integrations.findByProvider(
    userId,
    GMAIL_PROVIDER,
  );
  if (integration?.scopes.includes(GMAIL_SEND_SCOPE)) {
    return { authorized: true, authorizeUrl: null, cookie: null };
  }

  const { state, cookieValue } = createGmailOAuthState({
    userId,
    secret: resolved.env.BETTER_AUTH_SECRET,
    ttlSeconds: GMAIL_OAUTH_STATE_TTL_SECONDS,
    scope: `${GMAIL_READONLY_SCOPE} ${GMAIL_SEND_SCOPE}`,
    next: "/communications",
    now: resolved.now(),
  });

  const authorizeUrl = resolved.client.buildAuthorizeUrl({
    clientId,
    redirectUri: callbackUri(resolved.env),
    state,
    scope: `${GMAIL_READONLY_SCOPE} ${GMAIL_SEND_SCOPE}`,
    includeGrantedScopes: true,
  });

  return {
    authorized: false,
    authorizeUrl,
    cookie: {
      name: GMAIL_OAUTH_COOKIE_NAME,
      value: cookieValue,
      options: gmailOAuthCookieOptions(resolved.env),
    },
  };
}

/* ------------------------------------------------------------------ *
 * OAuth: callback
 * ------------------------------------------------------------------ */

export async function handleGmailCallback(
  input: GmailCallbackInput,
  deps: GmailServiceDeps = {},
): Promise<GmailCallbackResult> {
  const resolved = resolveDeps(deps);
  const { env, integrations, communications, syncStates, syncRuns, client, now } =
    resolved;
  const noSync: GmailSyncResultDto | null = null;

  if (!input.userId) return { outcome: "session_required", sync: noSync };
  const userId = input.userId;

  if (!isConfigured(env)) return { outcome: "not_configured", sync: noSync };

  if (input.params.error) {
    return {
      outcome: input.params.error === "access_denied" ? "denied" : "error",
      sync: noSync,
    };
  }

  if (!input.cookieValue) return { outcome: "missing_state", sync: noSync };
  const verification = verifyGmailOAuthState(
    input.cookieValue,
    env.BETTER_AUTH_SECRET,
    resolved.now(),
  );
  if (!verification.ok) {
    return {
      outcome:
        verification.reason === "expired" ? "expired_state" : "state_mismatch",
      sync: noSync,
    };
  }
  if (!matchesStateNonce(input.params.state, verification.state.n)) {
    return { outcome: "state_mismatch", sync: noSync };
  }
  if (verification.state.u !== userId) {
    return { outcome: "state_mismatch", sync: noSync };
  }
  const landingPath =
    verification.state.next === "/communications" ? "/communications" : "/integrations";
  const requestedScopes = verification.state.scope
    ? verification.state.scope.split(/\s+/).filter(Boolean)
    : [GMAIL_READONLY_SCOPE];

  if (!input.params.code) return { outcome: "missing_code", sync: noSync };
  const { clientId, clientSecret } = requireCredentials(env);
  const encryptionKey = requireEncryptionKey(env);

  const existing = await integrations.findByProvider(userId, GMAIL_PROVIDER);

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
    });
    accessToken = token.accessToken;
    refreshToken = token.refreshToken;
    expiresIn = token.expiresIn;
    grantedScopes = token.scope;
  } catch {
    return { outcome: "exchange_failed", sync: noSync };
  }

  // Google issues a refresh token only on offline consent. On a reconnect
  // where Google withholds one, the previously stored envelope remains
  // usable; with neither, the connection cannot sync unattended.
  let refreshTokenEncrypted: string | null;
  if (refreshToken) {
    refreshTokenEncrypted = encryptSecret(refreshToken, encryptionKey);
  } else if (existing?.refreshTokenEncrypted) {
    refreshTokenEncrypted = existing.refreshTokenEncrypted;
  } else {
    return { outcome: "exchange_failed", sync: noSync };
  }

  if (!requestedScopes.every((scope) => grantedScopes.includes(scope))) {
    return { outcome: "exchange_failed", sync: noSync, landingPath };
  }

  let profile: GmailProfile;
  try {
    profile = await client.fetchProfile(accessToken);
  } catch {
    return { outcome: "identity_failed", sync: noSync };
  }

  const timestamp = now();
  const previousEmail = existing?.config?.gmail?.emailAddress
    ? normalizeEmail(existing.config.gmail.emailAddress)
    : null;

  // Privacy: a *different* Gmail account never inherits the previous
  // account's cached messages, cursor, or run history.
  if (existing && previousEmail && previousEmail !== profile.emailAddress) {
    try {
      await communications.deleteAllForUser(userId);
      await syncStates.deleteForIntegration(userId, existing._id);
      await syncRuns.deleteForIntegration(userId, existing._id);
    } catch {
      return { outcome: "error", sync: noSync };
    }
  }

  const document: IntegrationDocument = {
    _id: existing?._id ?? new ObjectId(),
    userId,
    provider: GMAIL_PROVIDER,
    status: "connected",
    scopes: grantedScopes,
    accessTokenEncrypted: encryptSecret(accessToken, encryptionKey),
    refreshTokenEncrypted,
    apiKeyEncrypted: null,
    tokenExpiresAt: new Date(
      timestamp.getTime() + (expiresIn ?? 3600) * 1000,
    ),
    encryptionMeta: { alg: TOKEN_ENCRYPTION_ALG, keyVersion: TOKEN_KEY_VERSION },
    config: {
      gmail: {
        emailAddress: profile.emailAddress,
        messagesTotal: profile.messagesTotal,
        threadsTotal: profile.threadsTotal,
      },
    },
    lastOutcome: "connected",
    lastSuccessAt: existing?.lastSuccessAt ?? null,
    consecutiveFailures: 0,
    connectedAt: timestamp,
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
  };

  let stored: IntegrationDocument;
  try {
    stored = await integrations.upsertConnected(userId, document);
  } catch (error) {
    if (error instanceof DuplicateKeyError) {
      throw new AppError(
        "CONFLICT",
        "The Gmail connection changed while it was being saved. Please try again.",
        409,
      );
    }
    throw error;
  }

  await syncStates.ensureState(userId, stored._id, timestamp);

  // Initial sync on connect (best effort: the connection is already valid
  // even if this first sync fails or another run holds the lock).
  try {
    const sync = await syncGmail(userId, { trigger: "oauth" }, deps);
    if (sync.outcome === "skipped") {
      return { outcome: "connected_sync_failed", sync: null, landingPath };
    }
    return { outcome: "connected", sync, landingPath };
  } catch {
    await recordOutcomeSilently(resolved, userId, {
      lastOutcome: "sync_failed",
      success: false,
      at: now(),
    });
    return { outcome: "connected_sync_failed", sync: null, landingPath };
  }
}

/* ------------------------------------------------------------------ *
 * Synchronization
 * ------------------------------------------------------------------ */

export type GmailSyncOptions = {
  trigger?: GmailSyncTrigger;
};

function mapSyncError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof GmailApiError) {
    switch (error.kind) {
      case "rate_limited":
        return new AppError(
          "RATE_LIMITED",
          "Google is rate limiting requests right now. Please try again later.",
          429,
          error.retryAfterSeconds !== null
            ? { retryAfterSeconds: error.retryAfterSeconds }
            : undefined,
        );
      case "unauthorized":
      case "invalid_grant":
        return new AppError(
          "INTEGRATION_REAUTH_REQUIRED",
          "Google credentials are no longer valid. Reconnect Gmail to continue.",
          409,
        );
      case "expired_history":
        return new AppError(
          "UPSTREAM_ERROR",
          "The Gmail sync cursor expired. Try syncing again to run a bounded resync.",
          502,
        );
      default:
        return new AppError(
          "UPSTREAM_ERROR",
          "Gmail could not be synchronized. Please try again later.",
          502,
        );
    }
  }
  return new AppError(
    "UPSTREAM_ERROR",
    "Gmail could not be synchronized. Please try again later.",
    502,
  );
}

export async function syncGmail(
  userId: string,
  options: GmailSyncOptions = {},
  deps: GmailServiceDeps = {},
): Promise<GmailSyncResultDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const { env, integrations, communications, syncStates, syncRuns, client, now } =
    resolved;
  const trigger: GmailSyncTrigger = options.trigger ?? "manual";

  if (!isConfigured(env)) {
    throw new AppError(
      "CONFIGURATION_ERROR",
      "Gmail connection is not configured on this deployment.",
      503,
    );
  }
  const { clientId, clientSecret } = requireCredentials(env);
  const encryptionKey = requireEncryptionKey(env);

  const integration = await integrations.findByProvider(userId, GMAIL_PROVIDER);
  if (!integration || integration.status !== "connected" || !integration.accessTokenEncrypted) {
    throw new AppError("CONFLICT", "Gmail is not connected.", 409);
  }

  const startedAt = now();
  const owner = `sync_${randomBytes(12).toString("hex")}`;
  const state = await syncStates.ensureState(userId, integration._id, startedAt);
  const locked = await syncStates.acquireLock(
    userId,
    integration._id,
    owner,
    new Date(startedAt.getTime() + GMAIL_SYNC_LOCK_TTL_MS),
    startedAt,
  );

  const typeHint: GmailSyncRunType =
    state.cursorState === "expired"
      ? "resync"
      : state.initialSyncCompleted && state.cursorState === "valid" && state.historyId
        ? "incremental"
        : "initial";

  if (!locked) {
    const skippedRun = await syncRuns.create(userId, integration._id, {
      type: typeHint,
      trigger,
      startedAt,
    });
    const finishedAt = now();
    await syncRuns.finish(
      userId,
      skippedRun._id,
      "skipped",
      { ...ZERO_SYNC_COUNTERS },
      null,
      Math.max(0, finishedAt.getTime() - startedAt.getTime()),
      finishedAt,
    );
    return {
      outcome: "skipped",
      type: typeHint,
      trigger,
      runId: skippedRun._id.toHexString(),
      counters: { ...ZERO_SYNC_COUNTERS },
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
      historyId: state.historyId,
      cursorState: state.cursorState,
      initialSyncCompleted: state.initialSyncCompleted,
      error: null,
    };
  }

  // --- Token handling: proactive refresh (5-min skew) + one forced refresh
  // and retry on a 401 from the Gmail API itself.
  let integrationDoc: IntegrationDocument = integration;
  let cachedToken: string | null = null;
  let cachedExpiry: Date | null = null;
  let reauthMarked = false;

  const reauthFail = async (): Promise<never> => {
    reauthMarked = true;
    await markDisconnectedSilently(resolved, userId, now());
    throw new AppError(
      "INTEGRATION_REAUTH_REQUIRED",
      "Google credentials are no longer valid. Reconnect Gmail to continue.",
      409,
    );
  };

  const getAccessToken = async (forceRefresh = false): Promise<string> => {
    const at = now();
    if (
      !forceRefresh &&
      cachedToken &&
      (!cachedExpiry || cachedExpiry.getTime() > at.getTime() + GMAIL_TOKEN_REFRESH_SKEW_MS)
    ) {
      return cachedToken;
    }
    const notExpired =
      !integrationDoc.tokenExpiresAt ||
      integrationDoc.tokenExpiresAt.getTime() > at.getTime() + GMAIL_TOKEN_REFRESH_SKEW_MS;
    if (!forceRefresh && integrationDoc.accessTokenEncrypted && notExpired) {
      try {
        cachedToken = decryptSecret(integrationDoc.accessTokenEncrypted, encryptionKey);
        cachedExpiry = integrationDoc.tokenExpiresAt;
        return cachedToken;
      } catch {
        // Fall through to refresh / reauth handling.
      }
    }
    if (!integrationDoc.refreshTokenEncrypted) return reauthFail();
    let refreshToken: string;
    try {
      refreshToken = decryptSecret(integrationDoc.refreshTokenEncrypted, encryptionKey);
    } catch {
      return reauthFail();
    }
    let rotated;
    try {
      rotated = await client.refreshAccessToken({
        clientId,
        clientSecret,
        refreshToken,
      });
    } catch (error) {
      if (error instanceof GmailApiError && error.kind === "network") {
        throw mapSyncError(error);
      }
      return reauthFail();
    }
    const accessEncrypted = encryptSecret(rotated.accessToken, encryptionKey);
    const refreshEncrypted = rotated.refreshToken
      ? encryptSecret(rotated.refreshToken, encryptionKey)
      : integrationDoc.refreshTokenEncrypted;
    const expiresAt = rotated.expiresIn
      ? new Date(now().getTime() + rotated.expiresIn * 1000)
      : null;
    await integrations.updateTokens(userId, GMAIL_PROVIDER, {
      accessTokenEncrypted: accessEncrypted,
      refreshTokenEncrypted: refreshEncrypted,
      tokenExpiresAt: expiresAt,
      encryptionMeta: { alg: TOKEN_ENCRYPTION_ALG, keyVersion: TOKEN_KEY_VERSION },
    });
    integrationDoc = {
      ...integrationDoc,
      accessTokenEncrypted: accessEncrypted,
      refreshTokenEncrypted: refreshEncrypted,
      tokenExpiresAt: expiresAt,
    };
    cachedToken = rotated.accessToken;
    cachedExpiry = expiresAt;
    return rotated.accessToken;
  };

  const call = async <T>(fn: (token: string) => Promise<T>): Promise<T> => {
    const token = await getAccessToken(false);
    try {
      return await fn(token);
    } catch (error) {
      if (error instanceof GmailApiError && error.kind === "unauthorized") {
        cachedToken = null;
        const refreshed = await getAccessToken(true);
        return fn(refreshed);
      }
      throw error;
    }
  };

  const counters: SyncRunCounters = { ...ZERO_SYNC_COUNTERS };
  let run: SyncRunDocument | null = null;
  let runFinished = false;
  let reauthErrorSeen = false;

  const buildDocument = (
    payload: GmailMessagePayload,
    accountEmail: string,
    match: Awaited<ReturnType<typeof matchMessage>>,
    at: Date,
  ): CommunicationDocument => {
    const from = payload.from || accountEmail;
    const direction =
      payload.labelIds.includes("SENT") || normalizeEmail(from) === accountEmail
        ? "outbound"
        : "inbound";
    return {
      _id: new ObjectId(),
      userId,
      integrationId: integration._id,
      gmailMessageId: payload.id,
      threadId: payload.threadId,
      internalDate: payload.internalDate ?? at,
      direction,
      from,
      fromName: payload.fromName,
      to: payload.to.slice(0, 20),
      cc: payload.cc.slice(0, 20),
      subject: payload.subject.slice(0, 500),
      snippet: payload.snippet.slice(0, 2048),
      rfcMessageId: payload.rfcMessageId,
      attachmentMeta: payload.attachmentMeta.slice(0, 20),
      recruiterId: match.recruiterId,
      applicationId: match.applicationId,
      matchState: match.matchState,
      matchSource: match.matchSource,
      matchSuggestion: match.matchSuggestion,
      sendAttemptId: null,
      deletedInGmail: false,
      processedAt: at,
      createdAt: at,
      updatedAt: at,
    };
  };

  let matchingContextPromise: Promise<MatchingContext> | null = null;
  const buildMatchingContext = (accountEmail: string): Promise<MatchingContext> => {
    if (!matchingContextPromise) {
      matchingContextPromise = (async () => {
        const recentConfirmed = await communications.findRecentConfirmed(userId, 500);
        const recruiterCache = new Map<string, Awaited<ReturnType<RecruiterRepository["findByNormalizedEmail"]>>>();
        // Load match candidates (applications + their jobs), capped.
        const applicationDocs: Awaited<
          ReturnType<ApplicationRepository["list"]>
        >["items"] = [];
        let cursor: { v: string | null; i: string } | null = null;
        while (applicationDocs.length < MATCHING_APPLICATION_CAP) {
          const page = await resolved.applications.list(userId, {
            query: applicationListQuerySchema.parse({ limit: 50 }),
            jobIds: null,
            cursor,
          });
          applicationDocs.push(...page.items);
          if (!page.nextCursor) break;
          cursor = page.nextCursor;
        }
        const jobDocs =
          applicationDocs.length > 0
            ? await resolved.jobs.findByIds(
                userId,
                applicationDocs.map((application) => application.jobId),
              )
            : [];
        const jobById = new Map(jobDocs.map((job) => [job._id.toHexString(), job]));
        return {
          accountEmail,
          recentConfirmed,
          candidates: applicationDocs.map((application) => ({
            application,
            job: jobById.get(application.jobId.toHexString()) ?? null,
          })),
          findRecruiterByEmail: async (emailNormalized: string) => {
            if (recruiterCache.has(emailNormalized)) {
              return recruiterCache.get(emailNormalized) ?? null;
            }
            const recruiter =
              await resolved.recruiters.findByNormalizedEmail(
                userId,
                emailNormalized,
              );
            recruiterCache.set(emailNormalized, recruiter);
            return recruiter;
          },
          findApplicationsByRecruiter: async (recruiterId: ObjectId) => {
            const page = await resolved.applications.list(userId, {
              query: applicationListQuerySchema.parse({
                recruiterId: recruiterId.toHexString(),
                limit: 2,
              }),
              jobIds: null,
              recruiterId,
              cursor: null,
            });
            return page.items;
          },
        } satisfies MatchingContext;
      })();
    }
    return matchingContextPromise;
  };

  const ingestRefs = async (
    refs: GmailMessageRef[],
    accountEmail: string,
  ): Promise<void> => {
    if (refs.length === 0) return;
    const existing = await communications.findExistingGmailIds(
      userId,
      integration._id,
      refs.map((ref) => ref.id),
    );
    counters.deduped += refs.length - refs.filter((ref) => !existing.has(ref.id)).length;
    const context = await buildMatchingContext(accountEmail);
    for (const ref of refs) {
      if (existing.has(ref.id)) continue;
      const payload = await call((token) => client.fetchMessageMetadata(token, ref.id));
      const match = await matchMessage(
        {
          threadId: payload.threadId,
          from: payload.from,
          to: payload.to,
          cc: payload.cc,
          subject: payload.subject,
        },
        context,
        now(),
      );
      const document = buildDocument(payload, accountEmail, match, now());
      const result = await communications.insertIfAbsent(userId, document);
      if (!result.inserted) {
        counters.deduped += 1;
       	continue;
      }
      counters.added += 1;
      if (result.document.matchState === "confirmed") {
        counters.matched += 1;
        context.recentConfirmed.unshift(result.document);
      } else if (result.document.matchState === "needs_review") {
        counters.needsReview += 1;
      }
    }
  };

  try {
    const profile = await call((token) => client.fetchProfile(token));
    const accountEmail = normalizeEmail(profile.emailAddress);
    const storedEmail = integration.config?.gmail?.emailAddress
      ? normalizeEmail(integration.config.gmail.emailAddress)
      : null;
    if (storedEmail && storedEmail !== accountEmail) {
      await markDisconnectedSilently(resolved, userId, now());
      reauthMarked = true;
      throw new AppError(
        "INTEGRATION_REAUTH_REQUIRED",
        "The connected Gmail account changed. Reconnect Gmail to continue.",
        409,
      );
    }

    let mode: GmailSyncRunType = typeHint;
    run = await syncRuns.create(userId, integration._id, {
      type: mode,
      trigger,
      startedAt,
    });

    const processList = async (
      listType: "initial" | "resync",
    ): Promise<{
      type: GmailSyncRunType;
      outcome: "succeeded" | "partial";
      finalCursor: string;
      initialCompleted: boolean;
    }> => {
      const refs: GmailMessageRef[] = [];
      const seen = new Set<string>();
      let pageToken: string | null = null;
      let truncated = false;
      for (let page = 1; page <= GMAIL_MAX_LIST_PAGES; page += 1) {
        const result = await call((token) =>
          client.listMessages(token, {
            query: GMAIL_INITIAL_QUERY,
            maxResults: GMAIL_LIST_PAGE_SIZE,
            pageToken,
          }),
        );
        counters.batches += 1;
        for (const ref of result.messages) {
          if (!seen.has(ref.id)) {
            seen.add(ref.id);
            refs.push(ref);
          }
        }
        if (!result.nextPageToken) break;
        if (page === GMAIL_MAX_LIST_PAGES) truncated = true;
        pageToken = result.nextPageToken;
      }
      counters.messagesSeen = refs.length;
      await ingestRefs(refs, accountEmail);
      return {
        type: listType,
        outcome: truncated ? "partial" : "succeeded",
        finalCursor: profile.historyId,
        initialCompleted: !truncated,
      };
    };

    const processHistory = async (): Promise<{
      type: GmailSyncRunType;
      outcome: "succeeded" | "partial";
      finalCursor: string;
      initialCompleted: boolean;
    }> => {
      const startHistoryId = state.historyId as string;
      const added: GmailMessageRef[] = [];
      const addedSeen = new Set<string>();
      const deleted: GmailMessageRef[] = [];
      const deletedSeen = new Set<string>();
      let pageToken: string | null = null;
      let finalCursor = startHistoryId;
      let truncated = false;
      for (let page = 1; page <= GMAIL_MAX_HISTORY_PAGES; page += 1) {
        const result = await call((token) =>
          client.listHistory(token, {
            startHistoryId,
            maxResults: GMAIL_HISTORY_PAGE_SIZE,
            pageToken,
          }),
        );
        counters.batches += 1;
        finalCursor = result.historyId;
        for (const record of result.records) {
          for (const ref of record.added) {
            if (!addedSeen.has(ref.id)) {
              addedSeen.add(ref.id);
              added.push(ref);
            }
          }
          for (const ref of record.deleted) {
            if (!deletedSeen.has(ref.id)) {
              deletedSeen.add(ref.id);
              deleted.push(ref);
            }
          }
        }
        if (!result.nextPageToken) break;
        if (page === GMAIL_MAX_HISTORY_PAGES) truncated = true;
        pageToken = result.nextPageToken;
      }
      if (truncated) {
        // Never advance the cursor past unprocessed history.
        return {
          type: "incremental",
          outcome: "partial",
          finalCursor: startHistoryId,
          initialCompleted: true,
        };
      }
      counters.messagesSeen = added.length + deleted.length;
      await ingestRefs(added, accountEmail);
      for (const ref of deleted) {
        await communications.markDeletedInGmail(
          userId,
          integration._id,
          ref.id,
          now(),
        );
      }
      return {
        type: "incremental",
        outcome: "succeeded",
        finalCursor,
        initialCompleted: true,
      };
    };

    let result: Awaited<ReturnType<typeof processList>>;
    if (mode === "incremental") {
      try {
        result = await processHistory();
      } catch (error) {
        const expired =
          error instanceof GmailApiError && error.kind === "expired_history";
        if (!expired || counters.added > 0) throw error;
        // Controlled bounded resync (W6.8): dedupe makes re-listing cheap.
        mode = "resync";
        await syncRuns.updateType(userId, run._id, "resync").catch(() => undefined);
        result = await processList("resync");
      }
    } else {
      result = await processList(mode === "resync" ? "resync" : "initial");
    }

    const finishedAt = now();
    const durationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime());
    await syncRuns.finish(
      userId,
      run._id,
      result.outcome,
      { ...counters },
      null,
      durationMs,
      finishedAt,
    );
    runFinished = true;

    const advanced = await syncStates.finishSuccess(
      userId,
      integration._id,
      owner,
      {
        cursorState: "valid",
        historyId: result.finalCursor,
        lastSyncAt: finishedAt,
        lastSuccessAt: result.outcome === "succeeded" ? finishedAt : null,
        lastOutcome: result.outcome,
        initialSyncCompleted: result.initialCompleted,
        now: finishedAt,
      },
    );
    if (!advanced) {
      throw new AppError(
        "CONFLICT",
        "The Gmail sync lock was lost before the cursor could be saved. Sync again to continue.",
        409,
      );
    }

    await recordOutcomeSilently(resolved, userId, {
      lastOutcome: result.outcome,
      success: result.outcome === "succeeded",
      at: finishedAt,
    });

    return {
      outcome: result.outcome,
      type: result.type,
      trigger,
      runId: run._id.toHexString(),
      counters: { ...counters },
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs,
      historyId: result.finalCursor,
      cursorState: "valid" as GmailCursorState,
      initialSyncCompleted: result.initialCompleted,
      error: null,
    };
  } catch (error) {
    const mapped = mapSyncError(error);
    const expired =
      error instanceof GmailApiError && error.kind === "expired_history";
    if (
      !reauthMarked &&
      (mapped.code === "INTEGRATION_REAUTH_REQUIRED")
    ) {
      await markDisconnectedSilently(resolved, userId, now());
      reauthMarked = true;
    }
    reauthErrorSeen = mapped.code === "INTEGRATION_REAUTH_REQUIRED";

    const finishedAt = now();
    const durationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime());
    const runOutcome = counters.added > 0 ? "partial" : "failed";
    if (!runFinished) {
      try {
        if (!run) {
          run = await syncRuns.create(userId, integration._id, {
            type: typeHint,
            trigger,
            startedAt,
          });
        }
        await syncRuns.finish(
          userId,
          run._id,
          runOutcome,
          { ...counters },
          { code: mapped.code, message: mapped.message.slice(0, 500) },
          durationMs,
          finishedAt,
        );
        runFinished = true;
      } catch {
        // Run bookkeeping must never mask the mapped error.
      }
    }
    await syncStates
      .finishFailure(userId, integration._id, owner, {
        lastSyncAt: finishedAt,
        lastOutcome: runOutcome,
        ...(expired ? { cursorState: "expired" as GmailCursorState } : {}),
        now: finishedAt,
      })
      .catch(() => undefined);
    void reauthErrorSeen;
    throw mapped;
  } finally {
    // Safety net: never leave our lock behind (no-op once finished).
    await syncStates.releaseLock(userId, integration._id, owner, now()).catch(() => undefined);
  }
}

/* ------------------------------------------------------------------ *
 * Scheduled synchronization (Step 24)
 *
 * The endpoint is provider-agnostic: any external scheduler that can send
 * an `Authorization: Bearer <SYNC_TOKEN>` POST (e.g. cron-job.org's free
 * tier — every-minute intervals, custom headers, POST bodies, 30-second
 * execution timeout) can drive it. Per-account overlap is prevented by the
 * existing `emailSyncStates` lock, so a scheduler timeout/disconnect is
 * safe: the next tick resumes from the last advanced cursor. No scheduler
 * credential ever grants anything beyond triggering sync.
 * ------------------------------------------------------------------ */

/** Constant-time bearer check against the server-only `SYNC_TOKEN`. */
export function authorizeSchedulerRequest(
  authorizationHeader: string | null | undefined,
  env: GmailServiceEnv,
): boolean {
  const expected = env.SYNC_TOKEN;
  if (!expected || expected.length < 32) return false;
  if (!authorizationHeader) return false;
  const prefix = "Bearer ";
  if (!authorizationHeader.startsWith(prefix)) return false;
  const provided = authorizationHeader.slice(prefix.length).trim();
  if (!provided) return false;
  const providedBuffer = Buffer.from(provided, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  if (providedBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(providedBuffer, expectedBuffer);
}

/**
 * Run one scheduled sync tick for every connected Gmail account,
 * sequentially. Per-account failures are captured (never thrown) so one
 * broken account cannot block the others; execution is recorded by the
 * underlying `syncRuns` rows.
 */
export async function runScheduledGmailSync(
  deps: GmailServiceDeps = {},
): Promise<ScheduledGmailSyncResultDto> {
  const resolved = resolveDeps(deps);
  const triggeredAt = resolved.now();
  const connected = await resolved.integrations.findConnectedByProvider(
    GMAIL_PROVIDER,
  );

  const results: ScheduledGmailSyncResultDto["results"] = [];
  for (const integration of connected) {
    try {
      const result = await syncGmail(
        integration.userId,
        { trigger: "scheduler" },
        deps,
      );
      results.push({
        userId: integration.userId,
        outcome: result.outcome,
        type: result.type,
        added: result.counters.added,
        deduped: result.counters.deduped,
        needsReview: result.counters.needsReview,
        errorCode: null,
      });
    } catch (error) {
      results.push({
        userId: integration.userId,
        outcome: "failed",
        type: null,
        added: 0,
        deduped: 0,
        needsReview: 0,
        errorCode: error instanceof AppError ? error.code : "UPSTREAM_ERROR",
      });
    }
  }

  return {
    triggeredAt: triggeredAt.toISOString(),
    totalAccounts: results.length,
    succeeded: results.filter((r) => r.outcome === "succeeded").length,
    partial: results.filter((r) => r.outcome === "partial").length,
    skipped: results.filter((r) => r.outcome === "skipped").length,
    failed: results.filter((r) => r.outcome === "failed").length,
    results,
  };
}

/* ------------------------------------------------------------------ *
 * Disconnect
 * ------------------------------------------------------------------ */

export async function disconnectGmail(
  userId: string,
  deps: GmailServiceDeps = {},
): Promise<GmailDisconnectResultDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const { env, integrations, communications, syncStates, client, now } = resolved;

  const integration = await integrations.findByProvider(userId, GMAIL_PROVIDER);
  const retainedCommunicationCount = await communications.countForUser(userId);
  if (!integration) {
    return {
      disconnected: true,
      revokedAtGoogle: false,
      retainedCommunicationCount,
    };
  }

  // Provider-side revocation is best effort and never blocks teardown.
  let revokedAtGoogle = false;
  if (
    env.GMAIL_OAUTH_CLIENT_ID &&
    env.GMAIL_OAUTH_CLIENT_SECRET &&
    env.APP_ENCRYPTION_KEY &&
    env.APP_ENCRYPTION_KEY.length >= 32 &&
    integration.accessTokenEncrypted
  ) {
    try {
      const accessToken = decryptSecret(
        integration.accessTokenEncrypted,
        env.APP_ENCRYPTION_KEY,
      );
      revokedAtGoogle = await client.revokeToken(accessToken);
    } catch {
      revokedAtGoogle = false;
    }
  }

  const at = now();
  await integrations.markDisconnected(userId, GMAIL_PROVIDER, at);
  await syncStates.clearLockForIntegration(userId, integration._id, at);

  return {
    disconnected: true,
    revokedAtGoogle,
    retainedCommunicationCount,
  };
}
