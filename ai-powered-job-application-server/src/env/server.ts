import { parseServerEnv, type ServerEnv } from "./schema";

let cached: ServerEnv | undefined;

/**
 * Returns validated server configuration. Validation is lazy so that builds
 * and static prerendering never require production credentials; the first
 * server-side use fails fast with a clear, value-free error.
 */
export function getServerEnv(): ServerEnv {
  if (!cached) cached = parseServerEnv(process.env);
  return cached;
}
