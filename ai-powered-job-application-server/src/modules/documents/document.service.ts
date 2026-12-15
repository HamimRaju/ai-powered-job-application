import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import {
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_LABELS,
  DOCUMENT_KIND_LABELS,
  DOCUMENT_MAX_BYTES,
  DOCUMENT_UPLOAD_CATEGORIES,
  documentListQuerySchema,
  documentReplaceInputSchema,
  documentUpdateInputSchema,
  type DocumentApplicationDto,
  type DocumentCategory,
  type DocumentDetailDto,
  type DocumentFormat,
  type DocumentListDto,
  type DocumentSummaryDto,
  type DocumentUploadCategory,
  type DocumentVersionDto,
} from "../../contracts/documents";
import { MASTER_CV_ALLOWED } from "../../contracts/master-cv";
import { decodeCursor, encodeCursor } from "../../cursor";
import { AppError } from "../../errors";
import { parseObjectId } from "../../object-id";
import { zodValidationError } from "../../validation";
import { createMongoApplicationRepository } from "../applications/application.repository";
import type { ApplicationRepository } from "../applications/application.types";
import { createMongoJobRepository } from "../jobs/job.repository";
import type { JobRepository } from "../jobs/job.types";
import {
  createGridFsStorage,
  detectFormat,
  getMasterCv,
  sanitizeFileName,
  uploadMasterCv,
  type CvStorage,
  type MasterCvFile,
} from "../profile/master-cv.service";
import {
  createMongoMasterCvRepository,
  type MasterCvRepository,
} from "../profile/master-cv.repository";
import { createMongoDocumentRepository } from "./document.repository";
import type { DocumentRepository, DocumentRow } from "./document.types";

/**
 * Document library (Step 20) — DATA_LIFECYCLE Workflow 9 + D-30.
 *
 * Reuses the approved Master CV machinery (W9.1 validation, GridFS-first
 * ordering with the metadata row as commit point, `CvStorage` interface)
 * instead of duplicating it. Version chains for `kind = upload` follow the
 * same append-only rule as the Master CV (W9.5): a replacement is always a
 * new row — bytes are never overwritten — linked by `replacedBy`.
 */

/** Chain-walk bound — a safety net against corrupt cyclic data. */
const MAX_CHAIN = 50;

function requireUser(userId: string): void {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
}

type ApplicationLink = Pick<
  ApplicationRepository,
  "findById" | "findByIds" | "referencesSubmittedDocument"
>;

/** Shared upload input — same shape as the Master CV endpoint accepts. */
export type DocumentUploadInput = MasterCvFile & {
  applicationId?: string | null;
  /** D-43 stored category; defaults to `other`. Master CV category is kind-derived. */
  category?: DocumentUploadCategory;
};

/** Authoritative DTO category (D-43): kind-derived for CVs, stored-or-`other` otherwise. */
export function documentCategoryOf(row: Pick<DocumentRow, "kind" | "category">): DocumentCategory {
  if (row.kind === "master_cv") return "master_cv";
  return row.category && DOCUMENT_CATEGORIES.includes(row.category)
    ? row.category
    : "other";
}

/**
 * W9.1 validation: size cap, declared MIME + magic bytes + DOCX structure
 * (`detectFormat`), and extension agreement — the browser is never trusted.
 */
function validateUploadFile(file: MasterCvFile): {
  format: DocumentFormat;
  sha256: string;
  originalName: string;
  mimeType: string;
} {
  if (file.bytes.length === 0) {
    throw new AppError("FILE_INVALID", "The uploaded file is empty.", 422);
  }
  if (file.bytes.length > DOCUMENT_MAX_BYTES) {
    throw new AppError(
      "FILE_TOO_LARGE",
      "The file exceeds the 10 MB upload limit.",
      413,
    );
  }
  const format = detectFormat(file.bytes, file.mimeType);
  const lower = file.originalName.toLowerCase();
  const extension = lower.endsWith(".docx")
    ? "docx"
    : lower.endsWith(".pdf")
      ? "pdf"
      : null;
  if (!extension) {
    throw new AppError(
      "FILE_INVALID",
      "Only .pdf and .docx files are accepted.",
      422,
    );
  }
  if (extension !== format) {
    throw new AppError(
      "FILE_INVALID",
      "The file extension does not match its content.",
      422,
    );
  }
  return {
    format,
    sha256: createHash("sha256").update(file.bytes).digest("hex"),
    originalName: sanitizeFileName(file.originalName),
    // Canonical MIME from the validated rule — never the declared value.
    mimeType: MASTER_CV_ALLOWED[format].mimeType,
  };
}

