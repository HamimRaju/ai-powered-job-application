import { NextResponse, connection } from "next/server";
import { replaceDocument } from "@careerpilot/server";
import { apiErrorResponse, ApiError } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * Version-per-row replacement (W9.5): the new file is uploaded and validated
 * first, then the previous row is linked as superseded — history is never
 * destroyed. `expectedUpdatedAt` guards against concurrent edits (409).
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ documentId: string }> },
) {
  await connection();
  try {
    const user = await requireApiUser();
    const { documentId } = await params;
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new ApiError("FILE_INVALID", "A document file is required.", 422);
    }
    const expectedUpdatedAt = form.get("expectedUpdatedAt");
    const document = await replaceDocument(
      user.id,
      documentId,
      {
        bytes: Buffer.from(await file.arrayBuffer()),
        originalName: file.name,
        mimeType: file.type,
      },
      // Only the declared scalar field — the strict schema rejects the file.
      {
        expectedUpdatedAt:
          typeof expectedUpdatedAt === "string" ? expectedUpdatedAt : undefined,
      },
    );
    return NextResponse.json({ data: document });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
