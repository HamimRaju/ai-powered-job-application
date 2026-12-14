import { NextResponse, connection } from "next/server";
import { getDocumentContent } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/** Secure download: authenticated, user-scoped, always `attachment`. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ documentId: string }> },
) {
  await connection();
  try {
    const user = await requireApiUser();
    const { documentId } = await params;
    const { document, bytes } = await getDocumentContent(user.id, documentId, null);
    const safeName = (document.originalName ?? `document.${document.format}`).replace(
      /["\r\n]/g,
      "_",
    );
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": document.mimeType ?? "application/octet-stream",
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "Content-Length": String(bytes.length),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
