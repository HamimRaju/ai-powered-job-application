import { NextResponse, connection } from "next/server";
import { listArtifactsForJob } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/** Artifacts for a job's active application (empty list when none). */
export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireApiUser();
    const jobId = new URL(request.url).searchParams.get("jobId") ?? "";
    const result = await listArtifactsForJob(user.id, jobId);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
