import { NextResponse } from "next/server";
import { reconcileSendAttempt } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ attemptId: string }> };

/**
 * `POST /api/v1/email-send-attempts/:attemptId/reconcile`
 * Resolves an `unknown` send against Gmail Sent mail. Never blind-retries
 * the send itself.
 */
export async function POST(_request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { attemptId } = await params;
    const result = await reconcileSendAttempt(user.id, attemptId);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
