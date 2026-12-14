import { NextResponse, connection } from "next/server";
import { listGitHubRepositories } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * `GET /api/v1/integrations/github/repositories` — cached repository list.
 *
 * Always scoped to the authenticated user; private rows are filtered out
 * unless the current grant explicitly allows them (INTEGRATIONS §4.9).
 */
export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireApiUser();
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const repositories = await listGitHubRepositories(user.id, query);
    return NextResponse.json({ data: repositories });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
