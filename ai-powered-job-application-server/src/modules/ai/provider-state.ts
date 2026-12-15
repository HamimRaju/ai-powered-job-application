import { ObjectId, type Collection } from "mongodb";
import { getCollection } from "../../db/mongo";
import { DuplicateKeyError } from "../../errors";

/**
 * AI provider row in `integrations` (DATABASE_SCHEMA §3.9, provider key
 * `ai:<name>`, unique per `(userId, provider)` §5.9). Holds the two pieces of
 * non-secret AI state the schema already provides for:
 *
 * - `config.consent` — the D-34 explicit external-processing consent record.
 * - `config.quotaExhaustedUntil` — the §5.4/§5.9 quota/rate-limit backoff
 *   timestamp written from a provider 429 `retry-after` (never invented).
 *
 * The API key itself lives ONLY in the `AI_API_KEY` env var (D-17/§7.5) —
 * no secret column is ever written by this module.
 *
 * This file is intentionally self-contained (own document type + repository)
 * so it never collides with other modules that read the same collection.
 */

export type AiConsentRecord = {
  grantedAt: Date;
  version: string;
  /** Provider name the consent was granted for; a provider switch re-prompts. */
  provider: string;
};

export type GithubEvidenceConsentRecord = {
  grantedAt: Date;
  version: string;
  provider: string;
};

export type AiProviderStateConfig = {
  quotaExhaustedUntil?: Date | null;
  preferredModel?: string | null;
  consent?: AiConsentRecord;
  /** D-47: separate opt-in for sharing selected GitHub metadata with AI. */
  githubEvidenceConsent?: GithubEvidenceConsentRecord;
};

