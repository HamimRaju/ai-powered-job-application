import { MATCH_SCORE_WEIGHTS } from "../../contracts/ai";

/**
 * Match score computation — the W2.8 proposal adopted as-is (D-33).
 *
 *   overall = 0.40·skillMatch + 0.25·experienceRelevance
 *           + 0.20·projectEvidence + 0.15·qualificationCoverage
 *
 * The model only supplies the four 0–1 sub-scores; the overall number is
 * ALWAYS recomputed here so the displayed value can never drift from the
 * documented weights. The UI must render it as an estimate together with
 * `MATCH_SCORE_LIMITATIONS` — never as a bare score.
 */

export type MatchBreakdown = {
  skillMatch: number;
  experienceRelevance: number;
  projectEvidence: number;
  qualificationCoverage: number;
};

export function computeOverallMatch(breakdown: MatchBreakdown): number {
  const weighted =
    MATCH_SCORE_WEIGHTS.skillMatch * breakdown.skillMatch +
    MATCH_SCORE_WEIGHTS.experienceRelevance * breakdown.experienceRelevance +
    MATCH_SCORE_WEIGHTS.projectEvidence * breakdown.projectEvidence +
    MATCH_SCORE_WEIGHTS.qualificationCoverage * breakdown.qualificationCoverage;
  const percent = Math.round(weighted * 100);
  return Math.min(100, Math.max(0, percent));
}
