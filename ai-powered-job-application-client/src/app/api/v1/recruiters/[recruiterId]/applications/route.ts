import { NextResponse, connection } from "next/server";
import { listRecruiterApplications } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ recruiterId: string }> };

export async function GET(request: Request, { params }: Params) {
  await connection();
  try {
    const user = await requireApiUser();
    const { recruiterId } = await params;
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const applications = await listRecruiterApplications(
      user.id,
      recruiterId,
      query,
    );
    return NextResponse.json({ data: applications });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
