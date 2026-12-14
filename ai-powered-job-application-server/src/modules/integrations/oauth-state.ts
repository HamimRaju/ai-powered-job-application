import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  GITHUB_OAUTH_STATE_TTL_SECONDS,
  type GitHubAccess,
} from "../../contracts/integrations";

/**
 * One-time OAuth state for the GitHub web application flow
 * (INTEGRATIONS §4.1, SECURITY §3.1).
 *
 * Design:
 *
 * - The `state` sent to GitHub is an opaque random nonce (it never carries
 *   secrets — GitHub echoes it back in the callback URL).
 * - The nonce, the PKCE `code_verifier`, the initiating user id and the
 *   requested access level live in an **HttpOnly, SameSite=Lax cookie**
 *   scoped to the callback path, signed with HMAC-SHA256 over a key derived
 *   from `BETTER_AUTH_SECRET`.
 * - The callback must present both halves: the cookie (which a third-party
 *   site cannot set or attach to the top-level redirect) and the echoed
 *   `state`. Comparison is constant-time.
 * - The cookie is consumed on first read, so a replayed callback finds no
 *   state at all → `missing_state`. Authorization codes are additionally
 *   single-use at GitHub's end (10-minute lifetime).
 *
 * PKCE (RFC 7636) is supported by GitHub OAuth Apps with `S256` only —
 * GitHub rejects `plain`, so it is never generated here.
 */
export type GitHubOAuthState = {
  /** Signed payload version. */
  v: 1;
  /** Echoed in the callback `state` parameter. */
  n: string;
  /** PKCE code_verifier (43-char base64url of 32 random bytes). */
  verifier: string;
  /** CareerPilot user that started the flow — GitHub is never a login. */
  u: string;
  access: GitHubAccess;
  /** Unix seconds. */
  iat: number;
  exp: number;
};

export type PkcePair = {
  verifier: string;
  challenge: string;
};

/** `code_verifier` = 43-char base64url(32 random bytes) per RFC 7636 §4.1. */
export function createPkcePair(): PkcePair {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: derivePkceChallenge(verifier) };
}

/** Challenge = BASE64URL(SHA256(ascii(verifier))) — RFC 7636 §4.2 (S256). */
export function derivePkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload, "utf8").digest("base64url");
}

