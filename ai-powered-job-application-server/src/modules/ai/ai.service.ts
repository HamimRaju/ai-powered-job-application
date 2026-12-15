import { createHash, randomBytes } from "node:crypto";
import type { ObjectId } from "mongodb";
import type { z } from "zod";
import {
  AI_KIND_TO_TYPE,
  MATCH_SCORE_LIMITATIONS,
  MATCH_SCORE_METHOD,
  aiConsentGrantInputSchema,
  githubEvidenceConsentInputSchema,
  artifactContentSchemaFor,
  cvContentSchema,
  cvSectionSchema,
  followupEmailContentSchema,
  generateArtifactInputSchema,
  jobAnalysisModelSchema,
  runJobAnalysisInputSchema,
  saveArtifactVersionInputSchema,
  updateArtifactWorkingInputSchema,
  type AiArtifactDto,
  type AiArtifactKind,
  type AiArtifactListForJobDto,
  type AiArtifactType,
  type AiConsentDto,
  type AiGenerationOutcome,
  type AiGenerationPurpose,
  type AiProviderInfoDto,
  type AiUsageDto,
  type AiUsageWindowDto,
  type CvContent,
  type GenerateArtifactResultDto,
  type JobAnalysisDto,
  type JobAnalysisRunDto,
  type JobAnalysisViewDto,
  type JobAnalysisModelOutput,
} from "../../contracts/ai";
import type { ProfileDto } from "../../contracts/profile";
import { getServerEnv } from "../../env/server";
import { AppError } from "../../errors";
import { parseObjectId } from "../../object-id";
import { zodValidationError } from "../../validation";
import { createMongoApplicationRepository } from "../applications/application.repository";
import { createMongoJobRepository } from "../jobs/job.repository";
import { getMasterCv } from "../profile/master-cv.service";
import { getProfile } from "../profile/profile.service";
import { createMongoRecruiterRepository } from "../recruiters/recruiter.repository";
import {
  createMongoAnalysisRepository,
  type AnalysisRepository,
  type StoredAnalysis,
} from "./analysis.repository";
import { analysisConsistencyNotes, computeOverallMatch } from "./match-score";
import {
  AI_CONSENT_VERSION,
  GITHUB_EVIDENCE_CONSENT_VERSION,
  resolveAiProviderConfig,
  type AiEnvLike,
  type AiProviderConfig,
  type ResolvedAiProvider,
} from "./provider-config";
import { getSelectedGitHubEvidence } from "../integrations/github.service";
import type { GitHubEvidenceDto } from "../../contracts/integrations";
import {
  invalidOutputFailure,
  toProviderFailure,
} from "./provider-errors";
import { createGroqProvider } from "./providers/groq";
import {
  buildAnalysisMessages,
  buildArtifactMessages,
  buildFollowUpMessages,
  resolvePromptEvidenceRef,
  toPromptProfile,
  type AiEvidencePack,
  type PromptProfile,
} from "./prompts";
import { checkLocalQuota } from "./quota";
import { parseModelOutput, toJsonSchema } from "./schemas";
import {
  createMongoProviderStateRepository,
  type ProviderStateRepository,
} from "./provider-state";
import {
  createMongoUsageRepository,
  type AiGenerationInsert,
  type AiGenerationSubjectType,
  type UsageRepository,
} from "./usage.repository";
import { createMongoArtifactRepository } from "../artifacts/artifact.repository";
import {
  toArtifactDto,
  type ArtifactDocument,
  type ArtifactRepository,
  type ArtifactWorking,
} from "../artifacts/artifact.types";
import type {
  AiCallParams,
  AiCallResult,
  AiCallUsage,
  AiProvider,
  AiProviderFailure,
} from "./types";

/**
 * AI engine service (Step 21, D-07). Order of checks for every AI action:
 *
 *   1. AI configured (env)          → 409 AI_NOT_CONFIGURED
 *   2. Explicit consent (D-34)      → 403 AI_CONSENT_REQUIRED
 *   3. Preconditions (job/profile/application ownership) → 404 / 409
 *   4. Stored provider backoff      → 429 AI_QUOTA_EXCEEDED / AI_RATE_LIMITED
 *   5. Local best-effort quota gate → 429 AI_QUOTA_EXCEEDED / AI_RATE_LIMITED
 *   6. Provider call (bounded retry, one validation re-ask)
 *   7. Zod validation of model output — invalid output is NEVER persisted
 *
 * Every provider HTTP attempt writes exactly one `aiGenerations` metadata
 * row (D-25): no prompt/response bodies, no provider internals in errors.
 */

// ---------------------------------------------------------------------------
// Dependency types (readers kept structurally minimal so real repositories
// and test fakes both satisfy them)
// ---------------------------------------------------------------------------

type JobRow = {
  _id: ObjectId;
  userId: string;
  title: string;
  company: string;
  location: string | null;
  employmentType: string;
  workMode: string;
  description: string;
  analysis?: StoredAnalysis | null;
  analysisHistory?: StoredAnalysis[];
};

type ApplicationRow = { _id: ObjectId; recruiterId: ObjectId | null };
type RecruiterRow = {
  fullName: string;
  designation: string | null;
  company: string;
};

export type AiServiceDeps = {
  env?: AiEnvLike;
  jobs?: { findById(userId: string, id: ObjectId): Promise<JobRow | null> };
  profile?: (userId: string) => Promise<ProfileDto | null>;
  masterCv?: (userId: string) => Promise<boolean>;
  applications?: {
    findActiveByJob(
      userId: string,
      jobId: ObjectId,
    ): Promise<ApplicationRow | null>;
  };
  recruiters?: {
    findById(userId: string, id: ObjectId): Promise<RecruiterRow | null>;
  };
  usage?: UsageRepository;
  providerState?: ProviderStateRepository;
  analysis?: AnalysisRepository;
  artifacts?: ArtifactRepository;
  createProvider?: (resolved: ResolvedAiProvider, timeoutMs: number) => AiProvider;
  /** D-47 selected-GitHub evidence loader (boundary-enforced server-side). */
  githubEvidence?: (userId: string) => Promise<GitHubEvidenceDto>;
  now?: () => Date;
};

type ResolvedDeps = Required<AiServiceDeps>;

function defaultCreateProvider(
  resolved: ResolvedAiProvider,
  timeoutMs: number,
): AiProvider {
  if (resolved.config.name === "groq") {
    return createGroqProvider({
      apiKey: resolved.apiKey,
      model: resolved.model,
      baseUrl: resolved.config.baseUrl,
      timeoutMs,
    });
  }
  // Registry only contains adapters we ship; anything else is misconfigured.
  throw new AppError(
    "AI_NOT_CONFIGURED",
    "The configured AI provider is not supported by this server.",
    409,
  );
}

