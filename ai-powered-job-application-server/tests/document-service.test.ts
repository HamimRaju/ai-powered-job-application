import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import test from "node:test";
import { MASTER_CV_ALLOWED } from "../src/contracts/master-cv";
import { AppError } from "../src/errors";
import {
  deleteDocument,
  getDocument,
  getDocumentContent,
  getDocumentVersions,
  listDocuments,
  replaceDocument,
  updateDocument,
  uploadDocument,
} from "../src/modules/documents/document.service";
import { cleanupOrphanedGridFsFiles } from "../src/modules/documents/orphan-cleanup";
import type {
  DocumentListParams,
  DocumentListPage,
  DocumentMetadataPatch,
  DocumentRepository,
  DocumentRow,
} from "../src/modules/documents/document.types";
import type {
  MasterCvDocument,
  MasterCvRepository,
} from "../src/modules/profile/master-cv.repository";
import {
  uploadMasterCv,
  type CvStorage,
  type MasterCvFile,
} from "../src/modules/profile/master-cv.service";
import { FakeApplicationRepository, FakeJobRepository } from "./fakes";

/** Valid fixture bodies — PDF magic, and OOXML `PK` + `word/document.xml`. */
const pdfBytes = () => Buffer.from("%PDF-1.4\nfake pdf body for tests\n");
const docxBytes = () =>
  Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    Buffer.from("fake zip local header + word/document.xml + trailer"),
  ]);

const pdfInput = (overrides: Partial<MasterCvFile> = {}): MasterCvFile => ({
  bytes: pdfBytes(),
  originalName: "Arifur_Rahman_CV.pdf",
  mimeType: MASTER_CV_ALLOWED.pdf.mimeType,
  ...overrides,
});

const docxInput = (overrides: Partial<MasterCvFile> = {}): MasterCvFile => ({
  bytes: docxBytes(),
  originalName: "CoverLetter_Linear.docx",
  mimeType: MASTER_CV_ALLOWED.docx.mimeType,
  ...overrides,
});

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

class FakeStorage implements CvStorage {
  files = new Map<string, Buffer>();
  deletes: string[] = [];
  failUpload = false;
  failDelete = false;

  async upload(_filename: string, bytes: Buffer) {
    if (this.failUpload) throw new Error("gridfs unavailable");
    const id = new ObjectId();
    this.files.set(id.toHexString(), bytes);
    return id;
  }
  async read(id: ObjectId) {
    const bytes = this.files.get(id.toHexString());
    if (!bytes) throw new Error("missing file");
    return bytes;
  }
  async delete(id: ObjectId) {
    if (this.failDelete) throw new Error("gridfs delete failed");
    this.deletes.push(id.toHexString());
    this.files.delete(id.toHexString());
  }
}

class FakeDocumentRepository implements DocumentRepository {
  documents: DocumentRow[] = [];
  failInsert = false;
  failMarkReplaced = false;
  seenUserIds: string[] = [];

  private track(userId: string) {
    this.seenUserIds.push(userId);
  }

  seed(userId: string, overrides: Partial<DocumentRow> = {}): DocumentRow {
    const now = new Date();
    const row: DocumentRow = {
      _id: new ObjectId(),
      userId,
      kind: "upload",
      state: "stored",
      gridFsFileId: new ObjectId(),
      format: "pdf",
      originalName: "seeded.pdf",
      mimeType: MASTER_CV_ALLOWED.pdf.mimeType,
      sizeBytes: pdfBytes().length,
      sha256: sha(pdfBytes()),
      replacedBy: null,
      applicationId: null,
      isSnapshot: false,
      createdAt: now,
      updatedAt: now,
      readyAt: now,
      ...overrides,
    };
    this.documents.push(row);
    return row;
  }

  async list(userId: string, params: DocumentListParams): Promise<DocumentListPage> {
    this.track(userId);
    const { query, cursor, latestMasterCvVersion } = params;
    let rows = this.documents.filter(
      (row) => row.userId === userId && (row.state === "stored" || row.state === "ready"),
    );
    if (query.kind) rows = rows.filter((row) => row.kind === query.kind);
    if (query.applicationId) {
      rows = rows.filter(
        (row) => row.applicationId?.toHexString() === query.applicationId,
      );
    }
    if (query.category) {
      const cat = query.category;
      rows = rows.filter((row) => {
        const effective =
          row.kind === "master_cv" ? "master_cv" : (row.category ?? "other");
        return effective === cat;
      });
    }
    // Mirror the repository predicate: current upload versions only.
    rows = rows.filter((row) => row.kind !== "upload" || row.replacedBy == null);
    if (latestMasterCvVersion !== undefined) {
      rows = rows.filter(
        (row) =>
          row.kind !== "master_cv" ||
          row.masterCvVersion === (latestMasterCvVersion ?? -1),
      );
    }
    rows.sort(
      (a, b) =>
        b.updatedAt.getTime() - a.updatedAt.getTime() ||
        b._id.toHexString().localeCompare(a._id.toHexString()),
    );
    if (cursor) {
      const index = rows.findIndex((row) => row._id.toHexString() === cursor.i);
      rows = index >= 0 ? rows.slice(index + 1) : [];
    }
    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    const last = items[items.length - 1];
    const nextCursor =
      hasMore && last
        ? { v: last.updatedAt.toISOString(), i: last._id.toHexString() }
        : null;
    return { items, nextCursor };
  }

  async findById(userId: string, id: ObjectId) {
    this.track(userId);
    return (
      this.documents.find((row) => row.userId === userId && row._id.equals(id)) ?? null
    );
  }

