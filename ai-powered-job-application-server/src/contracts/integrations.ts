import { z } from "zod";

/**
 * Browser-safe GitHub integration contracts. Shared by both workspaces via
 * `@careerpilot/server/contracts` — no server-only imports here, and **no
 * secret ever appears in this file's shapes**: access tokens, refresh tokens
 * and the OAuth client secret stay behind the server-side service layer
 * (SECURITY §6.2, DATABASE_SCHEMA §7.5 inclusion projections).
 *
 * Scope follows INTEGRATIONS.md §4 and the approved Step 22 brief:
 * zero-scope connect for public repositories, private repositories only
 * after a second explicit `repo` authorization (D-24 owner decision).
 */

/** `integrations.provider` value for the GitHub connection (§3.9). */
export const GITHUB_PROVIDER = "github";

/** One-time OAuth state cookie: HttpOnly, scoped to the callback path. */
export const GITHUB_OAUTH_COOKIE_NAME = "careerpilot_github_oauth";

/** Fixed callback path — the only URL GitHub is ever sent back to. */
export const GITHUB_CALLBACK_PATH = "/api/v1/integrations/github/callback";

/** Fixed post-flow landing screen; never taken from a request parameter. */
export const GITHUB_LANDING_PATH = "/integrations";

/**
 * OAuth state cookie lifetime (seconds). GitHub authorization codes expire
 * after 10 minutes, so the state never needs to live longer than that.
 */
export const GITHUB_OAUTH_STATE_TTL_SECONDS = 600;

/** OAuth scopes. Public connect deliberately requests **no** scope at all. */
export const GITHUB_SCOPES = {
  public: "",
  /** Broad grant (INTEGRATIONS §4.3 option A) — requested only on explicit opt-in. */
  private: "repo",
} as const;

export type GitHubAccess = keyof typeof GITHUB_SCOPES;

