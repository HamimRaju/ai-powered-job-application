import { z } from "zod";

/**
 * Browser-safe AI contracts (Step 21). Shared by both workspaces via
 * `@careerpilot/server/contracts` — no server-only imports here.
 *
 * Storage shapes follow DATABASE_SCHEMA exactly:
 * - `jobs.analysis` + the D-35 additions (`overview`, `recommendations`,
 *   `analysisId`, `analysisHistory`) — §3.2
 * - `applicationArtifacts` (`working` + append-only `versions`) — §3.6
 * - `aiGenerations` (metadata only, D-25) — §3.15
 *
 * Model-output schemas are also used to Zod-validate provider responses;
 * they are strict (no unknown keys) so they convert cleanly to the strict
 * JSON Schema required by the provider's structured-outputs mode.
 */

// ---------------------------------------------------------------------------
// Artifact kinds (API names) and stored types (§3.6 enum)
// ---------------------------------------------------------------------------

export const AI_ARTIFACT_KINDS = [
  "cv",
  "cover-letter",
  "application-email",
  "recruiter-message",
  "linkedin-message",
  "section",
] as const;
export type AiArtifactKind = (typeof AI_ARTIFACT_KINDS)[number];

export const AI_ARTIFACT_TYPES = [
  "tailored_cv",
  "cover_letter",
  "application_email",
  "recruiter_intro",
  "linkedin_message",
  // Step 24: generated only via the dedicated follow-up service (never the
  // public Studio generate kinds above).
  "followup_email",
] as const;
export type AiArtifactType = (typeof AI_ARTIFACT_TYPES)[number];

/** `section` improves the working copy of `tailored_cv`; it is not a type. */
export const AI_KIND_TO_TYPE: Record<
  Exclude<AiArtifactKind, "section">,
  AiArtifactType
> = {
  cv: "tailored_cv",
  "cover-letter": "cover_letter",
  "application-email": "application_email",
  "recruiter-message": "recruiter_intro",
  "linkedin-message": "linkedin_message",
};

// ---------------------------------------------------------------------------
// Artifact content shapes (Zod owns the deep per-type schema — §7.1)
// ---------------------------------------------------------------------------

export const cvContentSchema = z
  .object({
    title: z.string().min(1).max(160),
    summary: z.string().max(1200).nullable(),
    sections: z
      .array(
        z
          .object({
            heading: z.string().min(1).max(120),
            blocks: z.array(z.string().min(1).max(600)).min(1).max(20),
          })
          .strict(),
      )
      .min(1)
      .max(20),
  })
  .strict();

export const coverLetterContentSchema = z
  .object({
    paragraphs: z.array(z.string().min(1).max(1500)).min(1).max(12),
  })
  .strict();

export const applicationEmailContentSchema = z
  .object({
    subject: z.string().min(1).max(200),
    body: z.string().min(1).max(6000),
  })
  .strict();

/** Follow-up email draft (Step 24) — same shape as an application email. */
export const followupEmailContentSchema = z
  .object({
    subject: z.string().min(1).max(200),
    body: z.string().min(1).max(6000),
  })
  .strict();

export const recruiterIntroContentSchema = z
  .object({ body: z.string().min(1).max(3000) })
  .strict();

export const linkedinMessageContentSchema = z
  .object({ body: z.string().min(1).max(1200) })
  .strict();

/** Single improved CV section (kind = `section`). */
export const cvSectionSchema = z
  .object({
    heading: z.string().min(1).max(120),
    blocks: z.array(z.string().min(1).max(600)).min(1).max(20),
  })
  .strict();

export const artifactContentSchemas = {
  tailored_cv: cvContentSchema,
  cover_letter: coverLetterContentSchema,
  application_email: applicationEmailContentSchema,
  recruiter_intro: recruiterIntroContentSchema,
  linkedin_message: linkedinMessageContentSchema,
  followup_email: followupEmailContentSchema,
} as const;