  async insert(document: DocumentRow) {
    this.track(document.userId);
    if (this.failInsert) throw new Error("metadata write failed");
    this.documents.push({ ...document });
  }

  async update(
    userId: string,
    id: ObjectId,
    patch: DocumentMetadataPatch,
    expectedUpdatedAt: Date,
  ) {
    this.track(userId);
    const index = this.documents.findIndex(
      (candidate) => candidate.userId === userId && candidate._id.equals(id),
    );
    if (index < 0) return null;
    const row = this.documents[index];
    if (row.updatedAt.getTime() !== expectedUpdatedAt.getTime()) return null;
    if (row.replacedBy != null) return null;
    const next: DocumentRow = { ...row };
    if (patch.originalName !== undefined) next.originalName = patch.originalName;
    if (patch.applicationId !== undefined) next.applicationId = patch.applicationId;
    if (patch.category !== undefined) next.category = patch.category;
    next.updatedAt = new Date(row.updatedAt.getTime() + 1000);
    // Replace instead of mutate: callers may hold the previous row object
    // as their CAS token, exactly like a real driver round-trip.
    this.documents[index] = next;
    return { ...next };
  }

  async markReplaced(
    userId: string,
    id: ObjectId,
    successorId: ObjectId,
    expectedUpdatedAt: Date,
  ) {
    this.track(userId);
    if (this.failMarkReplaced) return null;
    const index = this.documents.findIndex(
      (candidate) => candidate.userId === userId && candidate._id.equals(id),
    );
    if (index < 0) return null;
    const row = this.documents[index];
    if (row.updatedAt.getTime() !== expectedUpdatedAt.getTime()) return null;
    if (row.replacedBy != null) return null;
    const next: DocumentRow = { ...row, replacedBy: successorId };
    next.updatedAt = new Date(row.updatedAt.getTime() + 1000);
    this.documents[index] = next;
    return { ...next };
  }

  async findPredecessors(userId: string, ids: ObjectId[]) {
    this.track(userId);
    if (!ids.length) return [];
    return this.documents
      .filter(
        (row) =>
          row.userId === userId &&
          row.replacedBy != null &&
          ids.some((id) => row.replacedBy?.equals(id)),
      )
      .map((row) => ({ ...row }));
  }

  async patchFamily(userId: string, ids: ObjectId[], patch: DocumentMetadataPatch) {
    this.track(userId);
    for (const row of this.documents) {
      if (row.userId !== userId || !ids.some((id) => row._id.equals(id))) continue;
      if (patch.originalName !== undefined) row.originalName = patch.originalName;
      if (patch.applicationId !== undefined) row.applicationId = patch.applicationId;
      if (patch.category !== undefined) row.category = patch.category;
    }
  }

  async findAllGridFsFileIds() {
    return this.documents.flatMap((row) => (row.gridFsFileId ? [row.gridFsFileId] : []));
  }

  async delete(userId: string, id: ObjectId) {
    this.track(userId);
    const before = this.documents.length;
    this.documents = this.documents.filter(
      (row) => !(row.userId === userId && row._id.equals(id)),
    );
    return this.documents.length < before;
  }

  async deleteMany(userId: string, ids: ObjectId[]) {
    this.track(userId);
    const before = this.documents.length;
    this.documents = this.documents.filter(
      (row) => !(row.userId === userId && ids.some((id) => row._id.equals(id))),
    );
    return before - this.documents.length;
  }

  async latestMasterCvVersion(userId: string) {
    this.track(userId);
    const versions = this.documents
      .filter(
        (row) => row.userId === userId && row.kind === "master_cv" && row.state === "stored",
      )
      .map((row) => row.masterCvVersion ?? 0);
    return versions.length ? Math.max(...versions) : null;
  }
}

class FakeMasterCvRepository implements MasterCvRepository {
  documents: MasterCvDocument[] = [];

  async current(userId: string) {
    return (
      this.documents
        .filter((document) => document.userId === userId && document.state === "stored")
        .sort((a, b) => b.masterCvVersion - a.masterCvVersion)[0] ?? null
    );
  }
  async versions(userId: string) {
    return this.documents
      .filter((document) => document.userId === userId)
      .sort((a, b) => b.masterCvVersion - a.masterCvVersion);
  }
  async byId(userId: string, id: string) {
    return (
      this.documents.find(
        (document) => document.userId === userId && document._id.toHexString() === id,
      ) ?? null
    );
  }
  async insert(document: MasterCvDocument) {
    this.documents.push(document);
  }
  async remove(userId: string, id: string) {
    this.documents = this.documents.filter(
      (document) =>
        !(document.userId === userId && document._id.toHexString() === id),
    );
  }
}

function expectAppError(
  error: unknown,
  code: string,
  status?: number,
): asserts error is AppError {
  assert.ok(error instanceof AppError, `expected AppError, got ${String(error)}`);
  assert.equal(error.code, code);
  if (status !== undefined) assert.equal(error.status, status);
}

const rejectsWith = async (
  fn: () => Promise<unknown>,
  code: string,
  status?: number,
) => {
  await assert.rejects(fn, (error: unknown) => {
    expectAppError(error, code, status);
    return true;
  });
};

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

