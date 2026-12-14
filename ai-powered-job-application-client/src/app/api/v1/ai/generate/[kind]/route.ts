import { NextResponse } from "next/server";
import { generateArtifact } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ kind: string }> };

/**
 * POST /api/v1/ai/generate/:kind — kind is one of
 * cv | cover-letter | application-email | recruiter-message |
 * linkedin-message | section (validated server-side by Zod).
 * Body: { jobId, instruction?, section?, regenerate? }.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { kind } = await params;
    const body = (await request.json()) as Record<string, unknown>;
    const result = await generateArtifact(user.id, { ...body, kind });
    return NextResponse.json({ data: result }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
