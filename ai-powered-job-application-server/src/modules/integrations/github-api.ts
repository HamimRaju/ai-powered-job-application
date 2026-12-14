import { z } from "zod";
import type { GitHubAccess } from "../../contracts/integrations";

/**
 * Minimal, dependency-injected GitHub REST client (INTEGRATIONS §4, §4.9).
 *
 * - Every request goes to a **fixed, configured host** (`api.github.com` /
 *   `github.com`) — no URL is ever derived from user input (SECURITY §2.7).
 * - Every upstream payload is re-validated with Zod before use: GitHub
 *   responses are untrusted external input (SECURITY §4).
 * - Rate-limit headers are read on every response and mapped into a typed
 *   error so the service can answer with a friendly 429 instead of a crash.
 * - Nothing here ever logs or returns a token; error messages are hand
 *   written and contain no response bodies, codes or credentials.
 */
export const GITHUB_API_BASE_URL = "https://api.github.com";
export const GITHUB_WEB_BASE_URL = "https://github.com";
/** Version pinned to the value referenced by the current official docs. */
export const GITHUB_API_VERSION = "2022-11-28";
/** `per_page` max is 100; the page cap bounds a manual sync run. */
export const GITHUB_MAX_PAGES = 10;
export const GITHUB_PER_PAGE = 100;

export type GitHubErrorKind =
  | "rate_limited"
  | "unauthorized"
  | "network"
  | "provider_error"
  | "invalid_response"
  | "bad_request";

export class GitHubApiError extends Error {
  readonly kind: GitHubErrorKind;
  readonly status: number | null;
  readonly resetAt: Date | null;
  readonly remaining: number | null;
  /** Safe, hand-written provider error code (never a raw response body). */
  readonly providerCode: string | null;

  constructor(
    kind: GitHubErrorKind,
    message: string,
    options: {
      status?: number | null;
      resetAt?: Date | null;
      remaining?: number | null;
      providerCode?: string | null;
    } = {},
  ) {
    super(message);
    this.name = "GitHubApiError";
    this.kind = kind;
    this.status = options.status ?? null;
    this.resetAt = options.resetAt ?? null;
    this.remaining = options.remaining ?? null;
    this.providerCode = options.providerCode ?? null;
  }
}

export type GitHubTokenResponse = {
  accessToken: string;
  tokenType: string;
  scope: string[];
  refreshToken: string | null;
  /** Seconds from now; null when the app issues non-expiring tokens. */
  expiresIn: number | null;
  refreshTokenExpiresIn: number | null;
};

export type GitHubViewer = {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  profileUrl: string | null;
};

export type GitHubRepoPayload = {
  id: number;
  name: string;
  fullName: string;
  description: string | null;
  htmlUrl: string;
  language: string | null;
  topics: string[];
  stars: number;
  isPrivate: boolean;
  isFork: boolean;
  isArchived: boolean;
  defaultBranch: string | null;
  updatedAt: Date | null;
};

export type GitHubRateLimit = {
  limit: number | null;
  remaining: number | null;
  resetAt: Date | null;
};

export type GitHubRepositoryPage = {
  items: GitHubRepoPayload[];
  rateLimit: GitHubRateLimit;
  truncated: boolean;
};

export type GitHubClient = {
  buildAuthorizeUrl(input: {
    clientId: string;
    redirectUri: string;
    state: string;
    codeChallenge: string;
    access: GitHubAccess;
  }): string;
  exchangeCode(input: {
    clientId: string;
    clientSecret: string;
    code: string;
    redirectUri: string;
    codeVerifier: string;
  }): Promise<GitHubTokenResponse>;
  refreshAccessToken(input: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  }): Promise<GitHubTokenResponse>;
  fetchViewer(accessToken: string): Promise<GitHubViewer>;
  listRepositories(
    accessToken: string,
    options: { includePrivate: boolean },
  ): Promise<GitHubRepositoryPage>;
  /** Best-effort provider-side revocation; never throws. */
  revokeToken(
    clientId: string,
    clientSecret: string,
    accessToken: string,
  ): Promise<boolean>;
};

/* ------------------------------------------------------------------ *
 * Upstream payload schemas (untrusted input — SECURITY §4)
 * ------------------------------------------------------------------ */