test("uploads a valid PDF with validated metadata and no trust in the browser MIME", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const bytes = pdfBytes();

  const document = await uploadDocument(
    "user-1",
    { bytes, originalName: "My_CV.pdf", mimeType: MASTER_CV_ALLOWED.pdf.mimeType },
    repository,
    storage,
    applications,
    jobs,
  );

  assert.equal(document.kind, "upload");
  assert.equal(document.state, "stored");
  assert.equal(document.format, "pdf");
  // Canonical MIME from the validated rule — not the declared value.
  assert.equal(document.mimeType, MASTER_CV_ALLOWED.pdf.mimeType);
  assert.equal(document.sizeBytes, bytes.length);
  assert.equal(document.sha256, sha(bytes));
  assert.equal(document.version, 1);
  assert.equal(document.isCurrent, true);
  assert.equal(document.isSnapshot, false);
  assert.equal(document.applicationId, null);
  assert.equal(repository.documents.length, 1);
  assert.equal(storage.files.size, 1);
});

test("uploads a valid DOCX with real OOXML structure", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();

  const document = await uploadDocument(
    "user-1",
    docxInput(),
    repository,
    storage,
    new FakeApplicationRepository(),
    new FakeJobRepository(),
  );

  assert.equal(document.format, "docx");
  assert.equal(document.mimeType, MASTER_CV_ALLOWED.docx.mimeType);
  assert.equal(repository.documents[0].format, "docx");
});

test("rejects unsupported extensions, forged MIME, bad signatures and malformed DOCX", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const upload = (input: MasterCvFile) =>
    uploadDocument("user-1", input, repository, storage, applications, jobs);

  // Unsupported extension.
  await rejectsWith(
    () => upload(pdfInput({ originalName: "notes.txt" })),
    "FILE_INVALID",
    422,
  );
  // Forged MIME: plain text declared as a PDF — magic bytes disagree.
  await rejectsWith(
    () =>
      upload(
        pdfInput({ bytes: Buffer.from("hello, i am not a pdf"), originalName: "cv.pdf" }),
      ),
    "FILE_INVALID",
    422,
  );
  // Extension does not match content: PDF bytes named .docx.
  await rejectsWith(
    () => upload(pdfInput({ originalName: "cv.docx" })),
    "FILE_INVALID",
    422,
  );
  // Malformed DOCX: PK magic but no `word/document.xml` part.
  await rejectsWith(
    () =>
      upload(
        docxInput({
          bytes: Buffer.concat([
            Buffer.from([0x50, 0x4b, 0x03, 0x04]),
            Buffer.from("this zip has no word document part"),
          ]),
          originalName: "broken.docx",
        }),
      ),
    "FILE_INVALID",
    422,
  );
  // Nothing reached storage or metadata for any rejected file.
  assert.equal(repository.documents.length, 0);
  assert.equal(storage.files.size, 0);
});

test("rejects oversized and empty uploads", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();

  await rejectsWith(
    () =>
      uploadDocument(
        "user-1",
        pdfInput({ bytes: Buffer.alloc(10 * 1024 * 1024 + 1) }),
        repository,
        storage,
        new FakeApplicationRepository(),
        new FakeJobRepository(),
      ),
    "FILE_TOO_LARGE",
    413,
  );
  await rejectsWith(
    () =>
      uploadDocument(
        "user-1",
        pdfInput({ bytes: Buffer.alloc(0) }),
        repository,
        storage,
        new FakeApplicationRepository(),
        new FakeJobRepository(),
      ),
    "FILE_INVALID",
    422,
  );
  assert.equal(repository.documents.length, 0);
  assert.equal(storage.files.size, 0);
});

test("sanitizes unsafe filenames — no path traversal reaches storage metadata", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();

  const document = await uploadDocument(
    "user-1",
    pdfInput({ originalName: "../../etc/passwd.pdf" }),
    repository,
    storage,
    new FakeApplicationRepository(),
    new FakeJobRepository(),
  );

  assert.ok(!document.originalName?.includes("/"));
  assert.ok(!document.originalName?.includes(".."));
  assert.equal(document.originalName, "passwd.pdf");
  // The GridFS object name is derived from ids, never from user input.
  assert.equal(repository.documents.length, 1);
});

test("cleans up GridFS bytes when the metadata write fails", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  repository.failInsert = true;

  await rejectsWith(
    () =>
      uploadDocument(
        "user-1",
        pdfInput(),
        repository,
        storage,
        new FakeApplicationRepository(),
        new FakeJobRepository(),
      ),
    "STORAGE_ERROR",
    503,
  );

  // Orphaned bytes were removed — no half-uploaded file remains.
  assert.equal(storage.files.size, 0);
  assert.equal(storage.deletes.length, 1);
  assert.equal(repository.documents.length, 0);
});

test("reports a storage failure without writing metadata", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  storage.failUpload = true;

  await rejectsWith(
    () =>
      uploadDocument(
        "user-1",
        pdfInput(),
        repository,
        storage,
        new FakeApplicationRepository(),
        new FakeJobRepository(),
      ),
    "STORAGE_ERROR",
    503,
  );
  assert.equal(repository.documents.length, 0);
});

test("requires authentication for uploads and reads", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  await rejectsWith(
    () =>
      uploadDocument(
        "",
        pdfInput(),
        repository,
        storage,
        new FakeApplicationRepository(),
        new FakeJobRepository(),
      ),
    "UNAUTHORIZED",
    401,
  );
  await rejectsWith(
    () => listDocuments("", {}, repository),
    "UNAUTHORIZED",
    401,
  );
  await rejectsWith(
    () => getDocumentContent("", new ObjectId().toHexString(), null, repository, storage),
    "UNAUTHORIZED",
    401,
  );
});

// ---------------------------------------------------------------------------
// Retrieval
// ---------------------------------------------------------------------------

