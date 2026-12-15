#!/usr/bin/env node
/**
 * One-time single-admin bootstrap (SECURITY §2.2, D-41).
 * Creates the first Better Auth user with a credential account, and refuses
 * to create another once any user exists. This script is the ONLY way to
 * create the first production account (public sign-up is disabled in
 * production at the Better Auth framework level). It is not an HTTP
 * endpoint: running it requires a trusted operator shell with direct
 * MongoDB credentials, so it cannot be used for public registration.
 *
 * Production runs additionally require the exact transient confirmation
 *   ALLOW_PRODUCTION_BOOTSTRAP=bootstrap-single-admin
 * set in the operator shell only (never in the deployed app's runtime env;
 * the app never reads it — see src/auth/signup-policy.ts). In production
 * this script does not load .env.local.
 *
 * Usage (development):
 *   ADMIN_SEED_EMAIL=… ADMIN_SEED_NAME=… ADMIN_SEED_PASSWORD=… \
 *   MONGODB_URI=… MONGODB_DB_NAME=… node scripts/bootstrap-admin.mjs
 * Usage (production, from a trusted operator shell):
 *   NODE_ENV=production ALLOW_PRODUCTION_BOOTSTRAP=bootstrap-single-admin \
 *   ADMIN_SEED_EMAIL=… ADMIN_SEED_NAME=… ADMIN_SEED_PASSWORD=… \
 *   MONGODB_URI=… MONGODB_DB_NAME=… node scripts/bootstrap-admin.mjs
 * Unset ALLOW_PRODUCTION_BOOTSTRAP and ADMIN_SEED_* immediately afterwards.
 */
import { MongoClient, ObjectId } from "mongodb";
import { hashPassword } from "better-auth/crypto";

const isProduction = process.env.NODE_ENV === "production";
// Mirror of PRODUCTION_BOOTSTRAP_CONFIRM_* in src/auth/signup-policy.ts
// (this .mjs script runs without a TypeScript loader).
if (isProduction && process.env.ALLOW_PRODUCTION_BOOTSTRAP !== "bootstrap-single-admin") {
  console.error(
    "Refusing production bootstrap without the exact operator confirmation ALLOW_PRODUCTION_BOOTSTRAP=bootstrap-single-admin.",
  );
  process.exit(1);
}

if (!isProduction) {
  // Load local .env.local when present (Node >= 20.12). Never in production:
  // production values come only from the operator's explicit shell env.
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // Absent file is fine; values may be supplied directly in the environment.
  }
}

const required = [
  "MONGODB_URI",
  "MONGODB_DB_NAME",
  "ADMIN_SEED_EMAIL",
  "ADMIN_SEED_NAME",
  "ADMIN_SEED_PASSWORD",
];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  console.error(`Missing required variables: ${missing.join(", ")}`);
  process.exit(1);
}
if (process.env.ADMIN_SEED_PASSWORD.length < 12) {
  console.error("ADMIN_SEED_PASSWORD must be at least 12 characters.");
  process.exit(1);
}

const email = process.env.ADMIN_SEED_EMAIL.trim().toLowerCase();
const name = process.env.ADMIN_SEED_NAME.trim();
const now = new Date();
const client = new MongoClient(process.env.MONGODB_URI);

try {
  await client.connect();
  const db = client.db(process.env.MONGODB_DB_NAME);
  const users = db.collection("user");

  // Single-user invariant: bootstrap creates an account only when none
  // exists at all, so it can never be reused to add further accounts.
  const existingCount = await users.countDocuments({});
  if (existingCount > 0) {
    console.log(
      "An account already exists; refusing to bootstrap another. Nothing was changed.",
    );
    process.exit(0);
  }

  const passwordHash = await hashPassword(process.env.ADMIN_SEED_PASSWORD);

  // Match the Better Auth Mongo adapter's stored shape (verified live):
  // the adapter keys users/accounts by `_id: ObjectId` and derives the
  // string id from it; there are no `id` fields. Rows written in any other
  // shape are invisible to sign-in ("User not found").
  const userObjectId = new ObjectId();
  await users.insertOne({
    _id: userObjectId,
    name,
    email,
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  });
  await db.collection("account").insertOne({
    _id: new ObjectId(),
    userId: userObjectId,
    providerId: "credential",
    accountId: userObjectId.toHexString(),
    password: passwordHash,
    createdAt: now,
    updatedAt: now,
  });

  console.log(`Created the single admin account for ${email}.`);
  console.log("Remove ADMIN_SEED_* from your environment after bootstrapping.");
} catch {
  // Do not print connection strings or driver details.
  console.error("Bootstrap failed. Check MongoDB connectivity and credentials.");
  process.exitCode = 1;
} finally {
  await client.close();
}
