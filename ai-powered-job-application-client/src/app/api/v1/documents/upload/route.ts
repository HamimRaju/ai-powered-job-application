import { NextResponse, connection } from "next/server";
import { uploadDocument } from "@careerpilot/server";
import {
  DOCUMENT_UPLOAD_CATEGORIES,
  type DocumentUploadCategory,
} from "@careerpilot/server/contracts";
import { apiErrorResponse, ApiError } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

export async function POST(request: Request) {
  await connection();
  try {
    const user = await requireApiUser();
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new ApiError("FILE_INVALID", "A document file is required.", 422);
    }
    const applicationId = form.get("applicationId");
    const categoryRaw = form.get("category");
    let category: DocumentUploadCategory = "other";
    if (typeof categoryRaw === "string" && categoryRaw.length > 0) {
      if (
        !(DOCUMENT_UPLOAD_CATEGORIES as readonly string[]).includes(categoryRaw)
      ) {
        throw new ApiError("VALIDATION_ERROR", "Invalid document category.", 400);
      }
      category = categoryRaw as DocumentUploadCategory;
    }
    const document = await uploadDocument(user.id, {
      bytes: Buffer.from(await file.arrayBuffer()),
      originalName: file.name,
      mimeType: file.type,
      applicationId:
        typeof applicationId === "string" && applicationId.length > 0
          ? applicationId
          : null,
      category,
    });
    return NextResponse.json({ data: document }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