/** Resolves the linked application for a detail response (§1.9 read-side join). */
async function toApplicationDto(
  userId: string,
  applicationId: ObjectId | null | undefined,
  applications: ApplicationLink,
  jobs: JobRepository,
): Promise<DocumentApplicationDto | null> {
  if (!applicationId) return null;
  const application = await applications.findById(userId, applicationId);
  if (!application) return null;
  const job = await jobs.findById(userId, application.jobId);
  return {
    id: application._id.toHexString(),
    company: job?.company ?? "—",
    title: job?.title ?? "—",
  };
}

/** Batched application joins for a whole page — one query each, no N+1. */
async function resolveApplicationDtos(
  userId: string,
  rows: DocumentRow[],
  applications: ApplicationLink,
  jobs: JobRepository,
): Promise<Map<string, DocumentApplicationDto>> {
  const out = new Map<string, DocumentApplicationDto>();
  const ids = [
    ...new Set(
      rows
        .map((row) => row.applicationId)
        .filter((value): value is ObjectId => Boolean(value)),
    ),
  ];
  if (!ids.length) return out;
  const appDocs = await applications.findByIds(userId, ids);
  const jobIds = [...new Set(appDocs.map((app) => app.jobId))];
  const jobDocs = jobIds.length ? await jobs.findByIds(userId, jobIds) : [];
  const jobById = new Map(jobDocs.map((job) => [job._id.toHexString(), job]));
  for (const app of appDocs) {
    const job = jobById.get(app.jobId.toHexString());
    out.set(app._id.toHexString(), {
      id: app._id.toHexString(),
      company: job?.company ?? "—",
      title: job?.title ?? "—",
    });
  }
  return out;
}

function isCurrentRow(row: DocumentRow, latestMasterCvVersion: number | null): boolean {
  if (row.kind === "master_cv") {
    return latestMasterCvVersion !== null && row.masterCvVersion === latestMasterCvVersion;
  }
  // `upload` chains: null/absent = tip. Exports are never chained.
  return row.replacedBy == null;
}

function versionOf(row: DocumentRow, chainVersions: Map<string, number>): number | null {
  if (row.kind === "master_cv") return row.masterCvVersion ?? null;
  if (row.kind === "upload") return chainVersions.get(row._id.toHexString()) ?? null;
  return null;
}

function toSummaryDto(
  row: DocumentRow,
  application: DocumentApplicationDto | null,
  version: number | null,
  isCurrent: boolean,
): DocumentSummaryDto {
  const category = documentCategoryOf(row);
  return {
    id: row._id.toHexString(),
    kind: row.kind,
    kindLabel: DOCUMENT_KIND_LABELS[row.kind],
    category,
    categoryLabel: DOCUMENT_CATEGORY_LABELS[category],
    state: row.state,
    format: row.format,
    originalName: row.originalName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    version,
    isCurrent,
    isSnapshot: row.isSnapshot,
    applicationId: row.applicationId ? row.applicationId.toHexString() : null,
    application,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    readyAt: row.readyAt ? row.readyAt.toISOString() : null,
  };
}

/**
 * Collects every row of a logical document's version family, oldest first.
 * Walks predecessors through `{replacedBy ∈ ids}` (indexed, batched per
 * layer) and successors through the stored pointer. Dangling successors
 * (a tolerated partial failure) end the walk instead of erroring.
 */
async function collectFamily(
  userId: string,
  start: DocumentRow,
  repository: DocumentRepository,
): Promise<DocumentRow[]> {
  const seen = new Set<string>([start._id.toHexString()]);
  const backward: DocumentRow[] = [];
  let frontier: ObjectId[] = [start._id];
  for (let depth = 0; depth < MAX_CHAIN; depth++) {
    const predecessors = await repository.findPredecessors(userId, frontier);
    const next: ObjectId[] = [];
    for (const predecessor of predecessors) {
      const hex = predecessor._id.toHexString();
      if (seen.has(hex)) continue;
      seen.add(hex);
      backward.push(predecessor);
      next.push(predecessor._id);
    }
    if (!next.length) break;
    frontier = next;
  }
  backward.reverse(); // nearest-first → oldest first

  const forward: DocumentRow[] = [];
  let successorId: ObjectId | null | undefined = start.replacedBy ?? null;
  while (successorId) {
    const hex = successorId.toHexString();
    if (seen.has(hex)) break; // cycle guard
    const successor: DocumentRow | null = await repository.findById(userId, successorId);
    if (!successor) break; // dangling pointer — tolerate, stay readable
    seen.add(hex);
    forward.push(successor);
    successorId = successor.replacedBy ?? null;
  }
  return [...backward, start, ...forward];
}

