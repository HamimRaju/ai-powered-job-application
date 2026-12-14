import { NextResponse, connection } from "next/server";
import { getMasterCvContent } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  await connection();
  try {
    const user = await requireApiUser();
    const { id } = await params;
    const { document, bytes } = await getMasterCvContent(user.id, id);
    const mode = new URL(request.url).searchParams.get("mode");
    // DOCX preview is PENDING; only PDF may be served inline.
    const disposition =
      mode === "inline" && document.format === "pdf" ? "inline" : "attachment";
    const safeName = (document.originalName ?? `cv.${document.format}`).replace(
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
