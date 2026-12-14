import { NextResponse } from "next/server";
import { saveFollowUpDraft } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ followUpId: string }> };

/** `PATCH /api/v1/follow-ups/:followUpId/draft` — manual draft save (working copy). */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { followUpId } = await params;
    const body: unknown = await request.json();
    const result = await saveFollowUpDraft(user.id, followUpId, body);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
