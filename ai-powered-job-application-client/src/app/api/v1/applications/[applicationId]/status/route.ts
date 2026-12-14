import { NextResponse } from "next/server";
import { changeApplicationStatus } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ applicationId: string }> };

export async function POST(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { applicationId } = await params;
    const body: unknown = await request.json();
    const application = await changeApplicationStatus(
      user.id,
      applicationId,
      body,
    );
    return NextResponse.json({ data: application });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
