import { NextResponse, connection } from "next/server";
import { listDocuments } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireApiUser();
    const query = Object.fromEntries(new URL(request.url).searchParams);
    const documents = await listDocuments(user.id, query);
    return NextResponse.json({ data: documents });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
