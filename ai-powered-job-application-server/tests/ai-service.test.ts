import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { AppError } from "../src/errors";
import {
  exportArtifactText,
  generateArtifact,
  getAiConsent,
  getAiUsage,
  getArtifact,
  getJobAnalysisById,
  getJobAnalysisView,
  grantAiConsent,
  listArtifactsForJob,
  regenerateJobAnalysis,
  revokeAiConsent,
  runJobAnalysis,
  setGithubEvidenceConsent,
  saveArtifactVersion,
  updateArtifactWorking,
} from "../src/modules/ai/ai.service";
import {
  providerFailureFromHttp,
  providerFailureFromTimeout,
} from "../src/modules/ai/provider-errors";
import {
  makeHarness,
  makeJobFixture,
  TEST_NOW,
  TEST_USER,
  validCoverLetterContent,
  validCvContent,
  validAnalysisOutput,
  type Harness,
} from "./ai-fakes";
import type { AiGenerationOutcome } from "../src/contracts/ai";
import { ANALYSIS_HISTORY_CAP } from "../src/modules/ai/analysis.repository";
import type { StoredAnalysis } from "../src/modules/ai/analysis.repository";

async function expectAppError(
  run: () => Promise<unknown>,
  code: string,
  status?: number,
): Promise<AppError> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof AppError, `expected AppError, got ${String(error)}`);
    assert.equal(error.code, code);
    if (status !== undefined) assert.equal(error.status, status);
    return error;
  }
  throw new assert.AssertionError({ message: `expected ${code} to be thrown` });
}

function seedUsageRow(
  harness: Harness,
  createdAt: Date,
  outcome: AiGenerationOutcome = "succeeded",
): void {
  harness.usage.rows.push({
    _id: new ObjectId(),
    userId: TEST_USER,
    purpose: "job_analysis",
    provider: "groq",
    model: "openai/gpt-oss-120b",
    outcome,
    inputHash: "seeded_hash",
    subjectType: "job",
    subjectId: new ObjectId(),
    evidenceRefs: [],
    usage: { promptTokens: 10, completionTokens: 5, latencyMs: 12 },
    errorMessage: null,
    createdAt,
  });
}

