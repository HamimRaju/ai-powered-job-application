import {
  type Collection,
  type UpdateFilter,
} from "mongodb";
import { getCollection } from "../../db/mongo";
import { ownedFilter } from "../../db/ownership";
import { isDuplicateKeyError } from "../jobs/job.repository";
import { DuplicateKeyError } from "../../errors";
import type {
  IntegrationDocument,
  IntegrationRepository,
} from "./integration.types";

let indexesReady: Promise<void> | undefined;

function ensureIndexes(collection: Collection<IntegrationDocument>) {
  if (!indexesReady) {
    // Approved index — DATABASE_SCHEMA §5.9 (created lazily, D-02).
    indexesReady = collection
      .createIndex(
        { userId: 1, provider: 1 },
        { unique: true, name: "uniq_integration_provider_per_user" },
      )
      .then(() => undefined)
      .catch(() => undefined); // never block reads on an index build failure
  }
  return indexesReady;
}

/**
 * MongoDB implementation of the `integrations` store.
 *
 * Secret columns are only ever written as pre-encrypted envelopes built by
 * the service; this layer never sees plaintext tokens and never returns the
 * secret columns to a caller that could project them into a response.
 */
export function createMongoIntegrationRepository(
  collectionProvider: () => Promise<Collection<IntegrationDocument>> = () =>
    getCollection<IntegrationDocument>("integrations"),
): IntegrationRepository {
  return {
    async findByProvider(userId, provider) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(ownedFilter(userId, { provider }));
    },

    async findConnectedByProvider(provider) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection
        .find({ provider, status: "connected" })
        .sort({ userId: 1, _id: 1 })
        .toArray();
    },

    async upsertConnected(userId, document) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const now = new Date();
      // `_id` is minted by MongoDB on insert; the payload never writes it.
      const rest = { ...document } as Partial<IntegrationDocument>;
      delete rest._id;
      const { createdAt } = document;

      const update = {
        $set: { ...rest, userId, provider: document.provider, updatedAt: now },
        $setOnInsert: { createdAt },
      } as UpdateFilter<IntegrationDocument>;

      try {
        const updated = await collection.findOneAndUpdate(
          ownedFilter(userId, { provider: document.provider }),
          update,
          { upsert: true, returnDocument: "after" },
        );
        if (updated) return updated;
      } catch (error) {
        // Two concurrent callbacks racing the unique index: the loser
        // retries as a plain update of the row it lost to.
        if (!isDuplicateKeyError(error)) throw error;
      }

      const existing = await collection.findOne(
        ownedFilter(userId, { provider: document.provider }),
      );
      if (!existing) throw new DuplicateKeyError();
      return existing;
    },

    async recordOutcome(userId, provider, outcome) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const set: Record<string, unknown> = {
        lastOutcome: outcome.lastOutcome,
        updatedAt: outcome.at,
      };
      if (outcome.success) {
        set.lastSuccessAt = outcome.at;
        set.consecutiveFailures = 0;
      }
      if (outcome.status) set.status = outcome.status;

      const update: UpdateFilter<IntegrationDocument> = outcome.success
        ? { $set: set }
        : { $set: set, $inc: { consecutiveFailures: 1 } };
      await collection.updateOne(ownedFilter(userId, { provider }), update);
    },

    async updateTokens(userId, provider, tokens) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      await collection.updateOne(ownedFilter(userId, { provider }), {
        $set: {
          accessTokenEncrypted: tokens.accessTokenEncrypted,
          refreshTokenEncrypted: tokens.refreshTokenEncrypted,
          tokenExpiresAt: tokens.tokenExpiresAt,
          encryptionMeta: tokens.encryptionMeta,
          updatedAt: new Date(),
        },
      });
    },

    async markDisconnected(userId, provider, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      await collection.updateOne(ownedFilter(userId, { provider }), {
        $set: {
          status: "reauth_required",
          scopes: [],
          accessTokenEncrypted: null,
          refreshTokenEncrypted: null,
          tokenExpiresAt: null,
          encryptionMeta: null,
          lastOutcome: "disconnected",
          updatedAt: now,
        },
        $inc: { consecutiveFailures: 1 },
      });
    },

    async remove(userId, provider) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const result = await collection.deleteOne(ownedFilter(userId, { provider }));
      return result.deletedCount === 1;
    },
  };
}
