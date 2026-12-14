import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { AppError } from "../src/errors";
import {
  getCommunication,
  listCommunications,
  listUnmatchedCommunications,
  matchCommunication,
  rejectCommunicationMatch,
} from "../src/modules/communications/communication.service";
import {
  matchMessage,
  type MatchingContext,
} from "../src/modules/communications/matching";
import {
  makeGmailHarness,
  seedCommunication,
  TEST_NOW,
  TEST_USER,
  type GmailHarness,
} from "./gmail-fakes";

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

function setupWithRecruiterAndApplications(harness: GmailHarness) {
  const recruiter = harness.recruiters.seed(TEST_USER, {
    email: "elena@stripe.com",
  });
  const job = harness.jobs.seed(TEST_USER, {
    title: "Staff Product Designer",
    company: "Linear",
  });
  const application = harness.applications.seed(TEST_USER, job._id, {
    recruiterId: recruiter._id,
  });
  return { recruiter, job, application };
}

function contextFor(
  harness: GmailHarness,
  overrides: Partial<MatchingContext> = {},
): MatchingContext {
  return {
    accountEmail: "owner@example.com",
    findRecruiterByEmail: async (email) =>
      harness.recruiters.findByNormalizedEmail(TEST_USER, email),
    findApplicationsByRecruiter: async (recruiterId) => {
      const page = await harness.applications.list(TEST_USER, {
        query: {
          sort: "updated_desc",
          limit: 50,
        } as never,
        jobIds: null,
        recruiterId,
        cursor: null,
      });
      return page.items;
    },
    recentConfirmed: [],
    candidates: [],
    ...overrides,
  };
}

test("matching priority 1: exact recruiter email confirms recruiter + sole application", async () => {
  const harness = makeGmailHarness();
  const { recruiter, application } = setupWithRecruiterAndApplications(harness);
  const outcome = await matchMessage(
    {
      threadId: "t-new",
      from: "Elena@Stripe.com",
      to: ["owner@example.com"],
      cc: [],
      subject: "Anything",
    },
    contextFor(harness),
    TEST_NOW,
  );
  assert.equal(outcome.matchState, "confirmed");
  assert.equal(outcome.matchSource, "email");
  assert.equal(outcome.recruiterId?.equals(recruiter._id), true);
  assert.equal(outcome.applicationId?.equals(application._id), true);
});

test("matching priority 1: recruiter with multiple applications goes to review", async () => {
  const harness = makeGmailHarness();
  const { recruiter, job } = setupWithRecruiterAndApplications(harness);
  harness.applications.seed(TEST_USER, job._id, {
    recruiterId: recruiter._id,
    activeJobKey: undefined,
  });
  const outcome = await matchMessage(
    {
      threadId: "t-new",
      from: "elena@stripe.com",
      to: ["owner@example.com"],
      cc: [],
      subject: "Hello",
    },
    contextFor(harness),
    TEST_NOW,
  );
  assert.equal(outcome.matchState, "needs_review");
  assert.equal(outcome.applicationId, null);
  assert.equal(outcome.recruiterId?.equals(recruiter._id), true);
  assert.equal(outcome.matchSuggestion?.confidence, 1);
});

test("matching priority 2: known thread inherits the confirmed link", async () => {
  const harness = makeGmailHarness();
  const { recruiter, application } = setupWithRecruiterAndApplications(harness);
  const prior = seedCommunication(harness, {
    threadId: "thread-known",
    gmailMessageId: "msg-prior",
    recruiterId: recruiter._id,
    applicationId: application._id,
    matchState: "confirmed",
    matchSource: "email",
  });
  const outcome = await matchMessage(
    {
      threadId: "thread-known",
      from: "someone@else.example.com",
      to: ["owner@example.com"],
      cc: [],
      subject: "Re: hello",
    },
    contextFor(harness, { recentConfirmed: [prior] }),
    TEST_NOW,
  );
  assert.equal(outcome.matchState, "confirmed");
  assert.equal(outcome.matchSource, "thread");
  assert.equal(outcome.applicationId?.equals(application._id), true);
});

