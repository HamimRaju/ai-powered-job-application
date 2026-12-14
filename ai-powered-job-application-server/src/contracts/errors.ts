export type AppErrorCode =
  | "CONFIGURATION_ERROR"
  | "DATABASE_UNAVAILABLE"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "CONFLICT"
  | "FILE_INVALID"
  | "FILE_TOO_LARGE"
  | "STORAGE_ERROR"
  /** Provider (GitHub) is rate limiting us; `details.resetAt` says when. */
  | "RATE_LIMITED"
  /** GitHub/network failure that is not a rate limit; retryable by the user. */
  | "UPSTREAM_ERROR"
  /** The integration's credentials are missing/invalid — reauthorization. */
  | "INTEGRATION_REAUTH_REQUIRED"
  // Step 21 — AI engine. Every AI failure normalizes to one of these codes;
  // provider internals (status codes, response bodies, keys) never surface.
  /** AI provider not set up (missing/unknown provider, missing or rejected key). */
  | "AI_NOT_CONFIGURED"
  /** Explicit external-processing consent has not been granted (D-34). */
  | "AI_CONSENT_REQUIRED"
  /** Free-tier allowance reached; `details.retryAfterSeconds` only when reliably known. */
  | "AI_QUOTA_EXCEEDED"
  /** Provider or local rate limit; `details.retryAfterSeconds` when known. */
  | "AI_RATE_LIMITED"
  /** Provider call exceeded the per-call timeout. */
  | "AI_TIMEOUT"
  /** Provider network/5xx failure after the bounded retry. */
  | "AI_PROVIDER_UNAVAILABLE"
  /** The configured model does not exist or is disabled at the provider. */
  | "AI_MODEL_UNAVAILABLE"
  /** Model output failed schema validation — nothing was persisted. */
  | "AI_INVALID_OUTPUT"
  | "INTERNAL_ERROR";

/**
 * Uniform error envelope. `details` is optional and additive — used for
 * documented conflict payloads (e.g. `existingId` on 409 duplicate
 * responses, W1.3/W3.3). It never carries driver text or stack traces.
 */
export type ApiErrorBody = {
  error: {
    code: AppErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
};