test("lists only the caller's committed documents", async () => {
  const repository = new FakeDocumentRepository();
  repository.seed("user-1");
  repository.seed("user-1", { state: "generating" });
  repository.seed("user-2");

  const page = await listDocuments(
    "user-1",
    { limit: 20 },
    repository,
    new FakeApplicationRepository(),
    new FakeJobRepository(),
  );

  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].id, repository.documents[0]._id.toHexString());
});

test("applies server-side kind and application filters", async () => {
  const repository = new FakeDocumentRepository();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const job = jobs.seed("user-1");
  const application = applications.seed("user-1", job._id);
  repository.seed("user-1", { kind: "master_cv", masterCvVersion: 1 });
  repository.seed("user-1");
  repository.seed("user-1", { applicationId: application._id });

  const uploads = await listDocuments(
    "user-1",
    { kind: "upload", limit: 20 },
    repository,
    applications,
    jobs,
  );
  assert.equal(uploads.items.length, 2);
  assert.ok(uploads.items.every((row) => row.kind === "upload"));

  const linked = await listDocuments(
    "user-1",
    { applicationId: application._id.toHexString(), limit: 20 },
    repository,
    applications,
    jobs,
  );
  assert.equal(linked.items.length, 1);
  assert.equal(
    linked.items[0].applicationId,
    application._id.toHexString(),
  );
  // Batched application + job join resolves the display reference.
  assert.equal(linked.items[0].application?.company, "Linear");
});

test("hides superseded versions from the list but keeps them on /versions", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();

  const first = await uploadDocument(
    "user-1",
    pdfInput(),
    repository,
    storage,
    applications,
    jobs,
  );
  await replaceDocument(
    "user-1",
    first.id,
    pdfInput({ originalName: "My_CV_v2.pdf" }),
    { expectedUpdatedAt: first.updatedAt },
    repository,
    storage,
    applications,
    jobs,
    new FakeMasterCvRepository(),
  );

  const page = await listDocuments(
    "user-1",
    { limit: 20 },
    repository,
    applications,
    jobs,
  );
  assert.equal(page.items.length, 1, "only the current version is listed");
  assert.equal(page.items[0].originalName, "My_CV_v2.pdf");
  assert.equal(page.items[0].isCurrent, true);

  const versions = await getDocumentVersions(
    "user-1",
    first.id,
    repository,
    new FakeMasterCvRepository(),
  );
  assert.equal(versions.items.length, 2, "history keeps both rows");
  assert.equal(versions.items[0].isCurrent, false);
  assert.equal(versions.items[1].isCurrent, true);
  assert.ok(
    versions.items[0].createdAt <= versions.items[1].createdAt,
    "oldest first",
  );
});

test("returns identical 404s for missing and foreign documents; malformed ids are 400", async () => {
  const repository = new FakeDocumentRepository();
  const row = repository.seed("user-2");
  const storage = new FakeStorage();

  await rejectsWith(
    () => getDocument("user-1", row._id.toHexString(), repository),
    "NOT_FOUND",
    404,
  );
  await rejectsWith(
    () => getDocument("user-1", new ObjectId().toHexString(), repository),
    "NOT_FOUND",
    404,
  );
  await rejectsWith(
    () => getDocument("user-1", "not-an-id", repository),
    "VALIDATION_ERROR",
    400,
  );
  await rejectsWith(
    () =>
      getDocumentContent(
        "user-1",
        row._id.toHexString(),
        "inline",
        repository,
        storage,
      ),
    "NOT_FOUND",
    404,
  );
  await rejectsWith(
    () => deleteDocument("user-1", row._id.toHexString(), repository, storage),
    "NOT_FOUND",
    404,
  );
  assert.equal(repository.documents.length, 1, "foreign row untouched");
});

test("serves content with safe headers: inline PDF only, attachment elsewhere", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const uploaded = await uploadDocument(
    "user-1",
    pdfInput(),
    repository,
    storage,
    new FakeApplicationRepository(),
    new FakeJobRepository(),
  );

  const inline = await getDocumentContent(
    "user-1",
    uploaded.id,
    "inline",
    repository,
    storage,
  );
  assert.equal(inline.disposition, "inline");
  assert.deepEqual(inline.bytes, pdfBytes());

  const attachment = await getDocumentContent(
    "user-1",
    uploaded.id,
    null,
    repository,
    storage,
  );
  assert.equal(attachment.disposition, "attachment");

  // DOCX preview is PENDING (W9.4) — never served inline.
  const docxRepo = new FakeDocumentRepository();
  const docxStorage = new FakeStorage();
  const docx = await uploadDocument(
    "user-1",
    docxInput(),
    docxRepo,
    docxStorage,
    new FakeApplicationRepository(),
    new FakeJobRepository(),
  );
  const docxContent = await getDocumentContent(
    "user-1",
    docx.id,
    "inline",
    docxRepo,
    docxStorage,
  );
  assert.equal(docxContent.disposition, "attachment");
});

test("refuses to serve incomplete or missing stored bytes", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const bytes = pdfBytes();
  const id = new ObjectId();
  storage.files.set(id.toHexString(), bytes);
  repository.seed("user-1", {
    gridFsFileId: id,
    sizeBytes: bytes.length + 5, // tampered / partial record
  });

  await rejectsWith(
    () =>
      getDocumentContent(
        "user-1",
        repository.documents[0]._id.toHexString(),
        null,
        repository,
        storage,
      ),
    "STORAGE_ERROR",
    503,
  );

  const noFile = repository.seed("user-1", { gridFsFileId: null });
  await rejectsWith(
    () => getDocumentContent("user-1", noFile._id.toHexString(), null, repository, storage),
    "STORAGE_ERROR",
    503,
  );
});

