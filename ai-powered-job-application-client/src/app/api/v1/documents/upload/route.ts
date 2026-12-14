import { NextResponse, connection } from "next/server";
import { uploadDocument } from "@careerpilot/server";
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
    const document = await uploadDocument(user.id, {
      bytes: Buffer.from(await file.arrayBuffer()),
      originalName: file.name,
      mimeType: file.type,
      applicationId:
        typeof applicationId === "string" && applicationId.length > 0
          ? applicationId
          : null,
    });
    return NextResponse.json({ data: document }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
