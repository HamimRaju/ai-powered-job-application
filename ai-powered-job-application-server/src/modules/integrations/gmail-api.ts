import { z } from "zod";
import { GMAIL_READONLY_SCOPE } from "../../contracts/gmail";

/**
 * Minimal, dependency-injected Gmail API client (Step 23).
 *
 * - Every request goes to a **fixed Google host** — no URL is derived from
 *   user input (SECURITY §6.10).
 * - Every upstream payload is re-validated with Zod before use: Gmail
 *   responses are untrusted external input.
 * - Message fetches use `format=metadata` (headers + snippet only). Full
 *   bodies and attachment bytes are never requested, returned, or stored;
 *   MIME parts are walked only for attachment *metadata* when a payload
 *   happens to carry part structure.
 * - Transient failures get a bounded retry (max 3 attempts) inside the
 *   client for idempotent GETs. Token exchange is never retried blindly:
 *   authorization codes are single-use.
 * - Error messages are hand-written and contain no response bodies,
 *   provider descriptions, or credentials.
 */
export const GMAIL_API_BASE_URL = "https://gmail.googleapis.com/gmail/v1";
export const GMAIL_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GMAIL_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GMAIL_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

/** `messages.list`/`history.list` page sizes and per-run page caps. */
export const GMAIL_LIST_PAGE_SIZE = 100;
export const GMAIL_MAX_LIST_PAGES = 10;
export const GMAIL_HISTORY_PAGE_SIZE = 100;
export const GMAIL_MAX_HISTORY_PAGES = 10;

/** Initial/resync lookback window (D-05): last 15 days only. */
export const GMAIL_INITIAL_QUERY = "newer_than:15d";

/** Headers requested for every metadata fetch (never bodies). */
export const GMAIL_METADATA_HEADERS = [
  "From",
  "To",
  "Cc",
  "Subject",
  "Date",
  "Message-ID",
] as const;

export type GmailErrorKind =
  | "unauthorized"
  | "invalid_grant"
  | "rate_limited"
  | "expired_history"
  | "network"
  | "provider_error"
  | "invalid_response"
  | "bad_request";

export class GmailApiError extends Error {
  readonly kind: GmailErrorKind;
  readonly status: number | null;
  /** Safe, fixed provider reason code (never a response body). */
  readonly providerCode: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(
    kind: GmailErrorKind,
    message: string,
    options: {
      status?: number | null;
      providerCode?: string | null;
      retryAfterSeconds?: number | null;
    } = {},
  ) {
    super(message);
    this.name = "GmailApiError";
    this.kind = kind;
    this.status = options.status ?? null;
    this.providerCode = options.providerCode ?? null;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
  }
}

export type GmailTokenResponse = {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number | null;
  scope: string[];
  tokenType: string;
};

export type GmailProfile = {
  emailAddress: string;
  messagesTotal: number | null;
  threadsTotal: number | null;
  historyId: string;
};

export type GmailMessageRef = {
  id: string;
  threadId: string;
};

export type GmailAttachmentMeta = {
  name: string;
  mimeType: string;
  sizeBytes: number;
};

/** Normalized metadata view of one message — never body content. */
export type GmailMessagePayload = {
  id: string;
  threadId: string;
  historyId: string | null;
  internalDate: Date | null;
  labelIds: string[];
  snippet: string;
  from: string;
  fromName: string | null;
  to: string[];
  cc: string[];
  subject: string;
  rfcMessageId: string | null;
  attachmentMeta: GmailAttachmentMeta[];
};

export type GmailHistoryRecord = {
  id: string;
  added: GmailMessageRef[];
  deleted: GmailMessageRef[];
};

export type GmailHistoryPage = {
  records: GmailHistoryRecord[];
  nextPageToken: string | null;
  historyId: string;
};

