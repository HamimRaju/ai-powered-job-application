import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import test from "node:test";
import { APPLICATION_ALLOWED_TRANSITIONS } from "../src/contracts/applications";
import { AppError } from "../src/errors";
import {
  changeApplicationStatus,
  createApplication,
  deleteApplication,
  getApplication,
  getApplicationHistory,
  listApplications,
  updateApplication,
} from "../src/modules/applications/application.service";
import { FakeApplicationRepository, FakeJobRepository } from "./fakes";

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

function setup() {
  const jobs = new FakeJobRepository();
  const applications = new FakeApplicationRepository();
  const job = jobs.seed("user-1");
  return { jobs, applications, job };
}

test("creates an application at Saved with an initialized status history", async () => {
  const { jobs, applications, job } = setup();
  const created = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );

  assert.equal(created.status, "saved");
  assert.equal(created.statusLabel, "Saved");
  assert.equal(created.job?.title, "Staff Product Designer");
  assert.equal(created.submittedAt, null);
  assert.equal(created.recruiterId, null);
  assert.equal(created.notes, null);
  assert.deepEqual(created.submittedDocumentVersions, []);
  assert.equal(created.statusHistory.length, 1);
  assert.equal(created.statusHistory[0]!.from, null);
  assert.equal(created.statusHistory[0]!.to, "saved");
  assert.equal(created.statusHistory[0]!.note, "created");

  const stored = [...applications.documents.values()][0]!;
  assert.equal(stored.userId, "user-1");
  assert.equal(stored.activeJobKey, `user-1:${job._id.toHexString()}`);
});

test("rejects a missing or foreign job with an identical 404", async () => {
  const { jobs, applications } = setup();
  const missing = await expectAppError(
    () =>
      createApplication(
        "user-1",
        { jobId: "000000000000000000000000" },
        applications,
        jobs,
      ),
    "NOT_FOUND",
    404,
  );
  const foreignJob = jobs.seed("user-2");
  const foreign = await expectAppError(
    () =>
      createApplication(
        "user-1",
        { jobId: foreignJob._id.toHexString() },
        applications,
        jobs,
      ),
    "NOT_FOUND",
    404,
  );
  assert.equal(missing.message, foreign.message);
  assert.equal(applications.documents.size, 0);
});

test("prevents a second active application for the same job (D-09)", async () => {
  const { jobs, applications, job } = setup();
  const first = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );
  const error = await expectAppError(
    () =>
      createApplication(
        "user-1",
        { jobId: job._id.toHexString() },
        applications,
        jobs,
      ),
    "CONFLICT",
    409,
  );
  assert.equal(error.details?.existingId, first.id);
  assert.equal(applications.documents.size, 1);
});

test("rejects invalid payloads, malformed ids and missing userId", async () => {
  const { jobs, applications, job } = setup();
  await expectAppError(
    () => createApplication("", { jobId: job._id.toHexString() }, applications, jobs),
    "UNAUTHORIZED",
    401,
  );
  await expectAppError(
    () => createApplication("user-1", { jobId: "abc" }, applications, jobs),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () => createApplication("user-1", {}, applications, jobs),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () =>
      createApplication(
        "user-1",
        { jobId: job._id.toHexString(), userId: "attacker" },
        applications,
        jobs,
      ),
    "VALIDATION_ERROR",
    400,
  );
  assert.equal(applications.documents.size, 0);
});

test("lists applications with job-text filters resolved server-side", async () => {
  const { jobs, applications, job } = setup();
  applications.seed("user-1", job._id, { status: "applied" });
  const otherJob = jobs.seed("user-1", { company: "Anthropic" });
  applications.seed("user-1", otherJob._id);

  const matched = await listApplications(
    "user-1",
    { search: "linear" },
    applications,
    jobs,
  );
  assert.equal(matched.items.length, 1);
  assert.equal(matched.items[0]!.job?.company, "Linear");
  assert.equal(matched.items[0]!.statusLabel, "Applied");

  const statusFiltered = await listApplications(
    "user-1",
    { status: "saved" },
    applications,
    jobs,
  );
  assert.equal(statusFiltered.items.length, 1);
  assert.equal(statusFiltered.items[0]!.job?.company, "Anthropic");

  const none = await listApplications("user-1", { company: "Nobody" }, applications, jobs);
  assert.deepEqual(none, { items: [], nextCursor: null });
});

