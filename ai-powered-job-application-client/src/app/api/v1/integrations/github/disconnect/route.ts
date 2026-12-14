import { NextResponse, connection } from "next/server";
import { disconnectGitHub } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * `POST /api/v1/integrations/github/disconnect`
 *
 * Revokes the token at GitHub when possible, deletes the `integrations`
 * row and keeps the cached repository list + selections readable
 * (INTEGRATIONS §4.7). Idempotent: disconnecting twice is a success.
 */
export async function POST() {
  await connection();
  try {
    const user = await requireApiUser();
    const result = await disconnectGitHub(user.id);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
