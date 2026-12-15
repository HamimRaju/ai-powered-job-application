import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "../src/errors";
import {
  createRecruiter,
  deleteRecruiter,
  getRecruiter,
  listRecruiterApplications,
  listRecruiters,
  recordRecruiterConfirmedContact,
  updateRecruiter,
} from "../src/modules/recruiters/recruiter.service";
import {
  updateApplication,
  createApplication,
} from "../src/modules/applications/application.service";
import {
  FakeApplicationRepository,
  FakeJobRepository,
  FakeRecruiterRepository,
} from "./fakes";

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
  const recruiters = new FakeRecruiterRepository();
  const applications = new FakeApplicationRepository();
  const jobs = new FakeJobRepository();
  return { recruiters, applications, jobs };
}

const VALID_INPUT = {
  fullName: "Elena Rostova",
  designation: "Design Recruiting Lead",
  company: "Stripe",
  email: "Elena@Stripe.com ", // normalized server-side
  linkedinUrl: "https://linkedin.com/in/elena",
  contactSource: "Careers page",
  notes: "Met at conference",
};

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

test("creates a recruiter with normalized email, provenance and unverified status", async () => {
  const { recruiters } = setup();
  const created = await createRecruiter("user-1", VALID_INPUT, recruiters);

  assert.equal(created.fullName, "Elena Rostova");
  assert.equal(created.company, "Stripe");
  assert.equal(created.email, "Elena@Stripe.com"); // trimmed by the contract
  assert.equal(created.verificationStatus, "unverified");
  assert.equal(created.verificationStatusLabel, "Unverified");
  assert.equal(created.createdVia, "manual");
  assert.equal(created.applicationCount, 0);
  assert.deepEqual(created.verificationHistory, []);
  assert.equal(created.lastContactedAt, null);

  const stored = [...recruiters.documents.values()][0]!;
  assert.equal(stored.userId, "user-1");
  assert.equal(stored.emailNormalized, "elena@stripe.com");
  assert.equal(stored.sourceMessageId, null);
});

test("rejects invalid payloads and missing userId", async () => {
  const { recruiters } = setup();
  await expectAppError(
    () => createRecruiter("", VALID_INPUT, recruiters),
    "UNAUTHORIZED",
    401,
  );
  await expectAppError(
    () =>
      createRecruiter(
        "user-1",
        { ...VALID_INPUT, fullName: "" },
        recruiters,
      ),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () =>
      createRecruiter(
        "user-1",
        { ...VALID_INPUT, email: "not-an-email" },
        recruiters,
      ),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () =>
      createRecruiter(
        "user-1",
        { ...VALID_INPUT, linkedinUrl: "javascript:alert(1)" },
        recruiters,
      ),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () => createRecruiter("user-1", { ...VALID_INPUT, extra: true }, recruiters),
    "VALIDATION_ERROR",
    400,
  );
  assert.equal(recruiters.documents.size, 0);
});

test("blocks a hard duplicate email for the same user (W7.3)", async () => {
  const { recruiters } = setup();
  const first = await createRecruiter("user-1", VALID_INPUT, recruiters);
  const error = await expectAppError(
    () =>
      createRecruiter(
        "user-1",
        { ...VALID_INPUT, email: "  ELENA@stripe.COM " },
        recruiters,
      ),
    "CONFLICT",
    409,
  );
  assert.equal(error.details?.kind, "hard");
  assert.equal(error.details?.existingId, first.id);
  assert.equal(recruiters.documents.size, 1);

  // A different user may hold the same email — uniqueness is per user.
  const other = await createRecruiter(
    "user-2",
    { ...VALID_INPUT, email: "elena@stripe.com" },
    recruiters,
  );
  assert.equal(other.email, "elena@stripe.com");
});

test("warns on a soft duplicate (name+company) unless acknowledged", async () => {
  const { recruiters } = setup();
  const first = await createRecruiter("user-1", VALID_INPUT, recruiters);
  const error = await expectAppError(
    () =>
      createRecruiter(
        "user-1",
        { ...VALID_INPUT, email: "other@stripe.com", acknowledgeDuplicate: undefined },
        recruiters,
      ),
    "CONFLICT",
    409,
  );
  assert.equal(error.details?.kind, "soft");
  assert.equal(error.details?.existingId, first.id);
  assert.equal(recruiters.documents.size, 1);

  const acknowledged = await createRecruiter(
    "user-1",
    {
      ...VALID_INPUT,
      email: "other@stripe.com",
      acknowledgeDuplicate: true,
    },
    recruiters,
  );
  assert.equal(acknowledged.fullName, "Elena Rostova");
  assert.equal(recruiters.documents.size, 2);
});