/**
 * Batched version numbers for a page of current rows: walks each chain
 * backwards from the current tips, layer by layer, so the whole page costs
 * at most (max chain depth) queries — never one per row.
 */
async function computeChainVersions(
  userId: string,
  rows: DocumentRow[],
  repository: DocumentRepository,
): Promise<Map<string, number>> {
  const versions = new Map<string, number>();
  const uploads = rows.filter((row) => row.kind === "upload");
  if (!uploads.length) return versions;

  const distance = new Map<string, number>();
  const root = new Map<string, string>();
  let frontier: ObjectId[] = [];
  for (const row of uploads) {
    const hex = row._id.toHexString();
    distance.set(hex, 0);
    root.set(hex, hex);
    frontier.push(row._id);
  }
  for (let layer = 1; layer < MAX_CHAIN && frontier.length; layer++) {
    const predecessors = await repository.findPredecessors(userId, frontier);
    const next: ObjectId[] = [];
    for (const predecessor of predecessors) {
      const hex = predecessor._id.toHexString();
      if (distance.has(hex)) continue;
      const parentHex = predecessor.replacedBy?.toHexString();
      const parentDistance = parentHex ? distance.get(parentHex) : undefined;
      const parentRoot = parentHex ? root.get(parentHex) : undefined;
      distance.set(hex, (parentDistance ?? 0) + 1);
      if (parentRoot) root.set(hex, parentRoot);
      next.push(predecessor._id);
    }
    frontier = next;
  }
  // Version number of a current row = size of its family (max depth + 1).
  const totals = new Map<string, number>();
  for (const [hex, depth] of distance) {
    const familyRoot = root.get(hex);
    if (!familyRoot) continue;
    totals.set(familyRoot, Math.max(totals.get(familyRoot) ?? 1, depth + 1));
  }
  for (const row of uploads) {
    const hex = row._id.toHexString();
    const total = totals.get(hex);
    if (total) versions.set(hex, total);
  }
  return versions;
}

/** Resolves the optional association target before any write happens. */
async function resolveOwnedApplication(
  userId: string,
  applicationId: string,
  applications: ApplicationLink,
): Promise<ObjectId> {
  const id = parseObjectId(applicationId, "application id");
  const application = await applications.findById(userId, id);
  // Identical 404 for "does not exist" and "belongs to someone else" (§7.2).
  if (!application) throw new AppError("NOT_FOUND", "Application not found.", 404);
  return id;
}

export async function listDocuments(
  userId: string,
  rawQuery: unknown,
  repository: DocumentRepository = createMongoDocumentRepository(),
  applications: ApplicationLink = createMongoApplicationRepository(),
  jobs: JobRepository = createMongoJobRepository(),
): Promise<DocumentListDto> {
  requireUser(userId);
  const parsed = documentListQuerySchema.safeParse(rawQuery);
  if (!parsed.success) throw zodValidationError(parsed.error, "document query");
  const cursor = parsed.data.cursor ? decodeCursor(parsed.data.cursor) : null;
  if (parsed.data.cursor && !cursor) {
    throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
  }

  // The library shows only the current Master CV version (W9.1); resolve the
  // highest stored version once and let the repository apply the predicate.
  const needsMasterFilter =
    !parsed.data.kind || parsed.data.kind === "master_cv";
  const latestMasterCvVersion = needsMasterFilter
    ? await repository.latestMasterCvVersion(userId)
    : undefined;

  const page = await repository.list(userId, {
    query: parsed.data,
    cursor,
    latestMasterCvVersion,
  });

  const [chainVersions, applicationDtos] = await Promise.all([
    computeChainVersions(userId, page.items, repository),
    resolveApplicationDtos(userId, page.items, applications, jobs),
  ]);

  return {
    items: page.items.map((row) =>
      toSummaryDto(
        row,
        row.applicationId
          ? (applicationDtos.get(row.applicationId.toHexString()) ?? null)
          : null,
        versionOf(row, chainVersions),
        isCurrentRow(row, latestMasterCvVersion ?? null),
      ),
    ),
    nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
  };
}