const tokenResponseSchema = z.object({
  access_token: z.string().min(1).max(4096),
  token_type: z.string().optional(),
  scope: z.string().optional(),
  refresh_token: z.string().max(4096).optional(),
  refresh_token_expires_in: z.number().optional(),
  expires_in: z.number().optional(),
});

const tokenErrorResponseSchema = z.object({
  error: z.string().max(200),
  error_description: z.string().max(500).optional(),
});

const viewerSchema = z.object({
  id: z.number().int().positive(),
  login: z.string().min(1).max(100),
  name: z.string().max(200).nullable().optional(),
  avatar_url: z.string().max(1000).nullable().optional(),
  html_url: z.string().max(1000).nullable().optional(),
});

const repositorySchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1).max(100),
  full_name: z.string().min(1).max(200),
  description: z.string().max(1000).nullable().optional(),
  html_url: z.string().max(500),
  language: z.string().max(50).nullable().optional(),
  topics: z.array(z.string().max(100)).max(50).optional(),
  stargazers_count: z.number().int().min(0).optional(),
  private: z.boolean().optional(),
  fork: z.boolean().optional(),
  archived: z.boolean().optional(),
  default_branch: z.string().max(255).nullable().optional(),
  updated_at: z.string().max(40).nullable().optional(),
});

function parseScope(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

function parseTokenResponse(payload: unknown): GitHubTokenResponse {
  const parsed = tokenResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new GitHubApiError("invalid_response", "GitHub returned an unreadable token response.");
  }
  return {
    accessToken: parsed.data.access_token,
    tokenType: parsed.data.token_type ?? "bearer",
    scope: parseScope(parsed.data.scope),
    refreshToken: parsed.data.refresh_token ?? null,
    expiresIn: parsed.data.expires_in ?? null,
    refreshTokenExpiresIn: parsed.data.refresh_token_expires_in ?? null,
  };
}

/**
 * Safe, fixed messages for the documented OAuth token errors
 * (docs.github.com — "Troubleshooting OAuth app access token request errors").
 */
function tokenErrorMessage(providerCode: string): string {
  switch (providerCode) {
    case "bad_verification_code":
    case "expired_verification_code":
      return "The GitHub authorization code is invalid or expired.";
    case "redirect_uri_mismatch":
      return "GitHub rejected the callback URL configuration.";
    case "incorrect_client_credentials":
      return "GitHub rejected the application credentials.";
    case "bad_refresh_token":
    case "expired_refresh_token":
      return "The GitHub refresh token is no longer valid.";
    case "unsupported_grant_type":
      return "GitHub rejected the token refresh request.";
    default:
      return "GitHub could not complete the authorization exchange.";
  }
}

function rateLimitFromHeaders(headers: Headers): GitHubRateLimit {
  const limit = headers.get("x-ratelimit-limit");
  const remaining = headers.get("x-ratelimit-remaining");
  const reset = headers.get("x-ratelimit-reset");
  const resetSeconds = reset && /^\d+$/.test(reset) ? Number(reset) : null;
  return {
    limit: limit && /^\d+$/.test(limit) ? Number(limit) : null,
    remaining: remaining && /^\d+$/.test(remaining) ? Number(remaining) : null,
    resetAt: resetSeconds ? new Date(resetSeconds * 1000) : null,
  };
}

