import { AppError } from "../../errors";
import type { AiProviderLimits } from "./provider-config";
import type { UsageRepository } from "./usage.repository";

/**
 * Best-effort LOCAL quota gate (DATABASE_SCHEMA §5.4, INTEGRATIONS §5.4).
 *
 * The provider is authoritative; this gate only prevents obviously-wasted
 * calls when we already know the answer is "no" (burst or daily budget
 * spent locally). It counts `aiGenerations` rows — one row is written per
 * provider HTTP attempt, so rows ≈ requests, including failed ones.
 *
 * Windows are rolling (last 60s / last 24h) computed from OUR clock; the
 * provider's own reset schedule may differ, so:
 *   - a local RATE-LIMIT rejection reports the reliably-known window reset
 *     (our clock) as `retryAfterSeconds`;
 *   - a local DAILY-budget rejection reports NO retry time — the provider's
 *     reset timezone is not something we can reliably know (never invent).
 */

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

function rateLimitError(retryAfterSeconds: number, message: string): AppError {
  return new AppError("AI_RATE_LIMITED", message, 429, { retryAfterSeconds });
}

function quotaError(message: string): AppError {
  return new AppError("AI_QUOTA_EXCEEDED", message, 429);
}

export async function checkLocalQuota(
  usage: UsageRepository,
  userId: string,
  limits: AiProviderLimits,
  now: Date,
): Promise<void> {
  const rows = await usage.listSince(userId, new Date(now.getTime() - DAY_MS));
  const minuteAgo = now.getTime() - MINUTE_MS;
  const inLastMinute = rows.filter((row) => row.createdAt.getTime() >= minuteAgo);

  if (inLastMinute.length >= limits.requestsPerMinute) {
    const oldest = Math.min(...inLastMinute.map((row) => row.createdAt.getTime()));
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + MINUTE_MS - now.getTime()) / 1000),
    );
    throw rateLimitError(
      retryAfterSeconds,
      "The local request-rate limit was reached. Try again in a moment.",
    );
  }

  if (limits.tokensPerMinute) {
    const tokens = inLastMinute.reduce(
      (sum, row) =>
        sum +
        (row.usage?.promptTokens ?? 0) +
        (row.usage?.completionTokens ?? 0),
      0,
    );
    if (tokens >= limits.tokensPerMinute) {
      const oldest = Math.min(
        ...inLastMinute.map((row) => row.createdAt.getTime()),
      );
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + MINUTE_MS - now.getTime()) / 1000),
      );
      throw rateLimitError(
        retryAfterSeconds,
        "The local token-rate limit was reached. Try again in a moment.",
      );
    }
  }

  if (rows.length >= limits.requestsPerDay) {
    // No retry time: our rolling window and the provider's reset schedule
    // are not aligned, so any number here would be a guess.
    throw quotaError(
      "The local daily request budget for this AI provider is used up. Try again later.",
    );
  }

  if (limits.tokensPerDay) {
    const tokens = rows.reduce(
      (sum, row) =>
        sum +
        (row.usage?.promptTokens ?? 0) +
        (row.usage?.completionTokens ?? 0),
      0,
    );
    if (tokens >= limits.tokensPerDay) {
      throw quotaError(
        "The local daily token budget for this AI provider is used up. Try again later.",
      );
    }
  }
}
