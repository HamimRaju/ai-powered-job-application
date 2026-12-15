import { NextResponse, connection } from "next/server";
import { exportArtifactText } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * Plain-text download of a generated artifact's working/latest content.
 * PDF/DOCX generation is not implemented (no approved rendering library,
 * D-16) — content is served as text only, never as rendered markup.
 * Nothing is sent anywhere; this is a download of the user's own draft.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ artifactId: string }> },
) {
  await connection();
  try {
    const user = await requireApiUser();
    const { artifactId } = await params;
    const { filename, text } = await exportArtifactText(user.id, artifactId);
    return new NextResponse(text, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
