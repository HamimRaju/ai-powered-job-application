import { NextResponse, connection } from "next/server";
import { getArtifact, updateArtifactWorking } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ artifactId: string }> };

export async function GET(_request: Request, { params }: Params) {
  await connection();
  try {
    const user = await requireApiUser();
    const { artifactId } = await params;
    const artifact = await getArtifact(user.id, artifactId);
    return NextResponse.json({ data: artifact });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/** Saves the editable working copy (autosave / manual edit). */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { artifactId } = await params;
    const body = (await request.json()) as { content?: unknown };
    const artifact = await updateArtifactWorking(
      user.id,
      artifactId,
      body?.content,
    );
    return NextResponse.json({ data: artifact });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
