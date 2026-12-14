import { NextResponse } from "next/server";
import { regenerateJobAnalysis } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ analysisId: string }> };

/** Forces a fresh provider call; the previous result moves to history. */
export async function POST(_request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { analysisId } = await params;
    const result = await regenerateJobAnalysis(user.id, analysisId);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
