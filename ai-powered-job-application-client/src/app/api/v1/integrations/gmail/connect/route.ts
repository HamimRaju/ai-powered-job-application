import { NextResponse, connection } from "next/server";
import { startGmailOAuth } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * `GET /api/v1/integrations/gmail/connect`
 *
 * Starts Google's web-server authorization flow with
 * `access_type=offline` + `prompt=consent` (so a refresh token is issued),
 * the single `gmail.readonly` scope, and a signed one-time state cookie.
 * The browser never sees a code or token.
 */
export async function GET() {
  await connection();
  try {
    const user = await requireApiUser();
    const session = await startGmailOAuth(user.id);

    const response = NextResponse.redirect(session.authorizeUrl, 302);
    response.cookies.set(
      session.cookie.name,
      session.cookie.value,
      session.cookie.options,
    );
    return response;
  } catch (error) {
    return apiErrorResponse(error);
  }
}