function resolveDeps(overrides: AiServiceDeps = {}): ResolvedDeps {
  return {
    env: overrides.env ?? getServerEnv(),
    jobs: overrides.jobs ?? createMongoJobRepository(),
    profile: overrides.profile ?? ((userId) => getProfile(userId)),
    masterCv:
      overrides.masterCv ??
      (async (userId) => (await getMasterCv(userId)).length > 0),
    applications: overrides.applications ?? createMongoApplicationRepository(),
    recruiters: overrides.recruiters ?? createMongoRecruiterRepository(),
    usage: overrides.usage ?? createMongoUsageRepository(),
    providerState:
      overrides.providerState ?? createMongoProviderStateRepository(),
    analysis: overrides.analysis ?? createMongoAnalysisRepository(),
    artifacts: overrides.artifacts ?? createMongoArtifactRepository(),
    createProvider: overrides.createProvider ?? defaultCreateProvider,
    githubEvidence: overrides.githubEvidence ?? ((u) => getSelectedGitHubEvidence(u)),
    now: overrides.now ?? (() => new Date()),
  };
}

// ---------------------------------------------------------------------------
// Guards: configuration, consent, stored backoff
// ---------------------------------------------------------------------------

function ensureConfigured(deps: ResolvedDeps): ResolvedAiProvider {
  const resolved = resolveAiProviderConfig(deps.env);
  if (!resolved) {
    throw new AppError(
      "AI_NOT_CONFIGURED",
      "AI is not configured on this server. Set the AI provider environment variables to enable AI features.",
      409,
      { configured: false },
    );
  }
  return resolved;
}

function providerKey(name: string): `ai:${string}` {
  return `ai:${name}`;
}

/**
 * Consent (D-34) + provider-reported backoff persisted from an earlier 429.
 * Returns the state row so callers can reuse it.
 */
async function ensureReady(
  userId: string,
  resolved: ResolvedAiProvider,
  deps: ResolvedDeps,
): Promise<void> {
  const key = providerKey(resolved.config.name);
  const state = await deps.providerState.get(userId, key);
  const consent = state?.config?.consent;
  const granted = Boolean(
    consent &&
      consent.version === AI_CONSENT_VERSION &&
      consent.provider === resolved.config.name,
  );
  if (!granted || state?.status !== "connected") {
    throw new AppError(
      "AI_CONSENT_REQUIRED",
      "Consent for external AI processing has not been granted.",
      403,
      { provider: resolved.config.name },
    );
  }

  const until = state?.config?.quotaExhaustedUntil;
  if (until && until.getTime() > deps.now().getTime()) {
    const remainingSeconds = Math.ceil(
      (until.getTime() - deps.now().getTime()) / 1000,
    );
    if (remainingSeconds > 1_800) {
      throw new AppError(
        "AI_QUOTA_EXCEEDED",
        "The provider free-tier allowance was reached. Try again later.",
        429,
        { retryAfterSeconds: remainingSeconds },
      );
    }
    throw new AppError(
      "AI_RATE_LIMITED",
      "The provider rate limit was reached. Try again shortly.",
      429,
      { retryAfterSeconds: remainingSeconds },
    );
  }
}

/**
 * D-47 GitHub-evidence gate: selected-repository metadata is loaded ONLY
 * when the user separately consented to share it with the AI provider.
 * GitHub `repo`-scope consent (access) never substitutes for this.
 * Returns stripped items (no URLs/stars/ids) or null — any failure or
 * absence degrades to profile-only generation, never an error.
 */
