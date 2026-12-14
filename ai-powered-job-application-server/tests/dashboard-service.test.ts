import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { AppError } from "../src/errors";
import type { ApplicationStatus } from "../src/contracts/applications";
import type { FollowupViewDto } from "../src/contracts/followups";
import {
  getApplicationsAnalytics,
  getDashboardOverview,
  getJobSearchAnalytics,
  getRecentActivity,
  parseDashboardRange,
} from "../src/modules/dashboard/dashboard.service";
import { encryptSecret } from "../src/modules/integrations/token-crypto";
import { TEST_KEY, TEST_NOW, TEST_USER } from "./gmail-fakes";
import {
  dashboardDocument,
  makeDashboardHarness,
  type DashboardHarness,
} from "./dashboard-fakes";

const NOW = new Date("2026-12-18T06:00:00.000Z"); // Fri Dec 18, Dhaka noon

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

function deps(harness: DashboardHarness) {
  return harness.deps as never;
}

function seedApplication(
  harness: DashboardHarness,
  options: {
    userId?: string;
    status?: ApplicationStatus;
    submittedAt?: Date | null;
    createdAt?: Date;
    title?: string;
    company?: string;
    history?: Array<{ from: ApplicationStatus | null; to: ApplicationStatus; at: Date }>;
  } = {},
) {
  const userId = options.userId ?? TEST_USER;
  const job = harness.jobs.seed(userId, {
    title: options.title ?? "Product Designer",
    company: options.company ?? "Linear",
    createdAt: options.createdAt ?? new Date("2026-12-01T06:00:00.000Z"),
  });
  const status = options.status ?? "applied";
  const submittedAt =
    options.submittedAt === undefined
      ? new Date("2026-12-03T06:00:00.000Z")
      : options.submittedAt;
  const application = harness.applications.seed(userId, job._id, {
    status,
    submittedAt,
    createdAt: options.createdAt ?? new Date("2026-12-01T06:00:00.000Z"),
    statusHistory: options.history ?? [
      { from: null, to: "saved", at: options.createdAt ?? new Date("2026-12-01T06:00:00.000Z") },
      ...(submittedAt
        ? [{ from: "ready_for_review" as const, to: "applied" as const, at: submittedAt }]
        : []),
    ],
  });
  return { job, application };
}

test("metrics: totals, in-progress, awaiting, outcomes, and not-yet-submitted are exact", async () => {
  const harness = makeDashboardHarness({ now: NOW });
  seedApplication(harness, { status: "saved", submittedAt: null });
  seedApplication(harness, { status: "preparing", submittedAt: null });
  seedApplication(harness, { status: "ready_for_review", submittedAt: null });
  seedApplication(harness, { status: "applied" });
  seedApplication(harness, { status: "applied" });
  seedApplication(harness, { status: "assessment" });
  seedApplication(harness, { status: "interview" });
  seedApplication(harness, { status: "offer" });
  seedApplication(harness, { status: "rejected" });
  seedApplication(harness, { status: "withdrawn" });
  seedApplication(harness, { userId: "another-user", status: "applied" });
  harness.jobs.seed("another-user");

  const overview = await getDashboardOverview(TEST_USER, { range: "all" }, deps(harness));
  assert.equal(overview.metrics.totalJobs, 10);
  assert.equal(overview.metrics.totalApplications, 10);
  assert.equal(overview.metrics.inProgress, 4); // applied×2 + assessment + interview
  assert.equal(overview.metrics.awaitingResponse, 3); // applied×2 + assessment
  assert.equal(overview.metrics.interviews, 1);
  assert.equal(overview.metrics.offers, 1);
  assert.equal(overview.metrics.rejected, 1);
  assert.equal(overview.metrics.withdrawn, 1);
  assert.equal(overview.metrics.notYetSubmitted, 3);
  assert.equal(overview.statusBreakdown.length, 9);
  assert.equal(
    overview.statusBreakdown.reduce((sum, item) => sum + item.count, 0),
    10,
  );
  assert.equal(overview.breakdownBasis, "current_state");
});

