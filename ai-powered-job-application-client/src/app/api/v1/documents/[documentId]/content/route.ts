import { NextResponse, connection } from "next/server";
import { getDocumentContent } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * Approved preview endpoint (DATA_LIFECYCLE §9.4): authenticated, user-scoped
 * streaming straight from GridFS — never a public bucket URL. `mode=inline`
 * serves PDF inline; DOCX preview is PENDING, so it always downloads.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ documentId: string }> },
) {
  await connection();
  try {
    const user = await requireApiUser();
    const { documentId } = await params;
    const mode = new URL(request.url).searchParams.get("mode");
    const { document, bytes, disposition } = await getDocumentContent(
      user.id,
      documentId,
      mode,
    );
    const safeName = (document.originalName ?? `document.${document.format}`).replace(
      /["\r\n]/g,
      "_",
    );
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": document.mimeType ?? "application/octet-stream",
        "Content-Disposition": `${disposition}; filename="${safeName}"`,
        "Content-Length": String(bytes.length),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