test("paginates applications with a stable cursor and no repeats", async () => {
  const { jobs, applications, job } = setup();
  for (let index = 0; index < 5; index += 1) {
    applications.seed("user-1", job._id, { status: "saved" });
  }

  const seen: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 3; page += 1) {
    const result: Awaited<ReturnType<typeof listApplications>> = await listApplications(
      "user-1",
      { limit: 2, sort: "created_desc", cursor },
      applications,
      jobs,
    );
    seen.push(...result.items.map((item) => item.id));
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  assert.equal(seen.length, 5);
  assert.equal(new Set(seen).size, 5);
});

test("rejects malformed list queries and cursors", async () => {
  const { jobs, applications } = setup();
  await expectAppError(
    () => listApplications("user-1", { sort: "deadline_asc" }, applications, jobs),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () => listApplications("user-1", { cursor: "zzz" }, applications, jobs),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () => listApplications("user-1", { createdFrom: "2026-13-01" }, applications, jobs),
    "VALIDATION_ERROR",
    400,
  );
});

test("retrieves application detail and history scoped to the owner", async () => {
  const { jobs, applications, job } = setup();
  const created = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );
  const detail = await getApplication("user-1", created.id, applications, jobs);
  assert.equal(detail.id, created.id);
  assert.equal(detail.job?.company, "Linear");

  const history = await getApplicationHistory("user-1", created.id, applications);
  assert.equal(history.applicationId, created.id);
  assert.equal(history.items.length, 1);
  assert.equal(history.items[0]!.to, "saved");

  await expectAppError(
    () => getApplication("user-2", created.id, applications, jobs),
    "NOT_FOUND",
    404,
  );
  await expectAppError(
    () => getApplicationHistory("user-2", created.id, applications),
    "NOT_FOUND",
    404,
  );
  await expectAppError(
    () => getApplication("user-1", "not-an-id", applications, jobs),
    "VALIDATION_ERROR",
    400,
  );
});

test("updates notes with optimistic concurrency", async () => {
  const { jobs, applications, job } = setup();
  const created = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );

  const updated = await updateApplication(
    "user-1",
    created.id,
    { notes: "Highlight Checkout latency work.", expectedUpdatedAt: created.updatedAt },
    applications,
    jobs,
  );
  assert.equal(updated.notes, "Highlight Checkout latency work.");

  await expectAppError(
    () =>
      updateApplication(
        "user-1",
        created.id,
        { notes: "Stale write", expectedUpdatedAt: created.updatedAt },
        applications,
        jobs,
      ),
    "CONFLICT",
    409,
  );
  await expectAppError(
    () =>
      updateApplication(
        "user-1",
        created.id,
        { expectedUpdatedAt: created.updatedAt },
        applications,
        jobs,
      ),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () =>
      updateApplication(
        "user-2",
        created.id,
        { notes: "tamper", expectedUpdatedAt: updated.updatedAt },
        applications,
        jobs,
      ),
    "NOT_FOUND",
    404,
  );
});

test("applies a valid status transition with an appended history entry", async () => {
  const { jobs, applications, job } = setup();
  const created = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );

  const preparing = await changeApplicationStatus(
    "user-1",
    created.id,
    { status: "preparing", note: "started tailoring" },
    applications,
    jobs,
  );
  assert.equal(preparing.status, "preparing");
  assert.equal(preparing.statusHistory.length, 2);
  const entry = preparing.statusHistory[1]!;
  assert.equal(entry.from, "saved");
  assert.equal(entry.to, "preparing");
  assert.equal(entry.note, "started tailoring");

  const review = await changeApplicationStatus(
    "user-1",
    created.id,
    { status: "ready_for_review" },
    applications,
    jobs,
  );
  const applied = await changeApplicationStatus(
    "user-1",
    created.id,
    { status: "applied" },
    applications,
    jobs,
  );
  assert.equal(review.status, "ready_for_review");
  // W5.1: first transition to applied records the submission instant.
  assert.ok(applied.submittedAt);
  assert.equal(applied.statusHistory.length, 4);
});