test("empty dataset yields zeros and null rates (no division by zero)", async () => {
  const harness = makeDashboardHarness({ now: NOW });
  const overview = await getDashboardOverview(TEST_USER, { range: "30d" }, deps(harness));
  assert.equal(overview.metrics.totalApplications, 0);
  assert.equal(overview.metrics.totalJobs, 0);
  assert.equal(overview.rates.interviewRatePct, null);
  assert.equal(overview.rates.offerRatePct, null);
  assert.equal(overview.rates.submissions, 0);
  assert.ok(overview.statusBreakdown.every((item) => item.count === 0));

  const analytics = await getApplicationsAnalytics(TEST_USER, { range: "7d" }, deps(harness));
  assert.equal(analytics.series.length, 7);
  assert.ok(analytics.series.every((item) => item.submitted === 0));
});

test("period counts and conversion rates use submissions in the selected range", async () => {
  const harness = makeDashboardHarness({ now: NOW });
  // Submitted Dec 10 (inside 30d), with interview Dec 12 + offer Dec 15 transitions.
  seedApplication(harness, {
    submittedAt: new Date("2026-12-10T06:00:00.000Z"),
    createdAt: new Date("2026-12-09T06:00:00.000Z"),
    history: [
      { from: null, to: "saved", at: new Date("2026-12-09T06:00:00.000Z") },
      { from: "ready_for_review", to: "applied", at: new Date("2026-12-10T06:00:00.000Z") },
      { from: "applied", to: "interview", at: new Date("2026-12-12T06:00:00.000Z") },
      { from: "interview", to: "offer", at: new Date("2026-12-15T06:00:00.000Z") },
    ],
    status: "offer",
  });
  // Submitted Nov 1 (outside the 30d window that starts Nov 19 Dhaka).
  seedApplication(harness, {
    submittedAt: new Date("2026-11-01T06:00:00.000Z"),
    createdAt: new Date("2026-10-31T06:00:00.000Z"),
    history: [
      { from: null, to: "saved", at: new Date("2026-10-31T06:00:00.000Z") },
      { from: "ready_for_review", to: "applied", at: new Date("2026-11-01T06:00:00.000Z") },
      { from: "applied", to: "rejected", at: new Date("2026-12-17T06:00:00.000Z") },
    ],
    status: "rejected",
  });

  const overview = await getDashboardOverview(TEST_USER, { range: "30d" }, deps(harness));
  assert.equal(overview.period.applicationsSubmitted, 1);
  assert.equal(overview.period.interviews, 1);
  assert.equal(overview.period.offers, 1);
  assert.equal(overview.period.rejections, 1); // Dec 17 rejection is in-range even though its submission was not
  assert.equal(overview.rates.interviewRatePct, 100);
  assert.equal(overview.rates.offerRatePct, 100);
  assert.equal(overview.rates.submissions, 1);
});

test("range parsing: presets use Dhaka calendar dates; custom ranges validate", async () => {
  const now = new Date("2026-12-18T20:00:00.000Z"); // Dec 19 02:00 in Dhaka
  const week = parseDashboardRange({ range: "7d" }, now);
  assert.equal(week.toDate, "2026-12-19");
  assert.equal(week.fromDate, "2026-12-13");
  assert.equal(week.fromInstant, "2026-12-12T18:00:00.000Z");
  assert.equal(week.toInstantExclusive, "2026-12-19T18:00:00.000Z");

  const year = parseDashboardRange({ range: "year" }, now);
  assert.equal(year.fromDate, "2026-01-01");
  assert.equal(year.granularity, "week");

  const monthly = parseDashboardRange({ from: "2025-01-01", to: "2026-12-31" }, now);
  assert.equal(monthly.key, "custom");
  assert.equal(monthly.granularity, "month");

  await expectAppError(
    async () => parseDashboardRange({ from: "2026-12-20", to: "2026-12-10" }, now),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    async () => parseDashboardRange({ from: "2026-02-30", to: "2026-03-01" }, now),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    async () => parseDashboardRange({ range: "bogus" }, now),
    "VALIDATION_ERROR",
    400,
  );
});