async function loadGithubContext(
  userId: string,
  resolved: ResolvedAiProvider,
  deps: ResolvedDeps,
): Promise<AiEvidencePack["githubContext"]> {
  try {
    const state = await deps.providerState.get(
      userId,
      providerKey(resolved.config.name),
    );
    const gh = state?.config?.githubEvidenceConsent;
    if (
      !gh ||
      gh.version !== GITHUB_EVIDENCE_CONSENT_VERSION ||
      gh.provider !== resolved.config.name
    ) {
      return null;
    }
    const evidence = await deps.githubEvidence(userId);
    if (!evidence.connected || evidence.items.length === 0) return null;
    return evidence.items.map((item) => ({
      repository: item.fullName,
      name: item.name,
      description: item.description,
      language: item.language,
      topics: item.topics,
      isPrivate: item.isPrivate,
    }));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Failure normalization: provider failure → safe AppError
// ---------------------------------------------------------------------------

function failureToAppError(failure: AiProviderFailure): AppError {
  const details =
    failure.retryAfterSeconds !== undefined
      ? { retryAfterSeconds: failure.retryAfterSeconds }
      : undefined;
  switch (failure.category) {
    case "not_configured":
      return new AppError("AI_NOT_CONFIGURED", failure.safeMessage, 409, details);
    case "model_unavailable":
      return new AppError(
        "AI_MODEL_UNAVAILABLE",
        failure.safeMessage,
        503,
        details,
      );
    case "rate_limit":
      return new AppError("AI_RATE_LIMITED", failure.safeMessage, 429, details);
    case "quota_exceeded":
      return new AppError(
        "AI_QUOTA_EXCEEDED",
        failure.safeMessage,
        429,
        details,
      );
    case "timeout":
      return new AppError("AI_TIMEOUT", failure.safeMessage, 504, details);
    case "unavailable":
    case "provider_error":
      return new AppError(
        "AI_PROVIDER_UNAVAILABLE",
        failure.safeMessage,
        503,
        details,
      );
    case "invalid_output":
      return new AppError("AI_INVALID_OUTPUT", failure.safeMessage, 502, details);
  }
}

/** Only a reliably-known, non-trivial backoff is persisted (> 30s). */
function backoffFrom(
  failure: AiProviderFailure,
  now: Date,
): Date | null | undefined {
  if (failure.retryAfterSeconds === undefined) return undefined;
  if (failure.retryAfterSeconds <= 30) return undefined;
  return new Date(now.getTime() + failure.retryAfterSeconds * 1_000);
}

// ---------------------------------------------------------------------------
// Usage logging (aiGenerations, D-25) — one row per provider attempt
// ---------------------------------------------------------------------------

type AttemptSubject = {
  subjectType: AiGenerationSubjectType;
  subjectId: ObjectId;
};

function usageInsert(input: {
  userId: string;
  purpose: AiGenerationPurpose;
  provider: string;
  model: string | null;
  outcome: AiGenerationOutcome;
  inputHash: string;
  subject: AttemptSubject;
  evidenceRefs: string[];
  usage: AiCallUsage | null;
  errorMessage: string | null;
  createdAt: Date;
}): AiGenerationInsert {
  return {
    userId: input.userId,
    purpose: input.purpose,
    provider: input.provider,
    model: input.model,
    outcome: input.outcome,
    inputHash: input.inputHash,
    subjectType: input.subject.subjectType,
    subjectId: input.subject.subjectId,
    evidenceRefs: input.evidenceRefs,
    usage: input.usage
      ? {
          promptTokens: input.usage.inputTokens,
          completionTokens: input.usage.outputTokens,
          latencyMs: input.usage.latencyMs,
        }
      : null,
    errorMessage: input.errorMessage,
    createdAt: input.createdAt,
  };
}

// ---------------------------------------------------------------------------
// Bounded provider invocation: retry policy + validation re-ask + logging
// ---------------------------------------------------------------------------

type InvokeArgs<T> = {
  deps: ResolvedDeps;
  userId: string;
  provider: AiProvider;
  providerName: string;
  providerKey: `ai:${string}`;
  params: AiCallParams;
  purpose: AiGenerationPurpose;
  subject: AttemptSubject;
  inputHash: string;
  evidenceRefs: string[];
  validate: (
    content: unknown,
  ) => { ok: true; data: T } | { ok: false; issues: string[] };
  /** Evidence refs for the succeeded row (analysis cites its sources). */
  successEvidenceRefs?: (data: T) => string[];
};

/**
 * Retry policy (INTEGRATIONS §5.5): at most ONE transport retry and only
 * for transient categories (network/5xx), plus ONE re-ask after a schema
 * validation failure. 429/quota/timeout/model/credential failures are never
 * retried. Maximum three provider HTTP calls in the worst case — there is
 * no path that can loop.
 */
async function invokeStructured<T>(
  args: InvokeArgs<T>,
): Promise<{ data: T; usage: AiCallUsage; model: string }> {
  const { deps, userId, provider, providerKey } = args;
  let params = args.params;
  let transportRetries = 0;
  let validationRetries = 0;

  const baseEvidence = args.evidenceRefs;

  for (let attempt = 0; attempt < 3; attempt++) {
    let result: AiCallResult;
    try {
      result = await provider.complete(params);
    } catch (error) {
      const failure = toProviderFailure(error);
      await deps.usage.insert(
        usageInsert({
          userId,
          purpose: args.purpose,
          provider: args.providerName,
          model: provider.model,
          outcome:
            failure.category === "rate_limit" || failure.category === "quota_exceeded"
              ? "quota_exhausted"
              : "provider_error",
          inputHash: args.inputHash,
          subject: args.subject,
          evidenceRefs: baseEvidence,
          usage: null,
          errorMessage: failure.safeMessage,
          createdAt: deps.now(),
        }),
      );
      await deps.providerState.recordOutcome(
        userId,
        providerKey,
        {
          outcome: failure.category,
          quotaExhaustedUntil: backoffFrom(failure, deps.now()),
        },
        deps.now(),
      );
      if (failure.retryable && transportRetries < 1) {
        transportRetries++;
        continue;
      }
      throw failureToAppError(failure);
    }

    const parsed = args.validate(result.content);
    if (!parsed.ok) {
      const failure = invalidOutputFailure("schema");
      await deps.usage.insert(
        usageInsert({
          userId,
          purpose: args.purpose,
          provider: args.providerName,
          model: result.model,
          outcome: "validation_failed",
          inputHash: args.inputHash,
          subject: args.subject,
          evidenceRefs: baseEvidence,
          usage: result.usage,
          errorMessage: failure.safeMessage,
          createdAt: deps.now(),
        }),
      );
      if (validationRetries < 1) {
        validationRetries++;
        params = {
          ...params,
          user:
            `${params.user}\n\n## RETRY INSTRUCTION\n` +
            `Your previous response failed schema validation (fields: ${parsed.issues.join(", ")}). ` +
            "Output ONLY a valid object matching the required JSON schema.",
        };
        continue;
      }
      // Nothing invalid was persisted — the failure is final.
      throw failureToAppError(failure);
    }

    await deps.usage.insert(
      usageInsert({
        userId,
        purpose: args.purpose,
        provider: args.providerName,
        model: result.model,
        outcome: "succeeded",
        inputHash: args.inputHash,
        subject: args.subject,
        evidenceRefs: args.successEvidenceRefs
          ? args.successEvidenceRefs(parsed.data)
          : baseEvidence,
        usage: result.usage,
        errorMessage: null,
        createdAt: deps.now(),
      }),
    );
    await deps.providerState.recordOutcome(
      userId,
      providerKey,
      { outcome: "succeeded", quotaExhaustedUntil: null, success: true },
      deps.now(),
    );
    return { data: parsed.data, usage: result.usage, model: result.model };
  }

  // Unreachable in practice; keeps the loop total for the type checker.
  throw failureToAppError(invalidOutputFailure("unparseable"));
}

// ---------------------------------------------------------------------------
// Evidence pack + hashing
// ---------------------------------------------------------------------------

function buildEvidencePack(input: {
  profile: ProfileDto;
  masterCvPresent: boolean;
  job: JobRow;
  analysisContext: AiEvidencePack["analysisContext"];
  recruiterContext: AiEvidencePack["recruiterContext"];
  instruction: string | null;
  sectionDraft: AiEvidencePack["sectionDraft"];
  githubContext?: AiEvidencePack["githubContext"];
}): AiEvidencePack {
  return {
    profile: toPromptProfile(input.profile),
    masterCvPresent: input.masterCvPresent,
    githubContext: input.githubContext ?? null,
    job: {
      title: input.job.title,
      company: input.job.company,
      description: input.job.description,
      location: input.job.location,
      employmentType: input.job.employmentType,
      workMode: input.job.workMode,
    },
    analysisContext: input.analysisContext,
    recruiterContext: input.recruiterContext,
    instruction: input.instruction,
    sectionDraft: input.sectionDraft,
  };
}

function hashEvidence(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function hashContent(content: unknown): string {
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

/**
 * Legacy-aware requirement label: new stored analyses carry
 * `{label, importance}` objects; pre-D-45 rows carry plain strings.
 */
function requirementLabel(item: unknown): string {
  if (typeof item === "string") return item;
  if (item !== null && typeof item === "object" && "label" in item) {
    return String((item as { label: unknown }).label);
  }
  return String(item ?? "");
}

function contextFromAnalysis(
  analysis: StoredAnalysis,
): AiEvidencePack["analysisContext"] {
  return {
    keyRequirements: analysis.overview.keyRequirements.map(requirementLabel),
    tailoringAngles: analysis.recommendations.tailoringAngles,
    avoidClaims: analysis.recommendations.avoidClaims,
    qualificationGaps: analysis.qualificationGaps,
  };
}

// ---------------------------------------------------------------------------
// DTO mapping
// ---------------------------------------------------------------------------

function toAnalysisDto(stored: StoredAnalysis): JobAnalysisDto {
  // Legacy rows (pre-D-45) stored plain strings / importance-less missing
  // skills — normalize to `unclassified`, never invent a classification.
  const rawRequirements: unknown[] = Array.isArray(stored.overview?.keyRequirements)
    ? (stored.overview.keyRequirements as unknown[])
    : [];
  const rawMissing: unknown[] = Array.isArray(stored.missingSkills)
    ? (stored.missingSkills as unknown[])
    : [];
  return {
    overview: {
      ...stored.overview,
      keyRequirements: rawRequirements.map((item) =>
        typeof item === "string"
          ? { label: item, importance: "unclassified" as const }
          : {
              label: requirementLabel(item),
              importance:
                (item as { importance?: string })?.importance === "required" ||
                (item as { importance?: string })?.importance === "preferred"
                  ? ((item as { importance: "required" | "preferred" }).importance as "required" | "preferred")
                  : ("unclassified" as const),
            },
      ),
    },
    skillMatch: stored.skillMatch,
    experienceRelevance: stored.experienceRelevance,
    projectEvidence: stored.projectEvidence,
    qualificationCoverage: stored.qualificationCoverage,
    matchedSkills: stored.matchedSkills,
    missingSkills: rawMissing.map((item) => {
      const record = (item ?? {}) as { skill?: string; note?: string; importance?: string };
      return {
        skill: String(record.skill ?? ""),
        note: String(record.note ?? ""),
        importance:
          record.importance === "required" || record.importance === "preferred"
            ? record.importance
            : ("unclassified" as const),
      };
    }),
    consistencyNotes: analysisConsistencyNotes({
      skillMatch: stored.skillMatch,
      experienceRelevance: stored.experienceRelevance,
      projectEvidence: stored.projectEvidence,
      qualificationCoverage: stored.qualificationCoverage,
      matchedSkillsCount: stored.matchedSkills?.length ?? 0,
      missingSkillsCount: rawMissing.length,
      qualificationGapsCount: stored.qualificationGaps?.length ?? 0,
    }),
    relevantProjects: stored.relevantProjects,
    cvImprovements: stored.cvImprovements,
    qualificationGaps: stored.qualificationGaps,
    recommendations: stored.recommendations,
    analysisId: stored.analysisId,
    overallMatch: stored.overallMatch,
    scoreMethod: MATCH_SCORE_METHOD,
    scoreLimitations: MATCH_SCORE_LIMITATIONS,
    inputHash: stored.inputHash,
    provider: stored.provider,
    model: stored.model,
    generatedAt: stored.generatedAt.toISOString(),
  };
}

function toProviderInfo(
  config: AiProviderConfig,
  model: string,
): AiProviderInfoDto {
  return {
    name: config.name,
    label: config.label,
    model,
    limits: {
      requestsPerMinute: config.limits.requestsPerMinute,
      requestsPerDay: config.limits.requestsPerDay,
      tokensPerMinute: config.limits.tokensPerMinute,
      tokensPerDay: config.limits.tokensPerDay,
    },
    limitsNote: config.limitsNote,
    verifiedOn: config.verifiedOn,
    docs: {
      rateLimits: config.docs.rateLimits,
      dataHandling: config.docs.dataHandling,
      terms: config.docs.terms,
    },
  };
}

function consentNotice(
  config: AiProviderConfig | null,
): AiConsentDto["notice"] {
  return {
    dataSent: [
      "Your structured profile: name, headline, location, summary, skills, experience, education, projects, certifications and achievements.",
      "The text of the job posting you are analyzing or tailoring for (capped at 15,000 characters).",
      "Your previous profile-alignment analysis for this job (when regenerating or generating drafts).",
      "Draft content you explicitly ask the AI to improve (single-section rewrites only).",
      "Metadata of GitHub repositories YOU select — only if you separately enable GitHub evidence sharing (never source code, URLs or tokens).",
      "For follow-up drafts only: capped subject/snippet lines (max 5) from this application's prior Gmail threads.",
    ],
    dataNotSent: [
      "Your email address, phone number, profile links and project links.",
      "GitHub repository metadata unless you separately enable GitHub evidence sharing. GitHub access consent (including private-repository consent) never implies this sharing consent.",
      "Gmail messages beyond those capped follow-up lines, GitHub data or any other connected-service content.",
      "Your Master CV file contents — only a yes/no 'uploaded' flag is shared.",
      "Passwords, API keys, session tokens or other credentials.",
    ],
    freeTierNote: config
      ? `${config.privacyNote} Free-tier requests are processed on ${config.label} infrastructure under the provider's terms — review the linked data-handling page before consenting.`
      : "AI processing happens on the configured provider's infrastructure under that provider's terms. No AI provider is currently configured on this server.",
    revokeHint:
      "Consent can be revoked at any time in Settings. Revoking stops all AI features immediately; every other feature keeps working.",
  };
}

// ---------------------------------------------------------------------------
// Job analysis (W2)
// ---------------------------------------------------------------------------

function purposeForAnalysis(): AiGenerationPurpose {
  return "job_analysis";
}

function analysisEvidenceRefs(data: JobAnalysisModelOutput): string[] {
  const refs = [
    ...data.matchedSkills.map((item) => item.evidenceRef),
    ...data.relevantProjects.map((item) => item.evidenceRef),
  ];
  return [...new Set(refs)].slice(0, 40);
}

const EVIDENCE_NEEDED_PREFIX = "Evidence needed:";

/** Safely labels every qualification gap as needing evidence (idempotent). */
function normalizeQualificationGaps(gaps: string[]): string[] {
  return gaps.map((gap) =>
    gap.toLowerCase().startsWith(EVIDENCE_NEEDED_PREFIX.toLowerCase())
      ? gap
      : `${EVIDENCE_NEEDED_PREFIX} ${gap}`,
  );
}

/**
 * D-45 evidence validation: schema first, then every evidenceRef resolved
 * against the actual pack.profile. Invalid refs become validation issues
 * (e.g. `matchedSkills.1.evidenceRef`) so the existing bounded re-ask flow
 * applies — never silently rewritten. Relevant projects must cite
 * `profile:projects.<index>…` specifically.
 */
function validateAnalysisOutput(
  content: unknown,
  packProfile: PromptProfile,
): { ok: true; data: JobAnalysisModelOutput } | { ok: false; issues: string[] } {
  const parsed = parseModelOutput(jobAnalysisModelSchema, content);
  if (!parsed.ok) return parsed;
  const issues: string[] = [];
  parsed.data.matchedSkills.forEach((item, i) => {
    if (resolvePromptEvidenceRef(item.evidenceRef, packProfile) === undefined) {
      issues.push(`matchedSkills.${i}.evidenceRef`);
    }
  });
  parsed.data.relevantProjects.forEach((item, i) => {
    const resolves =
      /^profile:projects\.\d+/.test(item.evidenceRef) &&
      resolvePromptEvidenceRef(item.evidenceRef, packProfile) !== undefined;
    if (!resolves) issues.push(`relevantProjects.${i}.evidenceRef`);
  });
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    data: {
      ...parsed.data,
      qualificationGaps: normalizeQualificationGaps(parsed.data.qualificationGaps),
    },
  };
}

export async function runJobAnalysis(
  userId: string,
  rawInput: unknown,
  overrides: AiServiceDeps = {},
): Promise<JobAnalysisRunDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const parsed = runJobAnalysisInputSchema.safeParse(rawInput);
  if (!parsed.success) throw zodValidationError(parsed.error, "job analysis request");
  const jobId = parseObjectId(parsed.data.jobId, "jobId");
  const regenerate = parsed.data.regenerate === true;

  const resolved = ensureConfigured(deps);
  await ensureReady(userId, resolved, deps);

  const job = await deps.jobs.findById(userId, jobId);
  if (!job) throw new AppError("NOT_FOUND", "Job not found.", 404);

  const profile = await deps.profile(userId);
  if (!profile) {
    throw new AppError(
      "CONFLICT",
      "Complete your profile before running AI analysis.",
      409,
      { requiresProfile: true },
    );
  }

  const masterCvPresent = await deps.masterCv(userId);
  const pack = buildEvidencePack({
    profile,
    masterCvPresent,
    job,
    analysisContext: null,
    recruiterContext: null,
    instruction: null,
    sectionDraft: null,
    githubContext: await loadGithubContext(userId, resolved, deps),
  });
  const inputHash = hashEvidence({ kind: "job_analysis", pack });

  // Dedupe (W2.10): identical evidence pack already analyzed → no spend.
  if (!regenerate && job.analysis && job.analysis.inputHash === inputHash) {
    return {
      jobId: jobId.toHexString(),
      analysis: toAnalysisDto(job.analysis),
      cached: true,
      usage: null,
    };
  }

  await checkLocalQuota(deps.usage, userId, resolved.config.limits, deps.now());

  const provider = deps.createProvider(
    resolved,
    resolved.config.timeoutMs.analysis,
  );
  const messages = buildAnalysisMessages(pack);
  const { data, usage, model } = await invokeStructured<JobAnalysisModelOutput>({
    deps,
    userId,
    provider,
    providerName: resolved.config.name,
    providerKey: providerKey(resolved.config.name),
    params: {
      system: messages.system,
      user: messages.user,
      jsonSchemaName: "job_analysis",
      jsonSchema: toJsonSchema(jobAnalysisModelSchema),
    },
    purpose: purposeForAnalysis(),
    subject: { subjectType: "job", subjectId: jobId },
    inputHash,
    evidenceRefs: ["profile", "job"],
    validate: (content) => validateAnalysisOutput(content, pack.profile),
    successEvidenceRefs: analysisEvidenceRefs,
  });

  const now = deps.now();
  const stored: StoredAnalysis = {
    ...data,
    analysisId: `ana_${randomBytes(8).toString("hex")}`,
    overallMatch: computeOverallMatch({
      skillMatch: data.skillMatch,
      experienceRelevance: data.experienceRelevance,
      projectEvidence: data.projectEvidence,
      qualificationCoverage: data.qualificationCoverage,
    }),
    inputHash,
    provider: resolved.config.name,
    model,
    generatedAt: now,
  };
  await deps.analysis.save(userId, jobId, stored);

  return {
    jobId: jobId.toHexString(),
    analysis: toAnalysisDto(stored),
    cached: false,
    usage: {
      promptTokens: usage.inputTokens,
      completionTokens: usage.outputTokens,
      latencyMs: usage.latencyMs,
    },
  };
}

export async function getJobAnalysisView(
  userId: string,
  jobIdInput: string,
  overrides: AiServiceDeps = {},
): Promise<JobAnalysisViewDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const jobId = parseObjectId(jobIdInput, "jobId");
  const job = await deps.jobs.findById(userId, jobId);
  if (!job) throw new AppError("NOT_FOUND", "Job not found.", 404);
  return {
    latest: job.analysis ? toAnalysisDto(job.analysis) : null,
    history: (job.analysisHistory ?? []).map(toAnalysisDto),
  };
}

export async function getJobAnalysisById(
  userId: string,
  analysisId: string,
  overrides: AiServiceDeps = {},
): Promise<JobAnalysisDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const found = await deps.analysis.findByAnalysisId(userId, analysisId);
  if (!found) throw new AppError("NOT_FOUND", "Analysis not found.", 404);
  return toAnalysisDto(found.analysis);
}