export function createGitHubOAuthState(input: {
  userId: string;
  access: GitHubAccess;
  secret: string;
  now?: Date;
}): { state: string; cookieValue: string; codeChallenge: string } {
  const now = input.now ?? new Date();
  const iat = Math.floor(now.getTime() / 1000);
  const { verifier, challenge } = createPkcePair();
  const payload: GitHubOAuthState = {
    v: 1,
    n: randomBytes(16).toString("base64url"),
    verifier,
    u: input.userId,
    access: input.access,
    iat,
    exp: iat + GITHUB_OAUTH_STATE_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  return {
    state: payload.n,
    cookieValue: `${encoded}.${sign(encoded, input.secret)}`,
    codeChallenge: challenge,
  };
}

export type StateVerification =
  | { ok: true; state: GitHubOAuthState }
  | { ok: false; reason: "malformed" | "bad_signature" | "expired" };

export function verifyGitHubOAuthState(
  cookieValue: string | null | undefined,
  secret: string,
  now?: Date,
): StateVerification {
  if (!cookieValue) return { ok: false, reason: "malformed" };

  const separator = cookieValue.lastIndexOf(".");
  if (separator <= 0) return { ok: false, reason: "malformed" };

  const encoded = cookieValue.slice(0, separator);
  const signature = cookieValue.slice(separator + 1);
  const expected = sign(encoded, secret);

  const signatureBuffer = Buffer.from(signature, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  if (
    signatureBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(signatureBuffer, expectedBuffer)
  ) {
    return { ok: false, reason: "bad_signature" };
  }

  let payload: GitHubOAuthState;
  try {
    payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as GitHubOAuthState;
  } catch {
    return { ok: false, reason: "malformed" };
  }

  if (
    payload?.v !== 1 ||
    typeof payload.n !== "string" ||
    typeof payload.verifier !== "string" ||
    typeof payload.u !== "string" ||
    typeof payload.access !== "string" ||
    typeof payload.exp !== "number"
  ) {
    return { ok: false, reason: "malformed" };
  }

  const current = Math.floor((now ?? new Date()).getTime() / 1000);
  if (payload.exp <= current) return { ok: false, reason: "expired" };

  return { ok: true, state: payload };
}

/** Constant-time comparison of the echoed `state` against the cookie nonce. */
export function matchesStateNonce(
  provided: string | null | undefined,
  expected: string,
): boolean {
  if (typeof provided !== "string" || provided.length === 0) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/* ------------------------------------------------------------------ *
 * Gmail one-time OAuth state (Step 23)
 *
 * Same signed-cookie design as GitHub, minus PKCE: Google's web-server
 * (confidential client) flow documented at
 * developers.google.com/identity/protocols/oauth2/web-server does not list
 * `code_challenge` parameters — PKCE is documented for client-side/desktop
 * public clients. The code exchange is protected by the client secret, the
 * exact registered redirect URI, and this single-use signed state cookie.
 * ------------------------------------------------------------------ */

export type GmailOAuthState = {
  v: 1;
  /** Echoed in the callback `state` parameter. */
  n: string;
  /** CareerPilot user that started the flow — Gmail is never a login. */
  u: string;
  /** Space-delimited scopes requested (Step 24 send authorization adds gmail.send). */
  scope?: string;
  /** Whitelisted post-flow path (`/communications` for send authorization). */
  next?: string;
  /** Unix seconds. */
  iat: number;
  exp: number;
};

export function createGmailOAuthState(input: {
  userId: string;
  secret: string;
  ttlSeconds: number;
  scope?: string;
  next?: string;
  now?: Date;
}): { state: string; cookieValue: string } {
  const now = input.now ?? new Date();
  const iat = Math.floor(now.getTime() / 1000);
  const payload: GmailOAuthState = {
    v: 1,
    n: randomBytes(16).toString("base64url"),
    u: input.userId,
    ...(input.scope ? { scope: input.scope } : {}),
    ...(input.next ? { next: input.next } : {}),
    iat,
    exp: iat + input.ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  return {
    state: payload.n,
    cookieValue: `${encoded}.${sign(encoded, input.secret)}`,
  };
}

export type GmailStateVerification =
  | { ok: true; state: GmailOAuthState }
  | { ok: false; reason: "malformed" | "bad_signature" | "expired" };

export function verifyGmailOAuthState(
  cookieValue: string | null | undefined,
  secret: string,
  now?: Date,
): GmailStateVerification {
  if (!cookieValue) return { ok: false, reason: "malformed" };

  const separator = cookieValue.lastIndexOf(".");
  if (separator <= 0) return { ok: false, reason: "malformed" };

  const encoded = cookieValue.slice(0, separator);
  const signature = cookieValue.slice(separator + 1);
  const expected = sign(encoded, secret);

  const signatureBuffer = Buffer.from(signature, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  if (
    signatureBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(signatureBuffer, expectedBuffer)
  ) {
    return { ok: false, reason: "bad_signature" };
  }

  let payload: GmailOAuthState;
  try {
    payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as GmailOAuthState;
  } catch {
    return { ok: false, reason: "malformed" };
  }

  if (
    payload?.v !== 1 ||
    typeof payload.n !== "string" ||
    typeof payload.u !== "string" ||
    typeof payload.exp !== "number" ||
    (payload.scope !== undefined && typeof payload.scope !== "string") ||
    (payload.next !== undefined && typeof payload.next !== "string")
  ) {
    return { ok: false, reason: "malformed" };
  }

  const current = Math.floor((now ?? new Date()).getTime() / 1000);
  if (payload.exp <= current) return { ok: false, reason: "expired" };

  return { ok: true, state: payload };
}
