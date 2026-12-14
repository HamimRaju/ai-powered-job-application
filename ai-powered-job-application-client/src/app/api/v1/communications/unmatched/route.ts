import { NextResponse, connection } from "next/server";
import { listUnmatchedCommunications } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * `GET /api/v1/communications/unmatched` — the manual review queue:
 * every communication that is not confirmed (`unmatched` + `needs_review`).
 */
export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireApiUser();
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const result = await listUnmatchedCommunications(user.id, query);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