function storedFixture(overrides: Partial<StoredAnalysis> = {}): StoredAnalysis {
  return {
    ...(validAnalysisOutput as unknown as StoredAnalysis),
    analysisId: "ana_old000000000001",
    overallMatch: 70,
    inputHash: "hash_of_older_pack",
    provider: "groq",
    model: "openai/gpt-oss-120b",
    generatedAt: new Date("2026-12-10T00:00:00.000Z"),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Job analysis
// ---------------------------------------------------------------------------

test("runJobAnalysis: happy path persists analysis, computes score, logs usage", async () => {
  const harness = await makeHarness({
    script: [{ kind: "ok", content: validAnalysisOutput }],
  });

  const result = await runJobAnalysis(
    TEST_USER,
    { jobId: harness.jobId.toHexString() },
    harness.deps,
  );

  assert.equal(result.cached, false);
  // 0.40·0.8 + 0.25·0.7 + 0.20·0.6 + 0.15·0.9 = 0.75 → 75 (D-33 weights)
  assert.equal(result.analysis.overallMatch, 75);
  assert.ok(result.analysis.analysisId.startsWith("ana_"));
  assert.equal(result.analysis.provider, "groq");
  assert.equal(result.analysis.scoreMethod, "weighted_v1");
  assert.ok(result.analysis.scoreLimitations.length > 0);
  assert.equal(result.usage?.promptTokens, 100);
  assert.equal(result.usage?.completionTokens, 50);

  // Persisted on the job row with no history yet.
  const row = harness.jobs.rows.get(harness.jobId.toHexString());
  assert.equal(row?.analysis?.analysisId, result.analysis.analysisId);
  assert.deepEqual(row?.analysisHistory, []);

  // Exactly one succeeded metadata row; no prompt content anywhere.
  assert.equal(harness.usage.rows.length, 1);
  assert.equal(harness.usage.rows[0].outcome, "succeeded");
  assert.equal(harness.usage.rows[0].purpose, "job_analysis");
  assert.equal(harness.usage.rows[0].subjectType, "job");
  assert.ok(!JSON.stringify(harness.usage.rows).includes("design systems and B2B"));

  // Provider request used structured output with a strict JSON schema.
  assert.equal(harness.provider.calls.length, 1);
  const params = harness.provider.calls[0];
  assert.equal(params.jsonSchemaName, "job_analysis");
  assert.equal(params.jsonSchema.type, "object");
  assert.ok("overview" in (params.jsonSchema.properties as object));
  assert.ok(!("$schema" in params.jsonSchema));
  // Injection defense markers: posting wrapped as untrusted data.
  assert.ok(params.system.includes("untrusted"));
  assert.ok(params.user.includes("<job_posting>"));

  // Provider state recorded success and cleared any backoff.
  const state = await harness.state.get(TEST_USER, "ai:groq");
  assert.equal(state?.lastOutcome, "succeeded");
  assert.equal(state?.config?.quotaExhaustedUntil ?? null, null);
});

test("runJobAnalysis: identical evidence pack is served from cache (no spend)", async () => {
  const harness = await makeHarness({
    script: [{ kind: "ok", content: validAnalysisOutput }],
  });

  const first = await runJobAnalysis(
    TEST_USER,
    { jobId: harness.jobId.toHexString() },
    harness.deps,
  );
  const second = await runJobAnalysis(
    TEST_USER,
    { jobId: harness.jobId.toHexString() },
    harness.deps,
  );

  assert.equal(first.cached, false);
  assert.equal(second.cached, true);
  assert.equal(second.analysis.analysisId, first.analysis.analysisId);
  assert.equal(harness.provider.calls.length, 1);
  assert.equal(harness.usage.rows.length, 1);
});

test("runJobAnalysis: regenerate forces a fresh call and moves the old result to history", async () => {
  const harness = await makeHarness({
    script: [
      { kind: "ok", content: validAnalysisOutput },
      { kind: "ok", content: validAnalysisOutput },
    ],
  });

  const first = await runJobAnalysis(
    TEST_USER,
    { jobId: harness.jobId.toHexString() },
    harness.deps,
  );
  const second = await runJobAnalysis(
    TEST_USER,
    { jobId: harness.jobId.toHexString(), regenerate: true },
    harness.deps,
  );

  assert.equal(second.cached, false);
  assert.notEqual(second.analysis.analysisId, first.analysis.analysisId);
  assert.equal(harness.provider.calls.length, 2);
  const row = harness.jobs.rows.get(harness.jobId.toHexString());
  assert.equal(row?.analysisHistory?.length, 1);
  assert.equal(row?.analysisHistory?.[0].analysisId, first.analysis.analysisId);
  assert.equal(harness.usage.rows.length, 2);
});

test("regenerateJobAnalysis: looks up by analysisId and caps history at 10", async () => {
  const job = makeJobFixture();
  // Seed a full history (10 prior results) on the job row.
  const seededHistory = Array.from({ length: ANALYSIS_HISTORY_CAP }, (_, i) =>
    storedFixture({ analysisId: `ana_seed${String(i).padStart(8, "0")}` }),
  );
  job.analysis = storedFixture({ analysisId: "ana_current00000001" });
  job.analysisHistory = seededHistory;

  const harness = await makeHarness({
    job,
    script: [{ kind: "ok", content: validAnalysisOutput }],
  });

  const result = await regenerateJobAnalysis(
    TEST_USER,
    "ana_current00000001",
    harness.deps,
  );

  assert.equal(result.cached, false);
  const row = harness.jobs.rows.get(job._id.toHexString());
  // Cap holds: previous latest prepended, oldest dropped.
  assert.equal(row?.analysisHistory?.length, ANALYSIS_HISTORY_CAP);
  assert.equal(row?.analysisHistory?.[0].analysisId, "ana_current00000001");
  assert.equal(
    row?.analysisHistory?.[ANALYSIS_HISTORY_CAP - 1].analysisId,
    seededHistory[ANALYSIS_HISTORY_CAP - 2].analysisId,
  );
});

test("runJobAnalysis: invalid model output is never persisted (one re-ask, then 502)", async () => {
  const invalid = { overview: { summary: 123 } };
  const harness = await makeHarness({
    script: [
      { kind: "ok", content: invalid },
      { kind: "ok", content: invalid },
    ],
  });

  const error = await expectAppError(
    () =>
      runJobAnalysis(
        TEST_USER,
        { jobId: harness.jobId.toHexString() },
        harness.deps,
      ),
    "AI_INVALID_OUTPUT",
    502,
  );
  assert.equal(error.status, 502);

  // Exactly two attempts (one re-ask with the validation feedback).
  assert.equal(harness.provider.calls.length, 2);
  assert.ok(harness.provider.calls[1].user.includes("RETRY INSTRUCTION"));
  // Both attempts logged as validation_failed; nothing stored as success.
  assert.equal(harness.usage.rows.length, 2);
  assert.ok(harness.usage.rows.every((row) => row.outcome === "validation_failed"));
  const row = harness.jobs.rows.get(harness.jobId.toHexString());
  assert.equal(row?.analysis, undefined);
  assert.equal(harness.analysis.saved.length, 0);
});

test("D-45: fabricated/malformed evidence refs trigger one re-ask, then succeed when fixed", async () => {
  const badRefs = {
    ...validAnalysisOutput,
    matchedSkills: [
      { skill: "Figma", evidenceRef: "skills-are-great" },
      { skill: "Rust", evidenceRef: "profile:skills.99.items.0" },
    ],
    relevantProjects: [{ name: "Ghost", evidenceRef: "profile:skills.0" }],
  };
  const harness = await makeHarness({
    script: [
      { kind: "ok", content: badRefs },
      { kind: "ok", content: validAnalysisOutput },
    ],
  });
  const result = await runJobAnalysis(TEST_USER, { jobId: harness.jobId.toHexString() }, harness.deps);
  assert.equal(result.cached, false);
  assert.equal(harness.provider.calls.length, 2);
  assert.ok(harness.provider.calls[1].user.includes("matchedSkills.0.evidenceRef"));
  assert.ok(harness.provider.calls[1].user.includes("relevantProjects.0.evidenceRef"));
  assert.equal(harness.usage.rows[0].outcome, "validation_failed");
  assert.equal(harness.usage.rows[1].outcome, "succeeded");
});

test("D-45: persistently invalid evidence refs → 502 and nothing persisted", async () => {
  const badRefs = {
    ...validAnalysisOutput,
    matchedSkills: [{ skill: "Figma", evidenceRef: "profile:experience.42.bullets.0" }],
  };
  const harness = await makeHarness({
    script: [
      { kind: "ok", content: badRefs },
      { kind: "ok", content: badRefs },
    ],
  });
  await expectAppError(
    () => runJobAnalysis(TEST_USER, { jobId: harness.jobId.toHexString() }, harness.deps),
    "AI_INVALID_OUTPUT",
    502,
  );
  assert.equal(harness.provider.calls.length, 2);
  assert.equal(harness.analysis.saved.length, 0);
  const row = harness.jobs.rows.get(harness.jobId.toHexString());
  assert.equal(row?.analysis, undefined);
});

test("D-45: qualification gaps are normalized to the Evidence needed: convention", async () => {
  const unprefixed = {
    ...validAnalysisOutput,
    qualificationGaps: ["HCI degree", "evidence needed: portfolio metrics"],
  };
  const harness = await makeHarness({ script: [{ kind: "ok", content: unprefixed }] });
  const result = await runJobAnalysis(TEST_USER, { jobId: harness.jobId.toHexString() }, harness.deps);
  assert.equal(result.analysis.qualificationGaps[0], "Evidence needed: HCI degree");
  // Case-insensitive idempotence: already-prefixed entries are left alone.
  assert.equal(result.analysis.qualificationGaps[1], "evidence needed: portfolio metrics");
  const row = harness.jobs.rows.get(harness.jobId.toHexString());
  assert.equal(row?.analysis?.qualificationGaps[0], "Evidence needed: HCI degree");
});

test("D-45: suspicious sub-score combinations surface consistency notes without changing scores", async () => {
  const suspicious = {
    ...validAnalysisOutput,
    skillMatch: 0.95,
    qualificationCoverage: 0.9,
    missingSkills: Array.from({ length: 6 }, (_, i) => ({
      skill: `Skill${i}`, note: "not found in verified data", importance: "preferred" as const,
    })),
    qualificationGaps: ["Evidence needed: a", "Evidence needed: b", "Evidence needed: c"],
  };
  const harness = await makeHarness({ script: [{ kind: "ok", content: suspicious }] });
  const result = await runJobAnalysis(TEST_USER, { jobId: harness.jobId.toHexString() }, harness.deps);
  // Scores untouched: overall still the deterministic weighted value.
  assert.equal(result.analysis.skillMatch, 0.95);
  assert.equal(result.analysis.overallMatch, 81); // 0.40·0.95+0.25·0.7+0.20·0.6+0.15·0.9 = 0.81
  assert.ok(result.analysis.consistencyNotes.some((n) => n.includes("missing skills")));
  assert.ok(result.analysis.consistencyNotes.some((n) => n.includes("qualification gaps")));
  assert.equal(result.analysis.missingSkills[0].importance, "preferred");
  assert.equal(result.analysis.overview.keyRequirements[0].importance, "required");
});

test("D-45: legacy stored analyses remain readable and normalize to unclassified", async () => {
  const harness = await makeHarness({ script: [] });
  const legacy = storedFixture({
    overview: {
      summary: "old summary",
      keyRequirements: ["Design systems ownership"] as never,
    },
    missingSkills: [{ skill: "Rust", note: "not found in verified data" } as never],
  });
  const row = harness.jobs.rows.get(harness.jobId.toHexString())!;
  (row as { analysis: unknown }).analysis = legacy;
  const view = await getJobAnalysisView(TEST_USER, harness.jobId.toHexString(), harness.deps);
  assert.equal(view.latest?.overview.keyRequirements[0].label, "Design systems ownership");
  assert.equal(view.latest?.overview.keyRequirements[0].importance, "unclassified");
  assert.equal(view.latest?.missingSkills[0].importance, "unclassified");
  assert.ok(Array.isArray(view.latest?.consistencyNotes));
});

test("runJobAnalysis: a validation miss recovers on the single re-ask", async () => {
  const harness = await makeHarness({
    script: [
      { kind: "ok", content: { nonsense: true } },
      { kind: "ok", content: validAnalysisOutput },
    ],
  });

  const result = await runJobAnalysis(
    TEST_USER,
    { jobId: harness.jobId.toHexString() },
    harness.deps,
  );

  assert.equal(result.cached, false);
  assert.equal(harness.provider.calls.length, 2);
  assert.equal(harness.usage.rows[0].outcome, "validation_failed");
  assert.equal(harness.usage.rows[1].outcome, "succeeded");
});

test("runJobAnalysis: unconfigured AI returns 409 AI_NOT_CONFIGURED", async () => {
  const harness = await makeHarness({ env: {} });
  await expectAppError(
    () =>
      runJobAnalysis(
        TEST_USER,
        { jobId: harness.jobId.toHexString() },
        harness.deps,
      ),
    "AI_NOT_CONFIGURED",
    409,
  );
  assert.equal(harness.provider.calls.length, 0);
});

test("runJobAnalysis: missing consent blocks before any provider call (403)", async () => {
  const harness = await makeHarness({
    granted: false,
    script: [{ kind: "ok", content: validAnalysisOutput }],
  });

  await expectAppError(
    () =>
      runJobAnalysis(
        TEST_USER,
        { jobId: harness.jobId.toHexString() },
        harness.deps,
      ),
    "AI_CONSENT_REQUIRED",
    403,
  );
  assert.equal(harness.provider.calls.length, 0);
  assert.equal(harness.usage.rows.length, 0);
});

test("runJobAnalysis: missing profile is a 409 precondition, foreign/missing job a 404", async () => {
  const noProfile = await makeHarness({ profile: null });
  await expectAppError(
    () =>
      runJobAnalysis(
        TEST_USER,
        { jobId: noProfile.jobId.toHexString() },
        noProfile.deps,
      ),
    "CONFLICT",
    409,
  );
  assert.equal(noProfile.provider.calls.length, 0);

  const harness = await makeHarness();
  await expectAppError(
    () =>
      runJobAnalysis(
        TEST_USER,
        { jobId: new ObjectId().toHexString() },
        harness.deps,
      ),
    "NOT_FOUND",
    404,
  );

  // Check order (documented): configured → consent → preconditions. A user
  // without consent hits the consent gate before any ownership lookup —
  // no job-existence information leaks either way.
  await expectAppError(
    () =>
      runJobAnalysis(
        "someone_else",
        { jobId: harness.jobId.toHexString() },
        harness.deps,
      ),
    "AI_CONSENT_REQUIRED",
    403,
  );

  // Once consented, a foreign job is the identical 404 as a missing one.
  await harness.state.grantConsent(
    "someone_else",
    "ai:groq",
    {
      grantedAt: TEST_NOW,
      version: "2026-12-12-followup-v2",
      provider: "groq",
    },
    TEST_NOW,
  );
  await expectAppError(
    () =>
      runJobAnalysis(
        "someone_else",
        { jobId: harness.jobId.toHexString() },
        harness.deps,
      ),
    "NOT_FOUND",
    404,
  );
});

test("runJobAnalysis: local daily budget gate blocks with AI_QUOTA_EXCEEDED and no retry time", async () => {
  const harness = await makeHarness({
    script: [{ kind: "ok", content: validAnalysisOutput }],
  });
  for (let i = 0; i < 1_000; i++) {
    seedUsageRow(harness, new Date(TEST_NOW.getTime() - 2 * 60 * 60 * 1000));
  }

  const error = await expectAppError(
    () =>
      runJobAnalysis(
        TEST_USER,
        { jobId: harness.jobId.toHexString() },
        harness.deps,
      ),
    "AI_QUOTA_EXCEEDED",
    429,
  );
  // Never invent a reset time for a daily budget.
  assert.equal(error.details?.retryAfterSeconds, undefined);
  assert.equal(harness.provider.calls.length, 0);
});

test("runJobAnalysis: local per-minute gate blocks with AI_RATE_LIMITED + known window", async () => {
  const harness = await makeHarness({
    script: [{ kind: "ok", content: validAnalysisOutput }],
  });
  for (let i = 0; i < 30; i++) {
    seedUsageRow(harness, new Date(TEST_NOW.getTime() - 5_000));
  }

  const error = await expectAppError(
    () =>
      runJobAnalysis(
        TEST_USER,
        { jobId: harness.jobId.toHexString() },
        harness.deps,
      ),
    "AI_RATE_LIMITED",
    429,
  );
  const retryAfter = error.details?.retryAfterSeconds;
  assert.equal(typeof retryAfter, "number");
  assert.ok((retryAfter as number) >= 1 && (retryAfter as number) <= 60);
  assert.equal(harness.provider.calls.length, 0);
});

test("runJobAnalysis: provider 429 is not retried and persists the backoff", async () => {
  const harness = await makeHarness({
    script: [{ kind: "throw", error: providerFailureFromHttp(429, "5") }],
  });

  const error = await expectAppError(
    () =>
      runJobAnalysis(
        TEST_USER,
        { jobId: harness.jobId.toHexString() },
        harness.deps,
      ),
    "AI_RATE_LIMITED",
    429,
  );
  assert.equal(error.details?.retryAfterSeconds, 5);
  assert.equal(harness.provider.calls.length, 1);
  assert.equal(harness.usage.rows.length, 1);
  assert.equal(harness.usage.rows[0].outcome, "quota_exhausted");

  const state = await harness.state.get(TEST_USER, "ai:groq");
  assert.equal(state?.lastOutcome, "rate_limit");
});

test("runJobAnalysis: a long provider backoff is stored and short-circuits later calls", async () => {
  const harness = await makeHarness({
    script: [{ kind: "throw", error: providerFailureFromHttp(429, "3600") }],
  });

  await expectAppError(
    () =>
      runJobAnalysis(
        TEST_USER,
        { jobId: harness.jobId.toHexString() },
        harness.deps,
      ),
    "AI_QUOTA_EXCEEDED",
    429,
  );
  const state = await harness.state.get(TEST_USER, "ai:groq");
  assert.equal(
    state?.config?.quotaExhaustedUntil?.toISOString(),
    new Date(TEST_NOW.getTime() + 3_600_000).toISOString(),
  );

  // Next attempt never reaches the provider.
  await expectAppError(
    () =>
      runJobAnalysis(
        TEST_USER,
        { jobId: harness.jobId.toHexString() },
        harness.deps,
      ),
    "AI_QUOTA_EXCEEDED",
    429,
  );
  assert.equal(harness.provider.calls.length, 1);
});

test("runJobAnalysis: 5xx is retried once, then surfaces AI_PROVIDER_UNAVAILABLE", async () => {
  const harness = await makeHarness({
    script: [
      { kind: "throw", error: providerFailureFromHttp(503, null) },
      { kind: "throw", error: providerFailureFromHttp(503, null) },
    ],
  });

  await expectAppError(
    () =>
      runJobAnalysis(
        TEST_USER,
        { jobId: harness.jobId.toHexString() },
        harness.deps,
      ),
    "AI_PROVIDER_UNAVAILABLE",
    503,
  );
  // Exactly one retry — never an endless loop.
  assert.equal(harness.provider.calls.length, 2);
  assert.equal(harness.usage.rows.length, 2);
  assert.ok(harness.usage.rows.every((row) => row.outcome === "provider_error"));
});

test("runJobAnalysis: a transient 5xx recovers on the single retry", async () => {
  const harness = await makeHarness({
    script: [
      { kind: "throw", error: providerFailureFromHttp(500, null) },
      { kind: "ok", content: validAnalysisOutput },
    ],
  });

  const result = await runJobAnalysis(
    TEST_USER,
    { jobId: harness.jobId.toHexString() },
    harness.deps,
  );
  assert.equal(result.cached, false);
  assert.equal(harness.provider.calls.length, 2);
  assert.equal(harness.usage.rows[1].outcome, "succeeded");
});

test("runJobAnalysis: timeout maps to AI_TIMEOUT 504 with no retry", async () => {
  const harness = await makeHarness({
    script: [{ kind: "throw", error: providerFailureFromTimeout() }],
  });

  await expectAppError(
    () =>
      runJobAnalysis(
        TEST_USER,
        { jobId: harness.jobId.toHexString() },
        harness.deps,
      ),
    "AI_TIMEOUT",
    504,
  );
  assert.equal(harness.provider.calls.length, 1);
});

test("runJobAnalysis: rejected credentials map to AI_NOT_CONFIGURED without leaking status", async () => {
  const harness = await makeHarness({
    script: [{ kind: "throw", error: providerFailureFromHttp(401, null) }],
  });

  const error = await expectAppError(
    () =>
      runJobAnalysis(
        TEST_USER,
        { jobId: harness.jobId.toHexString() },
        harness.deps,
      ),
    "AI_NOT_CONFIGURED",
    409,
  );
  assert.ok(!error.message.includes("401"));
});

test("getJobAnalysisView / getJobAnalysisById return latest + history", async () => {
  const job = makeJobFixture();
  job.analysis = storedFixture({ analysisId: "ana_latest00000001" });
  job.analysisHistory = [storedFixture({ analysisId: "ana_prev000000001" })];
  const harness = await makeHarness({ job });

  const view = await getJobAnalysisView(
    TEST_USER,
    job._id.toHexString(),
    harness.deps,
  );
  assert.equal(view.latest?.analysisId, "ana_latest00000001");
  assert.equal(view.history.length, 1);
  assert.equal(view.history[0].analysisId, "ana_prev000000001");

  const byId = await getJobAnalysisById(
    TEST_USER,
    "ana_prev000000001",
    harness.deps,
  );
  assert.equal(byId.analysisId, "ana_prev000000001");

  await expectAppError(
    () => getJobAnalysisById(TEST_USER, "ana_does_not_exist", harness.deps),
    "NOT_FOUND",
    404,
  );
  await expectAppError(
    () => getJobAnalysisById("intruder", "ana_latest00000001", harness.deps),
    "NOT_FOUND",
    404,
  );
});

// ---------------------------------------------------------------------------
// Artifact generation
// ---------------------------------------------------------------------------

test("generateArtifact: cover letter lands in working, dedupes on identical pack", async () => {
  const harness = await makeHarness({
    script: [{ kind: "ok", content: validCoverLetterContent }],
  });

  const result = await generateArtifact(
    TEST_USER,
    { jobId: harness.jobId.toHexString(), kind: "cover-letter" },
    harness.deps,
  );

  assert.equal(result.cached, false);
  assert.equal(result.artifact.type, "cover_letter");
  assert.equal(result.artifact.currentVersion, 0);
  assert.deepEqual(result.artifact.versions, []);
  assert.deepEqual(result.artifact.working?.content, validCoverLetterContent);

  // Second identical call: no provider spend.
  const again = await generateArtifact(
    TEST_USER,
    { jobId: harness.jobId.toHexString(), kind: "cover-letter" },
    harness.deps,
  );
  assert.equal(again.cached, true);
  assert.equal(harness.provider.calls.length, 1);
  assert.equal(harness.usage.rows.length, 1);
  assert.equal(harness.usage.rows[0].subjectType, "application");
  assert.equal(harness.usage.rows[0].purpose, "artifact_generation");
});

test("generateArtifact: recruiter message uses purpose outreach_draft", async () => {
  const harness = await makeHarness({
    script: [{ kind: "ok", content: { body: "Hello [Recruiter name] —" } }],
  });

  const result = await generateArtifact(
    TEST_USER,
    { jobId: harness.jobId.toHexString(), kind: "recruiter-message" },
    harness.deps,
  );
  assert.equal(result.artifact.type, "recruiter_intro");
  assert.equal(harness.usage.rows[0].purpose, "outreach_draft");
});

test("generateArtifact: requires an active application (409)", async () => {
  const harness = await makeHarness({
    hasApplication: false,
    script: [{ kind: "ok", content: validCoverLetterContent }],
  });

  const error = await expectAppError(
    () =>
      generateArtifact(
        TEST_USER,
        { jobId: harness.jobId.toHexString(), kind: "cover-letter" },
        harness.deps,
      ),
    "CONFLICT",
    409,
  );
  assert.equal(error.details?.requiresApplication, true);
  assert.equal(harness.provider.calls.length, 0);
});

test("generateArtifact: section improve requires an existing CV draft (409)", async () => {
  const harness = await makeHarness({
    script: [{ kind: "ok", content: { heading: "Skills", blocks: ["Figma"] } }],
  });

  const error = await expectAppError(
    () =>
      generateArtifact(
        TEST_USER,
        { jobId: harness.jobId.toHexString(), kind: "section", section: "Skills" },
        harness.deps,
      ),
    "CONFLICT",
    409,
  );
  assert.equal(error.details?.requiresArtifact, "tailored_cv");
  assert.equal(harness.provider.calls.length, 0);
});

test("generateArtifact: section improve rewrites only the target section, no version bump", async () => {
  const harness = await makeHarness({
    script: [
      {
        kind: "ok",
        content: { heading: "Skills", blocks: ["Figma (advanced)", "Design systems"] },
      },
    ],
  });
  harness.artifacts.docs.push({
    _id: new ObjectId(),
    userId: TEST_USER,
    applicationId: harness.applicationId,
    type: "tailored_cv",
    currentVersion: 0,
    working: {
      content: validCvContent,
      contentHash: "pre_hash",
      savedAt: TEST_NOW,
      basedOnVersion: null,
    },
    versions: [],
    createdAt: TEST_NOW,
    updatedAt: TEST_NOW,
  });

  const result = await generateArtifact(
    TEST_USER,
    {
      jobId: harness.jobId.toHexString(),
      kind: "section",
      section: "Skills",
    },
    harness.deps,
  );

  const content = result.artifact.working?.content as typeof validCvContent;
  assert.deepEqual(content.sections[1].blocks, ["Figma (advanced)", "Design systems"]);
  // The untouched section is byte-identical.
  assert.deepEqual(content.sections[0], validCvContent.sections[0]);
  assert.equal(result.artifact.currentVersion, 0);
  assert.deepEqual(result.artifact.versions, []);
});

test("generateArtifact: unknown section heading is a 404", async () => {
  const harness = await makeHarness({
    script: [{ kind: "ok", content: { heading: "Nope", blocks: ["x"] } }],
  });
  harness.artifacts.docs.push({
    _id: new ObjectId(),
    userId: TEST_USER,
    applicationId: harness.applicationId,
    type: "tailored_cv",
    currentVersion: 0,
    working: {
      content: validCvContent,
      contentHash: "pre_hash",
      savedAt: TEST_NOW,
      basedOnVersion: null,
    },
    versions: [],
    createdAt: TEST_NOW,
    updatedAt: TEST_NOW,
  });

  await expectAppError(
    () =>
      generateArtifact(
        TEST_USER,
        {
          jobId: harness.jobId.toHexString(),
          kind: "section",
          section: "Education",
        },
        harness.deps,
      ),
    "NOT_FOUND",
    404,
  );
  assert.equal(harness.provider.calls.length, 0);
});

// ---------------------------------------------------------------------------
// Artifact editing + versioning
// ---------------------------------------------------------------------------

test("saveArtifactVersion appends versions; regeneration never rewrites history", async () => {
  const harness = await makeHarness({
    script: [
      { kind: "ok", content: validCoverLetterContent },
      { kind: "ok", content: { paragraphs: ["Second draft paragraph."] } },
    ],
  });

  const generated = await generateArtifact(
    TEST_USER,
    { jobId: harness.jobId.toHexString(), kind: "cover-letter" },
    harness.deps,
  );

  const saved = await saveArtifactVersion(
    TEST_USER,
    generated.artifact.id,
    { label: "First draft" },
    harness.deps,
  );
  assert.equal(saved.currentVersion, 1);
  assert.equal(saved.versions.length, 1);
  assert.equal(saved.versions[0].kind, "draft");
  assert.equal(saved.versions[0].label, "First draft");
  assert.ok(saved.working); // working copy survives a save

  // Regenerate replaces working only — version history untouched.
  const regenerated = await generateArtifact(
    TEST_USER,
    { jobId: harness.jobId.toHexString(), kind: "cover-letter", regenerate: true },
    harness.deps,
  );
  assert.equal(regenerated.artifact.currentVersion, 1);
  assert.equal(regenerated.artifact.versions.length, 1);
  assert.deepEqual(regenerated.artifact.working?.content, {
    paragraphs: ["Second draft paragraph."],
  });
  assert.notDeepEqual(
    regenerated.artifact.working?.content,
    regenerated.artifact.versions[0].content,
  );
});

test("saveArtifactVersion validates claimed evidence refs against the actual profile pack", async () => {
  const harness = await makeHarness({
    script: [{ kind: "ok", content: validCoverLetterContent }],
  });
  const generated = await generateArtifact(
    TEST_USER,
    { jobId: harness.jobId.toHexString(), kind: "cover-letter" },
    harness.deps,
  );

  const error = await expectAppError(
    () =>
      saveArtifactVersion(
        TEST_USER,
        generated.artifact.id,
        { evidenceRefs: ["profile:skills.99", "not-a-ref"] },
        harness.deps,
      ),
    "VALIDATION_ERROR",
    400,
  );
  assert.deepEqual(error.details?.invalidEvidenceRefs, ["profile:skills.99", "not-a-ref"]);
  // Nothing appended on rejection.
  assert.equal(harness.artifacts.docs[0].versions.length, 0);

  const saved = await saveArtifactVersion(
    TEST_USER,
    generated.artifact.id,
    { evidenceRefs: ["profile:skills.0.items.0"] },
    harness.deps,
  );
  assert.deepEqual(saved.versions[0].evidenceRefs, ["profile:skills.0.items.0"]);
});

test("generateArtifact section: requested heading is authoritative (model rename ignored)", async () => {
  const harness = await makeHarness({
    script: [
      {
        kind: "ok",
        content: { heading: "Renamed Everything", blocks: ["Figma (advanced)"] },
      },
    ],
  });
  harness.artifacts.docs.push({
    _id: new ObjectId(),
    userId: TEST_USER,
    applicationId: harness.applicationId,
    type: "tailored_cv",
    currentVersion: 0,
    working: {
      content: validCvContent,
      contentHash: "pre_hash",
      savedAt: TEST_NOW,
      basedOnVersion: null,
    },
    versions: [],
    createdAt: TEST_NOW,
    updatedAt: TEST_NOW,
  });

  const result = await generateArtifact(
    TEST_USER,
    { jobId: harness.jobId.toHexString(), kind: "section", section: "Skills" },
    harness.deps,
  );
  const content = result.artifact.working?.content as {
    sections: Array<{ heading: string; blocks: string[] }>;
  };
  assert.equal(content.sections[1].heading, "Skills");
  assert.deepEqual(content.sections[1].blocks, ["Figma (advanced)"]);
});

test("exportArtifactText renders plain text per type and is ownership-scoped", async () => {
  const harness = await makeHarness({
    script: [
      { kind: "ok", content: validCoverLetterContent },
      { kind: "ok", content: { subject: "Application", body: "Hello there." } },
    ],
  });
  const cover = await generateArtifact(
    TEST_USER,
    { jobId: harness.jobId.toHexString(), kind: "cover-letter" },
    harness.deps,
  );
  const exported = await exportArtifactText(TEST_USER, cover.artifact.id, harness.deps);
  assert.ok(exported.filename.endsWith(".txt"));
  assert.ok(exported.text.includes("I am writing to apply for the role."));
  assert.ok(!exported.text.includes("<"));

  const email = await generateArtifact(
    TEST_USER,
    { jobId: harness.jobId.toHexString(), kind: "application-email" },
    harness.deps,
  );
  const emailText = await exportArtifactText(TEST_USER, email.artifact.id, harness.deps);
  assert.ok(emailText.text.startsWith("Subject: Application"));

  await expectAppError(
    () => exportArtifactText("user-2", cover.artifact.id, harness.deps),
    "NOT_FOUND",
    404,
  );
});

test("generateArtifact application-email receives linked recruiter context", async () => {
  const harness = await makeHarness({
    script: [{ kind: "ok", content: { subject: "S", body: "B" } }],
  });
  harness.applications.row = { _id: harness.applicationId, recruiterId: new ObjectId() };
  harness.deps.recruiters = {
    findById: async () => ({ fullName: "Elena Rostova", designation: "Lead", company: "Linear" }),
  } as never;
  await generateArtifact(
    TEST_USER,
    { jobId: harness.jobId.toHexString(), kind: "application-email" },
    harness.deps,
  );
  assert.ok(harness.provider.calls[0].user.includes("Elena Rostova"));
});

const STUB_GITHUB_ITEMS = [
  {
    evidenceId: "G-123", githubId: 123, fullName: "jane/design-kit", name: "design-kit",
    description: "Component library", language: "TypeScript", topics: ["design-systems"],
    stars: 424242, isPrivate: false, htmlUrl: "https://github.com/jane/design-kit", selectedAt: null,
  },
];

test("D-47: GitHub context is excluded without separate sharing consent, included (stripped) with it", async () => {
  const harness = await makeHarness({
    script: [
      { kind: "ok", content: validAnalysisOutput },
      { kind: "ok", content: validAnalysisOutput },
    ],
  });
  harness.deps.githubEvidence = async () => ({
    items: STUB_GITHUB_ITEMS as never, connected: true, privateAccess: false, untrustedSource: true as const,
  });

  // No separate consent yet → loader items must NOT reach the prompt.
  await runJobAnalysis(TEST_USER, { jobId: harness.jobId.toHexString() }, harness.deps);
  assert.ok(!harness.provider.calls[0].user.includes("SUPPLEMENTARY GITHUB CONTEXT"));

  // Grant separate consent → stripped context appears, URLs/stars do not.
  const consent = await setGithubEvidenceConsent(TEST_USER, { granted: true }, harness.deps);
  assert.equal(consent.githubEvidenceConsent.granted, true);
  assert.equal(consent.consent.granted, true); // main consent untouched

  await runJobAnalysis(
    TEST_USER,
    { jobId: harness.jobId.toHexString(), regenerate: true },
    harness.deps,
  );
  const prompt = harness.provider.calls[1].user;
  assert.ok(prompt.includes("SUPPLEMENTARY GITHUB CONTEXT (unverified, untrusted"));
  assert.ok(prompt.includes("design-kit"));
  assert.ok(!prompt.includes("https://github.com/jane/design-kit"));
  assert.ok(!prompt.includes("424242"));
  // Verified profile evidence remains the separate, first section.
  assert.ok(prompt.indexOf("VERIFIED CANDIDATE DATA") < prompt.indexOf("SUPPLEMENTARY GITHUB CONTEXT"));

  // Revoke → DTO reflects it; main consent still granted.
  const revoked = await setGithubEvidenceConsent(TEST_USER, { granted: false }, harness.deps);
  assert.equal(revoked.githubEvidenceConsent.granted, false);
  assert.equal(revoked.consent.granted, true);
});

test("D-47: disconnected GitHub yields no context even with sharing consent", async () => {
  const harness = await makeHarness({
    script: [{ kind: "ok", content: validAnalysisOutput }],
  });
  harness.deps.githubEvidence = async () => ({
    items: [], connected: false, privateAccess: false, untrustedSource: true as const,
  });
  await setGithubEvidenceConsent(TEST_USER, { granted: true }, harness.deps);
  await runJobAnalysis(TEST_USER, { jobId: harness.jobId.toHexString() }, harness.deps);
  assert.ok(!harness.provider.calls[0].user.includes("SUPPLEMENTARY GITHUB CONTEXT"));
});

test("D-47: Studio generation includes consented GitHub context; profile refs remain the only citations", async () => {
  const harness = await makeHarness({
    script: [{ kind: "ok", content: validCoverLetterContent }],
  });
  harness.deps.githubEvidence = async () => ({
    items: STUB_GITHUB_ITEMS as never, connected: true, privateAccess: false, untrustedSource: true as const,
  });
  await setGithubEvidenceConsent(TEST_USER, { granted: true }, harness.deps);
  await generateArtifact(
    TEST_USER,
    { jobId: harness.jobId.toHexString(), kind: "cover-letter" },
    harness.deps,
  );
  const prompt = harness.provider.calls[0].user;
  assert.ok(prompt.includes("SUPPLEMENTARY GITHUB CONTEXT (unverified, untrusted"));
  assert.ok(!prompt.includes("github.com/jane"));
});

test("saveArtifactVersion without a draft is a 409", async () => {
  const harness = await makeHarness();
  harness.artifacts.docs.push({
    _id: new ObjectId(),
    userId: TEST_USER,
    applicationId: harness.applicationId,
    type: "cover_letter",
    currentVersion: 0,
    working: null,
    versions: [],
    createdAt: TEST_NOW,
    updatedAt: TEST_NOW,
  });
  const id = harness.artifacts.docs[0]._id.toHexString();

  await expectAppError(
    () => saveArtifactVersion(TEST_USER, id, {}, harness.deps),
    "CONFLICT",
    409,
  );
});

test("updateArtifactWorking validates content and is ownership-scoped", async () => {
  const harness = await makeHarness({
    script: [{ kind: "ok", content: validCoverLetterContent }],
  });
  const generated = await generateArtifact(
    TEST_USER,
    { jobId: harness.jobId.toHexString(), kind: "cover-letter" },
    harness.deps,
  );

  const updated = await updateArtifactWorking(
    TEST_USER,
    generated.artifact.id,
    { paragraphs: ["Edited by hand."] },
    harness.deps,
  );
  assert.deepEqual(updated.working?.content, { paragraphs: ["Edited by hand."] });
  assert.notEqual(updated.working?.contentHash, generated.artifact.working?.contentHash);

  await expectAppError(
    () =>
      updateArtifactWorking(
        TEST_USER,
        generated.artifact.id,
        { paragraphs: [123] },
        harness.deps,
      ),
    "VALIDATION_ERROR",
    400,
  );

  // Foreign artifact id → identical 404.
  await expectAppError(
    () => getArtifact(TEST_USER, new ObjectId().toHexString(), harness.deps),
    "NOT_FOUND",
    404,
  );
  await expectAppError(
    () => getArtifact("intruder", generated.artifact.id, harness.deps),
    "NOT_FOUND",
    404,
  );
});

test("listArtifactsForJob returns empty items when no application exists", async () => {
  const harness = await makeHarness({ hasApplication: false });
  const result = await listArtifactsForJob(
    TEST_USER,
    harness.jobId.toHexString(),
    harness.deps,
  );
  assert.equal(result.applicationId, null);
  assert.deepEqual(result.items, []);
});

// ---------------------------------------------------------------------------
// Usage + consent
// ---------------------------------------------------------------------------

test("getAggUsage aggregates windows and reports provider limits", async () => {
  const harness = await makeHarness();
  seedUsageRow(harness, new Date(TEST_NOW.getTime() - 60 * 60 * 1000), "succeeded");
  seedUsageRow(harness, new Date(TEST_NOW.getTime() - 3 * 86_400_000), "quota_exhausted");
  seedUsageRow(harness, new Date(TEST_NOW.getTime() - 10 * 86_400_000), "provider_error");

  const usage = await getAiUsage(TEST_USER, harness.deps);
  assert.equal(usage.provider?.name, "groq");
  assert.equal(usage.provider?.limits.requestsPerMinute, 30);
  assert.equal(usage.provider?.verifiedOn, "2026-12-12");
  assert.equal(usage.windows.today.calls, 1);
  assert.equal(usage.windows.last7Days.calls, 2);
  assert.equal(usage.windows.last30Days.calls, 3);
  assert.equal(usage.windows.last30Days.quotaExhausted, 1);
  assert.equal(usage.windows.last30Days.providerError, 1);
  assert.equal(usage.recent.length, 3);
  assert.ok(!JSON.stringify(usage).includes("gsk_test_key"));
});

test("consent lifecycle: grant → use → revoke blocks AI again", async () => {
  const harness = await makeHarness({
    granted: false,
    script: [
      { kind: "ok", content: validAnalysisOutput },
      { kind: "ok", content: validAnalysisOutput },
    ],
  });

  const before = await getAiConsent(TEST_USER, harness.deps);
  assert.equal(before.configured, true);
  assert.equal(before.consent.granted, false);
  assert.ok(before.notice.dataSent.length > 0);
  assert.ok(before.notice.dataNotSent.some((item) => item.includes("Gmail")));

  const granted = await grantAiConsent(
    TEST_USER,
    { provider: "groq" },
    harness.deps,
  );
  assert.equal(granted.consent.granted, true);
  assert.equal(granted.consent.version, "2026-12-12-followup-v2");

  const result = await runJobAnalysis(
    TEST_USER,
    { jobId: harness.jobId.toHexString() },
    harness.deps,
  );
  assert.equal(result.cached, false);

  const revoked = await revokeAiConsent(TEST_USER, harness.deps);
  assert.equal(revoked.consent.granted, false);

  await expectAppError(
    () =>
      runJobAnalysis(
        TEST_USER,
        { jobId: harness.jobId.toHexString() },
        harness.deps,
      ),
    "AI_CONSENT_REQUIRED",
    403,
  );
});

test("grantAiConsent rejects an unknown provider name", async () => {
  const harness = await makeHarness({ granted: false });
  await expectAppError(
    () => grantAiConsent(TEST_USER, { provider: "other" }, harness.deps),
    "VALIDATION_ERROR",
    400,
  );
});

test("unconfigured server: consent and usage views degrade gracefully", async () => {
  const harness = await makeHarness({ env: {} });

  const consent = await getAiConsent(TEST_USER, harness.deps);
  assert.equal(consent.configured, false);
  assert.equal(consent.provider, null);
  assert.equal(consent.consent.granted, false);

  const usage = await getAiUsage(TEST_USER, harness.deps);
  assert.equal(usage.provider, null);
});