test("series: daily buckets zero-fill and use Dhaka dates near UTC midnight", async () => {
  const harness = makeDashboardHarness({ now: NOW });
  // 2026-12-11T19:30Z is Dec 12 in Dhaka — must land in the Dec 12 bucket.
  seedApplication(harness, {
    submittedAt: new Date("2026-12-11T19:30:00.000Z"),
    createdAt: new Date("2026-12-11T19:30:00.000Z"),
  });
  const analytics = await getApplicationsAnalytics(TEST_USER, { range: "7d" }, deps(harness));
  assert.equal(analytics.granularity, "day");
  assert.equal(analytics.series.length, 7);
  const dec12 = analytics.series.find((item) => item.bucketStart === "2026-12-12");
  assert.ok(dec12);
  assert.equal(dec12.submitted, 1);
  assert.equal(
    analytics.series.reduce((sum, item) => sum + item.submitted, 0),
    1,
  );
});

test("series: weekly buckets aggregate daily submissions without double counting", async () => {
  const harness = makeDashboardHarness({ now: NOW });
  seedApplication(harness, { submittedAt: new Date("2026-11-20T06:00:00.000Z") });
  seedApplication(harness, { submittedAt: new Date("2026-11-24T06:00:00.000Z") });
  seedApplication(harness, { submittedAt: new Date("2026-12-17T06:00:00.000Z") });
  const analytics = await getApplicationsAnalytics(TEST_USER, { range: "30d" }, deps(harness));
  assert.equal(analytics.granularity, "week");
  assert.equal(analytics.series.length, 5); // ceil(30/7)
  assert.equal(
    analytics.series.reduce((sum, item) => sum + item.submitted, 0),
    analytics.totals.applicationsSubmitted,
  );
  assert.equal(analytics.totals.applicationsSubmitted, 3);
});

test("job-search analytics: jobs collected, applications created/submitted per bucket", async () => {
  const harness = makeDashboardHarness({ now: NOW });
  seedApplication(harness, {
    createdAt: new Date("2026-12-15T06:00:00.000Z"),
    submittedAt: new Date("2026-12-16T06:00:00.000Z"),
  });
  harness.jobs.seed(TEST_USER, { createdAt: new Date("2026-10-01T06:00:00.000Z") });
  const result = await getJobSearchAnalytics(TEST_USER, { range: "7d" }, deps(harness));
  assert.equal(result.totals.jobsCollected, 1); // only the in-range job (the app's job was created Dec 15)
  assert.equal(result.totals.applicationsCreated, 1);
  assert.equal(result.totals.applicationsSubmitted, 1);
  const dec16 = result.series.find((item) => item.bucketStart === "2026-12-16");
  assert.ok(dec16);
  assert.equal(dec16.applicationsSubmitted, 1);
});

function fakeFollowUpView(overrides: {
  id: string;
  applicationId: string;
  state: string;
  dueDate: string;
  approvalValid?: boolean;
  unknown?: boolean;
}): FollowupViewDto {
  return {
    reminder: {
      id: overrides.id,
      applicationId: overrides.applicationId,
      followupSequence: 1,
      dueDate: overrides.dueDate,
      state: overrides.state as never,
      suppressionReason: null,
      artifactId: null,
      sentAt: null,
      createdAt: TEST_NOW.toISOString(),
      updatedAt: TEST_NOW.toISOString(),
    },
    eligibility: {
      eligible: true,
      sequence: 1,
      anchorDate: null,
      dueDate: overrides.dueDate,
      state: overrides.state as never,
      suppressionReason: null,
      reasons: [],
      gmailVerified: true,
      gmailStale: false,
      lastRecruiterReplyAt: null,
      manualReviewRequired: false,
      manualInterventionRequired: Boolean(overrides.unknown),
    },
    application: {
      id: overrides.applicationId,
      status: "applied",
      jobId: new ObjectId().toHexString(),
      jobTitle: "Product Designer",
      company: "Linear",
      followupCount: 0,
      submittedAt: null,
    },
    recruiter: null,
    recipientEmail: "elena@stripe.com",
    draft: null,
    artifact: null,
    approvedVersion: overrides.approvalValid ? 1 : null,
    approvalValid: Boolean(overrides.approvalValid),
    sendAttempts: overrides.unknown
      ? [
          {
            id: "attempt-unknown",
            applicationId: overrides.applicationId,
            artifactId: new ObjectId().toHexString(),
            version: 1,
            sequence: 1,
            recipient: "elena@stripe.com",
            subject: "Hi",
            bodyHash: "x".repeat(64),
            state: "unknown",
            failureCode: "timeout",
            failureMessage: "uncertain",
            gmailMessageId: null,
            threadId: null,
            approvedAt: TEST_NOW.toISOString(),
            sentAt: null,
            reconciledAt: null,
            reconcileChecks: 0,
            createdAt: TEST_NOW.toISOString(),
            updatedAt: TEST_NOW.toISOString(),
            manualInterventionRequired: true,
          },
        ]
      : [],
    previousCommunications: [],
  } as unknown as FollowupViewDto;
}

