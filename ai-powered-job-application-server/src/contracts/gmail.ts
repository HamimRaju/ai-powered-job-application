/**
 * Browser-safe Gmail integration + communication contracts (Step 23).
 *
 * Shared by both workspaces via `@careerpilot/server/contracts`. No secret
 * ever appears in these shapes: Gmail access/refresh tokens and the OAuth
 * client secret stay behind the server-side service layer. Message content
 * is the approved minimal cache only (headers + capped snippet; no bodies,
 * no attachment bytes, no stored labels — DATABASE_SCHEMA §3.7).
 *
 * Scope decision for Step 23: `gmail.readonly` at connect only (D-23 as
 * approved for this step). `gmail.send` is deferred to the later delivery
 * step (D-19) and is never requested here.
 */

/** `integrations.provider` value for the Gmail connection (§3.9). */
export const GMAIL_PROVIDER = "gmail";

/** One-time Gmail OAuth state cookie: HttpOnly, scoped to the callback path. */
export const GMAIL_OAUTH_COOKIE_NAME = "careerpilot_gmail_oauth";

/** Fixed callback path — the only URL Google is ever sent back to. */
export const GMAIL_CALLBACK_PATH = "/api/v1/integrations/gmail/callback";

/** Fixed post-flow landing screen; never taken from a request parameter. */
export const GMAIL_LANDING_PATH = "/integrations";

/**
 * OAuth state cookie lifetime (seconds). Authorization codes are
 * short-lived, so the state never needs to live longer than 10 minutes.
 */
export const GMAIL_OAUTH_STATE_TTL_SECONDS = 600;

/** The only scope requested in Step 23 (least privilege, D-23). */
export const GMAIL_READONLY_SCOPE =
  "https://www.googleapis.com/auth/gmail.readonly";

/** Sending scope — requested incrementally only at first approved send (Step 24, D-19 deferred decision recorded in DECISIONS). */
export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

/** Outcomes of the Gmail OAuth callback (whitelisted landing values). */
export const GMAIL_CALLBACK_OUTCOMES = [
  "connected",
  "connected_sync_failed",
  "denied",
  "missing_state",
  "state_mismatch",
  "expired_state",
  "missing_code",
  "exchange_failed",
  "identity_failed",
  "not_configured",
  "session_required",
  "error",
] as const;

export type GmailCallbackOutcome = (typeof GMAIL_CALLBACK_OUTCOMES)[number];

/** Human-readable, secret-free banner text for each callback outcome. */
export const GMAIL_CALLBACK_MESSAGES: Record<GmailCallbackOutcome, string> = {
  connected: "Gmail connected. Your recent communications are syncing.",
  connected_sync_failed:
    "Gmail connected, but the first sync did not finish. Try syncing again.",
  denied: "Gmail authorization was cancelled. Nothing was shared.",
  missing_state:
    "The Gmail connection could not be verified. Please try again.",
  state_mismatch:
    "The Gmail connection could not be verified. Please try again.",
  expired_state:
    "The Gmail connection request expired. Please try again.",
  missing_code: "Google did not return an authorization code. Please try again.",
  exchange_failed:
    "Google rejected the authorization code. It may have expired — please try again.",
  identity_failed:
    "Gmail connected, but the account could not be verified. Please try again.",
  not_configured:
    "Gmail connection is not configured on this deployment yet.",
  session_required: "Sign in again to finish connecting Gmail.",
  error: "Something went wrong while connecting Gmail. Please try again.",
};

/** Non-secret Gmail profile metadata stored on `integrations.config.gmail`. */
export type GmailAccountDto = {
  /** Stable account identifier — the mailbox email address (normalized). */
  emailAddress: string;
  messagesTotal: number | null;
  threadsTotal: number | null;
};

export const GMAIL_SYNC_RUN_TYPES = [
  "initial",
  "incremental",
  "resync",
  "reconcile",
] as const;
export type GmailSyncRunType = (typeof GMAIL_SYNC_RUN_TYPES)[number];

export const GMAIL_SYNC_TRIGGERS = ["manual", "oauth", "scheduler"] as const;
export type GmailSyncTrigger = (typeof GMAIL_SYNC_TRIGGERS)[number];

export const GMAIL_SYNC_OUTCOMES = [
  "running",
  "succeeded",
  "partial",
  "failed",
  "skipped",
] as const;
export type GmailSyncOutcome = (typeof GMAIL_SYNC_OUTCOMES)[number];

export const GMAIL_CURSOR_STATES = ["none", "valid", "expired"] as const;
export type GmailCursorState = (typeof GMAIL_CURSOR_STATES)[number];

export type GmailSyncCountersDto = {
  messagesSeen: number;
  added: number;
  deduped: number;
  matched: number;
  needsReview: number;
  batches: number;
};

export type GmailSyncRunDto = {
  id: string;
  type: GmailSyncRunType;
  trigger: GmailSyncTrigger;
  startedAt: string;
  finishedAt: string | null;
  outcome: GmailSyncOutcome;
  counters: GmailSyncCountersDto;
  error: { code: string | null; message: string | null } | null;
  durationMs: number | null;
};

export type GmailSyncStateDto = {
  cursorState: GmailCursorState;
  historyId: string | null;
  lastSyncAt: string | null;
  lastSuccessAt: string | null;
  lastOutcome: string | null;
  initialSyncCompleted: boolean;
  /** True while another sync run holds the per-account lock. */
  locked: boolean;
};

export type GmailConnectionDto = {
  /** False when `GMAIL_OAUTH_CLIENT_ID/SECRET` or the encryption key are missing. */
  configured: boolean;
  /** True when `SYNC_TOKEN` is configured for the external scheduler (Step 24). */
  scheduledSyncConfigured: boolean;
  connected: boolean;
  status: "connected" | "reauth_required" | "error" | null;
  account: GmailAccountDto | null;
  /** Scopes actually granted by Google (never requested-but-assumed). */
  scopes: string[];
  connectedAt: string | null;
  lastSuccessAt: string | null;
  lastOutcome: string | null;
  consecutiveFailures: number;
  communicationCount: number;
  needsReviewCount: number;
  sync: GmailSyncStateDto;
};

export type GmailSyncStatusDto = {
  connection: GmailConnectionDto;
  lastRun: GmailSyncRunDto | null;
  recentRuns: GmailSyncRunDto[];
};

export type GmailSyncResultDto = {
  outcome: Exclude<GmailSyncOutcome, "running">;
  type: GmailSyncRunType;
  trigger: GmailSyncTrigger;
  runId: string | null;
  counters: GmailSyncCountersDto;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  historyId: string | null;
  cursorState: GmailCursorState;
  initialSyncCompleted: boolean;
  error: { code: string | null; message: string | null } | null;
};

export type GmailDisconnectResultDto = {
  disconnected: true;
  revokedAtGoogle: boolean;
  /** Minimal cached communications retained for a same-account reconnect. */
  retainedCommunicationCount: number;
};

export type ScheduledGmailSyncResultDto = {
  triggeredAt: string;
  totalAccounts: number;
  succeeded: number;
  partial: number;
  skipped: number;
  failed: number;
  results: Array<{
    userId: string;
    outcome: "succeeded" | "partial" | "failed" | "skipped";
    type: string | null;
    added: number;
    deduped: number;
    needsReview: number;
    errorCode: string | null;
  }>;
};
