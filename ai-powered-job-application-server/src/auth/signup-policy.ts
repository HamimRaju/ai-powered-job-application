/**
 * Single-user registration policy (pure; no env/DB access).
 *
 * Public sign-up is disabled at the Better Auth framework level whenever
 * NODE_ENV is "production". Development/test keep the local self-service
 * sign-up so the owner can provision a local account; that path is never
 * reachable in a production deployment and cannot be enabled by any
 * client-submitted value — NODE_ENV comes only from the server runtime.
 *
 * First production account: created out-of-band by the operator-run
 * `scripts/bootstrap-admin.mjs` (requires direct MongoDB credentials plus
 * the exact confirmation constant below, and refuses if any user exists).
 * The confirmation variable is deliberately NOT part of the app env schema:
 * the running application never reads it, so it cannot become a runtime
 * sign-up bypass.
 */
export type AppNodeEnv = "development" | "test" | "production";

export function isSignUpDisabled(nodeEnv: AppNodeEnv): boolean {
  return nodeEnv === "production";
}

/** Script-only (never deployed runtime env) production bootstrap gate. */
export const PRODUCTION_BOOTSTRAP_CONFIRM_ENV = "ALLOW_PRODUCTION_BOOTSTRAP";
export const PRODUCTION_BOOTSTRAP_CONFIRM_VALUE = "bootstrap-single-admin";

export function isProductionBootstrapConfirmed(
  value: string | undefined,
): boolean {
  return value === PRODUCTION_BOOTSTRAP_CONFIRM_VALUE;
}
