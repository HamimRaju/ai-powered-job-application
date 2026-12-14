import { NextResponse, connection } from "next/server";
import {
  deleteRecruiter,
  getRecruiter,
  updateRecruiter,
} from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ recruiterId: string }> };

export async function GET(request: Request, { params }: Params) {
  await connection();
  try {
    const user = await requireApiUser();
    const { recruiterId } = await params;
    const recruiter = await getRecruiter(user.id, recruiterId);
    return NextResponse.json({ data: recruiter });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { recruiterId } = await params;
    const body: unknown = await request.json();
    const recruiter = await updateRecruiter(user.id, recruiterId, body);
    return NextResponse.json({ data: recruiter });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { recruiterId } = await params;
    await deleteRecruiter(user.id, recruiterId);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
