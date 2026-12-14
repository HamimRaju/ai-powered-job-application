import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "../src/errors";
import { GMAIL_PROVIDER } from "../src/contracts/gmail";
import { GmailApiError } from "../src/modules/integrations/gmail-api";
import { syncGmail } from "../src/modules/integrations/gmail.service";
import { decryptSecret } from "../src/modules/integrations/token-crypto";
import {
  connectedIntegration,
  makeGmailHarness,
  messagePayload,
  sampleProfile,
  seedCommunication,
  TEST_KEY,
  TEST_NOW,
  TEST_USER,
  type GmailHarness,
} from "./gmail-fakes";
import { ObjectId } from "mongodb";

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

function seedRecruiterAndApplication(harness: GmailHarness) {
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

function addMessage(
  harness: GmailHarness,
  id: string,
  overrides: Parameters<typeof messagePayload>[0] = {},
) {
  harness.client.metadataById.set(
    id,
    messagePayload({ id, threadId: overrides.threadId ?? `thread-${id}`, ...overrides }),
  );
  return { id, threadId: overrides.threadId ?? `thread-${id}` };
}

test("initial sync: 15-day list, pagination, dedupe, matching, cursor saved", async () => {
  const harness = makeGmailHarness();
  const { application } = seedRecruiterAndApplication(harness);
  const m1 = addMessage(harness, "msg-1", {
    threadId: "thread-1",
    from: "elena@stripe.com",
  });
  const m2 = addMessage(harness, "msg-2", {
    threadId: "thread-2",
    from: "noreply@newsletter.example.com",
    subject: "Weekly digest",
  });
  const m3 = addMessage(harness, "msg-3", {
    threadId: "thread-3",
    from: "talent@linear.com",
    subject: "Staff Product Designer role at Linear",
  });
  // Two pages, with m1 repeated on page 2 (provider quirk) — dedupe by id.
  harness.client.messagePages = [[m1, m2], [m1, m3]];

  const result = await syncGmail(TEST_USER, { trigger: "manual" }, harness.deps);

  assert.equal(result.outcome, "succeeded");
  assert.equal(result.type, "initial");
  assert.equal(result.counters.messagesSeen, 3);
  assert.equal(result.counters.added, 3);
  assert.equal(result.counters.matched, 1);
  assert.equal(result.counters.needsReview, 1);
  assert.equal(result.counters.batches, 2);
  assert.equal(harness.client.lastListQuery, "newer_than:15d");

  const byId = new Map(
    harness.communications.documents.map((doc) => [doc.gmailMessageId, doc]),
  );
  assert.equal(byId.get("msg-1")?.matchState, "confirmed");
  assert.equal(byId.get("msg-1")?.applicationId?.equals(application._id), true);
  assert.equal(byId.get("msg-1")?.matchSource, "email");
  assert.equal(byId.get("msg-2")?.matchState, "unmatched");
  assert.equal(byId.get("msg-3")?.matchState, "needs_review");
  assert.equal(byId.get("msg-3")?.matchSuggestion?.applicationId?.equals(application._id), true);

  const state = await harness.syncStates.getByIntegration(
    TEST_USER,
    harness.integration._id,
  );
  assert.equal(state?.cursorState, "valid");
  assert.equal(state?.historyId, sampleProfile.historyId);
  assert.equal(state?.initialSyncCompleted, true);
  assert.equal(state?.lockOwner, null);

  const runs = harness.syncRuns.documents;
  assert.equal(runs.length, 1);
  assert.equal(runs[0].outcome, "succeeded");
  assert.equal(runs[0].type, "initial");
});

test("second sync uses History API, skips known messages, advances cursor", async () => {
  const harness = makeGmailHarness();
  seedRecruiterAndApplication(harness);
  const state = harness.syncStates.seed(
    harness.syncStates.blank(TEST_USER, harness.integration._id),
  );
  state.cursorState = "valid";
  state.historyId = "8000";
  state.initialSyncCompleted = true;
  seedCommunication(harness, { gmailMessageId: "msg-1", threadId: "thread-1" });

  addMessage(harness, "msg-4", {
    threadId: "thread-4",
    from: "elena@stripe.com",
    subject: "Re: Staff Product Designer application",
  });
  harness.client.historyPages = [
    {
      records: [
        {
          id: "h1",
          added: [
            { id: "msg-1", threadId: "thread-1" },
            { id: "msg-4", threadId: "thread-4" },
          ],
          deleted: [{ id: "msg-gone", threadId: "thread-gone" }],
        },
      ],
      nextPageToken: "1",
      historyId: "9001",
    },
    {
      records: [{ id: "h2", added: [], deleted: [] }],
      nextPageToken: null,
      historyId: "9002",
    },
  ];

  const result = await syncGmail(TEST_USER, { trigger: "manual" }, harness.deps);
  assert.equal(result.outcome, "succeeded");
  assert.equal(result.type, "incremental");
  assert.equal(result.counters.added, 1);
  assert.equal(result.counters.deduped, 1);
  assert.equal(result.historyId, "9002");
  assert.equal(harness.client.lastHistoryStart, "8000");
  // Known message was not re-fetched; only the new one was.
  assert.deepEqual(harness.client.calls.fetchMetadata, ["msg-4"]);
  assert.equal(harness.communications.documents.length, 2);
  // msg-4 confirmed via exact recruiter email in the same run.
  assert.equal(
    harness.communications.documents.find((d) => d.gmailMessageId === "msg-4")
      ?.matchState,
    "confirmed",
  );

  const updatedState = await harness.syncStates.getByIntegration(
    TEST_USER,
    harness.integration._id,
  );
  assert.equal(updatedState?.historyId, "9002");
});

test("history deletion marks the cached row deletedInGmail (row kept)", async () => {
  const harness = makeGmailHarness();
  const state = harness.syncStates.seed(
    harness.syncStates.blank(TEST_USER, harness.integration._id),
  );
  state.cursorState = "valid";
  state.historyId = "8000";
  state.initialSyncCompleted = true;
  const seeded = seedCommunication(harness, { gmailMessageId: "msg-del" });
  harness.client.historyPages = [
    {
      records: [
        { id: "h1", added: [], deleted: [{ id: "msg-del", threadId: seeded.threadId }] },
      ],
      nextPageToken: null,
      historyId: "9003",
    },
  ];

  const result = await syncGmail(TEST_USER, {}, harness.deps);
  assert.equal(result.outcome, "succeeded");
  assert.equal(seeded.deletedInGmail, true);
  assert.equal(harness.communications.documents.length, 1);
});

test("expired history cursor triggers a bounded resync in the same run", async () => {
  const harness = makeGmailHarness();
  seedRecruiterAndApplication(harness);
  const state = harness.syncStates.seed(
    harness.syncStates.blank(TEST_USER, harness.integration._id),
  );
  state.cursorState = "valid";
  state.historyId = "1000";
  state.initialSyncCompleted = true;
  seedCommunication(harness, { gmailMessageId: "msg-1", threadId: "thread-1" });
  harness.client.historyPages = []; // listHistory -> expired_history
  const m2 = addMessage(harness, "msg-2", { from: "elena@stripe.com" });
  harness.client.messagePages = [[{ id: "msg-1", threadId: "thread-1" }, m2]];

  const result = await syncGmail(TEST_USER, { trigger: "manual" }, harness.deps);
  assert.equal(result.outcome, "succeeded");
  assert.equal(result.type, "resync");
  assert.equal(result.counters.added, 1);
  assert.equal(result.counters.deduped, 1);
  assert.equal(harness.client.lastListQuery, "newer_than:15d");
  assert.equal(harness.syncRuns.documents[0].type, "resync");
  assert.equal(harness.syncRuns.documents[0].outcome, "succeeded");

  const updated = await harness.syncStates.getByIntegration(
    TEST_USER,
    harness.integration._id,
  );
  assert.equal(updated?.cursorState, "valid");
  assert.equal(updated?.historyId, sampleProfile.historyId);
  assert.equal(updated?.initialSyncCompleted, true);
});

test("a held lock skips the run (202 semantics) without touching Gmail", async () => {
  const harness = makeGmailHarness();
  const state = harness.syncStates.seed(
    harness.syncStates.blank(TEST_USER, harness.integration._id),
  );
  state.lockOwner = "other-run";
  state.lockExpiresAt = new Date(TEST_NOW.getTime() + 60_000);

  const result = await syncGmail(TEST_USER, { trigger: "manual" }, harness.deps);
  assert.equal(result.outcome, "skipped");
  assert.equal(harness.client.calls.listMessages, 0);
  assert.equal(harness.client.calls.profile, 0);
  assert.equal(harness.syncRuns.documents.length, 1);
  assert.equal(harness.syncRuns.documents[0].outcome, "skipped");
  // The other run's lock is untouched.
  assert.equal(state.lockOwner, "other-run");
});

test("a stale lock is taken over and released afterwards", async () => {
  const harness = makeGmailHarness();
  const state = harness.syncStates.seed(
    harness.syncStates.blank(TEST_USER, harness.integration._id),
  );
  state.lockOwner = " crashed-run".trim();
  state.lockExpiresAt = new Date(TEST_NOW.getTime() - 1_000);
  harness.client.messagePages = [[]];

  const result = await syncGmail(TEST_USER, {}, harness.deps);
  assert.equal(result.outcome, "succeeded");
  assert.equal(state.lockOwner, null);
  assert.equal(state.lockExpiresAt, null);
});

test("expired access token is refreshed proactively and stored encrypted", async () => {
  const expired = connectedIntegration({
    tokenExpiresAt: new Date(TEST_NOW.getTime() - 60_000),
  });
  const harness = makeGmailHarness({ integration: expired });
  harness.client.messagePages = [[]];

  const result = await syncGmail(TEST_USER, {}, harness.deps);
  assert.equal(result.outcome, "succeeded");
  assert.equal(harness.client.calls.refresh, 1);

  const stored = await harness.integrations.findByProvider(
    TEST_USER,
    GMAIL_PROVIDER,
  );
  assert.ok(stored?.accessTokenEncrypted);
  assert.equal(
    decryptSecret(stored.accessTokenEncrypted, TEST_KEY),
    "ya29.refreshed-access-token",
  );
});

test("a 401 from Gmail forces one refresh + retry, then succeeds", async () => {
  const harness = makeGmailHarness();
  harness.client.profileErrors = [
    new GmailApiError("unauthorized", "stale token", { status: 401 }),
  ];
  harness.client.messagePages = [[]];

  const result = await syncGmail(TEST_USER, {}, harness.deps);
  assert.equal(result.outcome, "succeeded");
  assert.equal(harness.client.calls.profile, 2);
  assert.equal(harness.client.calls.refresh, 1);
});

test("invalid_grant on refresh marks reauth_required and fails the run visibly", async () => {
  const expired = connectedIntegration({
    tokenExpiresAt: new Date(TEST_NOW.getTime() - 60_000),
  });
  const harness = makeGmailHarness({ integration: expired });
  harness.client.refreshError = new GmailApiError("invalid_grant", "revoked", {
    status: 400,
    providerCode: "invalid_grant",
  });

  await expectAppError(
    () => syncGmail(TEST_USER, {}, harness.deps),
    "INTEGRATION_REAUTH_REQUIRED",
    409,
  );

  const stored = await harness.integrations.findByProvider(
    TEST_USER,
    GMAIL_PROVIDER,
  );
  assert.equal(stored?.status, "reauth_required");
  assert.equal(stored?.accessTokenEncrypted, null);
  assert.equal(harness.syncRuns.documents[0].outcome, "failed");
  const state = await harness.syncStates.getByIntegration(
    TEST_USER,
    harness.integration._id,
  );
  assert.equal(state?.lockOwner, null);
});

test("transient history failure leaves the cursor unchanged", async () => {
  const harness = makeGmailHarness();
  const state = harness.syncStates.seed(
    harness.syncStates.blank(TEST_USER, harness.integration._id),
  );
  state.cursorState = "valid";
  state.historyId = "5000";
  state.initialSyncCompleted = true;
  harness.client.historyErrors = [
    new GmailApiError("provider_error", "boom", { status: 503 }),
  ];

  await expectAppError(
    () => syncGmail(TEST_USER, {}, harness.deps),
    "UPSTREAM_ERROR",
    502,
  );
  const updated = await harness.syncStates.getByIntegration(
    TEST_USER,
    harness.integration._id,
  );
  assert.equal(updated?.historyId, "5000");
  assert.equal(updated?.cursorState, "valid");
  assert.equal(updated?.lockOwner, null);
  assert.equal(harness.syncRuns.documents[0].outcome, "failed");
});

test("truncated initial sync is partial, keeps the baseline cursor, and stays initial", async () => {
  const harness = makeGmailHarness();
  const pages: Array<Array<{ id: string; threadId: string }>> = [];
  for (let page = 0; page < 11; page += 1) {
    const ref = addMessage(harness, `msg-page-${page}`);
    pages.push([ref]);
  }
  harness.client.messagePages = pages;

  const result = await syncGmail(TEST_USER, {}, harness.deps);
  assert.equal(result.outcome, "partial");
  assert.equal(result.initialSyncCompleted, false);
  assert.equal(result.counters.batches, 10);
  const state = await harness.syncStates.getByIntegration(
    TEST_USER,
    harness.integration._id,
  );
  assert.equal(state?.cursorState, "valid");
  assert.equal(state?.historyId, sampleProfile.historyId);
  assert.equal(state?.initialSyncCompleted, false);
  assert.equal(state?.lastOutcome, "partial");
});

test("sync refuses when Gmail is not connected", async () => {
  const harness = makeGmailHarness({ integration: null });
  await expectAppError(
    () => syncGmail(TEST_USER, {}, harness.deps),
    "CONFLICT",
    409,
  );
});

test("sync is owned-scoped: another user's run never sees this account", async () => {
  const harness = makeGmailHarness();
  harness.client.messagePages = [[]];
  // A different user has no Gmail integration row.
  await expectAppError(
    () => syncGmail("another-user", {}, harness.deps),
    "CONFLICT",
    409,
  );
  assert.equal(harness.client.calls.profile, 0);
});

test("outbound direction is derived from the SENT label, not stored labels", async () => {
  const harness = makeGmailHarness();
  seedRecruiterAndApplication(harness);
  const ref = addMessage(harness, "msg-out", {
    from: "owner@example.com",
    to: ["elena@stripe.com"],
    labelIds: ["SENT"],
  });
  harness.client.messagePages = [[ref]];
  await syncGmail(TEST_USER, {}, harness.deps);
  const stored = harness.communications.documents[0];
  assert.equal(stored.direction, "outbound");
  assert.equal(stored.matchState, "confirmed");
  assert.ok(stored.applicationId instanceof ObjectId);
});
