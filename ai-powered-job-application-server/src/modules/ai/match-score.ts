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

export type ConsistencyInput = MatchBreakdown & {
  matchedSkillsCount: number;
  missingSkillsCount: number;
  qualificationGapsCount: number;
};

/**
 * Deterministic suspicious-combination notes (D-45). These explain possible
 * internal tension in the model’s judgements; they NEVER change sub-scores
 * or the overall value — they only make the estimate more honest.
 */
export function analysisConsistencyNotes(input: ConsistencyInput): string[] {
  const notes: string[] = [];
  if (input.skillMatch >= 0.8 && input.missingSkillsCount >= 5) {
    notes.push(
      `High skill-match score (${Math.round(input.skillMatch * 100)}%) alongside ${input.missingSkillsCount} missing skills — treat the sub-score as optimistic and weight the missing list heavily.`,
    );
  }
  if (input.skillMatch <= 0.3 && input.matchedSkillsCount >= 10) {
    notes.push(
      `Low skill-match score (${Math.round(input.skillMatch * 100)}%) despite ${input.matchedSkillsCount} matched skills — the sub-score may be understating your evidence.`,
    );
  }
  if (input.qualificationCoverage >= 0.8 && input.qualificationGapsCount >= 3) {
    notes.push(
      `High qualification coverage (${Math.round(input.qualificationCoverage * 100)}%) alongside ${input.qualificationGapsCount} qualification gaps — review the gap list before relying on the sub-score.`,
    );
  }
  if (input.qualificationCoverage <= 0.3 && input.qualificationGapsCount === 0) {
    notes.push(
      "Low qualification coverage with no listed qualification gaps — the scoring rationale is unexplained; treat the sub-score cautiously.",
    );
  }
  return notes;
}

export function computeOverallMatch(breakdown: MatchBreakdown): number {
  const weighted =
    MATCH_SCORE_WEIGHTS.skillMatch * breakdown.skillMatch +
    MATCH_SCORE_WEIGHTS.experienceRelevance * breakdown.experienceRelevance +
    MATCH_SCORE_WEIGHTS.projectEvidence * breakdown.projectEvidence +
    MATCH_SCORE_WEIGHTS.qualificationCoverage * breakdown.qualificationCoverage;
  const percent = Math.round(weighted * 100);
  return Math.min(100, Math.max(0, percent));
}
