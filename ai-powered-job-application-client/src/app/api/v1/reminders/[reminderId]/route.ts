import { NextResponse } from "next/server";
import { updateReminder } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ reminderId: string }> };

/** `PATCH /api/v1/reminders/:reminderId` — dismiss (`cancelled`) or reactivate (`active`). */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { reminderId } = await params;
    const body: unknown = await request.json();
    const result = await updateReminder(user.id, reminderId, body);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
