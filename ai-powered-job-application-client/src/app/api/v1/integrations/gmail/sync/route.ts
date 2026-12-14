import { NextResponse, connection } from "next/server";
import { syncGmail } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * `POST /api/v1/integrations/gmail/sync` — manual synchronization.
 *
 * Step 23 is manual-only: initial sync if needed, otherwise incremental
 * History sync, with a bounded resync on an expired cursor. The scheduled
 * 15-minute trigger belongs to Step 24. A concurrent run returns `202`
 * with `outcome: "skipped"` instead of queueing a duplicate job.
 */
export async function POST() {
  await connection();
  try {
    const user = await requireApiUser();
    const result = await syncGmail(user.id, { trigger: "manual" });
    return NextResponse.json(
      { data: result },
      { status: result.outcome === "skipped" ? 202 : 200 },
    );
  } catch (error) {
    return apiErrorResponse(error);
  }
}
