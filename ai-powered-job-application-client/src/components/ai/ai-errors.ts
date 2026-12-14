import { ApiRequestError } from '@/lib/api';

export type AiUiError = {
  code: string;
  message: string;
  retryAfterSeconds: number | null;
};

/**
 * Maps API errors to honest, user-facing AI messages. Never surfaces
 * provider internals — the server already normalizes them; this only adds
 * product-level wording and extracts a reliably-known retry time (present
 * only when the server could determine one).
 */
export function describeAiError(caught: unknown): AiUiError {
  const request =
    caught instanceof ApiRequestError
      ? caught
      : caught instanceof Error &&
          'code' in caught &&
          'status' in caught &&
          typeof (caught as { code: unknown }).code === 'string'
        ? (caught as ApiRequestError)
        : null;

  if (!request) {
    return {
      code: 'INTERNAL_ERROR',
      message:
        caught instanceof Error
          ? caught.message
          : 'Something went wrong. Please try again.',
      retryAfterSeconds: null,
    };
  }

  const retryAfter =
    typeof request.details?.retryAfterSeconds === 'number'
      ? request.details.retryAfterSeconds
      : null;

  const messages: Record<string, string> = {
    AI_NOT_CONFIGURED:
      'AI is not configured on this server, so no AI action can run. Everything else in the app keeps working without it.',
    AI_CONSENT_REQUIRED:
      'Consent for external AI processing is required before this action.',
    AI_QUOTA_EXCEEDED:
      'The free-tier allowance was reached, so no AI call was made.',
    AI_RATE_LIMITED:
      'The provider rate limit was reached. No call was made — try again shortly.',
    AI_TIMEOUT: 'The AI provider timed out. Nothing was saved — try again.',
    AI_PROVIDER_UNAVAILABLE:
      'The AI provider is unavailable right now. Nothing was saved — try again later.',
    AI_MODEL_UNAVAILABLE:
      'The configured AI model is unavailable. Check the server model setting.',
    AI_INVALID_OUTPUT:
      'The AI response failed validation, so nothing was saved. Try again.',
  };

  let message = messages[request.code] ?? request.message;

  if (request.code === 'CONFLICT' && request.details?.requiresProfile) {
    message = 'Create your profile first — the analysis needs verified data.';
  } else if (request.code === 'CONFLICT' && request.details?.requiresApplication) {
    message = 'Start an application for this job first.';
  } else if (request.code === 'CONFLICT' && request.details?.requiresArtifact) {
    message = 'Generate the tailored CV draft first.';
  } else if (request.code === 'NOT_FOUND') {
    message = request.message;
  }

  return { code: request.code, message, retryAfterSeconds: retryAfter };
}

export function isConsentError(caught: unknown): boolean {
  return (
    caught instanceof ApiRequestError && caught.code === 'AI_CONSENT_REQUIRED'
  );
}

/** "in 5m 30s" / "in 45s" from a reliably-known retry time. */
export function formatRetryAfter(seconds: number): string {
  if (seconds < 60) return `in ${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `in ${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `in ${hours}h ${rest}m` : `in ${hours}h`;
}
