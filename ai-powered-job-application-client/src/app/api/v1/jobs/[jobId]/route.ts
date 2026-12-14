import { NextResponse, connection } from "next/server";
import { deleteJob, getJob, updateJob } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ jobId: string }> };

export async function GET(request: Request, { params }: Params) {
  await connection();
  try {
    const user = await requireApiUser();
    const { jobId } = await params;
    const job = await getJob(user.id, jobId);
    return NextResponse.json({ data: job });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { jobId } = await params;
    const body: unknown = await request.json();
    const job = await updateJob(user.id, jobId, body);
    return NextResponse.json({ data: job });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { jobId } = await params;
    const cascade =
      new URL(request.url).searchParams.get("cascade") === "true";
    const result = await deleteJob(user.id, jobId, { cascade });
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