export async function regenerateJobAnalysis(
  userId: string,
  analysisId: string,
  overrides: AiServiceDeps = {},
): Promise<JobAnalysisRunDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const found = await deps.analysis.findByAnalysisId(userId, analysisId);
  if (!found) throw new AppError("NOT_FOUND", "Analysis not found.", 404);
  return runJobAnalysis(
    userId,
    { jobId: found.jobId.toHexString(), regenerate: true },
    overrides,
  );
}

// ---------------------------------------------------------------------------
// Artifact generation + editing (W4)
// ---------------------------------------------------------------------------

function purposeForKind(kind: AiArtifactKind): AiGenerationPurpose {
  return kind === "recruiter-message" || kind === "linkedin-message"
    ? "outreach_draft"
    : "artifact_generation";
}

async function resolveRecruiterContext(
  deps: ResolvedDeps,
  userId: string,
  application: ApplicationRow,
  kind: AiArtifactKind,
): Promise<AiEvidencePack["recruiterContext"]> {
  // Application-email may greet the recruiter by name when one is linked
  // (prompt rule); recruiter/LinkedIn messages are addressed to them.
  if (
    kind !== "recruiter-message" &&
    kind !== "linkedin-message" &&
    kind !== "application-email"
  )
    return null;
  if (!application.recruiterId) return null;
  const recruiter = await deps.recruiters.findById(
    userId,
    application.recruiterId,
  );
  if (!recruiter) return null;
  return {
    fullName: recruiter.fullName,
    designation: recruiter.designation ?? null,
    company: recruiter.company,
  };
}

