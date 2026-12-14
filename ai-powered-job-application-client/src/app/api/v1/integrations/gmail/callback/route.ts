import { NextResponse, connection } from "next/server";
import {
  GMAIL_CALLBACK_OUTCOMES,
  gmailLandingUrl,
  gmailOAuthClearCookieOptions,
  gmailOAuthCookieName,
  handleGmailCallback,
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
 * `GET /api/v1/integrations/gmail/callback` — Google's fixed redirect URI.
 *
 * Defensive by design: requires the one-time HttpOnly state cookie, a
 * matching echoed `state`, and the session that started the flow, then
 * exchanges the code entirely on the server. Every outcome redirects to
 * the fixed `/integrations` landing with a whitelisted `gmail=<outcome>`;
 * no user-controlled text is ever reflected.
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
      ? parseCookie(cookieHeader, gmailOAuthCookieName())
      : null;

    const result = await handleGmailCallback({
      userId: session?.user?.id ?? null,
      params,
      cookieValue,
    });

    const landing = gmailLandingUrl(result.outcome);
    if (!GMAIL_CALLBACK_OUTCOMES.includes(result.outcome)) {
      landing.searchParams.set("gmail", "error");
    }

    const response = NextResponse.redirect(landing, 302);
    response.cookies.set(
      gmailOAuthCookieName(),
      "",
      gmailOAuthClearCookieOptions(),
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
