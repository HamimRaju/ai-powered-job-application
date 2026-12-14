import type { AiErrorCategory, AiProviderFailure } from "./types";

/**
 * Error normalization shared by every adapter (INTEGRATIONS §5.4/§5.5).
 * Response bodies are never read into messages — only status codes and the
 * `retry-after` header influence classification, so provider internals can
 * never reach a client or a log line.
 */

function failure(
  category: AiErrorCategory,
  retryable: boolean,
  safeMessage: string,
  retryAfterSeconds?: number,
): AiProviderFailure {
  return {
    isAiProviderFailure: true,
    category,
    retryable,
    safeMessage,
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  };
}

/** Parses `retry-after` when it is a plain integer number of seconds. */
export function parseRetryAfter(header: string | null | undefined): number | undefined {
  if (!header) return undefined;
  const value = Number.parseInt(header.trim(), 10);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function providerFailureFromHttp(
  status: number,
  retryAfterHeader: string | null | undefined,
): AiProviderFailure {
  if (status === 401 || status === 403) {
    return failure(
      "not_configured",
      false,
      "The provider rejected the configured credentials.",
    );
  }
  if (status === 404) {
    return failure(
      "model_unavailable",
      false,
      "The configured model was not found by the provider.",
    );
  }
  if (status === 429) {
    const retryAfterSeconds = parseRetryAfter(retryAfterHeader);
    // A long backoff from the provider means the daily-style allowance, not a
    // burst window. The retry time itself always comes from the header (or is
    // omitted) — never invented.
    const longBackoff = retryAfterSeconds !== undefined && retryAfterSeconds > 1_800;
    return failure(
      longBackoff ? "quota_exceeded" : "rate_limit",
      false,
      longBackoff
        ? "The provider free-tier allowance was reached."
        : "The provider rate limit was reached.",
      retryAfterSeconds,
    );
  }
  if (status >= 500) {
    return failure(
      "provider_error",
      true,
      "The provider is temporarily unavailable.",
    );
  }
  // Other 4xx: our request was rejected (bad schema/model params) — retrying
  // the identical request cannot succeed.
  return failure("provider_error", false, "The provider rejected the request.");
}

export function providerFailureFromTimeout(): AiProviderFailure {
  return failure("timeout", false, "The AI request timed out.");
}

export function providerFailureFromNetwork(): AiProviderFailure {
  return failure(
    "unavailable",
    true,
    "The AI provider could not be reached.",
  );
}

export function invalidOutputFailure(
  detail: "unparseable" | "schema",
): AiProviderFailure {
  return failure(
    "invalid_output",
    false,
    detail === "unparseable"
      ? "The AI response was not valid structured output."
      : "The AI response did not match the required structure.",
  );
}

/** Normalizes anything a fetch/adapter can throw into a safe failure. */
export function toProviderFailure(error: unknown): AiProviderFailure {
  if (
    typeof error === "object" &&
    error !== null &&
    "isAiProviderFailure" in error &&
    (error as { isAiProviderFailure?: unknown }).isAiProviderFailure === true
  ) {
    return error as AiProviderFailure;
  }
  if (error instanceof Error && error.name === "AbortError") {
    return providerFailureFromTimeout();
  }
  return providerFailureFromNetwork();
}
