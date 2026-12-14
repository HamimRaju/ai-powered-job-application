import { NextResponse, connection } from "next/server";
import { getDashboardOverview } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * `GET /api/v1/dashboard/overview?range=30d|from=YYYY-MM-DD&to=YYYY-MM-DD`
 * Current-state metrics + selected-period counts/rates + follow-up and
 * Gmail-health summaries. Breakdowns are current-state, never snapshots.
 */
export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireApiUser();
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const result = await getDashboardOverview(user.id, query);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