// ---------------------------------------------------------------------------
// Retrieve / list
// ---------------------------------------------------------------------------

test("returns a detail with batched application counts and hides foreign recruiters", async () => {
  const { recruiters, applications, jobs } = setup();
  const recruiter = await createRecruiter("user-1", VALID_INPUT, recruiters);
  const job = jobs.seed("user-1");
  const application = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );
  await updateApplication(
    "user-1",
    application.id,
    { recruiterId: recruiter.id, expectedUpdatedAt: application.updatedAt },
    applications,
    jobs,
    recruiters,
  );

  const detail = await getRecruiter(
    "user-1",
    recruiter.id,
    recruiters,
    applications,
  );
  assert.equal(detail.applicationCount, 1);
  assert.equal(detail.notes, "Met at conference");
  assert.ok(detail.verificationHistory);

  // Foreign or missing ids produce the same 404 (§7.2).
  const missing = await expectAppError(
    () => getRecruiter("user-1", "000000000000000000000000", recruiters, applications),
    "NOT_FOUND",
    404,
  );
  const foreign = await expectAppError(
    () => getRecruiter("user-2", recruiter.id, recruiters, applications),
    "NOT_FOUND",
    404,
  );
  assert.equal(missing.message, foreign.message);

  await expectAppError(
    () => getRecruiter("user-1", "not-an-id", recruiters, applications),
    "VALIDATION_ERROR",
    400,
  );
});

test("lists with server-side search, filters, sort and cursor pagination", async () => {
  const { recruiters, applications } = setup();
  await createRecruiter(
    "user-1",
    { ...VALID_INPUT, company: "Stripe", email: "a@stripe.com" },
    recruiters,
  );
  await createRecruiter(
    "user-1",
    {
      fullName: "Marcus Webb",
      company: "Vercel",
      email: "marcus@vercel.com",
      contactSource: "Referral",
    },
    recruiters,
  );
  await createRecruiter(
    "user-2",
    {
      fullName: "Foreign Person",
      company: "Stripe",
      email: "foreign@stripe.com",
      contactSource: "Referral",
    },
    recruiters,
  );

  // Free-text search (name/designation/company/email), user-scoped.
  const searched = await listRecruiters("user-1", { search: "marcus" }, recruiters, applications);
  assert.equal(searched.items.length, 1);
  assert.equal(searched.items[0]!.fullName, "Marcus Webb");

  // Exact company filter (case-insensitive).
  const byCompany = await listRecruiters("user-1", { company: "stripe" }, recruiters, applications);
  assert.equal(byCompany.items.length, 1);

  // Verification filter.
  const byVerification = await listRecruiters(
    "user-1",
    { verificationStatus: "user_confirmed" },
    recruiters,
    applications,
  );
  assert.equal(byVerification.items.length, 0);

  // Name sort.
  const sorted = await listRecruiters("user-1", { sort: "name_asc" }, recruiters, applications);
  assert.deepEqual(
    sorted.items.map((item) => item.fullName),
    ["Elena Rostova", "Marcus Webb"],
  );

  // Cursor pagination: two pages of one, no overlap, no strays.
  const page1 = await listRecruiters(
    "user-1",
    { limit: 1, sort: "name_asc" },
    recruiters,
    applications,
  );
  assert.equal(page1.items.length, 1);
  assert.ok(page1.nextCursor);
  const page2 = await listRecruiters(
    "user-1",
    { limit: 1, sort: "name_asc", cursor: page1.nextCursor! },
    recruiters,
    applications,
  );
  assert.equal(page2.items.length, 1);
  assert.notEqual(page1.items[0]!.id, page2.items[0]!.id);
  assert.equal(page2.nextCursor, null);

  // Invalid cursor rejected.
  await expectAppError(
    () => listRecruiters("user-1", { cursor: "garbage" }, recruiters, applications),
    "VALIDATION_ERROR",
    400,
  );
});

// ---------------------------------------------------------------------------
// Update + verification rules (W7.2)
// ---------------------------------------------------------------------------

