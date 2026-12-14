import { NextResponse, connection } from "next/server";
import { getRecentActivity } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/** `GET /api/v1/dashboard/recent-activity?limit=20&cursor=` — newest first. */
export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireApiUser();
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const result = await getRecentActivity(user.id, query);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
