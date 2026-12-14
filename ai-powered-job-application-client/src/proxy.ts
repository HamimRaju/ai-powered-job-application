import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE_PREFIX } from "@careerpilot/server/contracts";

/**
 * Next.js 16: `proxy.ts` replaces the deprecated `middleware.ts` convention.
 * This is only a fast redirect gate; the authoritative session check happens
 * again inside each server component / route handler.
 */
export function proxy(request: NextRequest) {
  if (!getSessionCookie(request, { cookiePrefix: SESSION_COOKIE_PREFIX })) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", request.nextUrl.pathname);
    return NextResponse.redirect(loginUrl);
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/profile/:path*",
    "/jobs/:path*",
    "/applications/:path*",
    "/recruiters/:path*",
    "/documents/:path*",
    "/settings/:path*",
    "/integrations/:path*",
    "/communications/:path*",
    "/follow-ups/:path*",
    "/my-jobs/:path*",
  ],
};
