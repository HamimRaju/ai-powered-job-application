import { z } from "zod";

/**
 * Two-layer output validation (DATABASE_SCHEMA §7.1):
 *
 * 1. The provider's structured-output mode receives a strict JSON Schema
 *    converted from the same Zod schema that validates afterwards — this
 *    only makes a mismatch less likely; Zod remains the authority.
 * 2. Every model response is parsed with `safeParse` here. A failure is
 *    NEVER persisted as a success — the caller records a
 *    `validation_failed` usage row and surfaces `AI_INVALID_OUTPUT`.
 *
 * Converted schemas are cached per Zod schema instance (module-level
 * singletons), so conversion cost is paid once per process.
 */

const jsonSchemaCache = new Map<z.ZodType, Record<string, unknown>>();

/**
 * Strict JSON Schema for the provider's structured-output mode. `$schema`
 * is stripped (valid JSON Schema but rejected by some providers' strict
 * mode); the schema name is passed separately in the request wrapper.
 */
export function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const cached = jsonSchemaCache.get(schema);
  if (cached) return cached;
  const converted = z.toJSONSchema(schema, { io: "output" }) as Record<
    string,
    unknown
  >;
  const result: Record<string, unknown> = { ...converted };
  delete result.$schema;
  jsonSchemaCache.set(schema, result);
  return result;
}

export type ModelParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; issues: string[] };

export function parseModelOutput<T>(
  schema: z.ZodType<T>,
  content: unknown,
): ModelParseResult<T> {
  const parsed = schema.safeParse(content);
  if (parsed.success) return { ok: true, data: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues
      .map((issue) => issue.path.join(".") || "(root)")
      .slice(0, 8),
  };
}
