import { NextResponse, connection } from "next/server";
import {
  AppError,
  authorizeSchedulerRequest,
  getServerEnv,
  runScheduledGmailSync,
} from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";

/**
 * `POST /api/v1/internal/scheduled/gmail-sync`
 *
 * External-scheduler trigger (Step 24). NOT session-authenticated: the
 * `Authorization: Bearer <SYNC_TOKEN>` secret (server env only, timing-safe
 * comparison) is the sole credential, and it can do nothing but trigger
 * Gmail sync for connected accounts. Per-account locking makes duplicate
 * ticks harmless (`skipped` results). Manual sync remains available in
 * the UI when no scheduler is configured.
 */
export async function POST(request: Request) {
  await connection();
  try {
    const env = getServerEnv();
    const authorized = authorizeSchedulerRequest(
      request.headers.get("authorization"),
      env,
    );
    if (!authorized) {
      throw new AppError("UNAUTHORIZED", "Scheduler authentication required.", 401);
    }
    const result = await runScheduledGmailSync();
    return NextResponse.json({ data: result });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
