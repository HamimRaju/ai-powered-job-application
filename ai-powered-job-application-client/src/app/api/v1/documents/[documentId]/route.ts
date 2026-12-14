import { NextResponse, connection } from "next/server";
import { deleteDocument, getDocument, updateDocument } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ documentId: string }> };

export async function GET(_request: Request, { params }: Params) {
  await connection();
  try {
    const user = await requireApiUser();
    const { documentId } = await params;
    const document = await getDocument(user.id, documentId);
    return NextResponse.json({ data: document });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { documentId } = await params;
    const body: unknown = await request.json();
    const document = await updateDocument(user.id, documentId, body);
    return NextResponse.json({ data: document });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { documentId } = await params;
    await deleteDocument(user.id, documentId);
    return NextResponse.json({ data: { deleted: true } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
