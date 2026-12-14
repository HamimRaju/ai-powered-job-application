import { NextResponse, connection } from "next/server";
import { syncGitHubRepositories } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * `POST /api/v1/integrations/github/sync` — manual repository refresh.
 *
 * Synchronization is always user-initiated (INTEGRATIONS §4.4): there is no
 * background job, no cron and no webhook. Existing selections are preserved
 * by the upsert, and private rows only sync when the stored grant allows it.
 */
export async function POST() {
  await connection();
  try {
    const user = await requireApiUser();
    const result = await syncGitHubRepositories(user.id);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