function findSection(
  content: unknown,
  heading: string,
): { index: number; blocks: string[] } | null {
  const parsed = cvContentSchema.safeParse(content);
  if (!parsed.success) return null;
  const index = parsed.data.sections.findIndex(
    (section) => section.heading === heading,
  );
  if (index < 0) return null;
  return { index, blocks: parsed.data.sections[index].blocks };
}

export async function generateArtifact(
  userId: string,
  rawInput: unknown,
  overrides: AiServiceDeps = {},
): Promise<GenerateArtifactResultDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const parsed = generateArtifactInputSchema.safeParse(rawInput);
  if (!parsed.success) throw zodValidationError(parsed.error, "artifact request");
  const input = parsed.data;
  const jobId = parseObjectId(input.jobId, "jobId");
  const kind = input.kind;
  const type: AiArtifactType =
    kind === "section" ? "tailored_cv" : AI_KIND_TO_TYPE[kind];

  const resolved = ensureConfigured(deps);
  await ensureReady(userId, resolved, deps);

  const job = await deps.jobs.findById(userId, jobId);
  if (!job) throw new AppError("NOT_FOUND", "Job not found.", 404);

  const profile = await deps.profile(userId);
  if (!profile) {
    throw new AppError(
      "CONFLICT",
      "Complete your profile before generating content.",
      409,
      { requiresProfile: true },
    );
  }

  const application = await deps.applications.findActiveByJob(userId, jobId);
  if (!application) {
    throw new AppError(
      "CONFLICT",
      "Create an application for this job before generating documents.",
      409,
      { requiresApplication: true },
    );
  }

  // Section improvement requires an existing tailored-CV working draft.
  const sectionHeading = kind === "section" ? input.section ?? null : null;
  let existingCv: ArtifactDocument | null = null;
  let sectionTarget: { index: number; blocks: string[] } | null = null;
  if (kind === "section") {
    if (!sectionHeading) {
      throw new AppError("VALIDATION_ERROR", "section is required.", 400);
    }
    existingCv = await deps.artifacts.findByType(
      userId,
      application._id,
      "tailored_cv",
    );
    if (!existingCv?.working) {
      throw new AppError(
        "CONFLICT",
        "Generate a tailored CV draft before improving a section.",
        409,
        { requiresArtifact: "tailored_cv" },
      );
    }
    sectionTarget = findSection(existingCv.working.content, sectionHeading);
    if (!sectionTarget) {
      throw new AppError(
        "NOT_FOUND",
        "That section was not found in the CV draft.",
        404,
      );
    }
  }

  const masterCvPresent = await deps.masterCv(userId);
  const recruiterContext = await resolveRecruiterContext(
    deps,
    userId,
    application,
    kind,
  );
  const pack = buildEvidencePack({
    profile,
    masterCvPresent,
    job,
    analysisContext: job.analysis ? contextFromAnalysis(job.analysis) : null,
    recruiterContext,
    // D-47: Studio artifacts get the same separately-consented GitHub context.
    githubContext: await loadGithubContext(userId, resolved, deps),
    instruction: input.instruction ?? null,
    sectionDraft:
      kind === "section" && sectionHeading && sectionTarget
        ? {
            heading: sectionHeading,
            content: JSON.stringify({
              heading: sectionHeading,
              blocks: sectionTarget.blocks,
            }),
          }
        : null,
  });
  const inputHash = hashEvidence({
    kind,
    section: input.section ?? null,
    pack,
  });
  const purpose = purposeForKind(kind);

  // Dedupe (W2.10): identical evidence pack already produced a draft.
  const existing = await deps.artifacts.findByType(
    userId,
    application._id,
    type,
  );
  if (!input.regenerate && existing?.working) {
    const prior = await deps.usage.findLatestSucceeded(
      userId,
      purpose,
      application._id,
      inputHash,
    );
    if (prior) {
      return {
        artifact: toArtifactDto(existing),
        cached: true,
        usage: null,
      };
    }
  }

  await checkLocalQuota(deps.usage, userId, resolved.config.limits, deps.now());

  const provider = deps.createProvider(
    resolved,
    resolved.config.timeoutMs.generation,
  );
  const messages = buildArtifactMessages(pack, kind);
  const outputSchema: z.ZodType =
    kind === "section" ? cvSectionSchema : artifactContentSchemaFor(type);
  const { data, usage } = await invokeStructured<unknown>({
    deps,
    userId,
    provider,
    providerName: resolved.config.name,
    providerKey: providerKey(resolved.config.name),
    params: {
      system: messages.system,
      user: messages.user,
      jsonSchemaName:
        kind === "section" ? "cv_section" : `artifact_${type}`,
      jsonSchema: toJsonSchema(outputSchema),
    },
    purpose,
    subject: { subjectType: "application", subjectId: application._id },
    inputHash,
    evidenceRefs: ["profile", "job"],
    validate: (content) => parseModelOutput(outputSchema, content),
  });

  const now = deps.now();

  if (kind === "section") {
    const baseCv = existingCv;
    const baseWorking = baseCv?.working;
    if (!baseCv || !baseWorking || !sectionTarget) {
      throw new AppError(
        "CONFLICT",
        "The CV draft changed while generating. Reload and try again.",
        409,
      );
    }
    const parsedCv = cvContentSchema.safeParse(baseWorking.content);
    if (!parsedCv.success) {
      throw new AppError(
        "CONFLICT",
        "The CV draft could not be read. Regenerate the tailored CV.",
        409,
      );
    }
    const targetIndex = sectionTarget.index;
    const section = data as { heading: string; blocks: string[] };
    const next: CvContent = {
      ...parsedCv.data,
      sections: parsedCv.data.sections.map((item, index) =>
        // The requested heading is authoritative — a model-returned rename
        // must never silently restructure the user's CV.
        index === targetIndex
          ? { heading: sectionHeading ?? item.heading, blocks: section.blocks }
          : item,
      ),
    };
    const working: ArtifactWorking = {
      content: next,
      contentHash: hashContent(next),
      savedAt: now,
      basedOnVersion: baseWorking.basedOnVersion,
    };
    const updated = await deps.artifacts.replaceWorking(
      userId,
      baseCv._id,
      working,
      baseCv.updatedAt,
    );
    if (!updated) {
      throw new AppError(
        "CONFLICT",
        "The draft changed while generating. Reload and try again.",
        409,
      );
    }
    return {
      artifact: toArtifactDto(updated),
      cached: false,
      usage: {
        promptTokens: usage.inputTokens,
        completionTokens: usage.outputTokens,
        latencyMs: usage.latencyMs,
      },
    };
  }

  const working: ArtifactWorking = {
    content: data,
    contentHash: hashContent(data),
    savedAt: now,
    basedOnVersion:
      existing && existing.currentVersion > 0 ? existing.currentVersion : null,
  };
  const saved = await deps.artifacts.upsertWorking(
    userId,
    application._id,
    type,
    working,
    now,
  );
  return {
    artifact: toArtifactDto(saved),
    cached: false,
    usage: {
      promptTokens: usage.inputTokens,
      completionTokens: usage.outputTokens,
      latencyMs: usage.latencyMs,
    },
  };
}