export async function getDocument(
  userId: string,
  rawId: string,
  repository: DocumentRepository = createMongoDocumentRepository(),
  applications: ApplicationLink = createMongoApplicationRepository(),
  jobs: JobRepository = createMongoJobRepository(),
): Promise<DocumentDetailDto> {
  requireUser(userId);
  const id = parseObjectId(rawId, "document id");
  const row = await repository.findById(userId, id);
  if (!row) throw new AppError("NOT_FOUND", "Document not found.", 404);

  const latestMasterCvVersion =
    row.kind === "master_cv" ? await repository.latestMasterCvVersion(userId) : null;

  let version: number | null;
  if (row.kind === "upload") {
    const family = await collectFamily(userId, row, repository);
    version = family.findIndex((member) => member._id.equals(row._id)) + 1;
  } else {
    version = versionOf(row, new Map());
  }

  const application = await toApplicationDto(
    userId,
    row.applicationId,
    applications,
    jobs,
  );
  return toSummaryDto(
    row,
    application,
    version,
    isCurrentRow(row, latestMasterCvVersion),
  );
}

export async function getDocumentVersions(
  userId: string,
  rawId: string,
  repository: DocumentRepository = createMongoDocumentRepository(),
  masterCvRepository: MasterCvRepository = createMongoMasterCvRepository(),
): Promise<{ documentId: string; items: DocumentVersionDto[] }> {
  requireUser(userId);
  const id = parseObjectId(rawId, "document id");
  const row = await repository.findById(userId, id);
  if (!row) throw new AppError("NOT_FOUND", "Document not found.", 404);

  if (row.kind === "master_cv") {
    // Reuse the Step 16 version listing rather than a second mechanism.
    const versions = await getMasterCv(userId, masterCvRepository);
    return {
      documentId: row._id.toHexString(),
      items: versions.map((version) => ({
        id: version.id,
        version: version.masterCvVersion,
        isCurrent: version.isCurrent,
        format: version.format,
        originalName: version.originalName,
        sizeBytes: version.sizeBytes,
        createdAt: version.createdAt,
        updatedAt: version.updatedAt,
      })),
    };
  }

  const family = await collectFamily(userId, row, repository);
  const isExport = row.kind === "artifact_export";
  return {
    documentId: row._id.toHexString(),
    items: family.map((member, index) => ({
      id: member._id.toHexString(),
      version: isExport ? null : index + 1,
      isCurrent: member.replacedBy == null,
      format: member.format,
      originalName: member.originalName,
      sizeBytes: member.sizeBytes,
      createdAt: member.createdAt.toISOString(),
      updatedAt: member.updatedAt.toISOString(),
    })),
  };
}

export async function uploadDocument(
  userId: string,
  input: DocumentUploadInput,
  repository: DocumentRepository = createMongoDocumentRepository(),
  storage?: CvStorage,
  applications: ApplicationLink = createMongoApplicationRepository(),
  jobs: JobRepository = createMongoJobRepository(),
): Promise<DocumentDetailDto> {
  requireUser(userId);
  const category: DocumentUploadCategory = input.category ?? "other";
  if (!DOCUMENT_UPLOAD_CATEGORIES.includes(category)) {
    throw new AppError("VALIDATION_ERROR", "Invalid document category.", 400);
  }
  const validated = validateUploadFile(input);
  const applicationId = input.applicationId
    ? await resolveOwnedApplication(userId, input.applicationId, applications)
    : null;

  const store = storage ?? (await createGridFsStorage());
  const documentId = new ObjectId();
  const filename = `${userId}/${documentId.toHexString()}.${validated.format}`;

  // GridFS bytes first; the metadata row is the commit point (W9.4).
  let gridFsFileId: ObjectId;
  try {
    gridFsFileId = await store.upload(filename, input.bytes, {
      documentId,
      userId,
    });
  } catch {
    throw new AppError("STORAGE_ERROR", "File upload failed. Please retry.", 503);
  }

  const now = new Date();
  const row: DocumentRow = {
    _id: documentId,
    userId,
    kind: "upload",
    state: "stored",
    gridFsFileId,
    format: validated.format,
    originalName: validated.originalName,
    mimeType: validated.mimeType,
    sizeBytes: input.bytes.length,
    sha256: validated.sha256,
    replacedBy: null,
    applicationId,
    category,
    isSnapshot: false,
    createdAt: now,
    updatedAt: now,
    readyAt: now,
  };

  try {
    await repository.insert(row);
  } catch {
    // Metadata failed: remove the orphan bytes before surfacing the error.
    try {
      await store.delete(gridFsFileId);
    } catch {
      // Orphan remains invisible; the documented sweep can clean it up.
    }
    throw new AppError("STORAGE_ERROR", "File upload failed. Please retry.", 503);
  }

  const application = await toApplicationDto(userId, applicationId, applications, jobs);
  return toSummaryDto(row, application, 1, true);
}

