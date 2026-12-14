import { NextResponse, connection } from "next/server";
import { getEmailSendAttempt } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ attemptId: string }> };

/** `GET /api/v1/email-send-attempts/:attemptId` — one send intent + outcome. */
export async function GET(_request: Request, { params }: Params) {
  await connection();
  try {
    const user = await requireApiUser();
    const { attemptId } = await params;
    const result = await getEmailSendAttempt(user.id, attemptId);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
