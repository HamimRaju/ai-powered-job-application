import { NextResponse } from "next/server";
import { setGitHubRepositorySelection } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ repositoryId: string }> };

/**
 * `PATCH /api/v1/integrations/github/repositories/:repositoryId`
 *
 * The only write a user can perform on a cached repository: the explicit
 * AI-evidence selection (W2.3). Sync never sets it, and no other field of
 * the row is writable through this endpoint.
 */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { repositoryId } = await params;
    const body: unknown = await request.json();
    const repository = await setGitHubRepositorySelection(
      user.id,
      repositoryId,
      body,
    );
    return NextResponse.json({ data: repository });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