test("rejects invalid transitions, same-status writes and unknown values", async () => {
  const { jobs, applications, job } = setup();
  const created = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );

  const skipped = await expectAppError(
    () =>
      changeApplicationStatus("user-1", created.id, { status: "interview" }, applications, jobs),
    "VALIDATION_ERROR",
    400,
  );
  assert.match(skipped.message, /Allowed: Preparing, Withdrawn/);

  await expectAppError(
    () =>
      changeApplicationStatus("user-1", created.id, { status: "saved" }, applications, jobs),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () =>
      changeApplicationStatus(
        "user-1",
        created.id,
        { status: "unemployed" as never },
        applications,
        jobs,
      ),
    "VALIDATION_ERROR",
    400,
  );

  // Terminal statuses have no outgoing transitions (approved lifecycle).
  const rejected = applications.seed("user-1", job._id, {
    status: "rejected",
    activeJobKey: undefined,
    statusHistory: [{ from: null, to: "rejected", at: new Date() }],
  });
  await expectAppError(
    () =>
      changeApplicationStatus("user-1", rejected._id.toHexString(), { status: "offer" }, applications, jobs),
    "VALIDATION_ERROR",
    400,
  );
});

test("terminal transition unsets activeJobKey and permits re-application", async () => {
  const { jobs, applications, job } = setup();
  const created = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );

  // Walk the approved lifecycle to a terminal state.
  await changeApplicationStatus("user-1", created.id, { status: "preparing" }, applications, jobs);
  await changeApplicationStatus("user-1", created.id, { status: "ready_for_review" }, applications, jobs);
  await changeApplicationStatus("user-1", created.id, { status: "applied" }, applications, jobs);
  const withdrawn = await changeApplicationStatus(
    "user-1",
    created.id,
    { status: "withdrawn" },
    applications,
    jobs,
  );

  assert.equal(withdrawn.status, "withdrawn");
  const stored = [...applications.documents.values()][0]!;
  assert.equal(stored.activeJobKey, undefined);
  assert.equal(withdrawn.statusHistory.length, 5);

  // D-09: a new application for the same job is possible after terminal.
  const again = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );
  assert.equal(again.status, "saved");
  assert.equal(applications.documents.size, 2);
});

test("a concurrent status change yields 409 and keeps history consistent", async () => {
  const { jobs, applications, job } = setup();
  const created = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );

  // Simulate a concurrent writer landing between our read and our write:
  // the compare-and-swap misses and no phantom history entry is appended.
  applications.failNextChangeStatus = true;
  await expectAppError(
    () =>
      changeApplicationStatus("user-1", created.id, { status: "preparing" }, applications, jobs),
    "CONFLICT",
    409,
  );
  const after = [...applications.documents.values()][0]!;
  assert.equal(after.status, "saved");
  assert.equal(after.statusHistory.length, 1); // no phantom entry
});

test("status transitions follow the approved lifecycle table exactly", () => {
  assert.deepEqual([...APPLICATION_ALLOWED_TRANSITIONS.saved], ["preparing", "withdrawn"]);
  assert.deepEqual([...APPLICATION_ALLOWED_TRANSITIONS.ready_for_review], [
    "applied",
    "withdrawn",
  ]);
  assert.deepEqual([...APPLICATION_ALLOWED_TRANSITIONS.interview], ["offer", "rejected"]);
  assert.deepEqual([...APPLICATION_ALLOWED_TRANSITIONS.offer], ["withdrawn"]);
  assert.deepEqual([...APPLICATION_ALLOWED_TRANSITIONS.rejected], []);
  assert.deepEqual([...APPLICATION_ALLOWED_TRANSITIONS.withdrawn], []);
});

test("deletes an application only for its owner; snapshots need confirmation", async () => {
  const { jobs, applications, job } = setup();
  const created = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );
  const snapshotId = new ObjectId();
  const withSnapshot = applications.seed("user-1", job._id, {
    submittedDocumentVersions: [
      {
        documentId: snapshotId,
        format: "pdf",
        sha256: "a".repeat(64),
        submittedAt: new Date(),
      },
    ],
  });

  await expectAppError(
    () => deleteApplication("user-2", created.id, {}, applications),
    "NOT_FOUND",
    404,
  );
  await expectAppError(
    () => deleteApplication("user-1", withSnapshot._id.toHexString(), {}, applications),
    "CONFLICT",
    409,
  );

  const result = await deleteApplication(
    "user-1",
    withSnapshot._id.toHexString(),
    { confirmed: true },
    applications,
  );
  assert.deepEqual(result, { deleted: true });

  await deleteApplication("user-1", created.id, {}, applications);
  assert.equal(applications.documents.size, 0);
  await expectAppError(
    () => deleteApplication("user-1", created.id, {}, applications),
    "NOT_FOUND",
    404,
  );
});
