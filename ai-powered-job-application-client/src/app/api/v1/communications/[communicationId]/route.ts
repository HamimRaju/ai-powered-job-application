import { NextResponse, connection } from "next/server";
import { getCommunication } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ communicationId: string }> };

/** `GET /api/v1/communications/:communicationId` — message + thread context. */
export async function GET(_request: Request, { params }: Params) {
  await connection();
  try {
    const user = await requireApiUser();
    const { communicationId } = await params;
    const communication = await getCommunication(user.id, communicationId);
    return NextResponse.json({ data: communication });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
