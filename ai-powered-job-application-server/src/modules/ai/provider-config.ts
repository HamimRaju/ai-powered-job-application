/**
 * Central free-tier provider registry (D-07). Business logic never hardcodes
 * a provider, model, endpoint or limit — it reads this registry, so limit or
 * model changes are a one-line edit here.
 *
 * Everything in this file is data with official-source references. Quota
 * numbers below were transcribed from the provider's published rate-limit
 * page on the `verifiedOn` date and are used **only** for best-effort local
 * enforcement (§5.4) — the provider remains authoritative, and the usage UI
 * always shows `limitsNote` next to the numbers.
 *
 * NO PAID FALLBACK (INTEGRATIONS §5.6): nothing in this registry can
 * reference a paid tier, and no code path may upgrade or purchase anything.
 */

export type AiProviderLimits = {
  requestsPerMinute: number;
  requestsPerDay: number;
  tokensPerMinute: number | null;
  tokensPerDay: number | null;
};

export type AiProviderConfig = {
  name: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  /**
   * Explicitly approved FREE-TIER models only (Phase 3 Step 2). Any
   * `AI_MODEL` override outside this list is rejected as not configured —
   * a paid/metered model can never be selected silently or by accident.
   */
  allowedModels: readonly string[];
  limits: AiProviderLimits;
  /** Always displayed with the numbers (plan-tab caveat, account check). */
  limitsNote: string;
  /** Per-call timeouts per INTEGRATIONS §5.5 (proposal values adopted, D-36). */
  timeoutMs: { analysis: number; generation: number };
  docs: {
    rateLimits: string;
    dataHandling: string;
    terms: string;
    structuredOutputs: string;
  };
  /** Rendered verbatim in the consent notice (D-34). */
  privacyNote: string;
  /** Date the official docs above were last verified. */
  verifiedOn: string;
};

export const AI_PROVIDER_REGISTRY: Record<string, AiProviderConfig> = {
  groq: {
    name: "groq",
    label: "Groq (GroqCloud free plan)",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "openai/gpt-oss-120b",
    allowedModels: ["openai/gpt-oss-120b"],
    limits: {
      requestsPerMinute: 30,
      requestsPerDay: 1_000,
      tokensPerMinute: 8_000,
      tokensPerDay: 200_000,
    },
    limitsNote:
      "Published free-plan figures for the pinned model on console.groq.com/docs/rate-limits (page shows a Free/Developer plan toggle — confirm your organization's exact limits at console.groq.com/settings/limits). Applied locally as a best-effort gate only; the provider remains authoritative.",
    timeoutMs: { analysis: 30_000, generation: 60_000 },
    docs: {
      rateLimits: "https://console.groq.com/docs/rate-limits",
      dataHandling: "https://console.groq.com/docs/your-data",
      terms: "https://console.groq.com/docs/legal/services-agreement",
      structuredOutputs: "https://console.groq.com/docs/structured-outputs",
    },
    privacyNote:
      "Groq states that inference inputs and outputs are not retained by default (temporary logs of up to 30 days may be kept for troubleshooting and abuse prevention; zero-data-retention is available) and that customer data is not used to train or fine-tune models (Groq Services Agreement §4.2).",
    verifiedOn: "2026-12-12",
  },
};

export type AiEnvLike = {
  AI_PROVIDER_NAME?: string | undefined;
  AI_API_KEY?: string | undefined;
  AI_MODEL?: string | undefined;
};

/**
 * Consent policy version (D-34). Bump when the data-handling disclosure
 * changes materially — every AI action then requires a fresh consent.
 * `2026-12-12-followup-v2` (Step 24): follow-up drafts may include capped
 * subject/snippet lines from directly relevant prior Gmail threads.
 */
export const AI_CONSENT_VERSION = "2026-12-12-followup-v2";

/**
 * Separate consent for sharing SELECTED GitHub repository metadata with the
 * AI provider (D-47). GitHub `repo` scope consent (accessing private repos)
 * is NOT AI-sharing consent — both gates must pass independently.
 */
export const GITHUB_EVIDENCE_CONSENT_VERSION = "2026-12-15-v1";

export type ResolvedAiProvider = {
  config: AiProviderConfig;
  apiKey: string;
  model: string;
};

/** True only for explicitly approved free-tier models of this provider. */
export function isAiModelAllowed(config: AiProviderConfig, model: string): boolean {
  return config.allowedModels.includes(model);
}

/**
 * Returns null when AI is not usable — unset provider, unknown provider
 * (never in the registry), missing key, or an `AI_MODEL` override that is
 * not on the provider's free-tier allowlist. Callers translate null into
 * `AI_NOT_CONFIGURED`; never guess a default provider or fall back to a
 * paid/unapproved model.
 */
export function resolveAiProviderConfig(
  env: AiEnvLike,
): ResolvedAiProvider | null {
  const name = env.AI_PROVIDER_NAME?.trim();
  if (!name || !env.AI_API_KEY) return null;
  const config = AI_PROVIDER_REGISTRY[name.toLowerCase()];
  if (!config) return null;
  const model = env.AI_MODEL?.trim() || config.defaultModel;
  if (!isAiModelAllowed(config, model)) return null;
  return { config, apiKey: env.AI_API_KEY, model };
}

/** Registry entry for a configured provider name (consent/usage screens). */
export function getAiProviderConfig(name: string): AiProviderConfig | null {
  return AI_PROVIDER_REGISTRY[name.toLowerCase()] ?? null;
}
