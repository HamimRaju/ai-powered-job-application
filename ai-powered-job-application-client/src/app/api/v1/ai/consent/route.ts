import { NextResponse, connection } from "next/server";
import {
  getAiConsent,
  grantAiConsent,
  revokeAiConsent,
} from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * D-34 consent gate. GET = current state + server-owned disclosure;
 * POST { provider } = grant; DELETE = revoke (Settings).
 */
export async function GET() {
  await connection();
  try {
    const user = await requireApiUser();
    const consent = await getAiConsent(user.id);
    return NextResponse.json({ data: consent });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireApiUser();
    const body: unknown = await request.json();
    const consent = await grantAiConsent(user.id, body);
    return NextResponse.json({ data: consent });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE() {
  try {
    const user = await requireApiUser();
    const consent = await revokeAiConsent(user.id);
    return NextResponse.json({ data: consent });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
