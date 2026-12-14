import { ObjectId, type Collection, type Filter } from "mongodb";
import { getCollection } from "../../db/mongo";
import { ownedFilter } from "../../db/ownership";
import { AppError } from "../../errors";
import type { JobAnalysisModelOutput } from "../../contracts/ai";

/**
 * `jobs.analysis` persistence (DATABASE_SCHEMA §3.2 + the Step 21 additive
 * fields recorded as D-35 in DECISIONS.md):
 *
 * - `analysis` holds ONLY the latest result; every previous latest is moved
 *   into `analysisHistory[]` (newest first, capped at `ANALYSIS_HISTORY_CAP`)
 *   so regenerating never destroys history.
 * - The analysis write deliberately does NOT touch `updatedAt` — that field
 *   is the optimistic-concurrency token for job field edits, and a
 *   background analysis must never invalidate a user's in-flight edit form.
 * - `findByAnalysisId` is a user-scoped collection scan (single-user tool,
 *   §1.4 volumes). DATABASE_SCHEMA §5.16 deliberately indexes nothing on
 *   `jobs.analysis`; adding an index would be a schema change.
 */

export const ANALYSIS_HISTORY_CAP = 10;

/** The §3.2 analysis object with the D-35 additive fields. */
export type StoredAnalysis = JobAnalysisModelOutput & {
  analysisId: string;
  /** Server-computed 0–100 from the sub-scores (D-33 weights). */
  overallMatch: number;
  inputHash: string;
  provider: string;
  model: string;
  generatedAt: Date;
};

/** Minimal `jobs` projection this repository reads/writes. */
type JobAnalysisDocument = {
  _id: ObjectId;
  userId: string;
  analysis?: StoredAnalysis;
  analysisHistory?: StoredAnalysis[];
};

export interface AnalysisRepository {
  /** Replaces `analysis`, pushing the previous latest into `history`. */
  save(
    userId: string,
    jobId: ObjectId,
    analysis: StoredAnalysis,
  ): Promise<void>;
  /** Latest-or-history lookup by the public `ana_*` id (ownership-scoped). */
  findByAnalysisId(
    userId: string,
    analysisId: string,
  ): Promise<{ jobId: ObjectId; analysis: StoredAnalysis } | null>;
}

// No index creation here: `jobs` indexes are owned by the jobs module
// (§5.2) and are guaranteed present because a job row must exist before
// any analysis can be saved.

export function createMongoAnalysisRepository(
  collectionProvider: () => Promise<Collection<JobAnalysisDocument>> = () =>
    getCollection<JobAnalysisDocument>("jobs"),
): AnalysisRepository {
  return {
    async save(userId, jobId, analysis) {
      const collection = await collectionProvider();
      const existing = await collection.findOne(ownedFilter(userId, { _id: jobId }), {
        projection: { analysis: 1, analysisHistory: 1 },
      });
      if (!existing) throw new AppError("NOT_FOUND", "Job not found.", 404);

      const prior = existing.analysisHistory ?? [];
      const history = existing.analysis
        ? [existing.analysis, ...prior].slice(0, ANALYSIS_HISTORY_CAP)
        : prior.slice(0, ANALYSIS_HISTORY_CAP);

      // No `updatedAt` here — analysis is not a job field edit (D-35 note).
      await collection.updateOne(ownedFilter(userId, { _id: jobId }), {
        $set: { analysis, analysisHistory: history },
      });
    },

    async findByAnalysisId(userId, analysisId) {
      const collection = await collectionProvider();
      const filter: Filter<JobAnalysisDocument> = {
        userId,
        $or: [
          { "analysis.analysisId": analysisId },
          { "analysisHistory.analysisId": analysisId },
        ],
      };
      const document = await collection.findOne(filter);
      if (!document) return null;
      const analysis =
        document.analysis?.analysisId === analysisId
          ? document.analysis
          : document.analysisHistory?.find((item) => item.analysisId === analysisId);
      if (!analysis) return null;
      return { jobId: document._id, analysis };
    },
  };
}