export type FollowUpDraftGenerationInput = {
  jobId: string;
  sequence: 1 | 2;
  instruction?: string | null;
  /** Capped prior-thread lines (untrusted data) — built by the follow-up service. */
  previousCommunications?: AiEvidencePack["previousCommunications"];
};

/**
 * Step 24 follow-up draft generation. Deliberately separate from the public
 * Studio `generateArtifact` kinds: the follow-up service owns eligibility,
 * sequence/dedupe, approval, and sending; this function only produces the
 * editable draft through the same consent/quota/validation pipeline.
 */
export async function generateFollowUpDraft(
  userId: string,
  input: FollowUpDraftGenerationInput,
  overrides: AiServiceDeps = {},
): Promise<GenerateArtifactResultDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const jobId = parseObjectId(input.jobId, "jobId");
  const sequence = input.sequence;

  const resolved = ensureConfigured(deps);
  await ensureReady(userId, resolved, deps);

  const job = await deps.jobs.findById(userId, jobId);
  if (!job) throw new AppError("NOT_FOUND", "Job not found.", 404);

  const profile = await deps.profile(userId);
  if (!profile) {
    throw new AppError(
      "CONFLICT",
      "Complete your profile before generating content.",
      409,
      { requiresProfile: true },
    );
  }

  const application = await deps.applications.findActiveByJob(userId, jobId);
  if (!application) {
    throw new AppError(
      "CONFLICT",
      "Create an application for this job before generating documents.",
      409,
      { requiresApplication: true },
    );
  }

  const masterCvPresent = await deps.masterCv(userId);
  let recruiterContext: AiEvidencePack["recruiterContext"] = null;
  if (application.recruiterId) {
    const recruiter = await deps.recruiters.findById(
      userId,
      application.recruiterId,
    );
    if (recruiter) {
      recruiterContext = {
        fullName: recruiter.fullName,
        designation: recruiter.designation ?? null,
        company: recruiter.company,
      };
    }
  }

  const sequenceInstruction = `This is follow-up #${sequence} (maximum 2). Write a brief, courteous nudge; do not repeat the original application.`;
  const pack: AiEvidencePack = {
    ...buildEvidencePack({
      profile,
      masterCvPresent,
      job,
      analysisContext: job.analysis ? contextFromAnalysis(job.analysis) : null,
      recruiterContext,
      instruction: input.instruction
        ? `${sequenceInstruction} ${input.instruction}`
        : sequenceInstruction,
      sectionDraft: null,
    }),
    previousCommunications: (input.previousCommunications ?? [])
      .slice(0, 5)
      .map((item) => ({
        direction: item.direction,
        subject: item.subject.slice(0, 200),
        snippet: item.snippet.slice(0, 500),
        internalDate: item.internalDate,
      })),
  };
  const inputHash = hashEvidence({
    kind: "followup-email",
    sequence,
    pack,
  });
  const purpose: AiGenerationPurpose = "followup_draft";
  const type = "followup_email" as const;

  const existing = await deps.artifacts.findByType(userId, application._id, type);
  if (existing?.working) {
    const prior = await deps.usage.findLatestSucceeded(
      userId,
      purpose,
      application._id,
      inputHash,
    );
    if (prior) {
      return { artifact: toArtifactDto(existing), cached: true, usage: null };
    }
  }

  await checkLocalQuota(deps.usage, userId, resolved.config.limits, deps.now());

  const provider = deps.createProvider(
    resolved,
    resolved.config.timeoutMs.generation,
  );
  const messages = buildFollowUpMessages(pack);
  const { data, usage } = await invokeStructured<unknown>({
    deps,
    userId,
    provider,
    providerName: resolved.config.name,
    providerKey: providerKey(resolved.config.name),
    params: {
      system: messages.system,
      user: messages.user,
      jsonSchemaName: "artifact_followup_email",
      jsonSchema: toJsonSchema(followupEmailContentSchema),
    },
    purpose,
    subject: { subjectType: "application", subjectId: application._id },
    inputHash,
    evidenceRefs: ["profile", "job", "communications"],
    validate: (content) => parseModelOutput(followupEmailContentSchema, content),
  });

  const now = deps.now();
  const working: ArtifactWorking = {
    content: data,
    contentHash: hashContent(data),
    savedAt: now,
    basedOnVersion:
      existing && existing.currentVersion > 0 ? existing.currentVersion : null,
  };
  const saved = await deps.artifacts.upsertWorking(
    userId,
    application._id,
    type,
    working,
    now,
  );
  return {
    artifact: toArtifactDto(saved),
    cached: false,
    usage: {
      promptTokens: usage.inputTokens,
      completionTokens: usage.outputTokens,
      latencyMs: usage.latencyMs,
    },
  };
}

