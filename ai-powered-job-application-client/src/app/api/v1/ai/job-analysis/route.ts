import { NextResponse, connection } from "next/server";
import {
  getJobAnalysisView,
  runJobAnalysis,
} from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

/**
 * POST /api/v1/ai/job-analysis — run (or cache-hit) the profile alignment
 * analysis for a job. GET returns the latest analysis + prior history.
 */
export async function POST(request: Request) {
  try {
    const user = await requireApiUser();
    const body: unknown = await request.json();
    const result = await runJobAnalysis(user.id, body);
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function GET(request: Request) {
  await connection();
  try {
    const user = await requireApiUser();
    const jobId = new URL(request.url).searchParams.get("jobId") ?? "";
    const view = await getJobAnalysisView(user.id, jobId);
    return NextResponse.json({ data: view });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
