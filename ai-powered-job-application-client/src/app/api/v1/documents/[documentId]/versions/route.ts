import { NextResponse, connection } from "next/server";
import { getDocumentVersions } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ documentId: string }> },
) {
  await connection();
  try {
    const user = await requireApiUser();
    const { documentId } = await params;
    const versions = await getDocumentVersions(user.id, documentId);
    return NextResponse.json({ data: versions });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
