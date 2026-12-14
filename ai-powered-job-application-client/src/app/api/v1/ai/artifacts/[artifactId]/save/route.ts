import { NextResponse } from "next/server";
import { saveArtifactVersion } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ artifactId: string }> };

/**
 * Appends the current working copy as a new immutable version (append-only
 * history per DATABASE_SCHEMA §3.6 / D-12). Body: { label?, evidenceRefs? }.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { artifactId } = await params;
    const body: unknown = await request.json().catch(() => ({}));
    const artifact = await saveArtifactVersion(user.id, artifactId, body);
    return NextResponse.json({ data: artifact }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