// ---------------------------------------------------------------------------
// Artifact reads / edits / version save
// ---------------------------------------------------------------------------

export async function listArtifactsForJob(
  userId: string,
  jobIdInput: string,
  overrides: AiServiceDeps = {},
): Promise<AiArtifactListForJobDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const jobId = parseObjectId(jobIdInput, "jobId");
  const application = await deps.applications.findActiveByJob(userId, jobId);
  if (!application) return { applicationId: null, items: [] };
  const documents = await deps.artifacts.listByApplication(
    userId,
    application._id,
  );
  return {
    applicationId: application._id.toHexString(),
    items: documents.map(toArtifactDto),
  };
}

async function loadArtifact(
  userId: string,
  artifactIdInput: string,
  deps: ResolvedDeps,
): Promise<ArtifactDocument> {
  const artifactId = parseObjectId(artifactIdInput, "artifactId");
  const document = await deps.artifacts.findById(userId, artifactId);
  // Identical 404 for missing and foreign (ownership convention).
  if (!document) throw new AppError("NOT_FOUND", "Artifact not found.", 404);
  return document;
}

export async function getArtifact(
  userId: string,
  artifactIdInput: string,
  overrides: AiServiceDeps = {},
): Promise<AiArtifactDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const document = await loadArtifact(userId, artifactIdInput, deps);
  return toArtifactDto(document);
}

const MAX_ARTIFACT_CONTENT_CHARS = 200_000; // §3.6 Zod cap (proposal ≤ 200 KB)

export async function updateArtifactWorking(
  userId: string,
  artifactIdInput: string,
  rawContent: unknown,
  overrides: AiServiceDeps = {},
): Promise<AiArtifactDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const parsed = updateArtifactWorkingInputSchema.safeParse({
    content: rawContent,
  });
  if (!parsed.success) throw zodValidationError(parsed.error, "artifact content");
  const document = await loadArtifact(userId, artifactIdInput, deps);

  const schema = artifactContentSchemaFor(document.type);
  const checked = schema.safeParse(parsed.data.content);
  if (!checked.success) {
    throw zodValidationError(checked.error, "artifact content");
  }
  const serialized = JSON.stringify(checked.data);
  if (serialized.length > MAX_ARTIFACT_CONTENT_CHARS) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Artifact content exceeds the 200 KB limit.",
      400,
    );
  }

  const now = deps.now();
  const working: ArtifactWorking = {
    content: checked.data,
    contentHash: hashContent(checked.data),
    savedAt: now,
    basedOnVersion:
      document.working?.basedOnVersion ??
      (document.currentVersion > 0 ? document.currentVersion : null),
  };
  const updated = await deps.artifacts.replaceWorking(
    userId,
    document._id,
    working,
    document.updatedAt,
  );
  if (!updated) {
    throw new AppError(
      "CONFLICT",
      "The draft changed in another tab. Reload and try again.",
      409,
    );
  }
  return toArtifactDto(updated);
}

export async function saveArtifactVersion(
  userId: string,
  artifactIdInput: string,
  rawInput: unknown,
  overrides: AiServiceDeps = {},
): Promise<AiArtifactDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const parsed = saveArtifactVersionInputSchema.safeParse(rawInput ?? {});
  if (!parsed.success) throw zodValidationError(parsed.error, "version save");
  const document = await loadArtifact(userId, artifactIdInput, deps);

  if (!document.working) {
    throw new AppError(
      "CONFLICT",
      "There is no draft to save yet.",
      409,
      { requiresDraft: true },
    );
  }
  const schema = artifactContentSchemaFor(document.type);
  const checked = schema.safeParse(document.working.content);
  if (!checked.success) {
    throw new AppError(
      "CONFLICT",
      "The draft is invalid and cannot be saved. Regenerate it.",
      409,
    );
  }

  // D-45 follow-through: client-claimed evidence refs must resolve against
  // the user's ACTUAL profile pack — fabricated citations are rejected and
  // nothing is appended.
  const claimedRefs = parsed.data.evidenceRefs ?? [];
  if (claimedRefs.length > 0) {
    const profile = await deps.profile(userId);
    const packProfile = profile ? toPromptProfile(profile) : null;
    const invalid = claimedRefs.filter(
      (ref) => !packProfile || resolvePromptEvidenceRef(ref, packProfile) === undefined,
    );
    if (invalid.length > 0) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Some evidence references do not exist in your profile and were not saved.",
        400,
        { invalidEvidenceRefs: invalid },
      );
    }
  }

  const now = deps.now();
  const version = document.currentVersion + 1;
  const updated = await deps.artifacts.appendVersion(
    userId,
    document._id,
    {
      version,
      kind: "draft",
      content: document.working.content,
      contentHash: document.working.contentHash,
      evidenceRefs: parsed.data.evidenceRefs ?? [],
      savedAt: now,
      approvedAt: null,
      submittedAt: null,
      label: parsed.data.label ?? null,
    },
    document.currentVersion,
    now,
  );
  if (!updated) {
    throw new AppError(
      "CONFLICT",
      "The draft was saved from another tab. Reload and try again.",
      409,
    );
  }
  return toArtifactDto(updated);
}

/** Renders validated structured content as plain text (no markup, ever). */
export function renderArtifactAsText(document: ArtifactDocument): string {
  const source =
    document.working?.content ??
    document.versions[document.versions.length - 1]?.content;
  if (source === undefined) {
    throw new AppError("CONFLICT", "There is no generated content to download yet.", 409);
  }
  const schema = artifactContentSchemaFor(document.type);
  const checked = schema.safeParse(source);
  if (!checked.success) {
    throw new AppError("CONFLICT", "The draft is invalid and cannot be downloaded.", 409);
  }
  const content = checked.data as Record<string, unknown>;
  switch (document.type) {
    case "tailored_cv": {
      const cv = content as unknown as CvContent;
      const parts: string[] = [cv.title, ""];
      if (cv.summary) parts.push(cv.summary, "");
      for (const section of cv.sections) {
        parts.push(section.heading.toUpperCase(), ...section.blocks.map((b) => `- ${b}`), "");
      }
      return parts.join("\n").trimEnd() + "\n";
    }
    case "cover_letter":
      return ((content as unknown as { paragraphs: string[] }).paragraphs.join("\n\n")) + "\n";
    case "application_email":
    case "followup_email": {
      const email = content as unknown as { subject: string; body: string };
      return `Subject: ${email.subject}\n\n${email.body}\n`;
    }
    case "recruiter_intro":
      return ((content as unknown as { body: string }).body) + "\n";
    case "linkedin_message":
      return ((content as unknown as { body: string }).body) + "\n";
  }
}