export type GmailClient = {
  buildAuthorizeUrl(input: {
    clientId: string;
    redirectUri: string;
    state: string;
    /** Defaults to the readonly scope; send authorization adds gmail.send. */
    scope?: string;
    includeGrantedScopes?: boolean;
  }): string;
  exchangeCode(input: {
    clientId: string;
    clientSecret: string;
    code: string;
    redirectUri: string;
  }): Promise<GmailTokenResponse>;
  refreshAccessToken(input: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  }): Promise<GmailTokenResponse>;
  /** Best-effort provider-side revocation; never throws. */
  revokeToken(accessToken: string): Promise<boolean>;
  fetchProfile(accessToken: string): Promise<GmailProfile>;
  listMessages(
    accessToken: string,
    input: {
      query: string;
      maxResults: number;
      pageToken?: string | null;
    },
  ): Promise<{
    messages: GmailMessageRef[];
    nextPageToken: string | null;
    resultSizeEstimate: number | null;
  }>;
  fetchMessageMetadata(
    accessToken: string,
    messageId: string,
  ): Promise<GmailMessagePayload>;
  listHistory(
    accessToken: string,
    input: {
      startHistoryId: string;
      maxResults: number;
      pageToken?: string | null;
    },
  ): Promise<GmailHistoryPage>;
  /**
   * One `messages.send` call with a pre-encoded RFC 2822 `raw` message.
   * Never retried by the client: Gmail offers no idempotency key, so a
   * retry after an uncertain outcome could duplicate the email.
   */
  sendMessage(
    accessToken: string,
    input: { raw: string },
  ): Promise<{ id: string; threadId: string }>;
};

/* ------------------------------------------------------------------ *
 * Upstream payload schemas (untrusted input)
 * ------------------------------------------------------------------ */

const tokenResponseSchema = z.object({
  access_token: z.string().min(1).max(8192),
  token_type: z.string().max(64).optional(),
  scope: z.string().max(4096).optional(),
  refresh_token: z.string().max(8192).optional(),
  expires_in: z.number().int().positive().max(86400).optional(),
});

const tokenErrorSchema = z.object({
  error: z.string().max(200),
});

const profileSchema = z.object({
  emailAddress: z.string().min(3).max(320),
  messagesTotal: z.number().int().min(0).optional(),
  threadsTotal: z.number().int().min(0).optional(),
  historyId: z.string().min(1).max(64),
});

const messageRefSchema = z.object({
  id: z.string().min(1).max(200),
  threadId: z.string().min(1).max(200),
});

const listMessagesSchema = z.object({
  messages: z.array(messageRefSchema).max(500).optional(),
  nextPageToken: z.string().max(4096).optional(),
  resultSizeEstimate: z.number().int().min(0).optional(),
});

const headerSchema = z.object({
  name: z.string().max(200),
  value: z.string().max(8192),
});

const messagePartSchema: z.ZodType<{
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { size?: number | string; attachmentId?: string };
  parts?: unknown[];
}> = z.lazy(() =>
  z.object({
    mimeType: z.string().max(200).optional(),
    filename: z.string().max(1024).optional(),
    headers: z.array(headerSchema).max(200).optional(),
    body: z
      .object({
        size: z.union([z.number(), z.string()]).optional(),
        attachmentId: z.string().max(200).optional(),
      })
      .passthrough()
      .optional(),
    parts: z.array(messagePartSchema).max(200).optional(),
  }),
);

const messageSchema = z.object({
  id: z.string().min(1).max(200),
  threadId: z.string().min(1).max(200),
  labelIds: z.array(z.string().max(200)).max(100).optional(),
  snippet: z.string().max(20000).optional(),
  historyId: z.string().max(64).optional(),
  internalDate: z.string().max(32).optional(),
  payload: messagePartSchema.optional(),
});

const historyRecordSchema = z.object({
  id: z.string().max(64).optional(),
  messagesAdded: z
    .array(z.object({ message: messageRefSchema.optional() }))
    .max(1000)
    .optional(),
  messagesDeleted: z
    .array(z.object({ message: messageRefSchema.optional() }))
    .max(1000)
    .optional(),
});

const historyListSchema = z.object({
  history: z.array(historyRecordSchema).max(500).optional(),
  nextPageToken: z.string().max(4096).optional(),
  historyId: z.string().min(1).max(64),
});

const apiErrorSchema = z.object({
  error: z.object({
    code: z.number().optional(),
    message: z.string().max(500).optional(),
    errors: z
      .array(
        z.object({
          reason: z.string().max(200).optional(),
          message: z.string().max(500).optional(),
        }),
      )
      .max(10)
      .optional(),
  }),
});

/* ------------------------------------------------------------------ *
 * Header text helpers (RFC 2047 decoding + control stripping)
 * ------------------------------------------------------------------ */