test("follow-up overview counts due/overdue/drafts/approved/attention + gmail stale flag", async () => {
  const appId = new ObjectId().toHexString();
  const views = [
    fakeFollowUpView({ id: "r-overdue", applicationId: appId, state: "due", dueDate: "2026-12-10T18:00:00.000Z" }),
    fakeFollowUpView({ id: "r-draft", applicationId: appId, state: "draft_ready", dueDate: "2026-12-20T18:00:00.000Z" }),
    fakeFollowUpView({ id: "r-approved", applicationId: appId, state: "draft_ready", dueDate: "2026-12-21T18:00:00.000Z", approvalValid: true }),
    fakeFollowUpView({ id: "r-unknown", applicationId: appId, state: "draft_ready", dueDate: "2026-12-09T18:00:00.000Z", unknown: true }),
    fakeFollowUpView({ id: "r-suppressed", applicationId: appId, state: "suppressed", dueDate: "2026-12-09T18:00:00.000Z" }),
  ];
  const harness = makeDashboardHarness({
    now: NOW,
    lastSyncAt: new Date(NOW.getTime() - 3 * 3_600_000), // stale (>2h)
    followUpLister: async () => ({ items: views }),
  });

  const overview = await getDashboardOverview(TEST_USER, { range: "30d" }, deps(harness));
  assert.equal(overview.followUps.due, 1);
  assert.equal(overview.followUps.overdue, 2); // r-overdue + r-unknown (both past due, draft_ready/due)
  assert.equal(overview.followUps.draftsAwaitingReview, 2); // r-draft + r-unknown (draft_ready, not approvalValid)
  assert.equal(overview.followUps.approvedAwaitingSend, 1);
  assert.equal(overview.followUps.attentionNeeded, 1);
  assert.equal(overview.followUps.suppressed, 1);
  assert.equal(overview.gmail.stale, true);
  assert.equal(overview.gmail.connected, true);
  assert.ok(overview.followUps.items.length >= 2);
});

test("recent activity merges real events newest-first with cursor pagination and no fabrication", async () => {
  const harness = makeDashboardHarness({ now: NOW });
  const { job, application } = seedApplication(harness, {
    createdAt: new Date("2026-12-01T06:00:00.000Z"),
    submittedAt: new Date("2026-12-03T06:00:00.000Z"),
    history: [
      { from: null, to: "saved", at: new Date("2026-12-01T06:00:00.000Z") },
      { from: "ready_for_review", to: "applied", at: new Date("2026-12-03T06:00:00.000Z") },
      { from: "applied", to: "interview", at: new Date("2026-12-15T06:00:00.000Z") },
    ],
    status: "interview",
  });
  const recruiter = harness.recruiters.seed(TEST_USER, {
    email: "elena@stripe.com",
    createdAt: new Date("2026-12-02T06:00:00.000Z"),
    verificationHistory: [
      { status: "user_confirmed", at: new Date("2026-12-04T06:00:00.000Z") },
    ],
  });
  harness.documents.push(
    dashboardDocument({
      applicationId: application._id,
      createdAt: new Date("2026-12-05T06:00:00.000Z"),
      originalName: "resume.pdf",
    }),
  );
  // Another user's job must never appear.
  harness.jobs.seed("another-user", { createdAt: new Date("2026-12-17T06:00:00.000Z") });

  const page1 = await getRecentActivity(TEST_USER, { limit: 3 }, deps(harness));
  assert.equal(page1.items.length, 3);
  assert.equal(page1.items[0].type, "interview_scheduled");
  assert.equal(page1.items[0].at, "2026-12-15T06:00:00.000Z");
  assert.ok(page1.nextCursor);

  const collected = [...page1.items];
  let cursor: string | null = page1.nextCursor;
  for (let page = 0; page < 4 && cursor; page += 1) {
    const next = await getRecentActivity(
      TEST_USER,
      { limit: 3, cursor: cursor ?? undefined },
      deps(harness),
    );
    collected.push(...next.items);
    cursor = next.nextCursor;
  }
  const allIds = collected.map((item) => item.id);
  assert.equal(new Set(allIds).size, allIds.length);
  const types = new Set(collected.map((item) => item.type));
  assert.ok(types.has("job_added"));
  assert.ok(types.has("recruiter_added"));
  assert.ok(types.has("recruiter_verified"));
  assert.ok(types.has("document_uploaded"));
  assert.ok(types.has("application_created"));
  assert.ok(types.has("application_status_changed"));
  // Sorted newest-first across both pages.
  const stamps = collected.map((item) => Date.parse(item.at));
  const sorted = [...stamps].sort((a, b) => b - a);
  assert.deepEqual(stamps, sorted);
  void job;
  void recruiter;
});