export async function replaceDocument(
  userId: string,
  rawId: string,
  file: MasterCvFile,
  rawForm: unknown,
  repository: DocumentRepository = createMongoDocumentRepository(),
  storage?: CvStorage,
  applications: ApplicationLink = createMongoApplicationRepository(),
  jobs: JobRepository = createMongoJobRepository(),
  masterCvRepository: MasterCvRepository = createMongoMasterCvRepository(),
): Promise<DocumentDetailDto> {
  requireUser(userId);
  const id = parseObjectId(rawId, "document id");
  const parsedForm = documentReplaceInputSchema.safeParse(rawForm);
  if (!parsedForm.success) {
    throw zodValidationError(parsedForm.error, "replace form");
  }
  const expectedUpdatedAt = new Date(parsedForm.data.expectedUpdatedAt);

  const row = await repository.findById(userId, id);
  if (!row) throw new AppError("NOT_FOUND", "Document not found.", 404);

  // Early optimistic-concurrency check before any bytes move.
  if (row.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
    throw new AppError(
      "CONFLICT",
      "This document changed since it was loaded. Reload and try again.",
      409,
      { updatedAt: row.updatedAt.toISOString() },
    );
  }

  if (row.kind === "artifact_export") {
    throw new AppError(
      "CONFLICT",
      "Exports are regenerated by the Application Studio and cannot be replaced.",
      409,
    );
  }

  // D-12: submitted rows are immutable — replace would modify the row the
  // snapshot points at. Master CV replacements never modify prior rows
  // (a new version is a new row), so they stay allowed.
  if (row.kind === "upload") {
    if (row.isSnapshot) {
      throw new AppError("CONFLICT", "Submitted documents cannot be replaced.", 409);
    }
    if (await applications.referencesSubmittedDocument(userId, [row._id])) {
      throw new AppError("CONFLICT", "Submitted documents cannot be replaced.", 409);
    }
  }

  // Uniform gate (size + magic bytes + extension) — the Master CV branch
  // below then reuses Step 16's own validation inside `uploadMasterCv`.
  const validated = validateUploadFile(file);
  const store = storage ?? (await createGridFsStorage());

  // Master CV: delegate to the Step 16 service — same validation, same
  // version-per-row history, no duplicated code path.
  if (row.kind === "master_cv") {
    const uploaded = await uploadMasterCv(userId, file, masterCvRepository, store);
    return {
      id: uploaded.id,
      kind: "master_cv",
      kindLabel: DOCUMENT_KIND_LABELS.master_cv,
      category: "master_cv",
      categoryLabel: DOCUMENT_CATEGORY_LABELS.master_cv,
      state: uploaded.state,
      format: uploaded.format === "docx" ? "docx" : "pdf",
      originalName: uploaded.originalName,
      mimeType: uploaded.mimeType,
      sizeBytes: uploaded.sizeBytes,
      sha256: uploaded.sha256,
      version: uploaded.masterCvVersion,
      isCurrent: uploaded.isCurrent,
      isSnapshot: uploaded.isSnapshot,
      applicationId: null,
      application: null,
      createdAt: uploaded.createdAt,
      updatedAt: uploaded.updatedAt,
      readyAt: null,
    };
  }

  const documentId = new ObjectId();
  const filename = `${userId}/${documentId.toHexString()}.${validated.format}`;

  let gridFsFileId: ObjectId;
  try {
    gridFsFileId = await store.upload(filename, file.bytes, {
      documentId,
      userId,
    });
  } catch {
    throw new AppError("STORAGE_ERROR", "File upload failed. Please retry.", 503);
  }

  const now = new Date();
  const successor: DocumentRow = {
    _id: documentId,
    userId,
    kind: "upload",
    state: "stored",
    gridFsFileId,
    format: validated.format,
    originalName: validated.originalName,
    mimeType: validated.mimeType,
    sizeBytes: file.bytes.length,
    sha256: validated.sha256,
    replacedBy: null,
    applicationId: row.applicationId ?? null,
    // D-43: replacements inherit the predecessor's stored category.
    category: documentCategoryOf(row),
    isSnapshot: false,
    createdAt: now,
    updatedAt: now,
    readyAt: now,
  };

  try {
    await repository.insert(successor);
  } catch {
    try {
      await store.delete(gridFsFileId);
    } catch {
      // Orphan remains invisible; the documented sweep can clean it up.
    }
    throw new AppError("STORAGE_ERROR", "File upload failed. Please retry.", 503);
  }

  // Link the superseded row to its successor (CAS on "still current"). On a
  // concurrent replace or stale token, roll the successor back — the previous
  // version is never destroyed before the new one is safely referenced.
  const linked = await repository.markReplaced(
    userId,
    row._id,
    documentId,
    expectedUpdatedAt,
  );
  if (!linked) {
    try {
      await repository.delete(userId, documentId);
      await store.delete(gridFsFileId);
    } catch {
      // Best-effort rollback; a residue stays invisible to the library list.
    }
    const fresh = await repository.findById(userId, row._id);
    throw new AppError(
      "CONFLICT",
      "This document changed since it was loaded. Reload and try again.",
      409,
      { updatedAt: fresh?.updatedAt.toISOString() ?? parsedForm.data.expectedUpdatedAt },
    );
  }

  const family = await collectFamily(userId, successor, repository);
  const application = await toApplicationDto(userId, successor.applicationId, applications, jobs);
  return toSummaryDto(successor, application, family.length, true);
}