export type CvContent = z.infer<typeof cvContentSchema>;
export type CoverLetterContent = z.infer<typeof coverLetterContentSchema>;
export type ApplicationEmailContent = z.infer<typeof applicationEmailContentSchema>;
export type FollowupEmailContent = z.infer<typeof followupEmailContentSchema>;
export type RecruiterIntroContent = z.infer<typeof recruiterIntroContentSchema>;
export type LinkedinMessageContent = z.infer<typeof linkedinMessageContentSchema>;
export type ArtifactContent =
  | CvContent
  | CoverLetterContent
  | ApplicationEmailContent
  | FollowupEmailContent
  | RecruiterIntroContent
  | LinkedinMessageContent;

export function artifactContentSchemaFor(type: AiArtifactType) {
  return artifactContentSchemas[type];
}

// ---------------------------------------------------------------------------
// Job analysis — model output AND stored shape (§3.2 + D-35 additions)
// ---------------------------------------------------------------------------

/** Sub-scores are model judgements on a 0–1 scale. */
const score01 = z.number().min(0).max(1);
const evidenceRef = z.string().min(1).max(80);

/**
 * Requirement classification (D-45): `required` only when the posting
 * supports a mandatory reading; `preferred` otherwise. DTOs additionally
 * use `unclassified` for legacy stored analyses that predate this field —
 * their classification is honestly unavailable, never invented.
 */
export const REQUIREMENT_IMPORTANCES = ["required", "preferred"] as const;
export type RequirementImportance =
  (typeof REQUIREMENT_IMPORTANCES)[number];
export type RequirementImportanceLabel =
  RequirementImportance | "unclassified";

export const classifiedRequirementSchema = z
  .object({
    label: z.string().min(1).max(200),
    importance: z.enum(REQUIREMENT_IMPORTANCES),
  })
  .strict();
export type ClassifiedRequirement = z.infer<typeof classifiedRequirementSchema>;

export const analysisOverviewSchema = z
  .object({
    summary: z.string().min(1).max(1200),
    keyRequirements: z.array(classifiedRequirementSchema).min(1).max(12),
  })
  .strict();

export const analysisRecommendationsSchema = z
  .object({
    strategy: z.string().min(1).max(600),
    priorityActions: z
      .array(
        z
          .object({
            action: z.string().min(1).max(300),
            rationale: z.string().min(1).max(400),
          })
          .strict(),
      )
      .min(1)
      .max(8),
    tailoringAngles: z.array(z.string().min(1).max(300)).max(8),
    avoidClaims: z.array(z.string().min(1).max(300)).max(8),
  })
  .strict();

/** Exactly what the model must return; server enriches before persisting. */
export const jobAnalysisModelSchema = z
  .object({
    overview: analysisOverviewSchema,
    // Sub-scores are stored flat exactly as §3.2 defines `jobs.analysis`.
    skillMatch: score01,
    experienceRelevance: score01,
    projectEvidence: score01,
    qualificationCoverage: score01,
    matchedSkills: z
      .array(
        z.object({ skill: z.string().min(1).max(80), evidenceRef }).strict(),
      )
      .max(40),
    missingSkills: z
      .array(
        z
          .object({
            skill: z.string().min(1).max(80),
            note: z.string().min(1).max(300),
            importance: z.enum(REQUIREMENT_IMPORTANCES),
          })
          .strict(),
      )
      .max(40),
    relevantProjects: z
      .array(
        z.object({ name: z.string().min(1).max(160), evidenceRef }).strict(),
      )
      .max(20),
    cvImprovements: z.array(z.string().min(1).max(300)).max(12),
    qualificationGaps: z.array(z.string().min(1).max(300)).max(12),
    recommendations: analysisRecommendationsSchema,
  })
  .strict();

export type JobAnalysisModelOutput = z.infer<typeof jobAnalysisModelSchema>;

// ---------------------------------------------------------------------------
// Match score — adopted W2.8 proposal (D-33), transparent and fixed
// ---------------------------------------------------------------------------

export const MATCH_SCORE_METHOD = "weighted_v1";

export const MATCH_SCORE_WEIGHTS = {
  skillMatch: 0.4,
  experienceRelevance: 0.25,
  projectEvidence: 0.2,
  qualificationCoverage: 0.15,
} as const;

