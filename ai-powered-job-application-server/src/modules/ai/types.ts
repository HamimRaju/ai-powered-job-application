/**
 * Provider-independent AI engine types (Step 21, D-07).
 *
 * The service layer only ever sees `AiProvider` + `AiProviderFailure`;
 * provider wire details (URLs, headers, response shapes) never leak past the
 * adapter, and failure `safeMessage`s are authored here — never copied from a
 * provider response body.
 */

export type AiErrorCategory =
  /** Credentials missing, unknown provider, or the provider rejected the key. */
  | "not_configured"
  /** Provider says the configured model does not exist / is disabled. */
  | "model_unavailable"
  /** Provider 429 inside a short window (or our local per-minute gate). */
  | "rate_limit"
  /** Provider 429 with a long backoff, or our local daily gate. */
  | "quota_exceeded"
  /** Per-call timeout (AbortController). */
  | "timeout"
  /** Network-level failure (DNS, connection reset) — not the provider's fault. */
  | "unavailable"
  /** Provider 5xx or rejected request after the bounded retry. */
  | "provider_error"
  /** Model output could not be parsed or failed Zod validation. */
  | "invalid_output";

export type AiProviderFailure = {
  readonly isAiProviderFailure: true;
  readonly category: AiErrorCategory;
  /** Only transient transport categories are ever retried (INTEGRATIONS §5.5). */
  readonly retryable: boolean;
  /** Present only when the provider (or our own gate) reliably reported it. */
  readonly retryAfterSeconds?: number;
  /** Short, safe, provider-agnostic text. Never contains response bodies. */
  readonly safeMessage: string;
};

export type AiCallParams = {
  system: string;
  user: string;
  /** Stable schema name for the provider's structured-output mode. */
  jsonSchemaName: string;
  /** Strict JSON Schema (converted from Zod; `$schema` stripped). */
  jsonSchema: Record<string, unknown>;
};

export type AiCallUsage = {
  /** Provider-reported tokens, or null when the provider did not report. */
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
};

export type AiCallResult = {
  /** Parsed (not yet Zod-validated) JSON content. */
  content: unknown;
  usage: AiCallUsage;
  /** Model the provider actually used (echoed back). */
  model: string;
  requestId: string | null;
};

export type AiProvider = {
  readonly name: string;
  readonly model: string;
  complete(params: AiCallParams): Promise<AiCallResult>;
};

export function isAiProviderFailure(
  error: unknown,
): error is AiProviderFailure {
  return (
    typeof error === "object" &&
    error !== null &&
    "isAiProviderFailure" in error &&
    (error as { isAiProviderFailure?: unknown }).isAiProviderFailure === true
  );
}
