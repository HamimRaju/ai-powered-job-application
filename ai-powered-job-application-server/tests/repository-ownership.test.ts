import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import test from "node:test";
import type { Collection } from "mongodb";
import { jobListQuerySchema } from "../src/contracts/jobs";
import { DuplicateKeyError } from "../src/errors";
import { createMongoProfileRepository } from "../src/modules/profile/profile.repository";
import type { ProfileDocument } from "../src/modules/profile/profile.types";
import { createMongoJobRepository } from "../src/modules/jobs/job.repository";
import type { JobDocument } from "../src/modules/jobs/job.types";
import { createMongoApplicationRepository } from "../src/modules/applications/application.repository";
import type { ApplicationDocument } from "../src/modules/applications/application.types";

class SpyCollection<T = unknown> {
  filters: Array<Record<string, unknown>> = [];
  updates: Array<Record<string, unknown>> = [];
  sorts: Array<Record<string, unknown>> = [];
  limits: number[] = [];
  inserted: T[] = [];
  documents: T[] = [];
  duplicateOnInsert = false;

  async createIndex() {
    return "idx";
  }
  async findOne(filter: Record<string, unknown>) {
    this.filters.push(filter);
    return null;
  }
  find(filter: Record<string, unknown>) {
    this.filters.push(filter);
    // Arrow properties capture the collection instance without aliasing `this`.
    const cursor = {
      sort: (sort: Record<string, unknown>) => {
        this.sorts.push(sort);
        return cursor;
      },
      limit: (limit: number) => {
        this.limits.push(limit);
        return cursor;
      },
      toArray: async () => this.documents,
    };
    return cursor;
  }
  async insertOne(document: T) {
    if (this.duplicateOnInsert) {
      const error = new Error("E11000 duplicate key") as Error & { code: number };
      error.code = 11000;
      throw error;
    }
    this.inserted.push(document);
    return { insertedId: (document as { _id?: ObjectId })._id };
  }
  async findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
  ) {
    this.filters.push(filter);
    this.updates.push(update);
    return null;
  }
  async deleteOne(filter: Record<string, unknown>) {
    this.filters.push(filter);
    return { deletedCount: 1 };
  }
}

test("profile repository always scopes reads to the session userId", async () => {
  const collection = new SpyCollection();
  const repository = createMongoProfileRepository(async () =>
    collection as unknown as Collection<ProfileDocument>,
  );
  await repository.findByUserId("owner-1");
  assert.equal(collection.filters.length, 1);
  assert.equal(collection.filters[0]?.userId, "owner-1");
});

test("job repository scopes every read, write and delete to the session userId", async () => {
  const collection = new SpyCollection<JobDocument>();
  const repository = createMongoJobRepository(async () =>
    collection as unknown as Collection<JobDocument>,
  );

  await repository.findById("owner-1", new ObjectId());
  assert.equal(collection.filters[0]?.userId, "owner-1");

  await repository.findByNormalizedUrl("owner-1", "https://example.com/job");
  assert.equal(collection.filters[1]?.userId, "owner-1");

  await repository.list("owner-1", {
    query: jobListQuerySchema.parse({ limit: 10, sort: "created_desc" }),
    cursor: null,
  });
  assert.equal(collection.filters[2]?.userId, "owner-1");
  assert.deepEqual(collection.sorts[0], { createdAt: -1, _id: -1 });
  assert.equal(collection.limits[0], 11); // limit + 1 lookahead

  await repository.update(
    "owner-1",
    new ObjectId(),
    { title: "Renamed" },
    new Date(),
    null,
  );
  assert.equal(collection.filters[3]?.userId, "owner-1");
  assert.ok(collection.updates[0]?.$set);

  await repository.delete("owner-1", new ObjectId());
  assert.equal(collection.filters[4]?.userId, "owner-1");
});

