import { NextResponse, connection } from "next/server";
import { getFollowUp } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ followUpId: string }> };

/** `GET /api/v1/follow-ups/:followUpId` — one reminder/follow-up view. */
export async function GET(_request: Request, { params }: Params) {
  await connection();
  try {
    const user = await requireApiUser();
    const { followUpId } = await params;
    const result = await getFollowUp(user.id, followUpId);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
