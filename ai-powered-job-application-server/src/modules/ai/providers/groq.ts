import {
  invalidOutputFailure,
  providerFailureFromHttp,
  providerFailureFromTimeout,
  toProviderFailure,
} from "../provider-errors";
import type {
  AiCallParams,
  AiCallResult,
  AiProvider,
} from "../types";

/**
 * Groq (GroqCloud) OpenAI-compatible chat-completions adapter.
 *
 * - Structured outputs: strict JSON Schema via `response_format` so the model
 *   must answer in the exact shape Zod validates afterwards (§7.1 two-layer
 *   validation). The Zod schema is still the authority — the provider-side
 *   schema only reduces the chance of a validation miss.
 * - Timeout: AbortController per call (INTEGRATIONS §5.5).
 * - Retries: never here. The service layer owns the bounded retry policy so
 *   every attempt can be logged to `aiGenerations`.
 * - The API key is only ever placed in the Authorization header; it is never
 *   part of an error message.
 */

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export type GroqProviderOptions = {
  apiKey: string;
  model: string;
  baseUrl?: string;
  timeoutMs: number;
  /** Injected in tests; defaults to global fetch. */
  fetchImpl?: FetchLike;
};

type JsonSchema = Record<string, unknown>;

function stripSchema(schema: JsonSchema): JsonSchema {
  // `$schema` is valid JSON Schema but unnecessary for the provider.
  const rest: JsonSchema = { ...schema };
  delete rest.$schema;
  return rest;
}

function readContent(raw: unknown): string | null {
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    const text = raw
      .map((part) =>
        typeof part === "object" &&
        part !== null &&
        "text" in part &&
        typeof (part as { text?: unknown }).text === "string"
          ? (part as { text: string }).text
          : "",
      )
      .join("");
    return text || null;
  }
  return null;
}

export function createGroqProvider(options: GroqProviderOptions): AiProvider {
  const baseUrl = (options.baseUrl ?? "https://api.groq.com/openai/v1").replace(
    /\/+$/,
    "",
  );
  const fetchImpl: FetchLike =
    options.fetchImpl ?? ((input, init) => fetch(input, init));

  return {
    name: "groq",
    model: options.model,

    async complete(params: AiCallParams): Promise<AiCallResult> {
      const startedAt = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs);

      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify({
            model: options.model,
            messages: [
              { role: "system", content: params.system },
              { role: "user", content: params.user },
            ],
            temperature: 0.2,
            response_format: {
              type: "json_schema",
              json_schema: {
                name: params.jsonSchemaName,
                schema: stripSchema(params.jsonSchema),
                strict: true,
              },
            },
          }),
          signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          throw providerFailureFromTimeout();
        }
        throw toProviderFailure(error);
      } finally {
        clearTimeout(timer);
      }

      if (!response.ok) {
        throw providerFailureFromHttp(
          response.status,
          response.headers.get("retry-after"),
        );
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        // A 2xx with an unparseable body is a provider-side fault, but it is
        // NOT a network error — never classify it as retryable.
        throw invalidOutputFailure("unparseable");
      }

      const message = (
        payload as {
          choices?: Array<{ message?: { content?: unknown } }>;
          usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
          model?: unknown;
        } | null)?.choices?.[0]?.message;

      const text = readContent(message?.content);
      if (text === null) {
        throw invalidOutputFailure("unparseable");
      }

      let content: unknown;
      try {
        content = JSON.parse(text);
      } catch {
        throw invalidOutputFailure("unparseable");
      }

      const usage = (payload as { usage?: Record<string, unknown> } | null)
        ?.usage;
      const inputTokens =
        typeof usage?.prompt_tokens === "number" ? usage.prompt_tokens : null;
      const outputTokens =
        typeof usage?.completion_tokens === "number"
          ? usage.completion_tokens
          : null;
      const echoedModel = (payload as { model?: unknown } | null)?.model;

      return {
        content,
        usage: {
          inputTokens,
          outputTokens,
          latencyMs: Date.now() - startedAt,
        },
        model: typeof echoedModel === "string" ? echoedModel : options.model,
        requestId: response.headers.get("x-groq-request-id"),
      };
    },
  };
}