test("updates editable fields with optimistic concurrency", async () => {
  const { recruiters, applications } = setup();
  const recruiter = await createRecruiter("user-1", VALID_INPUT, recruiters);

  const updated = await updateRecruiter(
    "user-1",
    recruiter.id,
    {
      designation: "Senior Recruiter",
      notes: "Updated notes",
      expectedUpdatedAt: recruiter.updatedAt,
    },
    recruiters,
    applications,
  );
  assert.equal(updated.designation, "Senior Recruiter");
  assert.equal(updated.notes, "Updated notes");
  assert.notEqual(updated.updatedAt, recruiter.updatedAt);

  // Stale token → 409 carrying the fresh updatedAt (W1.6).
  const conflict = await expectAppError(
    () =>
      updateRecruiter(
        "user-1",
        recruiter.id,
        { notes: "stale write", expectedUpdatedAt: recruiter.updatedAt },
        recruiters,
        applications,
      ),
    "CONFLICT",
    409,
  );
  assert.ok(conflict.details?.updatedAt);

  await expectAppError(
    () =>
      updateRecruiter(
        "user-1",
        recruiter.id,
        { expectedUpdatedAt: recruiter.updatedAt },
        recruiters,
        applications,
      ),
    "VALIDATION_ERROR",
    400,
  );
});

test("enforces W7.2 verification transitions and append-only history", async () => {
  const { recruiters, applications } = setup();
  const recruiter = await createRecruiter("user-1", VALID_INPUT, recruiters);

  // Only unverified → user_confirmed is allowed in this release.
  const confirmed = await updateRecruiter(
    "user-1",
    recruiter.id,
    {
      verificationStatus: "user_confirmed",
      verificationReason: "checked by hand",
      expectedUpdatedAt: recruiter.updatedAt,
    },
    recruiters,
    applications,
  );
  assert.equal(confirmed.verificationStatus, "user_confirmed");
  assert.equal(confirmed.verificationHistory.length, 1);
  assert.equal(confirmed.verificationHistory[0]!.status, "user_confirmed");
  assert.equal(confirmed.verificationHistory[0]!.reason, "checked by hand");

  // verified_work_email is evidence-only (D-42): never settable via PATCH.
  await expectAppError(
    () =>
      updateRecruiter(
        "user-1",
        recruiter.id,
        {
          verificationStatus: "verified_work_email",
          expectedUpdatedAt: confirmed.updatedAt,
        },
        recruiters,
        applications,
      ),
    "VALIDATION_ERROR",
    400,
  );

  // The former "stale" status was removed from the contract (D-42): unknown value → 400.
  await expectAppError(
    () =>
      updateRecruiter(
        "user-1",
        recruiter.id,
        { verificationStatus: "stale", expectedUpdatedAt: confirmed.updatedAt },
        recruiters,
        applications,
      ),
    "VALIDATION_ERROR",
    400,
  );

  // No backwards transition (user_confirmed → unverified).
  await expectAppError(
    () =>
      updateRecruiter(
        "user-1",
        recruiter.id,
        {
          verificationStatus: "unverified",
          expectedUpdatedAt: confirmed.updatedAt,
        },
        recruiters,
        applications,
      ),
    "VALIDATION_ERROR",
    400,
  );

  // Re-confirming the current status is a no-op: no write, no history row.
  const noop = await updateRecruiter(
    "user-1",
    recruiter.id,
    {
      verificationStatus: "user_confirmed",
      expectedUpdatedAt: confirmed.updatedAt,
    },
    recruiters,
    applications,
  );
  assert.equal(noop.verificationHistory.length, 1);

  const stored = recruiters.documents.get(recruiter.id)!;
  assert.equal(stored.verificationHistory.length, 1);
});

test("D-42: confirmed contact to the exact email verifies + stamps lastContactedAt (monotonic, no dup history)", async () => {
  const { recruiters } = setup();
  const recruiter = await createRecruiter("user-1", VALID_INPUT, recruiters);
  assert.equal(recruiter.lastContactedAt, null);
  assert.equal(recruiter.verificationStatus, "unverified");

  // VALID_INPUT email is "Elena@Stripe.com " → normalized elena@stripe.com.
  const at = new Date("2026-12-10T06:00:00.000Z");
  const recorded = await recordRecruiterConfirmedContact(
    "user-1",
    recruiter.id,
    at,
    "elena@stripe.com",
    recruiters,
  );
  assert.equal(recorded!.verificationStatus, "verified_work_email");
  assert.equal(recorded!.lastContactedAt, at.toISOString());
  assert.equal(recorded!.verificationHistory.length, 1);
  assert.equal(recorded!.verificationHistory[0]!.status, "verified_work_email");

  // Second confirmed contact: timestamp advances, no duplicate history row.
  const later = new Date("2026-12-17T06:00:00.000Z");
  const again = await recordRecruiterConfirmedContact(
    "user-1",
    recruiter.id,
    later,
    "ELENA@stripe.com",
    recruiters,
  );
  assert.equal(again!.lastContactedAt, later.toISOString());
  assert.equal(again!.verificationHistory.length, 1);

  // An older event never moves lastContactedAt backwards.
  const older = await recordRecruiterConfirmedContact(
    "user-1",
    recruiter.id,
    at,
    "elena@stripe.com",
    recruiters,
  );
  assert.equal(older!.lastContactedAt, later.toISOString());
});

