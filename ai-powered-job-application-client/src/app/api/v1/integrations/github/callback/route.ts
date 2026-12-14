import { NextResponse, connection } from "next/server";
import {
  GITHUB_CALLBACK_OUTCOMES,
  githubLandingUrl,
  githubOAuthClearCookieOptions,
  githubOAuthCookieName,
  handleGitHubCallback,
} from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { getSession } from "@/lib/auth/session";

type CallbackParams = {
  code?: string | null;
  state?: string | null;
  error?: string | null;
  error_description?: string | null;
};

/**
 * `GET /api/v1/integrations/github/callback` — GitHub's fixed redirect URI.
 *
 * The flow is deliberately defensive: it never trusts any query parameter on
 * its own. It requires the one-time HttpOnly state cookie, a matching
 * echoed `state`, and the session that started the flow — then performs the
 * code exchange entirely on the server (SECURITY §3.1 / §6.2).
 *
 * Every outcome redirects to the fixed `/integrations` landing screen with
 * a whitelisted `github=<outcome>` value; no user-controlled text is ever
 * reflected into the redirect (open-redirect / XSS guard).
 */
export async function GET(request: Request) {
  await connection();
  try {
    const url = new URL(request.url);
    const params: CallbackParams = {
      code: url.searchParams.get("code"),
      state: url.searchParams.get("state"),
      error: url.searchParams.get("error"),
      error_description: url.searchParams.get("error_description"),
    };

    const session = await getSession();
    const cookieHeader = request.headers.get("cookie");
    const cookieValue = cookieHeader
      ? parseCookie(cookieHeader, githubOAuthCookieName())
      : null;

    const result = await handleGitHubCallback({
      userId: session?.user?.id ?? null,
      params,
      cookieValue,
    });

    // The state cookie is one-time: always consumed, even on failure, so a
    // replayed callback can never re-use it.
    const landing = githubLandingUrl(result.outcome);
    if (!GITHUB_CALLBACK_OUTCOMES.includes(result.outcome)) {
      // Defensive: never reflect an unknown outcome into the URL.
      landing.searchParams.set("github", "error");
    }

    const response = NextResponse.redirect(landing, 302);
    response.cookies.set(
      githubOAuthCookieName(),
      "",
      githubOAuthClearCookieOptions(),
    );
    return response;
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/** Minimal cookie header parser (no third-party dependency). */
function parseCookie(header: string, name: string): string | null {
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}