/** Shown with every score; never a bare number (DATA_LIFECYCLE W2.8). */
export const MATCH_SCORE_LIMITATIONS: string[] = [
  "An AI estimate derived from your verified profile against this posting — not a measurement; different reviewers may score differently.",
  `Fixed weights (${Math.round(MATCH_SCORE_WEIGHTS.skillMatch * 100)}/${Math.round(MATCH_SCORE_WEIGHTS.experienceRelevance * 100)}/${Math.round(MATCH_SCORE_WEIGHTS.projectEvidence * 100)}/${Math.round(MATCH_SCORE_WEIGHTS.qualificationCoverage * 100)}) adopted from the project proposal (D-33) — not an empirically validated model.`,
  "Grounding is your structured profile only; Master CV file text and GitHub projects are not yet analyzed (later steps).",
  "Sub-scores are model judgements with cited evidence references; they can only reflect what your profile contains, never verify it.",
  "The job posting is pasted text you supplied — incomplete or inaccurate postings skew the result.",
];

// ---------------------------------------------------------------------------
// Persisted analysis → DTO (dates serialized as ISO strings)
// ---------------------------------------------------------------------------

export type JobAnalysisDto = Omit<
  JobAnalysisModelOutput,
  "overview" | "missingSkills"
> & {
  overview: Omit<JobAnalysisModelOutput["overview"], "keyRequirements"> & {
    keyRequirements: Array<{
      label: string;
      importance: RequirementImportanceLabel;
    }>;
  };
  missingSkills: Array<{
    skill: string;
    note: string;
    importance: RequirementImportanceLabel;
  }>;
  /** Deterministic suspicion notes (D-45) — computed server-side, never stored scores changed. */
  consistencyNotes: string[];
  analysisId: string;
  /** 0–100, server-computed from the sub-scores with `MATCH_SCORE_WEIGHTS`. */
  overallMatch: number;
  scoreMethod: typeof MATCH_SCORE_METHOD;
  scoreLimitations: string[];
  inputHash: string;
  provider: string;
  model: string;
  generatedAt: string;
};

/** Latest analysis plus prior attempts (D-35, newest first in `history`). */
export type JobAnalysisViewDto = {
  latest: JobAnalysisDto | null;
  history: JobAnalysisDto[];
};

export type JobAnalysisRunDto = {
  jobId: string;
  analysis: JobAnalysisDto;
  /** True when an identical evidence pack was already analyzed (no new call). */
  cached: boolean;
  usage: { promptTokens: number | null; completionTokens: number | null; latencyMs: number } | null;
};

// ---------------------------------------------------------------------------
// Request contracts
// ---------------------------------------------------------------------------

export const runJobAnalysisInputSchema = z
  .object({
    jobId: z.string().min(1).max(64),
    /** Force a fresh provider call (explicit "Regenerate" action). */
    regenerate: z.boolean().optional(),
  })
  .strict();

export const jobAnalysisQuerySchema = z
  .object({ jobId: z.string().min(1).max(64) })
  .strict();

export const generateArtifactInputSchema = z
  .object({
    jobId: z.string().min(1).max(64),
    kind: z.enum(AI_ARTIFACT_KINDS),
    instruction: z.string().trim().max(2000).optional(),
    section: z.string().trim().min(1).max(120).optional(),
    /** Force a fresh provider call (UI "Regenerate"). */
    regenerate: z.boolean().optional(),
  })
  .strict()
  .refine((value) => value.kind !== "section" || Boolean(value.section), {
    message: "section is required when kind is 'section'",
    path: ["section"],
  });

export const updateArtifactWorkingInputSchema = z
  .object({ content: z.unknown() })
  .strict();

export const saveArtifactVersionInputSchema = z
  .object({
    label: z.string().trim().max(120).optional(),
    evidenceRefs: z.array(z.string().min(1).max(60)).max(40).optional(),
  })
  .strict();

export const aiConsentGrantInputSchema = z
  .object({ provider: z.string().min(1).max(60) })
  .strict();

/** Separate D-47 opt-in/out for sharing selected GitHub metadata with AI. */
export const githubEvidenceConsentInputSchema = z
  .object({ granted: z.boolean() })
  .strict();

