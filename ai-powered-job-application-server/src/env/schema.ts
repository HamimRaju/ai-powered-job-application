import { z } from "zod";

/**
 * Pure environment schema. This module has no access to process.env and is
 * safe to import from tests or tooling. Server-only access lives in ./server.
 */
export const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // Required for every environment (foundation).
  BETTER_AUTH_SECRET: z
    .string()
    .min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
  BETTER_AUTH_URL: z.url("BETTER_AUTH_URL must be an absolute URL"),
  MONGODB_URI: z
    .string()
    .min(1, "MONGODB_URI is required")
    .refine(
      (value) => /^mongodb(\+srv)?:\/\//.test(value),
      "MONGODB_URI must start with mongodb:// or mongodb+srv://",
    ),
  MONGODB_DB_NAME: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, "MONGODB_DB_NAME contains invalid characters"),
  NEXT_PUBLIC_APP_URL: z.url("NEXT_PUBLIC_APP_URL must be an absolute URL"),

  // Optional until their modules are implemented. Secrets stay server-only.
  APP_ENCRYPTION_KEY: z.string().min(32).optional(),
  GMAIL_OAUTH_CLIENT_ID: z.string().min(1).optional(),
  GMAIL_OAUTH_CLIENT_SECRET: z.string().min(1).optional(),
  GITHUB_OAUTH_CLIENT_ID: z.string().min(1).optional(),
  GITHUB_OAUTH_CLIENT_SECRET: z.string().min(1).optional(),
  AI_PROVIDER_NAME: z.string().min(1).optional(),
  AI_API_KEY: z.string().min(1).optional(),
  AI_MODEL: z.string().min(1).optional(),
  SYNC_TOKEN: z.string().min(32).optional(),
  /** Operator sweep only (scripts/cleanup-orphaned-files.ts): orphan grace, hours. */
  GRIDFS_ORPHAN_GRACE_HOURS: z.coerce.number().positive().max(24 * 365).optional(),

  // Local-only bootstrap inputs (never set in production deployments).
  ADMIN_SEED_EMAIL: z.email().optional(),
  ADMIN_SEED_NAME: z.string().min(1).optional(),
  ADMIN_SEED_PASSWORD: z.string().min(12).optional(),

  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

/** Names of variables we intentionally read from process.env. */
const MANAGED_KEYS = Object.keys(serverEnvSchema.shape) as Array<keyof ServerEnv>;

export function pickManagedEnv(
  source: NodeJS.ProcessEnv,
): Record<string, string | undefined> {
  const picked: Record<string, string | undefined> = {};
  for (const key of MANAGED_KEYS) {
    picked[key] = source[key];
  }
  return picked;
}

export class ConfigurationError extends Error {
  readonly code = "CONFIGURATION_ERROR" as const;
  readonly invalidKeys: string[];

  constructor(invalidKeys: string[]) {
    super(
      `Invalid or missing environment configuration: ${invalidKeys.join(", ")}. ` +
        "Copy .env.example to .env.local and fill in the required values. " +
        "Values are never included in this error.",
    );
    this.name = "ConfigurationError";
    this.invalidKeys = invalidKeys;
  }
}

/** Validates without throwing secret values. */
export function parseServerEnv(source: NodeJS.ProcessEnv): ServerEnv {
  const result = serverEnvSchema.safeParse(pickManagedEnv(source));
  if (result.success) return result.data;

  const invalidKeys = [
    ...new Set(
      result.error.issues.map((issue) => String(issue.path[0] ?? "unknown")),
    ),
  ];
  throw new ConfigurationError(invalidKeys);
}