test("D-42: confirmed contact to a DIFFERENT address changes nothing; cross-user is a no-op null", async () => {
  const { recruiters } = setup();
  const recruiter = await createRecruiter("user-1", VALID_INPUT, recruiters);
  const at = new Date("2026-12-10T06:00:00.000Z");

  const mismatched = await recordRecruiterConfirmedContact(
    "user-1",
    recruiter.id,
    at,
    "someone-else@stripe.com",
    recruiters,
  );
  assert.equal(mismatched!.verificationStatus, "unverified");
  assert.equal(mismatched!.lastContactedAt, null);

  const foreign = await recordRecruiterConfirmedContact(
    "user-2",
    recruiter.id,
    at,
    "elena@stripe.com",
    recruiters,
  );
  assert.equal(foreign, null);
  const stored = recruiters.documents.get(recruiter.id)!;
  assert.equal(stored.verificationStatus, "unverified");
  assert.equal(stored.lastContactedAt, null);
});

test("rejects a cross-user or unknown recruiter on update with the same 404", async () => {
  const { recruiters, applications } = setup();
  const recruiter = await createRecruiter("user-1", VALID_INPUT, recruiters);

  const missing = await expectAppError(
    () =>
      updateRecruiter(
        "user-1",
        "000000000000000000000000",
        { notes: "x", expectedUpdatedAt: recruiter.updatedAt },
        recruiters,
        applications,
      ),
    "NOT_FOUND",
    404,
  );
  const foreign = await expectAppError(
    () =>
      updateRecruiter(
        "user-2",
        recruiter.id,
        { notes: "x", expectedUpdatedAt: recruiter.updatedAt },
        recruiters,
        applications,
      ),
    "NOT_FOUND",
    404,
  );
  assert.equal(missing.message, foreign.message);
});

// ---------------------------------------------------------------------------
// Association (recruiter ↔ application)
// ---------------------------------------------------------------------------

test("links, changes and unlinks a recruiter on an application (owner-checked)", async () => {
  const { recruiters, applications, jobs } = setup();
  const first = await createRecruiter(
    "user-1",
    { ...VALID_INPUT, email: "one@stripe.com" },
    recruiters,
  );
  const second = await createRecruiter(
    "user-1",
    { ...VALID_INPUT, fullName: "Other Person", email: "two@stripe.com" },
    recruiters,
  );
  const job = jobs.seed("user-1");
  const application = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );

  // Link.
  const linked = await updateApplication(
    "user-1",
    application.id,
    { recruiterId: first.id, expectedUpdatedAt: application.updatedAt },
    applications,
    jobs,
    recruiters,
  );
  assert.equal(linked.recruiterId, first.id);
  assert.equal(linked.recruiter?.fullName, "Elena Rostova");
  assert.equal(linked.recruiter?.verificationStatusLabel, "Unverified");

  // Change.
  const changed = await updateApplication(
    "user-1",
    application.id,
    { recruiterId: second.id, expectedUpdatedAt: linked.updatedAt },
    applications,
    jobs,
    recruiters,
  );
  assert.equal(changed.recruiterId, second.id);
  assert.equal(changed.recruiter?.fullName, "Other Person");

  // Unlink (null).
  const unlinked = await updateApplication(
    "user-1",
    application.id,
    { recruiterId: null, expectedUpdatedAt: changed.updatedAt },
    applications,
    jobs,
    recruiters,
  );
  assert.equal(unlinked.recruiterId, null);
  assert.equal(unlinked.recruiter, null);
});

test("refuses to link a foreign or unknown recruiter", async () => {
  const { recruiters, applications, jobs } = setup();
  const own = await createRecruiter("user-1", VALID_INPUT, recruiters);
  const foreignRecruiter = await createRecruiter(
    "user-2",
    { ...VALID_INPUT, email: "foreign@other.com" },
    recruiters,
  );
  const job = jobs.seed("user-1");
  const application = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );

  await expectAppError(
    () =>
      updateApplication(
        "user-1",
        application.id,
        {
          recruiterId: foreignRecruiter.id,
          expectedUpdatedAt: application.updatedAt,
        },
        applications,
        jobs,
        recruiters,
      ),
    "NOT_FOUND",
    404,
  );
  await expectAppError(
    () =>
      updateApplication(
        "user-1",
        application.id,
        {
          recruiterId: "000000000000000000000000",
          expectedUpdatedAt: application.updatedAt,
        },
        applications,
        jobs,
        recruiters,
      ),
    "NOT_FOUND",
    404,
  );

  const stored = applications.documents.get(application.id)!;
  assert.equal(stored.recruiterId, null);
  assert.equal(own.applicationCount, 0);
});