/** Outcomes of the OAuth callback, reported as a fixed query-key value. */
export const GITHUB_CALLBACK_OUTCOMES = [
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

export type GitHubCallbackOutcome = (typeof GITHUB_CALLBACK_OUTCOMES)[number];

/** Human-readable, secret-free banner text for each callback outcome. */
export const GITHUB_CALLBACK_MESSAGES: Record<GitHubCallbackOutcome, string> = {
  connected: "GitHub connected. Your repositories are ready to review.",
  connected_sync_failed:
    "GitHub connected, but the repository refresh failed. Try syncing again.",
  denied: "GitHub authorization was cancelled. Nothing was shared.",
  missing_state:
    "The GitHub connection could not be verified. Please try again.",
  state_mismatch:
    "The GitHub connection could not be verified. Please try again.",
  expired_state:
    "The GitHub connection request expired. Please try again.",
  missing_code: "GitHub did not return an authorization code. Please try again.",
  exchange_failed:
    "GitHub rejected the authorization code. It may have expired — please try again.",
  identity_failed:
    "GitHub connected, but the account could not be verified. Please try again.",
  not_configured:
    "GitHub connection is not configured on this deployment yet.",
  session_required: "Sign in again to finish connecting GitHub.",
  error: "Something went wrong while connecting GitHub. Please try again.",
};

/** `GET /api/v1/integrations/github/connect?access=…` */
export const githubConnectQuerySchema = z
  .object({
    access: z.enum(["public", "private"]).default("public"),
  })
  .strict();

/**
 * `PATCH /api/v1/integrations/github/repositories/:repositoryId`.
 * `expectedUpdatedAt` is the W1.6 optimistic-concurrency token; it is
 * optional for the selection toggle so a stale checkbox can never strand
 * the UI, but it is enforced whenever the client sends it.
 */
export const githubRepositoryPatchSchema = z
  .object({
    selected: z.boolean(),
    expectedUpdatedAt: z
      .string()
      .min(1)
      .refine((value) => !Number.isNaN(Date.parse(value)), "Use an ISO date")
      .optional(),
  })
  .strict();

/** `GET /api/v1/integrations/github/repositories` — explicit scalars only. */
export const githubRepositoryListQuerySchema = z
  .object({
    /** Free text matched against full name, name and description. */
    search: z.string().trim().max(200).optional(),
    /** Exact primary language (case-insensitive). */
    language: z.string().trim().max(50).optional(),
    /** `true` = only selected, `false` = only unselected, absent = all. */
    selected: z.enum(["true", "false"]).optional(),
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

export type GitHubConnectQuery = z.infer<typeof githubConnectQuerySchema>;
export type GitHubRepositoryPatch = z.infer<typeof githubRepositoryPatchSchema>;
export type GitHubRepositoryListQuery = z.infer<
  typeof githubRepositoryListQuerySchema
>;

/** Non-secret GitHub account metadata stored on `integrations.config.github`. */
export type GitHubAccountDto = {
  /** Stable provider identity — the numeric GitHub account id (§1.5). */
  githubId: number;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  profileUrl: string | null;
};

export type GitHubConnectionDto = {
  /** False when `GITHUB_OAUTH_CLIENT_ID/SECRET` are missing from the env. */
  configured: boolean;
  /** Absence of an `integrations` row means "not connected" (§3.9). */
  connected: boolean;
  status: "connected" | "reauth_required" | "error" | null;
  account: GitHubAccountDto | null;
  /** Scopes actually granted by GitHub (never requested-but-assumed). */
  scopes: string[];
  /** True only when the `repo` grant is present in the stored scopes. */
  privateAccess: boolean;
  connectedAt: string | null;
  lastSuccessAt: string | null;
  lastOutcome: string | null;
  consecutiveFailures: number;
  repositoryCount: number;
  selectedCount: number;
  /** Cached rows not refreshed by the most recent successful sync. */
  staleCount: number;
};

export type GitHubRepositoryDto = {
  /** Mongo id — the only identifier the API ever exposes for a row. */
  id: string;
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
  /** The user's explicit evidence selection (W2.3). Never auto-set. */
  selected: boolean;
  selectedAt: string | null;
  lastSyncedAt: string;
  githubUpdatedAt: string | null;
  /** Not returned by the latest successful sync (renamed/deleted/lost). */
  stale: boolean;
  createdAt: string;
  updatedAt: string;
};

export type GitHubRepositoryListDto = {
  items: GitHubRepositoryDto[];
  nextCursor: string | null;
  /** Distinct primary languages present in the visible cache (filter UI). */
  languages: string[];
  /** Total visible rows (the cache is ~10² rows; no count endpoint needed). */
  totalCount: number;
  selectedCount: number;
  /** False when the connection is gone — cached rows are still readable. */
  connected: boolean;
  /** Private rows are hidden unless the current grant allows them. */
  privateAccess: boolean;
};

export type GitHubSyncResultDto = {
  /** Rows written by this run (upserted by stable `githubId`). */
  syncedCount: number;
  /** Rows fetched from GitHub across all pages. */
  fetchedCount: number;
  /** Cached visible rows the API no longer returned (kept, flagged stale). */
  staleCount: number;
  lastSyncedAt: string;
  privateAccess: boolean;
  rateLimit: {
    remaining: number | null;
    resetAt: string | null;
  };
  /** True when the page cap stopped the run before the last page. */
  truncated: boolean;
};

/** One selected repository, shaped for AI evidence assembly (W2.3 / W2.5). */
export type GitHubEvidenceItemDto = {
  /** Stable evidence id used inside `evidenceRefs` (`G-<githubId>`). */
  evidenceId: string;
  githubId: number;
  fullName: string;
  name: string;
  description: string | null;
  language: string | null;
  topics: string[];
  stars: number;
  isPrivate: boolean;
  htmlUrl: string;
  selectedAt: string | null;
};

export type GitHubEvidenceDto = {
  /** Empty whenever GitHub is not connected — AI proceeds without GitHub. */
  items: GitHubEvidenceItemDto[];
  connected: boolean;
  privateAccess: boolean;
  /** Untrusted-content marker: descriptions/topics are provider-supplied. */
  untrustedSource: true;
};
