import { NextResponse, connection } from "next/server";
import {
  deleteApplication,
  getApplication,
  updateApplication,
} from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ applicationId: string }> };

export async function GET(request: Request, { params }: Params) {
  await connection();
  try {
    const user = await requireApiUser();
    const { applicationId } = await params;
    const application = await getApplication(user.id, applicationId);
    return NextResponse.json({ data: application });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { applicationId } = await params;
    const body: unknown = await request.json();
    const application = await updateApplication(user.id, applicationId, body);
    return NextResponse.json({ data: application });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { applicationId } = await params;
    const confirmed =
      new URL(request.url).searchParams.get("confirm") === "true";
    await deleteApplication(user.id, applicationId, { confirmed });
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