test("matching priority 3: confirmed correspondent relationship is reused", async () => {
  const harness = makeGmailHarness();
  const { recruiter, application } = setupWithRecruiterAndApplications(harness);
  const prior = seedCommunication(harness, {
    threadId: "thread-old",
    gmailMessageId: "msg-prior-2",
    from: "hiring@linear.com",
    recruiterId: recruiter._id,
    applicationId: application._id,
    matchState: "confirmed",
    matchSource: "manual",
  });
  const outcome = await matchMessage(
    {
      threadId: "thread-new",
      from: "hiring@linear.com",
      to: ["owner@example.com"],
      cc: [],
      subject: "Following up",
    },
    contextFor(harness, { recentConfirmed: [prior] }),
    TEST_NOW,
  );
  assert.equal(outcome.matchState, "confirmed");
  assert.equal(outcome.matchSource, "application");
});

test("matching priority 4: strong unique context suggests (never confirms)", async () => {
  const harness = makeGmailHarness();
  const { application, job } = setupWithRecruiterAndApplications(harness);
  const outcome = await matchMessage(
    {
      threadId: "thread-ctx",
      from: "talent@linear.com",
      to: ["owner@example.com"],
      cc: [],
      subject: "Staff Product Designer role at Linear",
    },
    contextFor(harness, {
      candidates: [{ application, job }],
    }),
    TEST_NOW,
  );
  assert.equal(outcome.matchState, "needs_review");
  assert.equal(outcome.matchSource, "context");
  assert.equal(outcome.applicationId, null);
  assert.equal(outcome.matchSuggestion?.applicationId?.equals(application._id), true);
  assert.ok((outcome.matchSuggestion?.confidence ?? 0) >= 0.5);
});

test("matching priority 4: tied context candidates stay in review without a suggestion", async () => {
  const harness = makeGmailHarness();
  const { application, job } = setupWithRecruiterAndApplications(harness);
  const job2 = harness.jobs.seed(TEST_USER, {
    title: "Staff Product Designer",
    company: "Linear",
  });
  const application2 = harness.applications.seed(TEST_USER, job2._id);
  const outcome = await matchMessage(
    {
      threadId: "thread-tie",
      from: "talent@linear.com",
      to: ["owner@example.com"],
      cc: [],
      subject: "Staff Product Designer role at Linear",
    },
    contextFor(harness, {
      candidates: [
        { application, job },
        { application: application2, job: job2 },
      ],
    }),
    TEST_NOW,
  );
  assert.equal(outcome.matchState, "needs_review");
  assert.equal(outcome.matchSuggestion, null);
});

test("matching: unrelated personal mail stays unmatched", async () => {
  const harness = makeGmailHarness();
  const outcome = await matchMessage(
    {
      threadId: "thread-personal",
      from: "mom@family.example.com",
      to: ["owner@example.com"],
      cc: [],
      subject: "Dinner on Sunday?",
    },
    contextFor(harness),
    TEST_NOW,
  );
  assert.equal(outcome.matchState, "unmatched");
  assert.equal(outcome.matchSuggestion, null);
});

test("listCommunications filters, searches, paginates, and scopes to the owner", async () => {
  const harness = makeGmailHarness();
  const { application } = setupWithRecruiterAndApplications(harness);
  seedCommunication(harness, {
    gmailMessageId: "m1",
    subject: "Interview invitation",
    internalDate: new Date("2026-12-11T10:00:00.000Z"),
    applicationId: application._id,
    matchState: "confirmed",
    matchSource: "email",
  });
  seedCommunication(harness, {
    gmailMessageId: "m2",
    subject: "Weekly digest",
    threadId: "thread-2",
    internalDate: new Date("2026-12-10T10:00:00.000Z"),
  });
  seedCommunication(harness, {
    gmailMessageId: "m3",
    subject: "Other user message",
    threadId: "thread-3",
    userId: "another-user",
    internalDate: new Date("2026-12-12T10:00:00.000Z"),
  } as never);

  const all = await listCommunications(TEST_USER, { limit: 50 }, harness.deps);
  assert.equal(all.items.length, 2);
  assert.equal(all.items[0].gmailMessageId, "m1");
  assert.equal(all.items[0].application?.jobTitle, "Staff Product Designer");

  const filtered = await listCommunications(
    TEST_USER,
    { applicationId: application._id.toHexString() },
    harness.deps,
  );
  assert.equal(filtered.items.length, 1);

  const searched = await listCommunications(
    TEST_USER,
    { search: "digest" },
    harness.deps,
  );
  assert.equal(searched.items.length, 1);
  assert.equal(searched.items[0].gmailMessageId, "m2");

  const page1 = await listCommunications(TEST_USER, { limit: 1 }, harness.deps);
  assert.equal(page1.items.length, 1);
  assert.ok(page1.nextCursor);
  const page2 = await listCommunications(
    TEST_USER,
    { limit: 1, cursor: page1.nextCursor ?? undefined },
    harness.deps,
  );
  assert.equal(page2.items.length, 1);
  assert.equal(page2.items[0].gmailMessageId, "m2");

  const unmatched = await listUnmatchedCommunications(
    TEST_USER,
    { limit: 50 },
    harness.deps,
  );
  assert.equal(unmatched.items.length, 1);
  assert.equal(unmatched.items[0].gmailMessageId, "m2");
});

