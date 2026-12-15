import { NextResponse, connection } from "next/server";
import { setGithubEvidenceConsent } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * `POST /api/v1/ai/github-evidence-consent` { granted: boolean }
 * Separate D-47 opt-in/out for sharing SELECTED GitHub repository metadata
 * with the AI provider. Independent of GitHub OAuth consent and of the
 * main AI consent (both are still required for AI calls to happen at all).
 */
export async function POST(request: Request) {
  await connection();
  try {
    const user = await requireApiUser();
    const body = await request.json().catch(() => null);
    const consent = await setGithubEvidenceConsent(user.id, body);
    return NextResponse.json({ data: consent });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
