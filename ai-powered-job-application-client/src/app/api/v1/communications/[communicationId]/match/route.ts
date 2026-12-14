import { NextResponse } from "next/server";
import { matchCommunication } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ communicationId: string }> };

/**
 * `POST /api/v1/communications/:communicationId/match`
 * Body `{ applicationId?, recruiterId? }` — user-confirmed link (manual).
 * Targets are ownership-verified server-side; nothing auto-confirms.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { communicationId } = await params;
    const body: unknown = await request.json();
    const communication = await matchCommunication(
      user.id,
      communicationId,
      body,
    );
    return NextResponse.json({ data: communication });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
