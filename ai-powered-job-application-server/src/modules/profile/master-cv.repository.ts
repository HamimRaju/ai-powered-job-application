import { ObjectId, type Collection } from "mongodb";
import { getCollection } from "../../db/mongo";
import { ownedFilter } from "../../db/ownership";
import { AppError } from "../../errors";

export type MasterCvDocument = {
  _id: ObjectId;
  userId: string;
  kind: "master_cv";
  state: "stored" | "generating" | "ready" | "failed";
  gridFsFileId: ObjectId;
  masterCvVersion: number;
  format: "pdf" | "docx";
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  isSnapshot: boolean;
  createdAt: Date;
  updatedAt: Date;
  readyAt: Date;
};

export interface MasterCvRepository {
  current(userId: string): Promise<MasterCvDocument | null>;
  versions(userId: string): Promise<MasterCvDocument[]>;
  byId(userId: string, id: string): Promise<MasterCvDocument | null>;
  insert(document: MasterCvDocument): Promise<void>;
  remove(userId: string, id: string): Promise<void>;
}

let indexesReady: Promise<void> | undefined;

function ensureIndexes(collection: Collection<MasterCvDocument>) {
  if (!indexesReady) {
    indexesReady = collection
      .createIndex(
        { userId: 1, kind: 1, masterCvVersion: -1 },
        { name: "idx_doc_user_kind_version" },
      )
      .then(() => undefined)
      .catch(() => undefined);
  }
  return indexesReady;
}

export function createMongoMasterCvRepository(
  collectionProvider: () => Promise<Collection<MasterCvDocument>> = () =>
    getCollection<MasterCvDocument>("documents"),
): MasterCvRepository {
  const base = (userId: string) =>
    ownedFilter(userId, { kind: "master_cv", state: "stored" });

  return {
    async current(userId) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(base(userId), {
        sort: { masterCvVersion: -1 },
      });
    },
    async versions(userId) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection
        .find(base(userId), { sort: { masterCvVersion: -1 } })
        .toArray();
    },
    async byId(userId, id) {
      if (!ObjectId.isValid(id)) return null;
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne({
        ...base(userId),
        _id: new ObjectId(id),
      });
    },
    async insert(document) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      await collection.insertOne(document);
    },
    async remove(userId, id) {
      if (!ObjectId.isValid(id)) {
        throw new AppError("NOT_FOUND", "Document not found.", 404);
      }
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const result = await collection.deleteOne({
        ...base(userId),
        _id: new ObjectId(id),
      });
      if (result.deletedCount === 0) {
        throw new AppError("NOT_FOUND", "Document not found.", 404);
      }
    },
  };
}