test("lists only the recruiter's applications, verifying recruiter ownership first", async () => {
  const { recruiters, applications, jobs } = setup();
  const recruiter = await createRecruiter("user-1", VALID_INPUT, recruiters);
  const otherRecruiter = await createRecruiter(
    "user-1",
    { ...VALID_INPUT, fullName: "Other", email: "other@x.com" },
    recruiters,
  );
  const job = jobs.seed("user-1");
  const mine = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );
  await updateApplication(
    "user-1",
    mine.id,
    { recruiterId: recruiter.id, expectedUpdatedAt: mine.updatedAt },
    applications,
    jobs,
    recruiters,
  );
  // A second job carries the unlinked application (D-09: one active
  // application per job).
  const otherJob = jobs.seed("user-1");
  const unlinkedApp = await createApplication(
    "user-1",
    { jobId: otherJob._id.toHexString() },
    applications,
    jobs,
  );
  assert.equal(unlinkedApp.recruiterId, null);

  const page = await listRecruiterApplications(
    "user-1",
    recruiter.id,
    { limit: 20 },
    recruiters,
    applications,
    jobs,
  );
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0]!.id, mine.id);

  const empty = await listRecruiterApplications(
    "user-1",
    otherRecruiter.id,
    {},
    recruiters,
    applications,
    jobs,
  );
  assert.equal(empty.items.length, 0);

  // Missing/foreign recruiter → identical 404 before any application query.
  const missing = await expectAppError(
    () =>
      listRecruiterApplications(
        "user-1",
        "000000000000000000000000",
        {},
        recruiters,
        applications,
        jobs,
      ),
    "NOT_FOUND",
    404,
  );
  const foreign = await expectAppError(
    () =>
      listRecruiterApplications(
        "user-2",
        recruiter.id,
        {},
        recruiters,
        applications,
        jobs,
      ),
    "NOT_FOUND",
    404,
  );
  assert.equal(missing.message, foreign.message);
});

// ---------------------------------------------------------------------------
// Deletion (§4.11: unlink first, never cascade)
// ---------------------------------------------------------------------------

test("blocks deletion while applications reference the recruiter, then allows it", async () => {
  const { recruiters, applications, jobs } = setup();
  const recruiter = await createRecruiter("user-1", VALID_INPUT, recruiters);
  const job = jobs.seed("user-1");
  const application = await createApplication(
    "user-1",
    { jobId: job._id.toHexString() },
    applications,
    jobs,
  );
  await updateApplication(
    "user-1",
    application.id,
    { recruiterId: recruiter.id, expectedUpdatedAt: application.updatedAt },
    applications,
    jobs,
    recruiters,
  );

  const blocked = await expectAppError(
    () => deleteRecruiter("user-1", recruiter.id, recruiters, applications),
    "CONFLICT",
    409,
  );
  assert.equal(blocked.details?.applicationCount, 1);
  assert.equal(blocked.details?.requiresUnlink, true);
  assert.ok(recruiters.documents.has(recruiter.id));

  // Unlink (the approved path), then delete succeeds.
  const stored = applications.documents.get(application.id)!;
  await updateApplication(
    "user-1",
    application.id,
    { recruiterId: null, expectedUpdatedAt: stored.updatedAt.toISOString() },
    applications,
    jobs,
    recruiters,
  );
  const result = await deleteRecruiter("user-1", recruiter.id, recruiters, applications);
  assert.equal(result.deleted, true);
  assert.equal(recruiters.documents.has(recruiter.id), false);

  // The application survives — deletion never cascades (§4.11).
  assert.ok(applications.documents.has(application.id));
});

test("deletion of a missing or foreign recruiter returns the same 404", async () => {
  const { recruiters, applications } = setup();
  const recruiter = await createRecruiter("user-1", VALID_INPUT, recruiters);

  const missing = await expectAppError(
    () => deleteRecruiter("user-1", "000000000000000000000000", recruiters, applications),
    "NOT_FOUND",
    404,
  );
  const foreign = await expectAppError(
    () => deleteRecruiter("user-2", recruiter.id, recruiters, applications),
    "NOT_FOUND",
    404,
  );
  assert.equal(missing.message, foreign.message);
  assert.ok(recruiters.documents.has(recruiter.id));
});
