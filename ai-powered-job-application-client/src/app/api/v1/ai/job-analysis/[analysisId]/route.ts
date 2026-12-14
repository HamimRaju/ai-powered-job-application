import { NextResponse, connection } from "next/server";
import { getJobAnalysisById } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ analysisId: string }> };

export async function GET(_request: Request, { params }: Params) {
  await connection();
  try {
    const user = await requireApiUser();
    const { analysisId } = await params;
    const analysis = await getJobAnalysisById(user.id, analysisId);
    return NextResponse.json({ data: analysis });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