test("getCommunication returns thread context and 404s identically cross-user", async () => {
  const harness = makeGmailHarness();
  const first = seedCommunication(harness, {
    gmailMessageId: "t1-m1",
    threadId: "shared-thread",
    internalDate: new Date("2026-12-10T09:00:00.000Z"),
  });
  seedCommunication(harness, {
    gmailMessageId: "t1-m2",
    threadId: "shared-thread",
    internalDate: new Date("2026-12-11T09:00:00.000Z"),
  });

  const detail = await getCommunication(
    TEST_USER,
    first._id.toHexString(),
    harness.deps,
  );
  assert.equal(detail.thread.length, 2);
  assert.equal(detail.thread[0].gmailMessageId, "t1-m1");

  await expectAppError(
    () => getCommunication("another-user", first._id.toHexString(), harness.deps),
    "NOT_FOUND",
    404,
  );
  await expectAppError(
    () => getCommunication(TEST_USER, new ObjectId().toHexString(), harness.deps),
    "NOT_FOUND",
    404,
  );
});

test("manual match confirms and fills recruiter from the application; reject clears", async () => {
  const harness = makeGmailHarness();
  const { recruiter, application } = setupWithRecruiterAndApplications(harness);
  const seeded = seedCommunication(harness, {
    matchState: "needs_review",
    matchSource: "context",
    matchSuggestion: {
      recruiterId: null,
      applicationId: application._id,
      confidence: 0.7,
      reason: "context",
      suggestedAt: TEST_NOW,
    },
  });

  const matched = await matchCommunication(
    TEST_USER,
    seeded._id.toHexString(),
    { applicationId: application._id.toHexString() },
    harness.deps,
  );
  assert.equal(matched.matchState, "confirmed");
  assert.equal(matched.matchSource, "manual");
  assert.equal(matched.recruiterId, recruiter._id.toHexString());
  assert.equal(matched.matchSuggestion, null);

  const rejected = await rejectCommunicationMatch(
    TEST_USER,
    seeded._id.toHexString(),
    {},
    harness.deps,
  );
  assert.equal(rejected.matchState, "unmatched");
  assert.equal(rejected.applicationId, null);
  assert.equal(rejected.recruiterId, null);
  assert.equal(rejected.matchSource, null);
});

test("manual match validates targets and ownership", async () => {
  const harness = makeGmailHarness();
  const seeded = seedCommunication(harness);
  await expectAppError(
    () =>
      matchCommunication(
        TEST_USER,
        seeded._id.toHexString(),
        { applicationId: new ObjectId().toHexString() },
        harness.deps,
      ),
    "NOT_FOUND",
    404,
  );
  await expectAppError(
    () =>
      matchCommunication(
        TEST_USER,
        seeded._id.toHexString(),
        {},
        harness.deps,
      ),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () =>
      matchCommunication(
        "another-user",
        seeded._id.toHexString(),
        { applicationId: new ObjectId().toHexString() },
        harness.deps,
      ),
    "NOT_FOUND",
    404,
  );
});
