#!/usr/bin/env tsx
/**
 * Operator GridFS orphan sweep (D-43). Dry-run by default; `--apply` deletes.
 *
 *   npx tsx scripts/cleanup-orphaned-files.ts [--apply] [--grace-hours=N]
 *
 * Grace resolution: --grace-hours > GRIDFS_ORPHAN_GRACE_HOURS > 24h.
 * Only files unreferenced by every `documents` row AND older than the grace
 * window are candidates. Output is counts + file ids only (no filenames,
 * no user data). Run from a trusted operator shell with server env present
 * (values come from the environment / local .env.local — never printed).
 */
import { cleanupOrphanedGridFsFiles } from "../src/modules/documents/orphan-cleanup";
import { getServerEnv } from "../src/env/server";

try {
  process.loadEnvFile(".env.local");
} catch {
  try {
    process.loadEnvFile("../ai-powered-job-application-client/.env.local");
  } catch {
    try {
      process.loadEnvFile("../ai-powered-job-application-client/.env");
    } catch {
      // Values may be supplied directly in the environment.
    }
  }
}

const args = process.argv.slice(2);
const dryRun = !args.includes("--apply");
const graceArg = args.find((a) => a.startsWith("--grace-hours="));
const envGraceHours = getServerEnv().GRIDFS_ORPHAN_GRACE_HOURS;
const graceHours = graceArg
  ? Number(graceArg.split("=")[1])
  : (envGraceHours ?? 24);
if (!Number.isFinite(graceHours) || graceHours < 0) {
  console.error("Invalid --grace-hours value.");
  process.exit(1);
}

const report = await cleanupOrphanedGridFsFiles({
  dryRun,
  graceMs: Math.round(graceHours * 60 * 60 * 1000),
});
console.log(
  JSON.stringify({
    mode: dryRun ? "dry-run" : "apply",
    graceHours,
    scannedFiles: report.scannedFiles,
    referencedFiles: report.referencedFiles,
    candidateCount: report.candidateFileIds.length,
    deletedCount: report.deletedCount,
    skippedRecentCount: report.skippedRecentCount,
    failedCount: report.failedCount,
    candidateFileIds: report.candidateFileIds,
  }),
);
process.exit(0);
