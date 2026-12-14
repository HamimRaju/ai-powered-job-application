import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import {
  MASTER_CV_ALLOWED,
  MASTER_CV_MAX_BYTES,
  masterCvDtoSchema,
  type MasterCvDto,
  type MasterCvFormat,
} from "../../contracts/master-cv";
import { AppError } from "../../errors";
import {
  deleteBytes,
  getGridFsBucket,
  readBytes,
  uploadBytes,
} from "../../storage/gridfs";
import {
  createMongoMasterCvRepository,
  type MasterCvDocument,
  type MasterCvRepository,
} from "./master-cv.repository";

export interface CvStorage {
  upload(
    filename: string,
    bytes: Buffer,
    metadata: Record<string, unknown>,
  ): Promise<ObjectId>;
  read(id: ObjectId): Promise<Buffer>;
  delete(id: ObjectId): Promise<void>;
}

export async function createGridFsStorage(): Promise<CvStorage> {
  const bucket = await getGridFsBucket();
  return {
    upload: (filename, bytes, metadata) =>
      uploadBytes(bucket, filename, bytes, metadata),
    read: (id) => readBytes(bucket, id),
    delete: (id) => deleteBytes(bucket, id),
  };
}

export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "cv";
  const safe = base
    .replace(/[\u0000-\u001f\u007f"']/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return safe.slice(0, 255) || "cv";
}

/** Verifies magic bytes and the declared MIME; never trusts the browser. */
export function detectFormat(bytes: Buffer, mimeType: string): MasterCvFormat {
  const entries = Object.entries(MASTER_CV_ALLOWED) as Array<
    [MasterCvFormat, (typeof MASTER_CV_ALLOWED)[MasterCvFormat]]
  >;
  for (const [format, rule] of entries) {
    if (mimeType !== rule.mimeType) continue;
    const matches = rule.magic.every((byte, index) => bytes[index] === byte);
    if (!matches) continue;
    if (format === "docx" && !bytes.includes(Buffer.from("word/document.xml"))) {
      continue;
    }
    return format;
  }
  throw new AppError(
    "FILE_INVALID",
    "Only PDF and DOCX files with matching content are accepted.",
    422,
  );
}

function toDto(document: MasterCvDocument, currentVersion: number): MasterCvDto {
  return masterCvDtoSchema.parse({
    id: document._id.toHexString(),
    userId: document.userId,
    kind: document.kind,
    state: document.state,
    format: document.format,
    originalName: document.originalName,
    mimeType: document.mimeType,
    sizeBytes: document.sizeBytes,
    sha256: document.sha256,
    masterCvVersion: document.masterCvVersion,
    isSnapshot: document.isSnapshot,
    isCurrent: document.masterCvVersion === currentVersion,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  });
}

export type MasterCvFile = {
  bytes: Buffer;
  originalName: string;
  mimeType: string;
};

export async function uploadMasterCv(
  userId: string,
  file: MasterCvFile,
  repository: MasterCvRepository = createMongoMasterCvRepository(),
  storage?: CvStorage,
): Promise<MasterCvDto> {
  const store = storage ?? (await createGridFsStorage());
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  if (file.bytes.length === 0) {
    throw new AppError("FILE_INVALID", "The uploaded file is empty.", 422);
  }
  if (file.bytes.length > MASTER_CV_MAX_BYTES) {
    throw new AppError(
      "FILE_TOO_LARGE",
      "The file exceeds the 10 MB upload limit.",
      413,
    );
  }
  const format = detectFormat(file.bytes, file.mimeType);
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");

  const current = await repository.current(userId);
  const version = (current?.masterCvVersion ?? 0) + 1;
  const documentId = new ObjectId();
  const filename = `${userId}/${documentId.toHexString()}.${MASTER_CV_ALLOWED[format].extension}`;

  // GridFS bytes first; the metadata row is the commit point.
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
  const document: MasterCvDocument = {
    _id: documentId,
    userId,
    kind: "master_cv",
    state: "stored",
    gridFsFileId,
    masterCvVersion: version,
    format,
    originalName: sanitizeFileName(file.originalName),
    mimeType: MASTER_CV_ALLOWED[format].mimeType,
    sizeBytes: file.bytes.length,
    sha256,
    isSnapshot: false,
    createdAt: now,
    updatedAt: now,
    readyAt: now,
  };

  try {
    await repository.insert(document);
  } catch {
    // Metadata failed: remove the orphan bytes before surfacing the error.
    try {
      await store.delete(gridFsFileId);
    } catch {
      // Orphan remains invisible; the documented sweep can clean it up.
    }
    throw new AppError("STORAGE_ERROR", "File upload failed. Please retry.", 503);
  }
  return toDto(document, version);
}

export async function getMasterCv(
  userId: string,
  repository: MasterCvRepository = createMongoMasterCvRepository(),
): Promise<MasterCvDto[]> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const versions = await repository.versions(userId);
  const currentVersion = versions[0]?.masterCvVersion ?? 0;
  return versions.map((document) => toDto(document, currentVersion));
}

export async function getMasterCvContent(
  userId: string,
  id: string,
  repository: MasterCvRepository = createMongoMasterCvRepository(),
  storage?: CvStorage,
): Promise<{ document: MasterCvDto; bytes: Buffer }> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const item = await repository.byId(userId, id);
  if (!item) throw new AppError("NOT_FOUND", "Document not found.", 404);
  const store = storage ?? (await createGridFsStorage());
  const bytes = await store.read(item.gridFsFileId);
  if (bytes.length !== item.sizeBytes) {
    throw new AppError("STORAGE_ERROR", "Stored file is incomplete.", 503);
  }
  const versions = await repository.versions(userId);
  return {
    document: toDto(item, versions[0]?.masterCvVersion ?? item.masterCvVersion),
    bytes,
  };
}

export async function deleteMasterCv(
  userId: string,
  id: string,
  repository: MasterCvRepository = createMongoMasterCvRepository(),
  storage?: CvStorage,
): Promise<void> {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
  const item = await repository.byId(userId, id);
  if (!item) throw new AppError("NOT_FOUND", "Document not found.", 404);
  if (item.isSnapshot) {
    throw new AppError("CONFLICT", "Submitted documents cannot be deleted.", 409);
  }
  const store = storage ?? (await createGridFsStorage());
  // Metadata first (commit point), then bytes; failure leaves an invisible orphan.
  await repository.remove(userId, id);
  try {
    await store.delete(item.gridFsFileId);
  } catch {
    // tolerated: orphan sweep handles it later
  }
}
