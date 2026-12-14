import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The internal server workspace is TypeScript source; Next transpiles it
  // for server-only route handlers. Its entry point is guarded by server-only.
  transpilePackages: ["@careerpilot/server"],
  poweredByHeader: false,
  async headers() {
    // Baseline hardening only. CSP nonce tuning remains PENDING (SECURITY §6.5).
    const baseline = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      {
        key: "Referrer-Policy",
        value: "strict-origin-when-cross-origin",
      },
      {
        key: "Permissions-Policy",
        value: "camera=(), microphone=(), geolocation=()",
      },
    ];
    return [{ source: "/:path*", headers: baseline }];
  },
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    // The server package lives in the sibling folder; pin the Turbopack
    // project root to the shared parent so it can resolve that symlink
    // (otherwise it infers a lockfile directory above the repo).
    root: path.resolve(process.cwd(), ".."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
