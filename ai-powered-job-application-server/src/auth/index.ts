import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { betterAuth } from "better-auth";
import { getMongo } from "../db/mongo";
import { getServerEnv } from "../env/server";
import { SESSION_COOKIE_PREFIX } from "../contracts/constants";
import { isSignUpDisabled } from "./signup-policy";

async function createAuth() {
  const env = getServerEnv();
  // Native driver client is reused across warm invocations. The MongoDB
  // adapter creates auth-owned collections/indexes (user, session, account,
  // verification with Better Auth 1.7.x); app code never touches them.
  const { client, db } = await getMongo();

  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: mongodbAdapter(db, { client }),
    emailAndPassword: {
      enabled: true,
      // Single-user registration (D-41, supersedes D-31 for production):
      // public sign-up is disabled at the framework level in production
      // (Better Auth rejects /sign-up/email regardless of UI). Development/
      // test keep local self-service sign-up for owner provisioning; the
      // policy input is the server-runtime NODE_ENV only — never client
      // input. Existing accounts and sign-in are unaffected. The first
      // production account is created out-of-band by
      // scripts/bootstrap-admin.mjs (see signup-policy.ts).
      disableSignUp: isSignUpDisabled(env.NODE_ENV),
      minPasswordLength: 12,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days idle/absolute window, PENDING tuning
      updateAge: 60 * 60 * 24,
      storeSessionInDatabase: true,
    },
    advanced: {
      cookiePrefix: SESSION_COOKIE_PREFIX,
      useSecureCookies: env.NODE_ENV === "production",
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: env.NODE_ENV === "production",
      },
    },
    trustedOrigins: [env.BETTER_AUTH_URL, env.NEXT_PUBLIC_APP_URL],
  });
}

export type AuthInstance = Awaited<ReturnType<typeof createAuth>>;

let authPromise: Promise<AuthInstance> | undefined;

export async function getAuth(): Promise<AuthInstance> {
  if (!authPromise) {
    authPromise = createAuth().catch((error: unknown) => {
      // Never cache a rejected initialization: a transient database outage
      // must be retryable on the next request, not fatal for the server's
      // entire lifetime.
      authPromise = undefined;
      throw error;
    });
  }
  return authPromise;
}

/** Server-side session verification for a request's headers. */
export async function verifySession(headers: Headers) {
  const auth = await getAuth();
  return auth.api.getSession({ headers });
}
