import { NextResponse, connection } from "next/server";
import { getAiUsage } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/** Usage/quota view (windows + recent attempts, metadata only). */
export async function GET() {
  await connection();
  try {
    const user = await requireApiUser();
    const usage = await getAiUsage(user.id);
    return NextResponse.json({ data: usage });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
