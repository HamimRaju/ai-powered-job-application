import { NextResponse, connection } from "next/server";
import { getApplicationHistory } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ applicationId: string }> };

export async function GET(request: Request, { params }: Params) {
  await connection();
  try {
    const user = await requireApiUser();
    const { applicationId } = await params;
    const history = await getApplicationHistory(user.id, applicationId);
    return NextResponse.json({ data: history });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
