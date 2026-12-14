import { ObjectId, type Collection, type Filter } from "mongodb";
import { getCollection } from "../../db/mongo";
import { ownedFilter } from "../../db/ownership";
import { DuplicateKeyError } from "../../errors";
import type { ArtifactDocument, ArtifactRepository } from "./artifact.types";

/**
 * MongoDB implementation of the `applicationArtifacts` repository
 * (DATABASE_SCHEMA §3.6 + §5.6). A collection can be injected for testing.
 */

let indexesReady: Promise<void> | undefined;

function ensureIndexes(collection: Collection<ArtifactDocument>) {
  if (!indexesReady) {
    // Approved index — DATABASE_SCHEMA §5.6 (created lazily, D-02):
    // one artifact doc per type per application; also serves the studio
    // load query `{userId, applicationId}` via index prefix.
    indexesReady = collection
      .createIndex(
        { userId: 1, applicationId: 1, type: 1 },
        { unique: true, name: "uniq_artifact_type_per_app" },
      )
      .then(() => undefined)
      .catch(() => undefined); // never block writes on an index build failure
  }
  return indexesReady;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

export function createMongoArtifactRepository(
  collectionProvider: () => Promise<Collection<ArtifactDocument>> = () =>
    getCollection<ArtifactDocument>("applicationArtifacts"),
): ArtifactRepository {
  return {
    async findById(userId, id) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(ownedFilter(userId, { _id: id }));
    },

    async findByType(userId, applicationId, type) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(
        ownedFilter(userId, { applicationId, type }),
      );
    },

    async listByApplication(userId, applicationId) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const documents = await collection
        .find(ownedFilter(userId, { applicationId }))
        .sort({ createdAt: 1, _id: 1 })
        .toArray();
      return documents;
    },

    async upsertWorking(userId, applicationId, type, working, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      try {
        const document: ArtifactDocument = {
          _id: new ObjectId(),
          userId,
          applicationId,
          type,
          currentVersion: 0,
          working,
          versions: [],
          createdAt: now,
          updatedAt: now,
        };
        await collection.insertOne(document);
        return document;
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
      }
      const updated = await collection.findOneAndUpdate(
        ownedFilter(userId, { applicationId, type }),
        { $set: { working, updatedAt: now } },
        { returnDocument: "after" },
      );
      if (!updated) throw new DuplicateKeyError();
      return updated;
    },

    async replaceWorking(userId, id, working, expectedUpdatedAt) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOneAndUpdate(
        ownedFilter(userId, { _id: id, updatedAt: expectedUpdatedAt }),
        { $set: { working, updatedAt: new Date() } },
        { returnDocument: "after" },
      );
    },

    async appendVersion(userId, id, version, expectedCurrentVersion, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const filter: Filter<ArtifactDocument> = ownedFilter(userId, {
        _id: id,
        currentVersion: expectedCurrentVersion,
      });
      return collection.findOneAndUpdate(
        filter,
        {
          $push: { versions: version },
          $set: { currentVersion: version.version, updatedAt: now },
        },
        { returnDocument: "after" },
      );
    },

    async markVersionSnapshot(userId, id, version, now) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOneAndUpdate(
        ownedFilter(userId, {
          _id: id,
          versions: {
            $elemMatch: { version, kind: "approved" },
          },
        }),
        {
          $set: {
            "versions.$[v].kind": "snapshot",
            "versions.$[v].submittedAt": now,
            updatedAt: now,
          },
        },
        {
          returnDocument: "after",
          arrayFilters: [{ "v.version": version, "v.kind": "approved" }],
        },
      );
    },
  };
}
