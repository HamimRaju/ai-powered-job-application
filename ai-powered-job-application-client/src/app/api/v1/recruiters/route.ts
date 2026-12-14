import { NextResponse, connection } from "next/server";
import { createRecruiter, listRecruiters } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireApiUser();
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const recruiters = await listRecruiters(user.id, query);
    return NextResponse.json({ data: recruiters });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireApiUser();
    const body: unknown = await request.json();
    const recruiter = await createRecruiter(user.id, body);
    return NextResponse.json({ data: recruiter }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
