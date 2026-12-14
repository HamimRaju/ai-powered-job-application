import { NextResponse, connection } from "next/server";
import { deleteMasterCv, getMasterCv, uploadMasterCv } from "@careerpilot/server";
import { apiErrorResponse, ApiError } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

export async function GET() {
  await connection();
  try {
    const user = await requireApiUser();
    const versions = await getMasterCv(user.id);
    return NextResponse.json({
      data: { current: versions.find((item) => item.isCurrent) ?? null, versions },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireApiUser();
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new ApiError("FILE_INVALID", "A CV file is required.", 422);
    }
    const uploaded = await uploadMasterCv(user.id, {
      bytes: Buffer.from(await file.arrayBuffer()),
      originalName: file.name,
      mimeType: file.type,
    });
    return NextResponse.json({ data: uploaded }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const user = await requireApiUser();
    const id = new URL(request.url).searchParams.get("id");
    const versions = await getMasterCv(user.id);
    const target = id ?? versions.find((item) => item.isCurrent)?.id;
    if (!target) throw new ApiError("NOT_FOUND", "No CV to delete.", 404);
    await deleteMasterCv(user.id, target);
    return NextResponse.json({ data: { deleted: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
