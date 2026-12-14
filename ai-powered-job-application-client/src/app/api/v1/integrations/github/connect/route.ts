import { NextResponse, connection } from "next/server";
import { startGitHubOAuth } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * `GET /api/v1/integrations/github/connect?access=public|private`
 *
 * Starts the GitHub web authorization flow: mints the one-time state +
 * PKCE pair, stores them in an HttpOnly cookie scoped to the callback path,
 * and 302-redirects to GitHub. No token ever touches the client.
 *
 * `access=public` (default) requests **no scope**; `access=private` is the
 * explicit second consent for private repositories (D-24).
 */
export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireApiUser();
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const session = await startGitHubOAuth(user.id, query);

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