// ---------------------------------------------------------------------------
// Versioning
// ---------------------------------------------------------------------------

test("replace creates a new version and preserves every previous file", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const masterCvRepository = new FakeMasterCvRepository();

  const first = await uploadDocument(
    "user-1",
    pdfInput({ originalName: "v1.pdf" }),
    repository,
    storage,
    applications,
    jobs,
  );
  const second = await replaceDocument(
    "user-1",
    first.id,
    pdfInput({ originalName: "v2.pdf" }),
    { expectedUpdatedAt: first.updatedAt },
    repository,
    storage,
    applications,
    jobs,
    masterCvRepository,
  );

  assert.equal(repository.documents.length, 2, "append-only — no row destroyed");
  assert.equal(storage.files.size, 2, "previous bytes still stored");
  const previous = repository.documents.find((row) => row._id.toHexString() === first.id);
  assert.ok(previous?.replacedBy, "previous row points at its successor");
  assert.equal(previous?.replacedBy?.toHexString(), second.id);
  assert.equal(second.version, 2);
  assert.equal(second.isCurrent, true);
  assert.equal(second.originalName, "v2.pdf");

  const versions = await getDocumentVersions(
    "user-1",
    first.id,
    repository,
    masterCvRepository,
  );
  assert.deepEqual(
    versions.items.map((item) => item.version),
    [1, 2],
  );
});

test("replace rejects a stale token before any bytes move", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();

  const first = await uploadDocument(
    "user-1",
    pdfInput(),
    repository,
    storage,
    applications,
    jobs,
  );
  const stale = new Date(first.updatedAt);
  stale.setTime(stale.getTime() - 60_000);

  await rejectsWith(
    () =>
      replaceDocument(
        "user-1",
        first.id,
        pdfInput(),
        { expectedUpdatedAt: stale.toISOString() },
        repository,
        storage,
        applications,
        jobs,
        new FakeMasterCvRepository(),
      ),
    "CONFLICT",
    409,
  );
  assert.equal(repository.documents.length, 1, "no successor row");
  assert.equal(storage.files.size, 1, "no new bytes uploaded");
});

test("rolls the successor back when the CAS link fails — previous stays current", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();

  const first = await uploadDocument(
    "user-1",
    pdfInput(),
    repository,
    storage,
    applications,
    jobs,
  );
  repository.failMarkReplaced = true; // concurrent writer wins the race

  await rejectsWith(
    () =>
      replaceDocument(
        "user-1",
        first.id,
        pdfInput({ originalName: "racer.pdf" }),
        { expectedUpdatedAt: first.updatedAt },
        repository,
        storage,
        applications,
        jobs,
        new FakeMasterCvRepository(),
      ),
    "CONFLICT",
    409,
  );

  assert.equal(repository.documents.length, 1, "successor rolled back");
  assert.equal(storage.files.size, 1, "successor bytes rolled back");
  const previous = repository.documents[0];
  assert.equal(previous.replacedBy, null, "previous version still current");
  assert.equal(previous.originalName, "Arifur_Rahman_CV.pdf");
});

test("failed replace (storage) leaves the previous version untouched", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();

  const first = await uploadDocument(
    "user-1",
    pdfInput(),
    repository,
    storage,
    applications,
    jobs,
  );
  storage.failUpload = true;

  await rejectsWith(
    () =>
      replaceDocument(
        "user-1",
        first.id,
        pdfInput(),
        { expectedUpdatedAt: first.updatedAt },
        repository,
        storage,
        applications,
        jobs,
        new FakeMasterCvRepository(),
      ),
    "STORAGE_ERROR",
    503,
  );
  assert.equal(repository.documents.length, 1);
  assert.equal(storage.files.size, 1);
  assert.equal(repository.documents[0].replacedBy, null);
});

test("D-12: submitted documents can never be replaced", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const job = jobs.seed("user-1");
  const row = repository.seed("user-1");
  applications.seed("user-1", job._id, {
    submittedDocumentVersions: [
      {
        documentId: row._id,
        format: "pdf",
        sha256: row.sha256 ?? "",
        submittedAt: new Date(),
      },
    ],
  });

  await rejectsWith(
    () =>
      replaceDocument(
        "user-1",
        row._id.toHexString(),
        pdfInput(),
        { expectedUpdatedAt: row.updatedAt.toISOString() },
        repository,
        storage,
        applications,
        jobs,
        new FakeMasterCvRepository(),
      ),
    "CONFLICT",
    409,
  );
  assert.equal(repository.documents.length, 1, "snapshot row untouched");
  assert.equal(storage.files.size, 0, "no bytes uploaded");
});

test("replacing another user's document returns 404 and changes nothing", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const row = repository.seed("user-2");

  await rejectsWith(
    () =>
      replaceDocument(
        "user-1",
        row._id.toHexString(),
        pdfInput(),
        { expectedUpdatedAt: row.updatedAt.toISOString() },
        repository,
        storage,
        new FakeApplicationRepository(),
        new FakeJobRepository(),
        new FakeMasterCvRepository(),
      ),
    "NOT_FOUND",
    404,
  );
  assert.equal(repository.documents.length, 1);
  assert.equal(storage.files.size, 0);
});

