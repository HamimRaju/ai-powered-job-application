import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "../src/errors";
import {
  createJob,
  deleteJob,
  getJob,
  listJobs,
  normalizeJobUrl,
  updateJob,
} from "../src/modules/jobs/job.service";
import { FakeJobRepository } from "./fakes";

const validJob = {
  title: "Staff Product Designer",
  company: "Linear",
  location: "US / EU",
  employmentType: "full_time",
  workMode: "remote",
  salaryRange: "$185k–$215k",
  url: "https://www.linear.app/careers/staff-product-designer?utm_source=hn&ref=board",
  deadline: "2026-12-15",
  description: "Lead core workflow architecture and design systems at Linear.",
  source: "manual",
};

async function expectAppError(
  run: () => Promise<unknown>,
  code: string,
  status?: number,
): Promise<AppError> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof AppError, `expected AppError, got ${String(error)}`);
    assert.equal(error.code, code);
    if (status !== undefined) assert.equal(error.status, status);
    return error;
  }
  throw new assert.AssertionError({ message: `expected ${code} to be thrown` });
}

test("normalizeJobUrl applies the documented §5.2 proposal rules", () => {
  assert.equal(
    normalizeJobUrl("https://WWW.Example.com/Careers/Role/?utm_source=x&ref=hn&keep=1"),
    "https://example.com/Careers/Role?keep=1",
  );
  assert.equal(normalizeJobUrl("https://example.com/"), "https://example.com/");
  assert.equal(normalizeJobUrl("https://example.com"), "https://example.com/");
});

test("creates a job scoped to the session user with derived urlNormalized", async () => {
  const repository = new FakeJobRepository();
  const created = await createJob("user-1", validJob, repository);

  assert.equal(created.title, "Staff Product Designer");
  assert.equal(created.application, null);
  assert.equal(created.deadline, "2026-12-15T00:00:00.000Z");
  assert.equal(repository.documents.size, 1);
  const stored = [...repository.documents.values()][0]!;
  assert.equal(stored.userId, "user-1");
  assert.equal(stored.urlNormalized, "https://linear.app/careers/staff-product-designer");
  assert.equal(repository.seenUserIds[0], "user-1");
});

test("rejects invalid payloads and missing userId without writing", async () => {
  const repository = new FakeJobRepository();
  await expectAppError(() => createJob("", validJob, repository), "UNAUTHORIZED", 401);
  await expectAppError(
    () => createJob("user-1", { ...validJob, employmentType: "gig" }, repository),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () => createJob("user-1", { ...validJob, description: "short" }, repository),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () => createJob("user-1", { ...validJob, extra: true }, repository),
    "VALIDATION_ERROR",
    400,
  );
  assert.equal(repository.documents.size, 0);
});

test("hard duplicate URL returns 409 with the existing job id", async () => {
  const repository = new FakeJobRepository();
  await createJob("user-1", validJob, repository);
  const error = await expectAppError(
    () =>
      createJob("user-1", {
        ...validJob,
        url: "https://linear.app/careers/staff-product-designer/?ref=other",
      }, repository),
    "CONFLICT",
    409,
  );
  assert.ok(error.details?.existingId);
  assert.equal(error.details?.kind, "hard");
  assert.equal(repository.documents.size, 1);
});

test("soft duplicate (same title + company) requires explicit acknowledgement", async () => {
  const repository = new FakeJobRepository();
  await createJob("user-1", { ...validJob, url: undefined }, repository);

  const error = await expectAppError(
    () =>
      createJob(
        "user-1",
        { ...validJob, url: undefined, acknowledgeDuplicate: false },
        repository,
      ),
    "CONFLICT",
    409,
  );
  assert.equal(error.details?.kind, "soft");
  assert.equal(repository.documents.size, 1);

  const accepted = await createJob(
    "user-1",
    { ...validJob, url: undefined, acknowledgeDuplicate: true },
    repository,
  );
  assert.ok(accepted.id);
  assert.equal(repository.documents.size, 2);
});

test("duplicate-key backstop maps a racing insert to 409", async () => {
  const repository = new FakeJobRepository();
  repository.failInsertWithDuplicate = true;
  const error = await expectAppError(
    () => createJob("user-1", { ...validJob, url: undefined }, repository),
    "CONFLICT",
    409,
  );
  assert.equal(error.details?.kind, "hard");
});

