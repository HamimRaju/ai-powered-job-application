import { NextResponse } from "next/server";
import { sendFollowUp } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ followUpId: string }> };

/**
 * `POST /api/v1/follow-ups/:followUpId/send`
 * Explicit send of the approved exact-version intent. Duplicate-safe:
 * an already-sent/claimed intent returns `outcome: "duplicate"` and never
 * calls Gmail twice. Uncertain outcomes surface as a 502 with
 * `manualInterventionRequired` — reconcile, never blind-retry.
 */
export async function POST(_request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { followUpId } = await params;
    const result = await sendFollowUp(user.id, followUpId);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