export type GenerateArtifactInput = z.infer<typeof generateArtifactInputSchema>;

// ---------------------------------------------------------------------------
// Artifact DTOs (§3.6 — versions are append-only, never rewritten)
// ---------------------------------------------------------------------------

export type ArtifactVersionDto = {
  version: number;
  kind: "draft" | "approved" | "superseded" | "snapshot";
  /** Deep shape depends on the artifact `type` (Zod-owned per type). */
  content: unknown;
  contentHash: string;
  evidenceRefs: string[];
  savedAt: string;
  approvedAt: string | null;
  submittedAt: string | null;
  label: string | null;
};

export type ArtifactWorkingDto = {
  content: unknown;
  contentHash: string;
  savedAt: string;
  basedOnVersion: number | null;
};

export type AiArtifactDto = {
  id: string;
  applicationId: string;
  type: AiArtifactType;
  currentVersion: number;
  working: ArtifactWorkingDto | null;
  versions: ArtifactVersionDto[];
  createdAt: string;
  updatedAt: string;
};

export type AiArtifactListDto = { items: AiArtifactDto[] };

/** Studio load: artifacts for a job's active application (null if none). */
export type AiArtifactListForJobDto = {
  applicationId: string | null;
  items: AiArtifactDto[];
};

export type GenerateArtifactResultDto = {
  artifact: AiArtifactDto;
  /** True when an identical evidence pack was already generated (no new call). */
  cached: boolean;
  usage: {
    promptTokens: number | null;
    completionTokens: number | null;
    latencyMs: number;
  } | null;
};

// ---------------------------------------------------------------------------
// aiGenerations — usage view (§3.15 outcomes, metadata only)
// ---------------------------------------------------------------------------

export const AI_GENERATION_PURPOSES = [
  "job_analysis",
  "artifact_generation",
  "outreach_draft",
  "followup_draft",
  "gmail_classification",
] as const;
export type AiGenerationPurpose = (typeof AI_GENERATION_PURPOSES)[number];

export const AI_GENERATION_OUTCOMES = [
  "succeeded",
  "validation_failed",
  "quota_exhausted",
  "provider_error",
] as const;
export type AiGenerationOutcome = (typeof AI_GENERATION_OUTCOMES)[number];

export type AiUsageWindowDto = {
  calls: number;
  succeeded: number;
  validationFailed: number;
  quotaExhausted: number;
  providerError: number;
  promptTokens: number;
  completionTokens: number;
};

export type AiUsageEntryDto = {
  id: string;
  purpose: AiGenerationPurpose;
  outcome: AiGenerationOutcome;
  provider: string;
  model: string | null;
  createdAt: string;
  latencyMs: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  errorMessage: string | null;
};

export type AiProviderInfoDto = {
  name: string;
  label: string;
  model: string;
  limits: {
    requestsPerMinute: number;
    requestsPerDay: number;
    tokensPerMinute: number | null;
    tokensPerDay: number | null;
  };
  limitsNote: string;
  verifiedOn: string;
  docs: { rateLimits: string; dataHandling: string; terms: string };
};

export type AiUsageDto = {
  provider: AiProviderInfoDto | null;
  windows: {
    today: AiUsageWindowDto;
    last7Days: AiUsageWindowDto;
    last30Days: AiUsageWindowDto;
  };
  recent: AiUsageEntryDto[];
};

// ---------------------------------------------------------------------------
// Consent (D-34 — explicit gate before any external processing)
// ---------------------------------------------------------------------------

export type AiConsentDto = {
  configured: boolean;
  provider: AiProviderInfoDto | null;
  consent: {
    granted: boolean;
    grantedAt: string | null;
    version: string | null;
    provider: string | null;
  };
  /** Separate D-47 gate for sharing selected GitHub metadata with AI. */
  githubEvidenceConsent: {
    granted: boolean;
    grantedAt: string | null;
    version: string | null;
  };
  /** Server-owned disclosure — the UI renders these strings verbatim. */
  notice: {
    dataSent: string[];
    dataNotSent: string[];
    freeTierNote: string;
    revokeHint: string;
  };
};