export type AiProviderStateDocument = {
  _id: ObjectId;
  userId: string;
  provider: `ai:${string}`;
  /** `connected` = consent granted (D-34); `reauth_required` = consent revoked. */
  status: "connected" | "reauth_required" | "error";
  scopes: string[];
  accessTokenEncrypted: null;
  refreshTokenEncrypted: null;
  apiKeyEncrypted: null;
  tokenExpiresAt: null;
  encryptionMeta: null;
  config: AiProviderStateConfig | null;
  lastOutcome: string | null;
  lastSuccessAt: Date | null;
  consecutiveFailures: number;
  connectedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type AiOutcomePatch = {
  outcome: string;
  /** null clears an active backoff (successful call). */
  quotaExhaustedUntil?: Date | null;
  success?: boolean;
};

export interface ProviderStateRepository {
  get(userId: string, providerKey: string): Promise<AiProviderStateDocument | null>;
  grantConsent(
    userId: string,
    providerKey: string,
    consent: AiConsentRecord,
    now: Date,
  ): Promise<AiProviderStateDocument>;
  revokeConsent(
    userId: string,
    providerKey: string,
    now: Date,
  ): Promise<void>;
  /**
   * D-47: set/clear the SEPARATE GitHub-evidence AI-sharing consent.
   * Never changes main-consent `status` — granting this alone does not
   * imply connected/consented state.
   */
  setGithubEvidenceConsent(
    userId: string,
    providerKey: string,
    consent: GithubEvidenceConsentRecord | null,
    now: Date,
  ): Promise<void>;
  recordOutcome(
    userId: string,
    providerKey: string,
    patch: AiOutcomePatch,
    now: Date,
  ): Promise<void>;
}

let indexesReady: Promise<void> | undefined;

function ensureIndexes(collection: Collection<AiProviderStateDocument>) {
  if (!indexesReady) {
    // Approved index — DATABASE_SCHEMA §5.9 (created lazily, D-02).
    indexesReady = collection
      .createIndex(
        { userId: 1, provider: 1 },
        { unique: true, name: "uniq_integration_provider_per_user" },
      )
      .then(() => undefined)
      .catch(() => undefined);
  }
  return indexesReady;
}

function asKey(providerKey: string): `ai:${string}` {
  return providerKey.startsWith("ai:")
    ? (providerKey as `ai:${string}`)
    : (`ai:${providerKey}` as `ai:${string}`);
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

export function createMongoProviderStateRepository(
  collectionProvider: () => Promise<Collection<AiProviderStateDocument>> = () =>
    getCollection<AiProviderStateDocument>("integrations"),
): ProviderStateRepository {
  async function insertFresh(
    collection: Collection<AiProviderStateDocument>,
    userId: string,
    providerKey: string,
    now: Date,
    config: AiProviderStateConfig | null,
    status: AiProviderStateDocument["status"],
    connectedAt: Date | null,
  ): Promise<AiProviderStateDocument> {
    const document: AiProviderStateDocument = {
      _id: new ObjectId(),
      userId,
      provider: asKey(providerKey),
      status,
      scopes: [],
      accessTokenEncrypted: null,
      refreshTokenEncrypted: null,
      apiKeyEncrypted: null,
      tokenExpiresAt: null,
      encryptionMeta: null,
      config,
      lastOutcome: null,
      lastSuccessAt: null,
      consecutiveFailures: 0,
      connectedAt,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await collection.insertOne(document);
      return document;
    } catch (error) {
      if (isDuplicateKeyError(error)) throw new DuplicateKeyError();
      throw error;
    }
  }

  async function patchConfig(
    userId: string,
    providerKey: string,
    now: Date,
    mutate: (
      current: AiProviderStateConfig,
    ) => { config: AiProviderStateConfig; set: Record<string, unknown> },
    fallback: () => Promise<AiProviderStateDocument>,
  ): Promise<AiProviderStateDocument | null> {
    const collection = await collectionProvider();
    await ensureIndexes(collection);
    const existing = await collection.findOne({
      userId,
      provider: asKey(providerKey),
    });
    if (!existing) return fallback();
    const { config, set } = mutate(existing.config ?? {});
    const updated = await collection.findOneAndUpdate(
      { _id: existing._id, userId },
      {
        $set: {
          ...set,
          config,
          updatedAt: now,
        },
      },
      { returnDocument: "after" },
    );
    return updated;
  }

  return {
    async get(userId, providerKey) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne({ userId, provider: asKey(providerKey) });
    },

    async grantConsent(userId, providerKey, consent, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const result = await patchConfig(
        userId,
        providerKey,
        now,
        (current) => ({
          config: { ...current, consent },
          set: {
            status: "connected",
            connectedAt: now,
          },
        }),
        () =>
          insertFresh(
            collection,
            userId,
            providerKey,
            now,
            { consent },
            "connected",
            now,
          ),
      );
      if (result) return result;
      // Lost a race with a concurrent insert — read the winner's row.
      const row = await collection.findOne({
        userId,
        provider: asKey(providerKey),
      });
      if (!row) throw new DuplicateKeyError();
      return row;
    },

    async revokeConsent(userId, providerKey, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const existing = await collection.findOne({
        userId,
        provider: asKey(providerKey),
      });
      if (!existing) return;
      const rest: AiProviderStateConfig = { ...(existing.config ?? {}) };
      delete rest.consent;
      await collection.updateOne(
        { _id: existing._id, userId },
        {
          $set: {
            status: "reauth_required",
            config: Object.keys(rest).length ? rest : null,
            updatedAt: now,
          },
        },
      );
    },

    async setGithubEvidenceConsent(userId, providerKey, consent, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const existing = await collection.findOne({
        userId,
        provider: asKey(providerKey),
      });
      if (!existing) {
        if (!consent) return;
        // Row created in the revoked state — no main consent is implied.
        await insertFresh(
          collection,
          userId,
          providerKey,
          now,
          { githubEvidenceConsent: consent },
          "reauth_required",
          null,
        ).catch(() => undefined);
        return;
      }
      const config: AiProviderStateConfig = { ...(existing.config ?? {}) };
      if (consent) config.githubEvidenceConsent = consent;
      else delete config.githubEvidenceConsent;
      await collection.updateOne(
        { _id: existing._id, userId },
        {
          $set: {
            config: Object.keys(config).length ? config : null,
            updatedAt: now,
          },
        },
      );
    },

    async recordOutcome(userId, providerKey, patch, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const existing = await collection.findOne({
        userId,
        provider: asKey(providerKey),
      });
      if (!existing) {
        // Outcomes before any consent row would be noise — but a quota hit
        // should still persist so the next attempt short-circuits. Create the
        // row in the revoked state: no consent is implied.
        await insertFresh(
          collection,
          userId,
          providerKey,
          now,
          patch.quotaExhaustedUntil !== undefined
            ? { quotaExhaustedUntil: patch.quotaExhaustedUntil }
            : null,
          "reauth_required",
          null,
        ).catch(() => undefined);
        return;
      }
      const config: AiProviderStateConfig = { ...(existing.config ?? {}) };
      if (patch.quotaExhaustedUntil !== undefined) {
        config.quotaExhaustedUntil = patch.quotaExhaustedUntil;
      }
      await collection.updateOne(
        { _id: existing._id, userId },
        {
          $set: {
            lastOutcome: patch.outcome,
            config,
            ...(patch.success
              ? { lastSuccessAt: now, consecutiveFailures: 0 }
              : {}),
            ...(patch.success ? {} : {}),
            updatedAt: now,
          },
          ...(patch.success ? {} : { $inc: { consecutiveFailures: 1 } }),
        },
      );
    },
  };
}
