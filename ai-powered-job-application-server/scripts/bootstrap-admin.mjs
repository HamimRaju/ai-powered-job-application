#!/usr/bin/env node
/**
 * One-time local admin bootstrap (SECURITY §2.2, D-28 Proposed).
 * Creates exactly one Better Auth user with a credential account.
 * Never deploy this script or set ADMIN_SEED_* in a production environment.
 *
 * Usage: ADMIN_SEED_EMAIL=… ADMIN_SEED_NAME=… ADMIN_SEED_PASSWORD=… \
 *        MONGODB_URI=… MONGODB_DB_NAME=… node scripts/bootstrap-admin.mjs
 */
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { hashPassword } from "better-auth/crypto";

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to bootstrap an admin in production.");
  process.exit(1);
}

// Load local .env.local when present (Node >= 20.12).
try {
  process.loadEnvFile(".env.local");
} catch {
  // Absent file is fine; values may be supplied directly in the environment.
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

  const existing = await users.findOne({ email });
  if (existing) {
    console.log("An admin with that email already exists; nothing was changed.");
    process.exit(0);
  }

  const id = randomUUID();
  const passwordHash = await hashPassword(process.env.ADMIN_SEED_PASSWORD);

  await users.insertOne({
    id,
    name,
    email,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
  });
  await db.collection("account").insertOne({
    id: randomUUID(),
    userId: id,
    providerId: "credential",
    accountId: id,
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