export async function exportArtifactText(
  userId: string,
  artifactIdInput: string,
  overrides: AiServiceDeps = {},
): Promise<{ filename: string; text: string }> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const document = await loadArtifact(userId, artifactIdInput, deps);
  return {
    filename: `${document.type}-${document._id.toHexString().slice(0, 8)}.txt`,
    text: renderArtifactAsText(document),
  };
}

// ---------------------------------------------------------------------------
// Usage + consent endpoints
// ---------------------------------------------------------------------------

type UsageRow = Awaited<ReturnType<UsageRepository["listSince"]>>[number];

function aggregateWindow(
  rows: UsageRow[],
  since: Date,
): AiUsageWindowDto {
  const inWindow = rows.filter((row) => row.createdAt.getTime() >= since.getTime());
  let promptTokens = 0;
  let completionTokens = 0;
  let succeeded = 0;
  let validationFailed = 0;
  let quotaExhausted = 0;
  let providerError = 0;
  for (const row of inWindow) {
    promptTokens += row.usage?.promptTokens ?? 0;
    completionTokens += row.usage?.completionTokens ?? 0;
    if (row.outcome === "succeeded") succeeded++;
    else if (row.outcome === "validation_failed") validationFailed++;
    else if (row.outcome === "quota_exhausted") quotaExhausted++;
    else providerError++;
  }
  return {
    calls: inWindow.length,
    succeeded,
    validationFailed,
    quotaExhausted,
    providerError,
    promptTokens,
    completionTokens,
  };
}

export async function getAiUsage(
  userId: string,
  overrides: AiServiceDeps = {},
): Promise<AiUsageDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const now = deps.now();
  const DAY_MS = 86_400_000;
  const rows = await deps.usage.listSince(
    userId,
    new Date(now.getTime() - 30 * DAY_MS),
  );
  const resolved = resolveAiProviderConfig(deps.env);
  const dayStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  return {
    provider: resolved
      ? toProviderInfo(resolved.config, resolved.model)
      : null,
    windows: {
      today: aggregateWindow(rows, dayStart),
      last7Days: aggregateWindow(rows, new Date(now.getTime() - 7 * DAY_MS)),
      last30Days: aggregateWindow(rows, new Date(now.getTime() - 30 * DAY_MS)),
    },
    recent: rows.slice(0, 20).map((row) => ({
      id: row._id.toHexString(),
      purpose: row.purpose,
      outcome: row.outcome,
      provider: row.provider,
      model: row.model,
      createdAt: row.createdAt.toISOString(),
      latencyMs: row.usage?.latencyMs ?? null,
      promptTokens: row.usage?.promptTokens ?? null,
      completionTokens: row.usage?.completionTokens ?? null,
      errorMessage: row.errorMessage,
    })),
  };
}

function consentDto(
  resolved: ResolvedAiProvider | null,
  state: Awaited<ReturnType<ProviderStateRepository["get"]>>,
): AiConsentDto {
  const consent = state?.config?.consent;
  const granted = Boolean(
    resolved &&
      consent &&
      consent.version === AI_CONSENT_VERSION &&
      consent.provider === resolved.config.name &&
      state?.status === "connected",
  );
  return {
    configured: resolved !== null,
    provider: resolved ? toProviderInfo(resolved.config, resolved.model) : null,
    consent: {
      granted,
      grantedAt:
        consent && consent.grantedAt instanceof Date
          ? consent.grantedAt.toISOString()
          : null,
      version: consent?.version ?? null,
      provider: consent?.provider ?? null,
    },
    githubEvidenceConsent: (() => {
      const gh = state?.config?.githubEvidenceConsent;
      const ghGranted = Boolean(
        resolved &&
          gh &&
          gh.version === GITHUB_EVIDENCE_CONSENT_VERSION &&
          gh.provider === resolved.config.name,
      );
      return {
        granted: ghGranted,
        grantedAt:
          ghGranted && gh!.grantedAt instanceof Date
            ? gh!.grantedAt.toISOString()
            : null,
        version: ghGranted ? gh!.version : null,
      };
    })(),
    notice: consentNotice(resolved?.config ?? null),
  };
}

export async function getAiConsent(
  userId: string,
  overrides: AiServiceDeps = {},
): Promise<AiConsentDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const resolved = resolveAiProviderConfig(deps.env);
  if (!resolved) return consentDto(null, null);
  const state = await deps.providerState.get(
    userId,
    providerKey(resolved.config.name),
  );
  return consentDto(resolved, state);
}

export async function grantAiConsent(
  userId: string,
  rawInput: unknown,
  overrides: AiServiceDeps = {},
): Promise<AiConsentDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const parsed = aiConsentGrantInputSchema.safeParse(rawInput);
  if (!parsed.success) throw zodValidationError(parsed.error, "consent");
  const resolved = ensureConfigured(deps);
  if (parsed.data.provider !== resolved.config.name) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Unknown AI provider.",
      400,
      { field: "provider" },
    );
  }
  const now = deps.now();
  await deps.providerState.grantConsent(
    userId,
    providerKey(resolved.config.name),
    {
      grantedAt: now,
      version: AI_CONSENT_VERSION,
      provider: resolved.config.name,
    },
    now,
  );
  return getAiConsent(userId, overrides);
}

export async function revokeAiConsent(
  userId: string,
  overrides: AiServiceDeps = {},
): Promise<AiConsentDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const resolved = resolveAiProviderConfig(deps.env);
  if (resolved) {
    await deps.providerState.revokeConsent(
      userId,
      providerKey(resolved.config.name),
      deps.now(),
    );
  }
  return getAiConsent(userId, overrides);
}

/**
 * D-47: set/clear the SEPARATE consent for sharing selected GitHub
 * repository metadata with the AI provider. Independent of both the main
 * AI consent and GitHub OAuth scopes.
 */
export async function setGithubEvidenceConsent(
  userId: string,
  rawInput: unknown,
  overrides: AiServiceDeps = {},
): Promise<AiConsentDto> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const deps = resolveDeps(overrides);
  const parsed = githubEvidenceConsentInputSchema.safeParse(rawInput);
  if (!parsed.success) throw zodValidationError(parsed.error, "github evidence consent");
  const resolved = ensureConfigured(deps);
  const now = deps.now();
  await deps.providerState.setGithubEvidenceConsent(
    userId,
    providerKey(resolved.config.name),
    parsed.data.granted
      ? {
          grantedAt: now,
          version: GITHUB_EVIDENCE_CONSENT_VERSION,
          provider: resolved.config.name,
        }
      : null,
    now,
  );
  return getAiConsent(userId, overrides);
}