test("lists jobs with server-side search and joins active applications", async () => {
  const repository = new FakeJobRepository();
  const first = repository.seed("user-1", { title: "Design Systems Lead", company: "Vercel" });
  repository.seed("user-1", { title: "Product Designer", company: "Anthropic" });
  repository.seed("user-2", { title: "Other Role", company: "Vercel" });
  repository.activeApplications.set(first._id.toHexString(), {
    id: "app-1",
    status: "applied",
  });

  const page = await listJobs("user-1", { search: "vercel", limit: 10 }, repository);
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0]!.title, "Design Systems Lead");
  assert.deepEqual(page.items[0]!.application, { id: "app-1", status: "applied" });
  assert.equal(page.nextCursor, null);
  assert.equal(page.total, null);
});

test("cursor pagination over jobs is stable and never repeats a row", async () => {
  const repository = new FakeJobRepository();
  for (let index = 0; index < 5; index += 1) {
    repository.seed("user-1", { title: `Job ${index}` });
  }
  const first = await listJobs("user-1", { limit: 2, sort: "created_desc" }, repository);
  assert.equal(first.items.length, 2);
  assert.ok(first.nextCursor);

  const second = await listJobs(
    "user-1",
    { limit: 2, sort: "created_desc", cursor: first.nextCursor! },
    repository,
  );
  assert.equal(second.items.length, 2);

  const firstIds = first.items.map((item) => item.id);
  const secondIds = second.items.map((item) => item.id);
  assert.equal(firstIds.some((id) => secondIds.includes(id)), false);
});

test("rejects malformed queries and cursors", async () => {
  const repository = new FakeJobRepository();
  repository.seed("user-1");
  await expectAppError(
    () => listJobs("user-1", { limit: 500 }, repository),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () => listJobs("user-1", { cursor: "not-a-cursor" }, repository),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(() => listJobs("", {}, repository), "UNAUTHORIZED", 401);
});

test("gets a job with its active application; cross-user access is 404", async () => {
  const repository = new FakeJobRepository();
  const job = repository.seed("user-1");
  repository.activeApplications.set(job._id.toHexString(), {
    id: "app-9",
    status: "interview",
  });

  const found = await getJob("user-1", job._id.toHexString(), repository);
  assert.equal(found.id, job._id.toHexString());
  assert.deepEqual(found.application, { id: "app-9", status: "interview" });

  await expectAppError(
    () => getJob("user-2", job._id.toHexString(), repository),
    "NOT_FOUND",
    404,
  );
  await expectAppError(() => getJob("user-1", "nope", repository), "VALIDATION_ERROR", 400);
  await expectAppError(
    () => getJob("user-1", "000000000000000000000000", repository),
    "NOT_FOUND",
    404,
  );
});

test("updates a job with optimistic concurrency", async () => {
  const repository = new FakeJobRepository();
  const job = repository.seed("user-1");

  const stale = await updateJob(
    "user-1",
    job._id.toHexString(),
    { title: "Renamed", expectedUpdatedAt: job.updatedAt.toISOString() },
    repository,
  );
  assert.equal(stale.title, "Renamed");

  const error = await expectAppError(
    () =>
      updateJob(
        "user-1",
        job._id.toHexString(),
        { title: "Again", expectedUpdatedAt: job.updatedAt.toISOString() },
        repository,
      ),
    "CONFLICT",
    409,
  );
  assert.ok(error.details?.updatedAt);

  await expectAppError(
    () =>
      updateJob(
        "user-2",
        job._id.toHexString(),
        { title: "Hijack", expectedUpdatedAt: stale.updatedAt },
        repository,
      ),
    "NOT_FOUND",
    404,
  );
});

test("deleting a job with applications requires explicit cascade", async () => {
  const repository = new FakeJobRepository();
  const job = repository.seed("user-1");
  repository.applicationCounts.set(job._id.toHexString(), 2);

  const error = await expectAppError(
    () => deleteJob("user-1", job._id.toHexString(), {}, repository),
    "CONFLICT",
    409,
  );
  assert.equal(error.details?.applicationCount, 2);
  assert.equal(repository.documents.has(job._id.toHexString()), true);

  const result = await deleteJob(
    "user-1",
    job._id.toHexString(),
    { cascade: true },
    repository,
  );
  assert.equal(result.deletedApplications, 2);
  assert.equal(repository.documents.has(job._id.toHexString()), false);
});

test("deletes a job without applications plainly; foreign job is 404", async () => {
  const repository = new FakeJobRepository();
  const job = repository.seed("user-1");
  const result = await deleteJob("user-1", job._id.toHexString(), {}, repository);
  assert.deepEqual(result, { deletedApplications: 0 });

  const other = repository.seed("user-2");
  await expectAppError(
    () => deleteJob("user-1", other._id.toHexString(), {}, repository),
    "NOT_FOUND",
    404,
  );
});