function isRateLimited(response: Response, rateLimit: GitHubRateLimit): boolean {
  if (response.status !== 403 && response.status !== 429) return false;
  if (rateLimit.remaining === 0) return true;
  if (response.status === 429) return true;
  const retryAfter = response.headers.get("retry-after");
  return retryAfter !== null;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type GitHubHttpClientOptions = {
  fetchImpl?: FetchLike;
  apiBaseUrl?: string;
  webBaseUrl?: string;
  apiVersion?: string;
};

export function createGitHubHttpClient(
  options: GitHubHttpClientOptions = {},
): GitHubClient {
  const fetchImpl: FetchLike =
    options.fetchImpl ?? ((input, init) => fetch(input, init));
  const apiBaseUrl = (options.apiBaseUrl ?? GITHUB_API_BASE_URL).replace(/\/$/, "");
  const webBaseUrl = (options.webBaseUrl ?? GITHUB_WEB_BASE_URL).replace(/\/$/, "");
  const apiVersion = options.apiVersion ?? GITHUB_API_VERSION;

  function apiHeaders(accessToken?: string): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": apiVersion,
    };
    // Only ever a decrypted in-memory token; never logged, never echoed.
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    return headers;
  }

  async function request(
    path: string,
    accessToken?: string,
  ): Promise<{ response: Response; rateLimit: GitHubRateLimit }> {
    let response: Response;
    try {
      response = await fetchImpl(`${apiBaseUrl}${path}`, {
        method: "GET",
        headers: apiHeaders(accessToken),
      });
    } catch {
      throw new GitHubApiError(
        "network",
        "GitHub could not be reached. Check your connection and try again.",
      );
    }
    return { response, rateLimit: rateLimitFromHeaders(response.headers) };
  }

  function rateLimitOptions(
    status: number,
    rateLimit: GitHubRateLimit,
  ): { status: number; remaining: number | null; resetAt: Date | null } {
    return {
      status,
      remaining: rateLimit.remaining,
      resetAt: rateLimit.resetAt,
    };
  }

  async function toError(
    response: Response,
    rateLimit: GitHubRateLimit,
    fallbackMessage: string,
  ): Promise<GitHubApiError> {
    if (response.status === 401) {
      return new GitHubApiError(
        "unauthorized",
        "GitHub no longer accepts this connection.",
        rateLimitOptions(401, rateLimit),
      );
    }
    if (isRateLimited(response, rateLimit)) {
      return new GitHubApiError(
        "rate_limited",
        "GitHub is rate limiting requests right now.",
        rateLimitOptions(response.status, rateLimit),
      );
    }
    return new GitHubApiError(
      "provider_error",
      fallbackMessage,
      rateLimitOptions(response.status, rateLimit),
    );
  }

  return {
    buildAuthorizeUrl({ clientId, redirectUri, state, codeChallenge, access }) {
      const url = new URL(`${webBaseUrl}/login/oauth/authorize`);
      url.searchParams.set("client_id", clientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("state", state);
      // PKCE: GitHub supports S256 only (`plain` is rejected).
      url.searchParams.set("code_challenge", codeChallenge);
      url.searchParams.set("code_challenge_method", "S256");
      // Public connect deliberately sends no `scope` parameter at all.
      if (access === "private") url.searchParams.set("scope", "repo");
      return url.toString();
    },

    async exchangeCode({ clientId, clientSecret, code, redirectUri, codeVerifier }) {
      const body = new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      });
      let response: Response;
      try {
        response = await fetchImpl(`${webBaseUrl}/login/oauth/access_token`, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: body.toString(),
        });
      } catch {
        throw new GitHubApiError(
          "network",
          "GitHub could not be reached. Check your connection and try again.",
        );
      }

      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const failure = tokenErrorResponseSchema.safeParse(payload);
        const providerCode = failure.success ? failure.data.error : null;
        throw new GitHubApiError(
          "bad_request",
          providerCode ? tokenErrorMessage(providerCode) : "GitHub rejected the authorization exchange.",
          { status: response.status, providerCode },
        );
      }
      if (payload && typeof payload === "object" && "error" in payload) {
        const failure = tokenErrorResponseSchema.safeParse(payload);
        const providerCode = failure.success ? failure.data.error : null;
        throw new GitHubApiError(
          "bad_request",
          providerCode ? tokenErrorMessage(providerCode) : "GitHub rejected the authorization exchange.",
          { status: response.status, providerCode },
        );
      }
      return parseTokenResponse(payload);
    },

    async refreshAccessToken({ clientId, clientSecret, refreshToken }) {
      const body = new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      });
      let response: Response;
      try {
        response = await fetchImpl(`${webBaseUrl}/login/oauth/access_token`, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: body.toString(),
        });
      } catch {
        throw new GitHubApiError(
          "network",
          "GitHub could not be reached. Check your connection and try again.",
        );
      }
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok || (payload && typeof payload === "object" && "error" in payload)) {
        const failure = tokenErrorResponseSchema.safeParse(payload);
        const providerCode = failure.success ? failure.data.error : null;
        throw new GitHubApiError(
          "bad_request",
          providerCode ? tokenErrorMessage(providerCode) : "GitHub could not refresh the connection.",
          { status: response.status, providerCode },
        );
      }
      return parseTokenResponse(payload);
    },

    async fetchViewer(accessToken) {
      const { response, rateLimit } = await request("/user", accessToken);
      if (!response.ok) throw await toError(response, rateLimit, "GitHub account details could not be read.");
      const payload: unknown = await response.json().catch(() => null);
      const parsed = viewerSchema.safeParse(payload);
      if (!parsed.success) {
        throw new GitHubApiError("invalid_response", "GitHub returned an unreadable account payload.");
      }
      return {
        id: parsed.data.id,
        login: parsed.data.login,
        name: parsed.data.name ?? null,
        avatarUrl: parsed.data.avatar_url ?? null,
        profileUrl: parsed.data.html_url ?? null,
      };
    },

    async listRepositories(accessToken, { includePrivate }) {
      const items: GitHubRepoPayload[] = [];
      let rateLimit: GitHubRateLimit = { limit: null, remaining: null, resetAt: null };
      let truncated = false;

      for (let page = 1; page <= GITHUB_MAX_PAGES; page += 1) {
        const query = new URLSearchParams({
          // Default affiliation is owner + collaborator + organization_member;
          // without the `repo` grant GitHub omits private repositories anyway.
          affiliation: "owner,collaborator,organization_member",
          visibility: includePrivate ? "all" : "public",
          sort: "updated",
          direction: "desc",
          per_page: String(GITHUB_PER_PAGE),
          page: String(page),
        });
        const { response, rateLimit: pageLimit } = await request(
          `/user/repos?${query.toString()}`,
          accessToken,
        );
        rateLimit = pageLimit;

        if (!response.ok) {
          throw await toError(
            response,
            rateLimit,
            "GitHub repositories could not be listed.",
          );
        }

        const payload: unknown = await response.json().catch(() => null);
        if (!Array.isArray(payload)) {
          throw new GitHubApiError("invalid_response", "GitHub returned an unreadable repository list.");
        }

        let pageItems = 0;
        for (const entry of payload) {
          const parsed = repositorySchema.safeParse(entry);
          if (!parsed.success) {
            // A single malformed row must not poison the whole sync.
            continue;
          }
          pageItems += 1;
          items.push({
            id: parsed.data.id,
            name: parsed.data.name,
            fullName: parsed.data.full_name,
            description: parsed.data.description ?? null,
            htmlUrl: parsed.data.html_url,
            language: parsed.data.language ?? null,
            topics: parsed.data.topics ?? [],
            stars: parsed.data.stargazers_count ?? 0,
            isPrivate: parsed.data.private ?? false,
            isFork: parsed.data.fork ?? false,
            isArchived: parsed.data.archived ?? false,
            defaultBranch: parsed.data.default_branch ?? null,
            updatedAt: parsed.data.updated_at
              ? new Date(parsed.data.updated_at)
              : null,
          });
        }

        const linkHeader = response.headers.get("link") ?? "";
        const hasNext = /rel="next"/.test(linkHeader);
        if (pageItems === 0 || !hasNext) {
          // No `rel="next"` link (or an empty page) ends the walk.
          if (hasNext && pageItems === 0) truncated = true;
          return { items, rateLimit, truncated };
        }
        if (page === GITHUB_MAX_PAGES) truncated = true;
      }
      return { items, rateLimit, truncated };
    },

    async revokeToken(clientId, clientSecret, accessToken) {
      try {
        const credentials = Buffer.from(
          `${clientId}:${clientSecret}`,
          "utf8",
        ).toString("base64");
        const response = await fetchImpl(
          `${apiBaseUrl}/applications/${encodeURIComponent(clientId)}/token`,
          {
            method: "DELETE",
            headers: {
              ...apiHeaders(),
              Authorization: `Basic ${credentials}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ access_token: accessToken }),
          },
        );
        return response.ok;
      } catch {
        // Revocation is best effort: the local teardown still runs.
        return false;
      }
    },
  };
}
