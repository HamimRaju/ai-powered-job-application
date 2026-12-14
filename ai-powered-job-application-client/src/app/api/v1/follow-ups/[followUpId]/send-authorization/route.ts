import { NextResponse } from "next/server";
import { startFollowUpSendAuthorization } from "@careerpilot/server";
import { apiErrorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/session";

type Params = { params: Promise<{ followUpId: string }> };

/**
 * `POST /api/v1/follow-ups/:followUpId/send-authorization`
 * Starts incremental `gmail.send` authorization when missing (sets the
 * one-time state cookie). Returns `{ authorized, authorizeUrl }`; the
 * client redirects to Google and lands back on /communications.
 */
export async function POST(_request: Request, { params }: Params) {
  try {
    const user = await requireApiUser();
    const { followUpId } = await params;
    const session = await startFollowUpSendAuthorization(user.id, followUpId);
    const response = NextResponse.json({
      data: {
        authorized: session.authorized,
        authorizeUrl: session.authorizeUrl,
      },
    });
    if (session.cookie) {
      response.cookies.set(
        session.cookie.name,
        session.cookie.value,
        session.cookie.options,
      );
    }
    return response;
  } catch (error) {
    return apiErrorResponse(error);
  }
}