export async function updateDocument(
  userId: string,
  rawId: string,
  rawBody: unknown,
  repository: DocumentRepository = createMongoDocumentRepository(),
  applications: ApplicationLink = createMongoApplicationRepository(),
  jobs: JobRepository = createMongoJobRepository(),
): Promise<DocumentDetailDto> {
  requireUser(userId);
  const id = parseObjectId(rawId, "document id");
  const parsed = documentUpdateInputSchema.safeParse(rawBody);
  if (!parsed.success) throw zodValidationError(parsed.error, "document update");

  const row = await repository.findById(userId, id);
  if (!row) throw new AppError("NOT_FOUND", "Document not found.", 404);

  let applicationId: ObjectId | null | undefined;
  if (parsed.data.applicationId !== undefined) {
    // Association belongs to library uploads: the Master CV is a global
    // baseline and exports carry their application through their artifact.
    if (row.kind !== "upload") {
      throw new AppError(
        "CONFLICT",
        "Only supporting documents can be linked to a single application. The Master CV stays a global baseline.",
        409,
      );
    }
    applicationId =
      parsed.data.applicationId === null
        ? null
        : await resolveOwnedApplication(userId, parsed.data.applicationId, applications);
  }

  // D-43: category is stored metadata for library uploads only; the Master
  // CV category is kind-derived and exports carry theirs via artifacts.
  if (parsed.data.category !== undefined && row.kind !== "upload") {
    throw new AppError(
      "CONFLICT",
      "Only supporting documents can be categorized. The Master CV category is derived from its kind.",
      409,
    );
  }

  const patch: {
    originalName?: string;
    applicationId?: ObjectId | null;
    category?: DocumentCategory;
  } = {};
  if (parsed.data.originalName !== undefined) {
    patch.originalName = sanitizeFileName(parsed.data.originalName);
  }
  if (applicationId !== undefined) patch.applicationId = applicationId;
  if (parsed.data.category !== undefined) patch.category = parsed.data.category;

  const expectedUpdatedAt = new Date(parsed.data.expectedUpdatedAt);
  // Family walk covers association sync and the version number in the
  // response; the structural fields never change in this update.
  const family =
    applicationId !== undefined || row.kind === "upload"
      ? await collectFamily(userId, row, repository)
      : [];

  const updated = await repository.update(userId, id, patch, expectedUpdatedAt);
  if (!updated) {
    const fresh = await repository.findById(userId, id);
    throw new AppError(
      "CONFLICT",
      "This document changed since it was loaded. Reload and try again.",
      409,
      { updatedAt: fresh?.updatedAt.toISOString() ?? parsed.data.expectedUpdatedAt },
    );
  }

  // Keep the association consistent across the whole version family. Reads
  // only ever use the current row, so a failure here is non-fatal.
  if (applicationId !== undefined && family.length > 1) {
    try {
      await repository.patchFamily(
        userId,
        family.filter((member) => !member._id.equals(id)).map((member) => member._id),
        { applicationId },
      );
    } catch {
      // Older versions keep a stale-but-unread association; retried on next edit.
    }
  }
  if (parsed.data.category !== undefined && family.length > 1) {
    try {
      await repository.patchFamily(
        userId,
        family.filter((member) => !member._id.equals(id)).map((member) => member._id),
        { category: parsed.data.category },
      );
    } catch {
      // Older versions keep their category; retried on next edit.
    }
  }

  const latestMasterCvVersion =
    updated.kind === "master_cv" ? await repository.latestMasterCvVersion(userId) : null;
  const application = await toApplicationDto(
    userId,
    updated.applicationId,
    applications,
    jobs,
  );
  const version =
    updated.kind === "upload" ? family.length : versionOf(updated, new Map());
  return toSummaryDto(
    updated,
    application,
    version,
    isCurrentRow(updated, latestMasterCvVersion),
  );
}

