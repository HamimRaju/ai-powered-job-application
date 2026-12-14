import { NextResponse } from "next/server";
import { rejectCommunicationMatch } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ communicationId: string }> };

/**
 * `POST /api/v1/communications/:communicationId/reject-match`
 * Clears any suggestion/confirmed link back to `unmatched`.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { communicationId } = await params;
    const body: unknown = await request.json().catch(() => ({}));
    const communication = await rejectCommunicationMatch(
      user.id,
      communicationId,
      body,
    );
    return NextResponse.json({ data: communication });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
