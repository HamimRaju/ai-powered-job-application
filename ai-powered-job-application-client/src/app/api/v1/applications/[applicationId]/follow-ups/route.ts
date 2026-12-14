import { NextResponse, connection } from "next/server";
import { getApplicationFollowUps } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ applicationId: string }> };

/** `GET /api/v1/applications/:applicationId/follow-ups` — per-application history/views. */
export async function GET(_request: Request, { params }: Params) {
  await connection();
  try {
    const user = await requireApiUser();
    const { applicationId } = await params;
    const result = await getApplicationFollowUps(user.id, applicationId);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