test("recent activity includes artifact generation and follow-up approval/sent events", async () => {
  const harness = makeDashboardHarness({ now: NOW });
  const { application } = seedApplication(harness, {});
  harness.artifacts.push({
    _id: new ObjectId(),
    userId: TEST_USER,
    applicationId: application._id,
    type: "cover_letter",
    currentVersion: 0,
    working: {
      content: { paragraphs: ["hi"] },
      contentHash: "b".repeat(64),
      savedAt: new Date("2026-12-16T06:00:00.000Z"),
      basedOnVersion: null,
    },
    versions: [],
    createdAt: new Date("2026-12-16T06:00:00.000Z"),
    updatedAt: new Date("2026-12-16T06:00:00.000Z"),
  });
  harness.attempts.push({
    _id: new ObjectId(),
    userId: TEST_USER,
    sendKey: "k1",
    attemptNonce: "n1",
    applicationId: application._id,
    artifactVersionId: new ObjectId(),
    version: 1,
    contentHash: "c".repeat(64),
    sequence: 1,
    recipient: { email: "elena@stripe.com", emailNormalized: "elena@stripe.com" },
    subject: "Following up",
    bodyHash: "c".repeat(64),
    attachmentDocumentIds: [],
    state: "sent",
    failureCode: null,
    failureMessage: null,
    gmailMessageId: "g1",
    threadId: "t1",
    rfcMessageId: null,
    approvedAt: new Date("2026-12-17T06:00:00.000Z"),
    claimedAt: new Date("2026-12-17T07:00:00.000Z"),
    sentAt: new Date("2026-12-17T07:00:05.000Z"),
    reconciledAt: null,
    reconcileChecks: 0,
    createdAt: new Date("2026-12-17T06:00:00.000Z"),
    updatedAt: new Date("2026-12-17T07:00:05.000Z"),
  });
  // An unrelated encrypted-looking field must never leak into activity.
  Object.assign(harness.attempts[harness.attempts.length - 1], {
    accessTokenEncrypted: encryptSecret("should-not-appear", TEST_KEY),
  });

  const activity = await getRecentActivity(TEST_USER, { limit: 20 }, deps(harness));
  const types = activity.items.map((item) => item.type);
  assert.ok(types.includes("artifact_generated"), types.join(","));
  assert.ok(types.includes("followup_approved"), types.join(","));
  assert.ok(types.includes("email_sent"), types.join(","));
  assert.ok(!JSON.stringify(activity).includes("should-not-appear"));
});

test("invalid dashboard queries are rejected with VALIDATION_ERROR", async () => {
  const harness = makeDashboardHarness({ now: NOW });
  await expectAppError(
    () => getDashboardOverview(TEST_USER, { range: "bogus" }, deps(harness)),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () => getDashboardOverview(TEST_USER, { from: "2026-12-20", to: "2026-12-01" }, deps(harness)),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () => getRecentActivity(TEST_USER, { limit: 999 }, deps(harness)),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () => getRecentActivity(TEST_USER, { cursor: "not-a-cursor" }, deps(harness)),
    "VALIDATION_ERROR",
    400,
  );
  await expectAppError(
    () => getDashboardOverview("", {}, deps(harness)),
    "UNAUTHORIZED",
    401,
  );
});
