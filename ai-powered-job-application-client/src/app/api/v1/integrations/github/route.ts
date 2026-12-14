import { NextResponse, connection } from "next/server";
import { getGitHubConnection } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * `GET /api/v1/integrations/github` — connection status.
 *
 * Never returns a token, a refresh token or the client secret: the DTO is
 * assembled server-side from non-secret columns only (SECURITY §6.2).
 */
export async function GET() {
  await connection();
  try {
    const user = await requireApiUser();
    const connectionDto = await getGitHubConnection(user.id);
    return NextResponse.json({ data: connectionDto });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
