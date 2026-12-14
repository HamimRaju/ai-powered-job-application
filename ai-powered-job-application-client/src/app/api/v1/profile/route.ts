import { NextResponse } from "next/server";
import { connection } from "next/server";
import { getProfile, saveProfile } from "@careerpilot/server";
import { apiErrorResponse, ApiError } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

export async function GET() {
  await connection();
  try {
    const user = await requireApiUser();
    const profile = await getProfile(user.id);
    if (!profile) {
      throw new ApiError("NOT_FOUND", "No profile has been created yet.", 404);
    }
    return NextResponse.json({ data: profile });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    const user = await requireApiUser();
    const body: unknown = await request.json();
    const profile = await saveProfile(user.id, body);
    return NextResponse.json({ data: profile });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
