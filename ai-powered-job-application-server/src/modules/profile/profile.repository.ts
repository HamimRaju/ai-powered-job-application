import type { Collection } from "mongodb";
import { getCollection } from "../../db/mongo";
import { ownedFilter } from "../../db/ownership";
import type { ProfileInput } from "../../contracts/profile";
import { AppError } from "../../errors";
import type { ProfileDocument, ProfileRepository } from "./profile.types";

let indexesReady: Promise<void> | undefined;

function ensureIndexes(collection: Collection<ProfileDocument>) {
  if (!indexesReady) {
    indexesReady = collection
      .createIndex({ userId: 1 }, { unique: true, name: "uniq_profile_user" })
      .then(() => undefined)
      .catch(() => undefined); // never block reads on an index build failure
  }
  return indexesReady;
}

/** MongoDB implementation. A collection can be injected for testing. */
export function createMongoProfileRepository(
  collectionProvider: () => Promise<Collection<ProfileDocument>> = () =>
    getCollection<ProfileDocument>("profiles"),
): ProfileRepository {
  return {
    async findByUserId(userId) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      return collection.findOne(ownedFilter(userId));
    },

    async save(userId, input: ProfileInput) {
      const collection = await collectionProvider();
      await ensureIndexes(collection);
      const now = new Date();
      // userId is never taken from the payload; it is applied by ownedFilter.
      const result = await collection.findOneAndUpdate(
        ownedFilter(userId),
        {
          $set: { ...input, updatedAt: now },
          $setOnInsert: { userId, createdAt: now },
        },
        { upsert: true, returnDocument: "after" },
      );
      if (!result) {
        throw new AppError("DATABASE_UNAVAILABLE", "Could not save the profile.");
      }
      return result;
    },
  };
}
