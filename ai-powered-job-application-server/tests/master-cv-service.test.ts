import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import test from "node:test";
import { MASTER_CV_ALLOWED, MASTER_CV_MAX_BYTES } from "../src/contracts/master-cv";
import { AppError } from "../src/errors";
import type {
  MasterCvDocument,
  MasterCvRepository,
} from "../src/modules/profile/master-cv.repository";
import {
  deleteMasterCv,
  detectFormat,
  getMasterCv,
  getMasterCvContent,
  sanitizeFileName,
  uploadMasterCv,
  type CvStorage,
} from "../src/modules/profile/master-cv.service";

const pdf = () => Buffer.from("%PDF-1.4\ntest content\n");

class FakeRepository implements MasterCvRepository {
  documents: MasterCvDocument[] = [];
  failInsert = false;

  async current(userId: string) {
    return this.documents
      .filter((document) => document.userId === userId && document.state === "stored")
      .sort((a, b) => b.masterCvVersion - a.masterCvVersion)[0] ?? null;
  }
  async versions(userId: string) {
    return this.documents
      .filter((document) => document.userId === userId)
      .sort((a, b) => b.masterCvVersion - a.masterCvVersion);
  }
  async byId(userId: string, id: string) {
    if (!ObjectId.isValid(id)) return null;
    return (
      this.documents.find(
        (document) =>
          document.userId === userId && document._id.toHexString() === id,
      ) ?? null
    );
  }
  async insert(document: MasterCvDocument) {
    if (this.failInsert) throw new Error("metadata write failed");
    this.documents.push(document);
  }
  async remove(userId: string, id: string) {
    const before = this.documents.length;
    this.documents = this.documents.filter(
      (document) =>
        !(
          document.userId === userId && document._id.toHexString() === id
        ),
    );
    if (this.documents.length === before) throw new Error("not found");
  }
}

class FakeStorage implements CvStorage {
  files = new Map<string, Buffer>();
  deletes: string[] = [];
  failUpload = false;

  async upload(filename: string, bytes: Buffer) {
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
    this.deletes.push(id.toHexString());
    this.files.delete(id.toHexString());
  }
}

const file = () => ({
  bytes: pdf(),
  originalName: "../../fake cv.pdf",
  mimeType: MASTER_CV_ALLOWED.pdf.mimeType,
});

test("validates magic bytes, MIME and size", async () => {
  assert.equal(detectFormat(pdf(), MASTER_CV_ALLOWED.pdf.mimeType), "pdf");
  assert.throws(
    () => detectFormat(Buffer.from("hello"), MASTER_CV_ALLOWED.pdf.mimeType),
    (error: unknown) => error instanceof AppError && error.code === "FILE_INVALID",
  );
  await assert.rejects(
    () =>
      uploadMasterCv(
        "user-1",
        { ...file(), bytes: Buffer.alloc(MASTER_CV_MAX_BYTES + 1) },
        new FakeRepository(),
        new FakeStorage(),
      ),
    (error: unknown) => error instanceof AppError && error.code === "FILE_TOO_LARGE",
  );
});

test("uploads a versioned CV, sanitizes the name and preserves history", async () => {
  const repository = new FakeRepository();
  const storage = new FakeStorage();
  const first = await uploadMasterCv("user-1", file(), repository, storage);
  const second = await uploadMasterCv("user-1", file(), repository, storage);

  assert.equal(first.masterCvVersion, 1);
  assert.equal(second.masterCvVersion, 2);
  const history = await getMasterCv("user-1", repository);
  assert.equal(history[0].isCurrent, true);
  assert.equal(history[1].isCurrent, false);
  assert.equal(second.originalName, "fake cv.pdf");
  assert.equal(repository.documents.length, 2);
  assert.equal(storage.files.size, 2);
  assert.equal(second.sha256.length, 64);
});

test("cleans up orphan bytes when metadata write fails; no bytes on upload failure", async () => {
  const repository = new FakeRepository();
  repository.failInsert = true;
  const storage = new FakeStorage();
  await assert.rejects(
    () => uploadMasterCv("user-1", file(), repository, storage),
    (error: unknown) => error instanceof AppError && error.code === "STORAGE_ERROR",
  );
  assert.equal(storage.deletes.length, 1);
  assert.equal(storage.files.size, 0);
  assert.equal(repository.documents.length, 0);

  const failingStorage = new FakeStorage();
  failingStorage.failUpload = true;
  await assert.rejects(
    () => uploadMasterCv("user-1", file(), new FakeRepository(), failingStorage),
    (error: unknown) => error instanceof AppError && error.code === "STORAGE_ERROR",
  );
});

test("prevents cross-user content access and protects snapshots", async () => {
  const repository = new FakeRepository();
  const storage = new FakeStorage();
  const uploaded = await uploadMasterCv("user-1", file(), repository, storage);
  const content = await getMasterCvContent(
    "user-1",
    uploaded.id,
    repository,
    storage,
  );
  assert.deepEqual(content.bytes, pdf());

  await assert.rejects(
    () => getMasterCvContent("user-2", uploaded.id, repository, storage),
    (error: unknown) => error instanceof AppError && error.code === "NOT_FOUND",
  );

  repository.documents[0].isSnapshot = true;
  await assert.rejects(
    () => deleteMasterCv("user-1", uploaded.id, repository, storage),
    (error: unknown) => error instanceof AppError && error.code === "CONFLICT",
  );
  assert.equal(repository.documents.length, 1);

  repository.documents[0].isSnapshot = false;
  await deleteMasterCv("user-1", uploaded.id, repository, storage);
  assert.equal(repository.documents.length, 0);
  assert.equal(storage.files.size, 0);
});

test("lists only the owner's CV versions", async () => {
  const repository = new FakeRepository();
  const storage = new FakeStorage();
  await uploadMasterCv("user-1", file(), repository, storage);
  await uploadMasterCv("user-2", file(), repository, storage);
  assert.equal((await getMasterCv("user-1", repository)).length, 1);
  assert.equal((await getMasterCv("user-2", repository)).length, 1);
  assert.equal(sanitizeFileName("a/b\\c.pdf"), "c.pdf");
});