function decodeMimeWords(value: string): string {
  return value.replace(/=\?([^?\s]+)\?([bBqQ])\?([^?]*)\?=/g, (_m, charsetRaw, encRaw, textRaw) => {
    const charset = String(charsetRaw).trim().toLowerCase() || "utf-8";
    const encoding = String(encRaw).toUpperCase();
    const text = String(textRaw);
    try {
      let bytes: Buffer;
      if (encoding === "B") {
        bytes = Buffer.from(text, "base64");
      } else {
        const hex = text.replace(/_/g, " ").replace(/=([0-9A-Fa-f]{2})/g, (_mm, h) => String.fromCharCode(parseInt(h, 16)));
        bytes = Buffer.from(hex, "binary");
      }
      return new TextDecoder(charset).decode(bytes);
    } catch {
      return text;
    }
  });
}

function sanitizeText(value: string, max: number): string {
  const decoded = decodeMimeWords(value);
  const cleaned = decoded
    // Strip C0/C1 controls (keep ordinary whitespace, then collapse it).
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, max);
}

/** Split an address list on top-level commas (outside quotes/angles). */
function splitAddressList(value: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inQuote = false;
  let angleDepth = 0;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '"' && value[i - 1] !== "\\") inQuote = !inQuote;
    if (!inQuote) {
      if (ch === "<") angleDepth += 1;
      else if (ch === ">") angleDepth = Math.max(0, angleDepth - 1);
      else if (ch === "," && angleDepth === 0) {
        parts.push(current);
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

const EMAIL_RE = /([A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,})/;

export type ParsedAddress = { email: string; name: string | null };

export function parseAddressList(raw: string | undefined): ParsedAddress[] {
  if (!raw) return [];
  const out: ParsedAddress[] = [];
  for (const part of splitAddressList(raw)) {
    const match = EMAIL_RE.exec(part);
    if (!match) continue;
    const email = match[1].toLowerCase();
    let name = part.slice(0, match.index).trim().replace(/<$/, "").trim();
    name = name.replace(/^"|"$/g, "").trim();
    out.push({
      email,
      name: name && name.toLowerCase() !== email ? sanitizeText(name, 200) : null,
    });
    if (out.length >= 20) break;
  }
  return out;
}

type RawPart = {
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { size?: number | string };
  parts?: unknown[];
};

/**
 * Collect attachment *metadata* only. Body data is deliberately never read
 * into the result — with `format=metadata` Gmail returns no parts at all,
 * so production rows normally carry an empty list.
 */
function collectAttachmentMeta(part: RawPart | undefined, depth = 0): GmailAttachmentMeta[] {
  if (!part || depth > 10) return [];
  const found: GmailAttachmentMeta[] = [];
  if (part.filename) {
    const sizeRaw = typeof part.body?.size === "number" ? part.body.size : Number(part.body?.size ?? 0);
    found.push({
      name: sanitizeText(part.filename, 255),
      mimeType: sanitizeText(part.mimeType ?? "application/octet-stream", 120) || "application/octet-stream",
      sizeBytes: Number.isFinite(sizeRaw) && sizeRaw > 0 ? Math.min(Math.floor(sizeRaw), Number.MAX_SAFE_INTEGER) : 0,
    });
  }
  if (Array.isArray(part.parts)) {
    for (const child of part.parts as RawPart[]) {
      found.push(...collectAttachmentMeta(child, depth + 1));
      if (found.length >= 20) break;
    }
  }
  return found.slice(0, 20);
}

function parseRetryAfter(headers: Headers): number | null {
  const raw = headers.get("retry-after");
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.floor(seconds);
  const when = Date.parse(raw);
  if (!Number.isNaN(when)) {
    return Math.max(0, Math.floor((when - Date.now()) / 1000));
  }
  return null;
}

function parseScope(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw.split(/\s+/).map((v) => v.trim()).filter(Boolean);
}

function parseTokenResponse(payload: unknown): GmailTokenResponse {
  const parsed = tokenResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new GmailApiError("invalid_response", "Google returned an unreadable token response.");
  }
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token ?? null,
    expiresIn: parsed.data.expires_in ?? null,
    scope: parseScope(parsed.data.scope),
    tokenType: parsed.data.token_type ?? "Bearer",
  };
}