test("Master CV replacement delegates to Step 16 and never mutates snapshotted rows", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const masterCvRepository = new FakeMasterCvRepository();

  // Step 16 history (its own repository) plus the library metadata row.
  await uploadMasterCv("user-1", pdfInput(), masterCvRepository, storage);
  const row = repository.seed("user-1", {
    kind: "master_cv",
    masterCvVersion: 1,
    isSnapshot: true, // a submitted application snapshotted this row
  });
  const job = jobs.seed("user-1");
  applications.seed("user-1", job._id, {
    submittedDocumentVersions: [
      {
        documentId: row._id,
        format: "pdf",
        sha256: row.sha256 ?? "",
        submittedAt: new Date(),
      },
    ],
  });

  const result = await replaceDocument(
    "user-1",
    row._id.toHexString(),
    pdfInput({ originalName: "Master_CV_v2.pdf" }),
    { expectedUpdatedAt: row.updatedAt.toISOString() },
    repository,
    storage,
    applications,
    jobs,
    masterCvRepository,
  );

  assert.equal(result.kind, "master_cv");
  assert.equal(result.version, 2);
  assert.equal(result.isCurrent, true);
  // The snapshotted row is byte-for-byte untouched (D-12).
  const untouched = repository.documents.find((candidate) => candidate._id.equals(row._id));
  assert.equal(untouched?.updatedAt.getTime(), row.updatedAt.getTime());
  assert.equal(untouched?.replacedBy, null);
  assert.equal(untouched?.sha256, row.sha256);
  assert.equal(masterCvRepository.documents.length, 2, "new version is a new row");
});

test("Master CV document detail reuses the Step 16 version listing", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const masterCvRepository = new FakeMasterCvRepository();
  await uploadMasterCv("user-1", pdfInput({ originalName: "cv_v1.pdf" }), masterCvRepository, storage);
  await uploadMasterCv("user-1", pdfInput({ originalName: "cv_v2.pdf" }), masterCvRepository, storage);
  const row = repository.seed("user-1", { kind: "master_cv", masterCvVersion: 2 });

  const versions = await getDocumentVersions(
    "user-1",
    row._id.toHexString(),
    repository,
    masterCvRepository,
  );

  assert.equal(versions.documentId, row._id.toHexString());
  assert.equal(versions.items.length, 2);
  assert.equal(versions.items[0].version, 2);
  assert.equal(versions.items[0].isCurrent, true);
  assert.equal(versions.items[1].version, 1);
  assert.equal(versions.items[1].isCurrent, false);
});

// ---------------------------------------------------------------------------
// Association
// ---------------------------------------------------------------------------

test("associates an application at upload time and resolves it for display", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const job = jobs.seed("user-1", { company: "Stripe", title: "Designer" });
  const application = applications.seed("user-1", job._id);

  const document = await uploadDocument(
    "user-1",
    { ...pdfInput(), applicationId: application._id.toHexString() },
    repository,
    storage,
    applications,
    jobs,
  );

  assert.equal(document.applicationId, application._id.toHexString());
  assert.equal(document.application?.company, "Stripe");
  assert.equal(document.application?.title, "Designer");
});

test("rejects cross-user application references on upload and on link", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const foreignJob = jobs.seed("user-2");
  const foreignApplication = applications.seed("user-2", foreignJob._id);

  await rejectsWith(
    () =>
      uploadDocument(
        "user-1",
        { ...pdfInput(), applicationId: foreignApplication._id.toHexString() },
        repository,
        storage,
        applications,
        jobs,
      ),
    "NOT_FOUND",
    404,
  );
  assert.equal(repository.documents.length, 0, "upload rejected before storage");

  const ownJob = jobs.seed("user-1");
  const ownApplication = applications.seed("user-1", ownJob._id);
  const document = await uploadDocument(
    "user-1",
    pdfInput(),
    repository,
    storage,
    applications,
    jobs,
  );

  await rejectsWith(
    () =>
      updateDocument(
        "user-1",
        document.id,
        {
          applicationId: foreignApplication._id.toHexString(),
          expectedUpdatedAt: document.updatedAt,
        },
        repository,
        applications,
        jobs,
      ),
    "NOT_FOUND",
    404,
  );

  const linked = await updateDocument(
    "user-1",
    document.id,
    {
      applicationId: ownApplication._id.toHexString(),
      expectedUpdatedAt: document.updatedAt,
    },
    repository,
    applications,
    jobs,
  );
  assert.equal(linked.applicationId, ownApplication._id.toHexString());
  assert.equal(linked.application?.company, "Linear");

  // Unlink is legal and leaves a consistent null.
  const unlinked = await updateDocument(
    "user-1",
    document.id,
    { applicationId: null, expectedUpdatedAt: linked.updatedAt },
    repository,
    applications,
    jobs,
  );
  assert.equal(unlinked.applicationId, null);
  assert.equal(unlinked.application, null);
});

test("association survives replacement and syncs across the version family", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const job = jobs.seed("user-1");
  const application = applications.seed("user-1", job._id);

  const first = await uploadDocument(
    "user-1",
    pdfInput(),
    repository,
    storage,
    applications,
    jobs,
  );
  const linked = await updateDocument(
    "user-1",
    first.id,
    {
      applicationId: application._id.toHexString(),
      expectedUpdatedAt: first.updatedAt,
    },
    repository,
    applications,
    jobs,
  );
  const second = await replaceDocument(
    "user-1",
    first.id,
    pdfInput({ originalName: "v2.pdf" }),
    { expectedUpdatedAt: linked.updatedAt },
    repository,
    storage,
    applications,
    jobs,
    new FakeMasterCvRepository(),
  );
  assert.equal(second.applicationId, application._id.toHexString());

  // Linking after a replacement syncs the whole family (patchFamily).
  const third = await replaceDocument(
    "user-1",
    second.id,
    pdfInput({ originalName: "v3.pdf" }),
    { expectedUpdatedAt: second.updatedAt },
    repository,
    storage,
    applications,
    jobs,
    new FakeMasterCvRepository(),
  );
  await updateDocument(
    "user-1",
    third.id,
    {
      applicationId: application._id.toHexString(),
      expectedUpdatedAt: third.updatedAt,
    },
    repository,
    applications,
    jobs,
  );
  assert.ok(
    repository.documents.every(
      (row) => row.applicationId?.equals(application._id) === true,
    ),
    "every version row carries the association",
  );
});

