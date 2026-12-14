import { NextResponse } from "next/server";
import { approveFollowUp } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ followUpId: string }> };

/**
 * `POST /api/v1/follow-ups/:followUpId/approve`
 * Explicitly approves the exact current draft version (pending send intent).
 * Approval alone never sends anything — `POST …/send` is a separate action.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { followUpId } = await params;
    const body: unknown = await request.json().catch(() => ({}));
    const result = await approveFollowUp(user.id, followUpId, body);
    return NextResponse.json({ data: result }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