function tokenErrorKind(providerCode: string | null, status: number): GmailErrorKind {
  if (providerCode === "invalid_grant") return "invalid_grant";
  if (status === 401) return "unauthorized";
  return "bad_request";
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type GmailHttpClientOptions = {
  fetchImpl?: FetchLike;
  sleepImpl?: (ms: number) => Promise<void>;
  apiBaseUrl?: string;
};

const MAX_GET_ATTEMPTS = 3;

/**
 * Build an RFC 2822 plain-text message and base64url-encode it for
 * `messages.send`. Header values are CR/LF-stripped (header-injection
 * guard); non-ASCII subjects use RFC 2047 encoded-words. The body is sent
 * as UTF-8 text — no HTML, no attachments (Step 24 follow-ups are text).
 */
export function buildGmailRawMessage(input: {
  from: string;
  to: string;
  subject: string;
  body: string;
}): string {
  const cleanHeader = (value: string) => value.replace(/[\r\n]+/g, " ").trim();
  const subject = cleanHeader(input.subject);
  const encodedSubject = /^[\x20-\x7E]*$/.test(subject)
    ? subject
    : `=?UTF-8?B?${Buffer.from(subject, "utf8").toString("base64")}?=`;
  const body = input.body.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n");
  const mime = [
    `From: ${cleanHeader(input.from)}`,
    `To: ${cleanHeader(input.to)}`,
    `Subject: ${encodedSubject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    body,
  ].join("\r\n");
  return Buffer.from(mime, "utf8").toString("base64url");
}

export function createGmailHttpClient(
  options: GmailHttpClientOptions = {},
): GmailClient {
  const fetchImpl: FetchLike =
    options.fetchImpl ?? ((input, init) => fetch(input, init));
  const sleepImpl =
    options.sleepImpl ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const apiBaseUrl = (options.apiBaseUrl ?? GMAIL_API_BASE_URL).replace(/\/$/, "");

  function apiHeaders(accessToken: string): Record<string, string> {
    return {
      Accept: "application/json",
      Authorization: `Bearer ${accessToken}`,
    };
  }

  function classifyHttpError(
    status: number,
    headers: Headers,
    payload: unknown,
    fallback: string,
  ): GmailApiError {
    const parsed = apiErrorSchema.safeParse(payload);
    const reason = parsed.success ? (parsed.data.error.errors?.[0]?.reason ?? null) : null;
    const retryAfterSeconds = parseRetryAfter(headers);
    const rateLimited =
      status === 429 ||
      reason === "userRateLimitExceeded" ||
      reason === "rateLimitExceeded" ||
      reason === "quotaExceeded";
    if (status === 401) {
      return new GmailApiError("unauthorized", "Google no longer accepts this connection.", {
        status,
        providerCode: reason,
        retryAfterSeconds,
      });
    }
    if (rateLimited) {
      return new GmailApiError("rate_limited", "Google is rate limiting requests right now.", {
        status,
        providerCode: reason,
        retryAfterSeconds,
      });
    }
    if (status === 404) {
      return new GmailApiError("provider_error", fallback, {
        status,
        providerCode: reason,
        retryAfterSeconds,
      });
    }
    return new GmailApiError(
      status >= 500 ? "provider_error" : "bad_request",
      fallback,
      { status, providerCode: reason, retryAfterSeconds },
    );
  }

  function isRetryable(error: GmailApiError): boolean {
    return (
      error.kind === "network" ||
      error.kind === "rate_limited" ||
      (error.status !== null && error.status >= 500)
    );
  }

  async function requestJson(
    path: string,
    accessToken: string,
    fallback: string,
  ): Promise<unknown> {
    let lastError: GmailApiError | null = null;
    for (let attempt = 1; attempt <= MAX_GET_ATTEMPTS; attempt += 1) {
      let response: Response;
      try {
        response = await fetchImpl(`${apiBaseUrl}${path}`, {
          method: "GET",
          headers: apiHeaders(accessToken),
        });
      } catch {
        lastError = new GmailApiError(
          "network",
          "Google could not be reached. Check your connection and try again.",
        );
        if (attempt < MAX_GET_ATTEMPTS) {
          await sleepImpl(Math.min(250 * 2 ** (attempt - 1), 2000));
          continue;
        }
        throw lastError;
      }

      if (response.ok) {
        return response.json().catch(() => null);
      }

      const payload: unknown = await response.json().catch(() => null);
      const error = classifyHttpError(response.status, response.headers, payload, fallback);
      lastError = error;
      if (isRetryable(error) && attempt < MAX_GET_ATTEMPTS) {
        const backoffMs = Math.min(
          (error.retryAfterSeconds ?? 0) * 1000 || 250 * 2 ** (attempt - 1),
          30_000,
        );
        await sleepImpl(backoffMs);
        continue;
      }
      throw error;
    }
    throw lastError ?? new GmailApiError("network", fallback);
  }

  async function postToken(
    body: URLSearchParams,
    fallback: string,
  ): Promise<GmailTokenResponse> {
    let response: Response;
    try {
      response = await fetchImpl(GMAIL_TOKEN_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      });
    } catch {
      throw new GmailApiError(
        "network",
        "Google could not be reached. Check your connection and try again.",
      );
    }
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const parsed = tokenErrorSchema.safeParse(payload);
      const providerCode = parsed.success ? parsed.data.error : null;
      throw new GmailApiError(
        tokenErrorKind(providerCode, response.status),
        fallback,
        { status: response.status, providerCode },
      );
    }
    if (payload && typeof payload === "object" && "error" in payload) {
      const parsed = tokenErrorSchema.safeParse(payload);
      const providerCode = parsed.success ? parsed.data.error : null;
      throw new GmailApiError(tokenErrorKind(providerCode, response.status), fallback, {
        status: response.status,
        providerCode,
      });
    }
    return parseTokenResponse(payload);
  }

  return {
    buildAuthorizeUrl({ clientId, redirectUri, state, scope, includeGrantedScopes }) {
      const url = new URL(GMAIL_AUTH_URL);
      url.searchParams.set("client_id", clientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", scope ?? GMAIL_READONLY_SCOPE);
      // Offline access is required so sync can refresh without the user
      // present; prompt=consent ensures a refresh token is issued on
      // reconnect even when consent was granted before.
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("prompt", "consent");
      if (includeGrantedScopes) url.searchParams.set("include_granted_scopes", "true");
      url.searchParams.set("state", state);
      return url.toString();
    },

    async exchangeCode({ clientId, clientSecret, code, redirectUri }) {
      return postToken(
        new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
        "Google rejected the authorization exchange.",
      );
    },

    async refreshAccessToken({ clientId, clientSecret, refreshToken }) {
      return postToken(
        new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: "refresh_token",
        }),
        "Google could not refresh the connection.",
      );
    },

    async revokeToken(accessToken) {
      try {
        const response = await fetchImpl(GMAIL_REVOKE_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: accessToken }).toString(),
        });
        return response.ok;
      } catch {
        return false;
      }
    },

    async fetchProfile(accessToken) {
      const payload = await requestJson(
        "/users/me/profile",
        accessToken,
        "Google account details could not be read.",
      );
      const parsed = profileSchema.safeParse(payload);
      if (!parsed.success) {
        throw new GmailApiError("invalid_response", "Google returned an unreadable account payload.");
      }
      return {
        emailAddress: parsed.data.emailAddress.toLowerCase(),
        messagesTotal: parsed.data.messagesTotal ?? null,
        threadsTotal: parsed.data.threadsTotal ?? null,
        historyId: parsed.data.historyId,
      };
    },

    async listMessages(accessToken, { query, maxResults, pageToken }) {
      const params = new URLSearchParams({
        q: query,
        maxResults: String(maxResults),
        includeSpamTrash: "false",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const payload = await requestJson(
        `/users/me/messages?${params.toString()}`,
        accessToken,
        "Gmail messages could not be listed.",
      );
      const parsed = listMessagesSchema.safeParse(payload);
      if (!parsed.success) {
        throw new GmailApiError("invalid_response", "Google returned an unreadable message list.");
      }
      return {
        messages: (parsed.data.messages ?? []).map((m) => ({ id: m.id, threadId: m.threadId })),
        nextPageToken: parsed.data.nextPageToken ?? null,
        resultSizeEstimate: parsed.data.resultSizeEstimate ?? null,
      };
    },

    async fetchMessageMetadata(accessToken, messageId) {
      const params = new URLSearchParams({ format: "metadata" });
      for (const header of GMAIL_METADATA_HEADERS) params.append("metadataHeaders", header);
      const payload = await requestJson(
        `/users/me/messages/${encodeURIComponent(messageId)}?${params.toString()}`,
        accessToken,
        "A Gmail message could not be read.",
      );
      const parsed = messageSchema.safeParse(payload);
      if (!parsed.success) {
        throw new GmailApiError("invalid_response", "Google returned an unreadable message.");
      }
      const headers = new Map<string, string>();
      for (const header of parsed.data.payload?.headers ?? []) {
        const key = header.name.toLowerCase();
        if (!headers.has(key)) headers.set(key, header.value);
      }
      const fromAddresses = parseAddressList(headers.get("from"));
      const internalMs = parsed.data.internalDate ? Number(parsed.data.internalDate) : NaN;
      let internalDate: Date | null = Number.isFinite(internalMs) ? new Date(internalMs) : null;
      if (!internalDate) {
        const dateHeader = headers.get("date");
        const parsedDate = dateHeader ? Date.parse(dateHeader) : NaN;
        internalDate = Number.isNaN(parsedDate) ? null : new Date(parsedDate);
      }
      const rfcRaw = headers.get("message-id");
      return {
        id: parsed.data.id,
        threadId: parsed.data.threadId,
        historyId: parsed.data.historyId ?? null,
        internalDate,
        labelIds: parsed.data.labelIds ?? [],
        snippet: sanitizeText(parsed.data.snippet ?? "", 20000),
        from: fromAddresses[0]?.email ?? "",
        fromName: fromAddresses[0]?.name ?? null,
        to: parseAddressList(headers.get("to")).map((a) => a.email),
        cc: parseAddressList(headers.get("cc")).map((a) => a.email),
        subject: sanitizeText(headers.get("subject") ?? "", 500),
        rfcMessageId: rfcRaw ? sanitizeText(rfcRaw, 320) || null : null,
        attachmentMeta: collectAttachmentMeta(parsed.data.payload as RawPart | undefined),
      };
    },

    async listHistory(accessToken, { startHistoryId, maxResults, pageToken }) {
      const params = new URLSearchParams({
        startHistoryId,
        maxResults: String(maxResults),
      });
      params.append("historyTypes", "messageAdded");
      params.append("historyTypes", "messageDeleted");
      if (pageToken) params.set("pageToken", pageToken);
      let payload: unknown;
      try {
        payload = await requestJson(
          `/users/me/history?${params.toString()}`,
          accessToken,
          "Gmail changes could not be listed.",
        );
      } catch (error) {
        // Google returns 404 when startHistoryId is outside the retained
        // history window — the documented full-resync signal.
        if (error instanceof GmailApiError && error.status === 404) {
          throw new GmailApiError(
            "expired_history",
            "The Gmail sync cursor expired. A bounded resync is required.",
            { status: 404, providerCode: error.providerCode },
          );
        }
        throw error;
      }
      const parsed = historyListSchema.safeParse(payload);
      if (!parsed.success) {
        throw new GmailApiError("invalid_response", "Google returned an unreadable history.");
      }
      const records: GmailHistoryRecord[] = (parsed.data.history ?? []).map((record) => ({
        id: record.id ?? "",
        added: (record.messagesAdded ?? [])
          .map((entry) => entry.message)
          .filter((m): m is GmailMessageRef => Boolean(m?.id && m?.threadId)),
        deleted: (record.messagesDeleted ?? [])
          .map((entry) => entry.message)
          .filter((m): m is GmailMessageRef => Boolean(m?.id && m?.threadId)),
      }));
      return {
        records,
        nextPageToken: parsed.data.nextPageToken ?? null,
        historyId: parsed.data.historyId,
      };
    },

    async sendMessage(accessToken, { raw }) {
      let response: Response;
      try {
        response = await fetchImpl(`${apiBaseUrl}/users/me/messages/send`, {
          method: "POST",
          headers: {
            ...apiHeaders(accessToken),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ raw }),
        });
      } catch {
        // A network failure after submit is *uncertain* — the caller must
        // record `unknown`, never blindly retry a non-idempotent send.
        throw new GmailApiError(
          "network",
          "Google could not be reached while sending.",
        );
      }
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        throw classifyHttpError(
          response.status,
          response.headers,
          payload,
          "Gmail rejected the message.",
        );
      }
      const parsed = z
        .object({
          id: z.string().min(1).max(200),
          threadId: z.string().min(1).max(200).optional(),
        })
        .safeParse(payload);
      if (!parsed.success) {
        // Accepted-or-not is unknowable from a garbled 2xx — treat as
        // uncertain so the caller records `unknown`, not `sent`.
        throw new GmailApiError(
          "invalid_response",
          "Google returned an unreadable send response.",
          { status: response.status },
        );
      }
      return {
        id: parsed.data.id,
        threadId: parsed.data.threadId ?? parsed.data.id,
      };
    },
  };
}
