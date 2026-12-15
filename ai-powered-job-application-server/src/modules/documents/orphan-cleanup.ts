import { ObjectId } from "mongodb";
import { AppError } from "../../errors";
import { getGridFsBucket } from "../../db/mongo";
import { deleteBytes, listFiles, type GridFsFileMeta } from "../../storage/gridfs";
import { createMongoDocumentRepository } from "./document.repository";
import type { DocumentRepository } from "./document.types";

/**
 * GridFS orphan sweep (D-43). Orphans arise when a GridFS delete fails
 * after the metadata row was removed (deleteDocument reports
 * `503 + pendingFileCount`), or an upload rollback fails to remove bytes.
 *
 * Safety invariants:
 * - A file is a candidate ONLY when no `documents` row references its id
 *   (`gridFsFileId`) — referenced files are never deleted, in any mode.
 * - Candidates younger than the grace period are skipped (an upload in
 *   flight writes bytes before inserting metadata — the grace window is
 *   what makes that race impossible to hit).
 * - Dry-run (default) deletes nothing and only reports.
 * - This is an operator-run maintenance path, never an HTTP endpoint and
 *   never invoked automatically by the app.
 */
export const DEFAULT_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;

export type OrphanCleanupDeps = {
  repository?: Pick<DocumentRepository, "findAllGridFsFileIds">;
  listFiles?: () => Promise<GridFsFileMeta[]>;
  deleteFile?: (id: ObjectId) => Promise<void>;
};

export type OrphanCleanupReport = {
  dryRun: boolean;
  graceMs: number;
  scannedFiles: number;
  referencedFiles: number;
  /** Unreferenced AND older than the grace window (ids only — no filenames or user data). */
  candidateFileIds: string[];
  deletedCount: number;
  skippedRecentCount: number;
  failedCount: number;
};

export async function cleanupOrphanedGridFsFiles(
  options: { dryRun?: boolean; graceMs?: number; now?: Date } = {},
  deps: OrphanCleanupDeps = {},
): Promise<OrphanCleanupReport> {
  const dryRun = options.dryRun ?? true;
  const graceMs = options.graceMs ?? DEFAULT_ORPHAN_GRACE_MS;
  if (!Number.isFinite(graceMs) || graceMs < 0) {
    throw new AppError("VALIDATION_ERROR", "Invalid orphan grace period.", 400);
  }
  const now = options.now ?? new Date();
  const cutoff = now.getTime() - graceMs;

  const repository = deps.repository ?? createMongoDocumentRepository();
  const referenced = new Set(
    (await repository.findAllGridFsFileIds()).map((id) => id.toHexString()),
  );

  const files =
    deps.listFiles ??
    (async () => {
      const bucket = await getGridFsBucket();
      return listFiles(bucket);
    });
  const deleteFile =
    deps.deleteFile ??
    (async (id: ObjectId) => {
      const bucket = await getGridFsBucket();
      await deleteBytes(bucket, id);
    });

  const report: OrphanCleanupReport = {
    dryRun,
    graceMs,
    scannedFiles: 0,
    referencedFiles: referenced.size,
    candidateFileIds: [],
    deletedCount: 0,
    skippedRecentCount: 0,
    failedCount: 0,
  };

  for (const file of await files()) {
    report.scannedFiles += 1;
    if (referenced.has(file.id.toHexString())) continue;
    if (file.uploadDate.getTime() > cutoff) {
      report.skippedRecentCount += 1;
      continue;
    }
    report.candidateFileIds.push(file.id.toHexString());
    if (dryRun) continue;
    try {
      await deleteFile(file.id);
      report.deletedCount += 1;
    } catch {
      // One bad file must not abort the sweep; it stays a candidate next run.
      report.failedCount += 1;
    }
  }
  return report;
}
