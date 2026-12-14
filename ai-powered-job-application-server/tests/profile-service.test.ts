import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import test from "node:test";
import type { ProfileInput } from "../src/contracts/profile";
import { AppError } from "../src/errors";
import { getProfile, saveProfile } from "../src/modules/profile/profile.service";
import type { ProfileDocument, ProfileRepository } from "../src/modules/profile/profile.types";

class FakeProfileRepository implements ProfileRepository {
  document: ProfileDocument | null = null;
  seenUserIds: string[] = [];

  async findByUserId(userId: string) {
    this.seenUserIds.push(userId);
    return this.document;
  }

  async save(userId: string, input: ProfileInput) {
    this.seenUserIds.push(userId);
    const now = new Date();
    this.document = {
      _id: this.document?._id ?? new ObjectId(),
      userId,
      ...input,
      createdAt: this.document?.createdAt ?? now,
      updatedAt: now,
    };
    return this.document;
  }
}

const payload: ProfileInput = {
  personal: { fullName: "Owner", headline: "Engineer" },
  skills: [{ category: "Languages", items: ["TypeScript"] }],
  experience: [],
  education: [],
  projects: [],
  certifications: [],
  achievements: [],
};

test("creates, retrieves and updates a profile scoped to the session user", async () => {
  const repository = new FakeProfileRepository();
  const created = await saveProfile("user-1", payload, repository);
  assert.equal(created.userId, "user-1");
  assert.equal(created.personal.fullName, "Owner");

  const fetched = await getProfile("user-1", repository);
  assert.equal(fetched?.id, created.id);
  assert.deepEqual(repository.seenUserIds, ["user-1", "user-1"]);

  const updated = await saveProfile(
    "user-1",
    { ...payload, summary: "Verified summary" },
    repository,
  );
  assert.equal(updated.createdAt, created.createdAt);
  assert.equal(updated.summary, "Verified summary");
  assert.equal(updated.userId, "user-1");
});

test("returns null when no profile exists", async () => {
  assert.equal(await getProfile("user-1", new FakeProfileRepository()), null);
});

test("rejects missing userId and invalid payloads", async () => {
  const repository = new FakeProfileRepository();
  await assert.rejects(
    () => saveProfile("", payload, repository),
    (error: unknown) => error instanceof AppError && error.code === "UNAUTHORIZED",
  );
  await assert.rejects(
    () => saveProfile("user-1", { ...payload, personal: { fullName: "" } }, repository),
    (error: unknown) => error instanceof AppError && error.code === "VALIDATION_ERROR",
  );
  assert.equal(repository.document, null);
});