test("linked documents remain readable after the application is deleted (pointer only)", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const job = jobs.seed("user-1");
  const application = applications.seed("user-1", job._id);

  const document = await uploadDocument(
    "user-1",
    { ...pdfInput(), applicationId: application._id.toHexString() },
    repository,
    storage,
    applications,
    jobs,
  );
  applications.documents.delete(application._id.toHexString());

  const detail = await getDocument(
    "user-1",
    document.id,
    repository,
    applications,
    jobs,
  );
  assert.equal(detail.applicationId, application._id.toHexString(), "pointer preserved");
  assert.equal(detail.application, null, "display join degrades gracefully");
});

test("rejects classification of the Master CV to a single application", async () => {
  const repository = new FakeDocumentRepository();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const job = jobs.seed("user-1");
  const application = applications.seed("user-1", job._id);
  const row = repository.seed("user-1", { kind: "master_cv", masterCvVersion: 1 });

  await rejectsWith(
    () =>
      updateDocument(
        "user-1",
        row._id.toHexString(),
        {
          applicationId: application._id.toHexString(),
          expectedUpdatedAt: row.updatedAt.toISOString(),
        },
        repository,
        applications,
        jobs,
      ),
    "CONFLICT",
    409,
  );
  assert.equal(repository.documents[0].applicationId, null);
});

test("rename sanitizes input and enforces optimistic concurrency", async () => {
  const repository = new FakeDocumentRepository();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const row = repository.seed("user-1");

  const renamed = await updateDocument(
    "user-1",
    row._id.toHexString(),
    {
      originalName: "../../evil name.pdf",
      expectedUpdatedAt: row.updatedAt.toISOString(),
    },
    repository,
    applications,
    jobs,
  );
  assert.equal(renamed.originalName, "evil name.pdf");

  await rejectsWith(
    () =>
      updateDocument(
        "user-1",
        row._id.toHexString(),
        {
          originalName: "again.pdf",
          expectedUpdatedAt: row.updatedAt.toISOString(), // now stale
        },
        repository,
        applications,
        jobs,
      ),
    "CONFLICT",
    409,
  );
  assert.equal(repository.documents[0].originalName, "evil name.pdf");
});

// ---------------------------------------------------------------------------
// Deletion
// ---------------------------------------------------------------------------

test("safe delete removes the whole version family and its stored files", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();

  const first = await uploadDocument(
    "user-1",
    pdfInput(),
    repository,
    storage,
    applications,
    jobs,
  );
  const second = await replaceDocument(
    "user-1",
    first.id,
    pdfInput({ originalName: "v2.pdf" }),
    { expectedUpdatedAt: first.updatedAt },
    repository,
    storage,
    applications,
    jobs,
    new FakeMasterCvRepository(),
  );

  await deleteDocument("user-1", second.id, repository, storage, applications);

  assert.equal(repository.documents.length, 0, "all metadata rows removed");
  assert.equal(storage.files.size, 0, "all bytes removed");
});

test("delete never claims success when GridFS deletion fails", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const document = await uploadDocument(
    "user-1",
    pdfInput(),
    repository,
    storage,
    applications,
    jobs,
  );
  storage.failDelete = true;

  await assert.rejects(
    () => deleteDocument("user-1", document.id, repository, storage, applications),
    (error: unknown) => {
      expectAppError(error, "STORAGE_ERROR", 503);
      assert.equal(error.details?.pendingFileCount, 1);
      return true;
    },
  );
  // Metadata is gone; the unreferenced bytes remain for the sweep to reclaim.
  assert.equal(repository.documents.length, 0);
  assert.equal(storage.files.size, 1);
});

test("D-12: documents referenced by submitted applications cannot be deleted", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  const job = jobs.seed("user-1");
  const row = repository.seed("user-1");
  applications.seed("user-1", job._id, {
    submittedDocumentVersions: [
      {
        documentId: row._id,
        format: "pdf",
        sha256: row.sha256 ?? "",
        submittedAt: new Date(),
      },
    ],
  });

  await rejectsWith(
    () =>
      deleteDocument(
        "user-1",
        row._id.toHexString(),
        repository,
        storage,
        applications,
      ),
    "CONFLICT",
    409,
  );
  assert.equal(repository.documents.length, 1, "snapshot row kept");
  assert.equal(storage.files.size, 0);
});

test("rows flagged as snapshots are protected even without an application row", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const row = repository.seed("user-1", { isSnapshot: true });

  await rejectsWith(
    () =>
      deleteDocument(
        "user-1",
        row._id.toHexString(),
        repository,
        storage,
        new FakeApplicationRepository(),
      ),
    "CONFLICT",
    409,
  );
  assert.equal(repository.documents.length, 1);
});

test("deleting another user's document is a 404 and changes nothing", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const row = repository.seed("user-2");

  await rejectsWith(
    () =>
      deleteDocument(
        "user-1",
        row._id.toHexString(),
        repository,
        storage,
        new FakeApplicationRepository(),
      ),
    "NOT_FOUND",
    404,
  );
  assert.equal(repository.documents.length, 1);
  assert.ok(repository.seenUserIds.every((userId) => userId === "user-1"));
});

