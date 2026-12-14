import { NextResponse, connection } from "next/server";
import { getGmailSyncStatus } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/** `GET /api/v1/integrations/gmail/sync-status` — cursor + recent runs. */
export async function GET() {
  await connection();
  try {
    const user = await requireApiUser();
    const status = await getGmailSyncStatus(user.id);
    return NextResponse.json({ data: status });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
