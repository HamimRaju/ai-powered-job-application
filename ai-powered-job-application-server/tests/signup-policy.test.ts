import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  isProductionBootstrapConfirmed,
  isSignUpDisabled,
  PRODUCTION_BOOTSTRAP_CONFIRM_ENV,
  PRODUCTION_BOOTSTRAP_CONFIRM_VALUE,
} from "../src/auth/signup-policy";
import { serverEnvSchema } from "../src/env/schema";

test("production disables public sign-up at the framework policy level", () => {
  assert.equal(isSignUpDisabled("production"), true);
});

test("development and test keep local owner sign-up", () => {
  assert.equal(isSignUpDisabled("development"), false);
  assert.equal(isSignUpDisabled("test"), false);
});

test("auth config wires disableSignUp to the server-runtime policy (no literal opt-out)", () => {
  const source = readFileSync(new URL("../src/auth/index.ts", import.meta.url), "utf8");
  assert.match(source, /disableSignUp:\s*isSignUpDisabled\(env\.NODE_ENV\)/);
  assert.doesNotMatch(source, /disableSignUp:\s*false/);
});

test("production bootstrap confirmation requires the exact operator value", () => {
  assert.equal(
    isProductionBootstrapConfirmed(PRODUCTION_BOOTSTRAP_CONFIRM_VALUE),
    true,
  );
  for (const rejected of [undefined, "", "true", "1", "yes", "Bootstrap-Single-Admin"]) {
    assert.equal(isProductionBootstrapConfirmed(rejected), false);
  }
});

test("bootstrap confirmation is not part of the deployed app env schema", () => {
  assert.equal(PRODUCTION_BOOTSTRAP_CONFIRM_ENV, "ALLOW_PRODUCTION_BOOTSTRAP");
  assert.equal(
    PRODUCTION_BOOTSTRAP_CONFIRM_ENV in serverEnvSchema.shape,
    false,
  );
});

test("bootstrap script gates production and refuses a second account", () => {
  const source = readFileSync(
    new URL("../scripts/bootstrap-admin.mjs", import.meta.url),
    "utf8",
  );
  assert.match(source, /ALLOW_PRODUCTION_BOOTSTRAP !== "bootstrap-single-admin"/);
  assert.match(source, /countDocuments\(\{\}\)/);
  assert.match(source, /refusing to bootstrap another/);
  // Adapter shape (verified live in Phase 2 Step 3): ObjectId-keyed rows,
  // no string `id` fields — otherwise sign-in cannot find the user.
  assert.match(source, /_id: userObjectId/);
  assert.match(source, /userId: userObjectId/);
  assert.doesNotMatch(source, /randomUUID/);
});