export async function getDocumentContent(
  userId: string,
  rawId: string,
  mode: string | null,
  repository: DocumentRepository = createMongoDocumentRepository(),
  storage?: CvStorage,
): Promise<{ document: DocumentRow; bytes: Buffer; disposition: "inline" | "attachment" }> {
  requireUser(userId);
  const id = parseObjectId(rawId, "document id");
  const row = await repository.findById(userId, id);
  // Identical 404 for "does not exist" and "belongs to someone else" (§7.2).
  if (!row) throw new AppError("NOT_FOUND", "Document not found.", 404);
  if (!row.gridFsFileId) {
    throw new AppError("STORAGE_ERROR", "This document has no stored file.", 503);
  }
  const store = storage ?? (await createGridFsStorage());
  let bytes: Buffer;
  try {
    bytes = await store.read(row.gridFsFileId);
  } catch {
    throw new AppError("STORAGE_ERROR", "The stored file could not be read.", 503);
  }
  if (row.sizeBytes !== null && bytes.length !== row.sizeBytes) {
    throw new AppError("STORAGE_ERROR", "Stored file is incomplete.", 503);
  }
  // DOCX preview is PENDING (W9.4); only PDF may be served inline.
  const disposition =
    mode === "inline" && row.format === "pdf" ? "inline" : "attachment";
  return { document: row, bytes, disposition };
}

export async function deleteDocument(
  userId: string,
  rawId: string,
  repository: DocumentRepository = createMongoDocumentRepository(),
  storage?: CvStorage,
  applications: ApplicationLink = createMongoApplicationRepository(),
): Promise<void> {
  requireUser(userId);
  const id = parseObjectId(rawId, "document id");
  const row = await repository.findById(userId, id);
  if (!row) throw new AppError("NOT_FOUND", "Document not found.", 404);

  const family = await collectFamily(userId, row, repository);
  const familyIds = family.map((member) => member._id);

  // D-12: snapshots and anything referenced by submitted application history
  // are immutable while the application exists (§4.5) — block the whole family.
  if (family.some((member) => member.isSnapshot)) {
    throw new AppError("CONFLICT", "Submitted documents cannot be deleted.", 409);
  }
  if (await applications.referencesSubmittedDocument(userId, familyIds)) {
    throw new AppError("CONFLICT", "Submitted documents cannot be deleted.", 409);
  }

  const store = storage ?? (await createGridFsStorage());
  let pendingFiles = 0;
  // Oldest → newest: at every intermediate point the remaining rows still
  // form a readable chain, so a failure mid-way stays retryable (W9.6).
  for (const member of family) {
    await repository.delete(userId, member._id);
    if (!member.gridFsFileId) continue;
    try {
      await store.delete(member.gridFsFileId);
    } catch {
      // Metadata is already gone; the bytes keep {documentId, userId} so the
      // sweep can reclaim them. Reported below — never claimed as deleted.
      pendingFiles += 1;
    }
  }
  if (pendingFiles > 0) {
    throw new AppError(
      "STORAGE_ERROR",
      `The document was removed, but ${pendingFiles} stored file(s) could not be deleted yet. They are unreferenced and will be reclaimed automatically.`,
      503,
      { pendingFileCount: pendingFiles },
    );
  }
}
