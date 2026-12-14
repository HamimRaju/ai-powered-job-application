import { NextResponse, connection } from "next/server";
import { listCommunications } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * `GET /api/v1/communications` — owner-scoped, cursor-paginated list of
 * the minimal Gmail cache with server-side filters (search, direction,
 * matchState, applicationId, recruiterId, threadId).
 */
export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireApiUser();
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const result = await listCommunications(user.id, query);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
