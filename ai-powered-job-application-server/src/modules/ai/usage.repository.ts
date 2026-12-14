import { ObjectId, type Collection, type Filter } from "mongodb";
import { getCollection } from "../../db/mongo";
import type {
  AiGenerationOutcome,
  AiGenerationPurpose,
} from "../../contracts/ai";

/**
 * `aiGenerations` repository (DATABASE_SCHEMA §3.15, D-25): a metadata log
 * of every provider attempt — never prompt or response bodies. One row is
 * written per `provider.complete()` invocation (including failed attempts and
 * the single validation-regeneration), so failures are always visible.
 */

export type AiGenerationSubjectType =
  | "job"
  | "application"
  | "artifact"
  | "communication";

export type AiGenerationUsage = {
  promptTokens: number | null;
  completionTokens: number | null;
  latencyMs: number | null;
};

export type AiGenerationDocument = {
  _id: ObjectId;
  userId: string;
  purpose: AiGenerationPurpose;
  provider: string;
  model: string | null;
  outcome: AiGenerationOutcome;
  inputHash: string | null;
  subjectType: AiGenerationSubjectType;
  subjectId: ObjectId;
  evidenceRefs: string[];
  usage: AiGenerationUsage | null;
  /** Sanitized category tag only (≤1000) — never prompts, keys or bodies. */
  errorMessage: string | null;
  createdAt: Date;
};

export type AiGenerationInsert = Omit<AiGenerationDocument, "_id">;

export interface UsageRepository {
  insert(row: AiGenerationInsert): Promise<void>;
  /** All rows for the user since `since`, newest first (small volumes). */
  listSince(userId: string, since: Date): Promise<AiGenerationDocument[]>;
  /** Dedupe probe: identical evidence pack already succeeded (W2.10). */
  findLatestSucceeded(
    userId: string,
    purpose: AiGenerationPurpose,
    subjectId: ObjectId,
    inputHash: string,
  ): Promise<AiGenerationDocument | null>;
}

let indexesReady: Promise<void> | undefined;

function ensureIndexes(collection: Collection<AiGenerationDocument>) {
  if (!indexesReady) {
    // Approved indexes — DATABASE_SCHEMA §5.15 (created lazily, D-02).
    indexesReady = Promise.all([
      collection.createIndex(
        { userId: 1, purpose: 1, createdAt: -1 },
        { name: "idx_aigen_user_purpose_created" },
      ),
      collection.createIndex(
        { purpose: 1, inputHash: 1 },
        {
          name: "idx_aigen_input_hash",
          partialFilterExpression: { inputHash: { $exists: true } },
        },
      ),
      collection.createIndex(
        { userId: 1, createdAt: -1 },
        { name: "idx_aigen_user_created" },
      ),
    ])
      .then(() => undefined)
      .catch(() => undefined); // never block writes on an index build failure
  }
  return indexesReady;
}

export function createMongoUsageRepository(
  collectionProvider: () => Promise<Collection<AiGenerationDocument>> = () =>
    getCollection<AiGenerationDocument>("aiGenerations"),
): UsageRepository {
  return {
    async insert(row) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      // Logging must never break the user-facing operation it describes.
      try {
        await collection.insertOne({ ...row, _id: new ObjectId() });
      } catch {
        // Best-effort: metadata loss is preferable to failing a completed
        // generation. No row content is logged here (D-25).
      }
    },

    async listSince(userId, since) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const rows = await collection
        .find({ userId, createdAt: { $gte: since } } as Filter<AiGenerationDocument>)
        .sort({ createdAt: -1, _id: -1 })
        .limit(1_000)
        .toArray();
      return rows;
    },

    async findLatestSucceeded(userId, purpose, subjectId, inputHash) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne({
        userId,
        purpose,
        subjectId,
        inputHash,
        outcome: "succeeded",
      });
    },
  };
}
