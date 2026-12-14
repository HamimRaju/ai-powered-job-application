import type { ObjectId } from "mongodb";
import type { GITHUB_PROVIDER } from "../../contracts/integrations";

/**
 * `integrations` document (DATABASE_SCHEMA §3.9). One row per
 * `(userId, provider)` — enforced by `uniq_integration_provider_per_user`.
 *
 * Every secret column (§7.5 S1) is an **encrypted envelope**, never plain
 * text, and is excluded from every response projection. GitHub account
 * metadata lives in the non-secret `config.github` slot because §3.9 has no
 * dedicated account columns — it is Zod-owned in the service layer.
 */
export type IntegrationStatus = "connected" | "reauth_required" | "error";

export type GitHubStoredAccount = {
  githubId: number;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  profileUrl: string | null;
  /**
   * True only when the stored token actually carries the `repo` grant.
   * Drives private-repository visibility for sync, list and AI evidence.
   */
  privateAccess: boolean;
};

/** Non-secret Gmail account slot (`integrations.config.gmail`, Step 23). */
export type GmailStoredAccount = {
  /** Stable account identifier — normalized mailbox email address. */
  emailAddress: string;
  messagesTotal: number | null;
  threadsTotal: number | null;
};

/** Providers with a server-side OAuth connection row in `integrations`. */
export type IntegrationProvider = "github" | "gmail";

export type IntegrationConfig = {
  github?: GitHubStoredAccount;
  gmail?: GmailStoredAccount;
  /** Step 21 AI provider state lives in its own repository type. */
  quotaExhaustedUntil?: Date | null;
  /** Step 21 AI provider state lives in its own repository type. */
  preferredModel?: string | null;
  /** Step 21 AI consent record (written by the AI module, read here as opaque). */
  consent?: { grantedAt: Date; version: string; provider: string } | null;
};

export type EncryptionMeta = {
  alg: string;
  keyVersion: number;
};

export type IntegrationDocument = {
  _id: ObjectId;
  userId: string;
  /** Zod-owned enum; MongoDB only checks the column type (§3.9). */
  provider: typeof GITHUB_PROVIDER | "gmail" | `ai:${string}`;
  status: IntegrationStatus;
  /** Scopes actually granted by the provider. */
  scopes: string[];
  /** S1 — AES-256-GCM envelope (D-17 / §7.4). */
  accessTokenEncrypted: string | null;
  /** S1 — only present when the provider issued a refresh token. */
  refreshTokenEncrypted: string | null;
  /** S1 — alternate slot; Step 22 never writes it (no separate API key). */
  apiKeyEncrypted: string | null;
  /** Plaintext expiry (not secret) — null for non-expiring tokens. */
  tokenExpiresAt: Date | null;
  encryptionMeta: EncryptionMeta | null;
  config: IntegrationConfig | null;
  lastOutcome: string | null;
  lastSuccessAt: Date | null;
  consecutiveFailures: number;
  connectedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Column shape for a GitHub sync/list write (service-built, validated). */
export type IntegrationOutcome = {
  lastOutcome: string;
  success: boolean;
  /** Timestamp written to `lastSuccessAt` on success (sync marker, §3.9). */
  at: Date;
  /** Optional status transition (e.g. a revoked token → reauth_required). */
  status?: IntegrationStatus;
};

export interface IntegrationRepository {
  findByProvider(
    userId: string,
    provider: IntegrationProvider,
  ): Promise<IntegrationDocument | null>;
  /** Step 24 scheduler: every connected row for a provider (all users). */
  findConnectedByProvider(
    provider: IntegrationProvider,
  ): Promise<IntegrationDocument[]>;
  /**
   * Insert-or-replace the single `(userId, provider)` row (§5.9 unique
   * index). The token columns are always written as already-encrypted
   * envelopes — this interface never receives plain-text secrets.
   */
  upsertConnected(
    userId: string,
    document: IntegrationDocument,
  ): Promise<IntegrationDocument>;
  recordOutcome(
    userId: string,
    provider: IntegrationProvider,
    outcome: IntegrationOutcome,
  ): Promise<void>;
  /**
   * Token rotation write (expiring-token refresh). Secrets arrive as
   * pre-encrypted envelopes; nothing here ever handles plaintext.
   */
  updateTokens(
    userId: string,
    provider: IntegrationProvider,
    tokens: {
      accessTokenEncrypted: string | null;
      refreshTokenEncrypted: string | null;
      tokenExpiresAt: Date | null;
      encryptionMeta: EncryptionMeta | null;
    },
  ): Promise<void>;
  /**
   * Disconnect teardown that clears token material but keeps the row (and
   * any provider account slot in `config`) so a same-account reconnect can
   * resume idempotently. Used by Gmail (Step 23); GitHub hard-deletes.
   */
  markDisconnected(
    userId: string,
    provider: IntegrationProvider,
    now: Date,
  ): Promise<void>;
  /** Hard delete of the connection row (GitHub disconnect teardown). */
  remove(userId: string, provider: IntegrationProvider): Promise<boolean>;
}