test("D-43: category is stored at upload, filters authoritatively, survives replace, and is PATCH-able (uploads only)", async () => {
  const repository = new FakeDocumentRepository();
  const storage = new FakeStorage();
  const applications = new FakeApplicationRepository();

  const cover = await uploadDocument(
    "user-1",
    { ...pdfInput({ originalName: "letter.pdf" }), category: "cover_letter" } as never,
    repository,
    storage,
    applications,
    new FakeJobRepository(),
  );
  assert.equal(cover.category, "cover_letter");
  assert.equal(cover.categoryLabel, "Cover Letter");

  // Legacy row without stored category reads as `other` (no migration).
  const legacy = repository.seed("user-1", { originalName: "mystery.pdf" });
  const legacyDto = await getDocument("user-1", legacy._id.toHexString(), repository, applications);
  assert.equal(legacyDto.category, "other");

  // Server-side category filter (no filename heuristics).
  const covers = await listDocuments("user-1", { category: "cover_letter", limit: 50 }, repository, applications);
  assert.deepEqual(covers.items.map((i) => i.id), [cover.id]);
  const others = await listDocuments("user-1", { category: "other", limit: 50 }, repository, applications);
  assert.deepEqual(others.items.map((i) => i.id), [legacy._id.toHexString()]);

  // PATCH category on an upload works and syncs; on a Master CV it 409s.
  const patched = await updateDocument(
    "user-1",
    cover.id,
    { category: "tailored_cv", expectedUpdatedAt: cover.updatedAt },
    repository,
    applications,
  );
  assert.equal(patched.category, "tailored_cv");

  const cvRow = repository.seed("user-1", { kind: "master_cv", masterCvVersion: 1 });
  await rejectsWith(
    () =>
      updateDocument(
        "user-1",
        cvRow._id.toHexString(),
        { category: "other", expectedUpdatedAt: cvRow.updatedAt.toISOString() },
        repository,
        applications,
      ),
    "CONFLICT",
    409,
  );

  // Replacement inherits the (patched) category.
  const replaced = await replaceDocument(
    "user-1",
    cover.id,
    pdfInput({ originalName: "letter-v2.pdf" }),
    { expectedUpdatedAt: patched.updatedAt },
    repository,
    storage,
    applications,
  );
  assert.equal(replaced.category, "tailored_cv");
});

test("D-43 orphan sweep: dry-run reports only unreferenced+expired files; apply deletes exactly those", async () => {
  const repository = new FakeDocumentRepository();
  const referenced = repository.seed("user-1"); // gridFsFileId referenced
  const now = new Date("2026-12-15T12:00:00.000Z");
  const old = new Date(now.getTime() - 48 * 3600_000);
  const recent = new Date(now.getTime() - 60_000);
  const orphanOld = new ObjectId();
  const orphanRecent = new ObjectId();
  const files = [
    { id: referenced.gridFsFileId!, length: 10, uploadDate: old },
    { id: orphanOld, length: 20, uploadDate: old },
    { id: orphanRecent, length: 30, uploadDate: recent },
  ];
  const deleted: string[] = [];
  const deps = {
    repository,
    listFiles: async () => files,
    deleteFile: async (id: ObjectId) => { deleted.push(id.toHexString()); },
  };

  const dry = await cleanupOrphanedGridFsFiles({ dryRun: true, graceMs: 24 * 3600_000, now }, deps);
  assert.equal(dry.scannedFiles, 3);
  assert.equal(dry.referencedFiles, 1);
  assert.deepEqual(dry.candidateFileIds, [orphanOld.toHexString()]);
  assert.equal(dry.deletedCount, 0);
  assert.equal(dry.skippedRecentCount, 1);
  assert.deepEqual(deleted, []);

  const applied = await cleanupOrphanedGridFsFiles({ dryRun: false, graceMs: 24 * 3600_000, now }, deps);
  assert.equal(applied.deletedCount, 1);
  assert.deepEqual(deleted, [orphanOld.toHexString()]);
  // Referenced + recent files were never touched.
  const wasDeleted = (hex: string) => (deleted as string[]).includes(hex);
  assert.equal(wasDeleted(referenced.gridFsFileId!.toHexString()), false);
  assert.equal(wasDeleted(orphanRecent.toHexString()), false);
});

test("D-43 orphan sweep: invalid grace rejected; delete failures counted, sweep continues", async () => {
  const repository = new FakeDocumentRepository();
  const old = new Date("2026-12-10T00:00:00.000Z");
  const orphanA = new ObjectId();
  const orphanB = new ObjectId();
  await rejectsWith(
    () => cleanupOrphanedGridFsFiles({ graceMs: -1 }, { repository, listFiles: async () => [], deleteFile: async () => {} }),
    "VALIDATION_ERROR",
    400,
  );
  const report = await cleanupOrphanedGridFsFiles(
    { dryRun: false, graceMs: 0, now: new Date("2026-12-15T00:00:00.000Z") },
    {
      repository,
      listFiles: async () => [
        { id: orphanA, length: 1, uploadDate: old },
        { id: orphanB, length: 1, uploadDate: old },
      ],
      deleteFile: async (id: ObjectId) => {
        if (id.equals(orphanA)) throw new Error("gridfs down");
      },
    },
  );
  assert.equal(report.deletedCount, 1);
  assert.equal(report.failedCount, 1);
  assert.equal(report.candidateFileIds.length, 2);
});
