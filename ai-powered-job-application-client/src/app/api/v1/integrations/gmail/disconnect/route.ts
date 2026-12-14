import { NextResponse, connection } from "next/server";
import { disconnectGmail } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * `POST /api/v1/integrations/gmail/disconnect`
 *
 * Best-effort revocation at Google, then local token teardown. The minimal
 * communication cache and sync cursor are retained so reconnecting the
 * same account resumes idempotently; connecting a different account
 * clears them in the OAuth callback.
 */
export async function POST() {
  await connection();
  try {
    const user = await requireApiUser();
    const result = await disconnectGmail(user.id);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
