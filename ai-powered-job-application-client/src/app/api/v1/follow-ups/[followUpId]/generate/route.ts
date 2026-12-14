import { NextResponse } from "next/server";
import { generateFollowUp } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ followUpId: string }> };

/**
 * `POST /api/v1/follow-ups/:followUpId/generate`
 * AI-generates (or returns the existing working) follow-up draft.
 * Eligibility is re-checked server-side; AI failures never break manual
 * drafting via `PATCH …/draft`.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { followUpId } = await params;
    const body: unknown = await request.json().catch(() => ({}));
    const result = await generateFollowUp(user.id, followUpId, body);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