test("job repository maps a duplicate-key error to DuplicateKeyError", async () => {
  const collection = new SpyCollection<JobDocument>();
  collection.duplicateOnInsert = true;
  const repository = createMongoJobRepository(async () =>
    collection as unknown as Collection<JobDocument>,
  );
  await assert.rejects(
    () =>
      repository.insert(
        "owner-1",
        {
          title: "Job",
          company: "Co",
          employmentType: "full_time",
          workMode: "remote",
          description: "A sufficiently long description.",
          source: "manual",
        },
        null,
      ),
    (error: unknown) => error instanceof DuplicateKeyError,
  );
});

test("application repository scopes all operations to the session userId", async () => {
  const collection = new SpyCollection<ApplicationDocument>();
  const repository = createMongoApplicationRepository(async () =>
    collection as unknown as Collection<ApplicationDocument>,
  );
  const id = new ObjectId();

  await repository.findById("owner-1", id);
  assert.equal(collection.filters[0]?.userId, "owner-1");

  await repository.findActiveByJob("owner-1", id);
  assert.equal(collection.filters[1]?.userId, "owner-1");

  await repository.update("owner-1", id, { notes: "note" }, new Date());
  assert.equal(collection.filters[2]?.userId, "owner-1");
  assert.ok(collection.updates[0]?.$set);

  await repository.delete("owner-1", id);
  assert.equal(collection.filters[3]?.userId, "owner-1");
});

test("application status change is a compare-and-swap with append-only history", async () => {
  const collection = new SpyCollection<ApplicationDocument>();
  const repository = createMongoApplicationRepository(async () =>
    collection as unknown as Collection<ApplicationDocument>,
  );
  const id = new ObjectId();
  const now = new Date();

  await repository.changeStatus({
    userId: "owner-1",
    id,
    from: "saved",
    to: "preparing",
    entry: { from: "saved", to: "preparing", at: now },
    activeJobKey: `owner-1:${id.toHexString()}`,
    submittedAt: null,
    now,
  });
  const filter = collection.filters[0]!;
  assert.equal(filter.userId, "owner-1");
  assert.equal(filter.status, "saved"); // CAS on the validated status
  const update = collection.updates[0]!;
  assert.equal((update.$push as { statusHistory: unknown }).statusHistory !== undefined, true);
  assert.equal((update.$set as Record<string, unknown>).status, "preparing");

  await repository.changeStatus({
    userId: "owner-1",
    id,
    from: "preparing",
    to: "withdrawn",
    entry: { from: "preparing", to: "withdrawn", at: now },
    activeJobKey: null,
    submittedAt: null,
    now,
  });
  const terminalUpdate = collection.updates[1]!;
  assert.ok(terminalUpdate.$unset); // terminal transition removes activeJobKey
});

test("application insert writes the session userId and surfaces duplicate keys", async () => {
  const collection = new SpyCollection<ApplicationDocument>();
  const repository = createMongoApplicationRepository(async () =>
    collection as unknown as Collection<ApplicationDocument>,
  );
  const id = new ObjectId();
  const now = new Date();
  const document: ApplicationDocument = {
    _id: id,
    userId: "owner-1",
    jobId: new ObjectId(),
    activeJobKey: `owner-1:${new ObjectId().toHexString()}`,
    status: "saved",
    statusHistory: [{ from: null, to: "saved", at: now }],
    recruiterId: null,
    submittedDocumentVersions: [],
    submittedAt: null,
    appliedVia: null,
    followupCount: 0,
    followupHistory: [],
    lastCommunicationAt: null,
    lastOutboundAt: null,
    lastInboundAt: null,
    notes: null,
    createdAt: now,
    updatedAt: now,
  };
  await repository.insert("owner-1", document);
  assert.equal(collection.inserted[0]?.userId, "owner-1");

  collection.duplicateOnInsert = true;
  await assert.rejects(
    () => repository.insert("owner-1", document),
    (error: unknown) => error instanceof DuplicateKeyError,
  );
});
