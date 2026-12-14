/**
 * Opaque cursor helpers for the stable cursor-based pagination used by the
 * list endpoints (jobs, applications). A cursor encodes the current sort-key
 * value plus the document id so the next page is a strict, stable continuation
 * even when sort values tie or change between requests.
 */

export type CursorPayload = {
  /** Sort-key value: ISO date string, plain string, or null (absent field). */
  v: string | null;
  /** Tie-breaker document id (24-hex). */
  i: string;
};

export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

/**
 * Returns null for malformed input; callers translate that into a
 * 400 VALIDATION_ERROR (never a first-page fallback, which could loop).
 */
export function decodeCursor(raw: string): CursorPayload | null {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    );
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "v" in parsed &&
      "i" in parsed
    ) {
      const { v, i } = parsed as { v: unknown; i: unknown };
      const value = v === null ? null : typeof v === "string" ? v : null;
      if (value === null && v !== null) return null;
      if (typeof i === "string" && /^[0-9a-fA-F]{24}$/.test(i)) {
        return { v: value, i: i.toLowerCase() };
      }
    }
    return null;
  } catch {
    return null;
  }
}
