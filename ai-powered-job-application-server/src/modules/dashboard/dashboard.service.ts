import {
  APPLICATION_STATUSES,
  APPLICATION_STATUS_LABELS,
  type ApplicationStatus,
} from "../../contracts/applications";
import {
  dashboardRangeQuerySchema,
  recentActivityQuerySchema,
  type AnalyticsApplicationsDto,
  type AnalyticsJobSearchDto,
  type DashboardOverviewDto,
  type DashboardRangeDto,
  type FollowUpOverviewDto,
  type GmailHealthDto,
  type RecentActivityDto,
  type RecentActivityItemDto,
  type StatusBreakdownItemDto,
} from "../../contracts/dashboard";
import { GMAIL_PROVIDER } from "../../contracts/gmail";
import { getServerEnv } from "../../env/server";
import { AppError } from "../../errors";
import { zodValidationError } from "../../validation";
import type { ApplicationDocument } from "../applications/application.types";
import { createMongoEmailSyncStateRepository } from "../communications/email-sync.repository";
import type { EmailSyncStateRepository } from "../communications/email-sync.repository";
import { listFollowUps, type FollowUpServiceDeps } from "../followups/followup.service";
import { GMAIL_FRESHNESS_MS } from "../followups/eligibility";
import {
  bangladeshMidnightUtc,
  getBangladeshDateParts,
  type BangladeshDateParts,
} from "../followups/business-days";
import { createMongoIntegrationRepository } from "../integrations/integration.repository";
import type { IntegrationRepository } from "../integrations/integration.types";
import {
  createMongoDashboardRepository,
  type DashboardGranularity,
  type DashboardRepository,
  type DashboardSeriesRow,
} from "./dashboard.repository";

/**
 * Dashboard & basic analytics service (Step 25).
 *
 * Metric definitions are contractual (see `contracts/dashboard.ts`):
 * current-state counts never depend on the selected range; period counts
 * use Dhaka calendar ranges over `submittedAt` (with status-history
 * fallback) and status-history outcome events. Recent activity is a
 * derived read model over actual timestamped records and append-only
 * histories — no events are fabricated and no new event-sourcing system
 * is introduced.
 */
export type DashboardServiceDeps = {
  env?: ReturnType<typeof getServerEnv>;
  dashboard?: DashboardRepository;
  integrations?: IntegrationRepository;
  syncStates?: EmailSyncStateRepository;
  /** Injectable for tests; defaults to the Step 24 follow-up service. */
  followUpLister?: (userId: string) => Promise<{ items: Awaited<ReturnType<typeof listFollowUps>>["items"] }>;
  followUpDeps?: FollowUpServiceDeps;
  now?: () => Date;
};

type ResolvedDeps = {
  env: ReturnType<typeof getServerEnv>;
  dashboard: DashboardRepository;
  integrations: IntegrationRepository;
  syncStates: EmailSyncStateRepository;
  followUpLister: NonNullable<DashboardServiceDeps["followUpLister"]>;
  followUpDeps?: FollowUpServiceDeps;
  now: () => Date;
};

function resolveDeps(deps: DashboardServiceDeps): ResolvedDeps {
  return {
    env: deps.env ?? getServerEnv(),
    dashboard: deps.dashboard ?? createMongoDashboardRepository(),
    integrations: deps.integrations ?? createMongoIntegrationRepository(),
    syncStates: deps.syncStates ?? createMongoEmailSyncStateRepository(),
    followUpLister:
      deps.followUpLister ??
      ((userId: string) => listFollowUps(userId, {}, deps.followUpDeps ?? {})),
    followUpDeps: deps.followUpDeps,
    now: deps.now ?? (() => new Date()),
  };
}

function requireUser(userId: string): void {
  if (!userId) throw new AppError("UNAUTHORIZED", "Authentication required.", 401);
}

/* ------------------------------------------------------------------ *
 * Range parsing (Dhaka calendar dates; UTC storage/query instants)
 * ------------------------------------------------------------------ */

export type ParsedDashboardRange = DashboardRangeDto & {
  from: Date;
  toExclusive: Date;
  fromParts: BangladeshDateParts;
  toParts: BangladeshDateParts;
  granularity: DashboardGranularity;
};

function addDays(parts: BangladeshDateParts, days: number): BangladeshDateParts {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function partsToKey(parts: BangladeshDateParts): string {
  const mm = String(parts.month).padStart(2, "0");
  const dd = String(parts.day).padStart(2, "0");
  return `${parts.year}-${mm}-${dd}`;
}

function parseDateParts(value: string): BangladeshDateParts {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new AppError("VALIDATION_ERROR", "Invalid date range: use YYYY-MM-DD dates.", 400);
  }
  const parts = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  // Round-trip through Dhaka midnight to reject impossible dates (Feb 30…).
  const roundTrip = getBangladeshDateParts(bangladeshMidnightUtc(parts));
  if (
    roundTrip.year !== parts.year ||
    roundTrip.month !== parts.month ||
    roundTrip.day !== parts.day
  ) {
    throw new AppError("VALIDATION_ERROR", "Invalid calendar date in range.", 400);
  }
  return parts;
}

export function parseDashboardRange(
  rawQuery: unknown,
  now: Date,
): ParsedDashboardRange {
  const parsed = dashboardRangeQuerySchema.safeParse(rawQuery ?? {});
  if (!parsed.success) throw zodValidationError(parsed.error, "dashboard range");
  const { range, from, to } = parsed.data;

  const today = getBangladeshDateParts(now);
  let key: DashboardRangeDto["key"];
  let fromParts: BangladeshDateParts;
  let toParts: BangladeshDateParts;

  if (from && to) {
    key = "custom";
    fromParts = parseDateParts(from);
    toParts = parseDateParts(to);
    const fromMs = Date.UTC(fromParts.year, fromParts.month - 1, fromParts.day);
    const toMs = Date.UTC(toParts.year, toParts.month - 1, toParts.day);
    if (toMs < fromMs) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Invalid date range: from must be on or before to.",
        400,
      );
    }
    if (toMs - fromMs > 366 * 5 * 86_400_000) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Invalid date range: span must not exceed 5 years.",
        400,
      );
    }
  } else {
    key = range;
    toParts = today;
    switch (range) {
      case "7d":
        fromParts = addDays(today, -6);
        break;
      case "90d":
        fromParts = addDays(today, -89);
        break;
      case "year":
        fromParts = { year: today.year, month: 1, day: 1 };
        break;
      case "all":
        fromParts = { year: 1970, month: 1, day: 1 };
        break;
      case "30d":
      default:
        fromParts = addDays(today, -29);
        break;
    }
  }

  const fromInstant = bangladeshMidnightUtc(fromParts);
  const toExclusive = bangladeshMidnightUtc(addDays(toParts, 1));
  const spanDays = Math.round(
    (Date.UTC(toParts.year, toParts.month - 1, toParts.day) -
      Date.UTC(fromParts.year, fromParts.month - 1, fromParts.day)) /
      86_400_000,
  ) + 1;
  const granularity: DashboardGranularity =
    spanDays <= 14 ? "day" : spanDays <= 366 ? "week" : "month";

  return {
    key,
    fromDate: partsToKey(fromParts),
    toDate: partsToKey(toParts),
    fromInstant: fromInstant.toISOString(),
    toInstantExclusive: toExclusive.toISOString(),
    from: fromInstant,
    toExclusive,
    fromParts,
    toParts,
    granularity,
  };
}

function rangeDto(range: ParsedDashboardRange): DashboardRangeDto {
  return {
    key: range.key,
    fromDate: range.fromDate,
    toDate: range.toDate,
    fromInstant: range.fromInstant,
    toInstantExclusive: range.toInstantExclusive,
  };
}

/* ------------------------------------------------------------------ *
 * Series bucketing (zero-filled)
 * ------------------------------------------------------------------ */

const MONTH_LABELS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function dayLabel(parts: BangladeshDateParts): string {
  return `${MONTH_LABELS[parts.month - 1]} ${parts.day}`;
}

function monthLabel(bucket: string): string {
  const [year, month] = bucket.split("-").map(Number);
  return `${MONTH_LABELS[(month ?? 1) - 1]} ${year}`;
}

type CountMap = Map<string, number>;

function groupRows(rows: DashboardSeriesRow[]): Map<string, CountMap> {
  const byKind = new Map<string, CountMap>();
  for (const row of rows) {
    let map = byKind.get(row.kind);
    if (!map) {
      map = new Map();
      byKind.set(row.kind, map);
    }
    map.set(row.bucket, (map.get(row.bucket) ?? 0) + row.count);
  }
  return byKind;
}

type BucketSpec = { bucketStart: string; label: string; days: BangladeshDateParts[] };

function bucketSpecs(range: ParsedDashboardRange): BucketSpec[] {
  const specs: BucketSpec[] = [];
  if (range.granularity === "month") {
    let year = range.fromParts.year;
    let month = range.fromParts.month;
    const endIdx = range.toParts.year * 12 + range.toParts.month;
    while (year * 12 + month <= endIdx) {
      const bucket = `${year}-${String(month).padStart(2, "0")}`;
      specs.push({
        bucketStart: bucket,
        label: monthLabel(bucket),
        days: [],
      });
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
    }
    return specs;
  }

  const days: BangladeshDateParts[] = [];
  let cursor = range.fromParts;
  for (;;) {
    days.push(cursor);
    if (
      cursor.year === range.toParts.year &&
      cursor.month === range.toParts.month &&
      cursor.day === range.toParts.day
    ) {
      break;
    }
    cursor = addDays(cursor, 1);
  }

  if (range.granularity === "day") {
    for (const day of days) {
      specs.push({ bucketStart: partsToKey(day), label: dayLabel(day), days: [day] });
    }
    return specs;
  }

  // Weekly buckets of 7 Dhaka calendar days starting at the range start.
  for (let i = 0; i < days.length; i += 7) {
    const chunk = days.slice(i, i + 7);
    specs.push({
      bucketStart: partsToKey(chunk[0]),
      label: dayLabel(chunk[0]),
      days: chunk,
    });
  }
  return specs;
}

function countForBucket(
  map: CountMap | undefined,
  spec: BucketSpec,
  granularity: DashboardGranularity,
): number {
  if (!map) return 0;
  if (granularity === "month") return map.get(spec.bucketStart) ?? 0;
  return spec.days.reduce(
    (sum, day) => sum + (map.get(partsToKey(day)) ?? 0),
    0,
  );
}

/* ------------------------------------------------------------------ *
 * Shared metric helpers
 * ------------------------------------------------------------------ */

function statusBreakdown(
  counts: Map<string, number>,
): StatusBreakdownItemDto[] {
  return APPLICATION_STATUSES.map((status: ApplicationStatus) => ({
    status,
    label: APPLICATION_STATUS_LABELS[status],
    count: counts.get(status) ?? 0,
  }));
}

function metricsFromCounts(
  byStatus: Map<string, number>,
  totalJobs: number,
): DashboardOverviewDto["metrics"] {
  const get = (status: string) => byStatus.get(status) ?? 0;
  const totalApplications = [...byStatus.values()].reduce((a, b) => a + b, 0);
  return {
    totalJobs,
    totalApplications,
    inProgress: get("applied") + get("assessment") + get("interview"),
    awaitingResponse: get("applied") + get("assessment"),
    interviews: get("interview"),
    offers: get("offer"),
    rejected: get("rejected"),
    withdrawn: get("withdrawn"),
    notYetSubmitted: get("saved") + get("preparing") + get("ready_for_review"),
  };
}

function rates(submissions: number, interviews: number, offers: number) {
  const pct = (numerator: number) =>
    submissions > 0 ? Math.round((numerator * 1000) / submissions) / 10 : null;
  return {
    interviewRatePct: pct(interviews),
    offerRatePct: pct(offers),
    submissions,
    basis: "period_submissions" as const,
  };
}

async function gmailHealth(
  userId: string,
  resolved: ResolvedDeps,
): Promise<GmailHealthDto> {
  const env = resolved.env as unknown as {
    GMAIL_OAUTH_CLIENT_ID?: string;
    GMAIL_OAUTH_CLIENT_SECRET?: string;
    APP_ENCRYPTION_KEY?: string;
  };
  const configured = Boolean(
    env.GMAIL_OAUTH_CLIENT_ID &&
      env.GMAIL_OAUTH_CLIENT_SECRET &&
      env.APP_ENCRYPTION_KEY &&
      env.APP_ENCRYPTION_KEY.length >= 32,
  );
  const integration = await resolved.integrations.findByProvider(
    userId,
    GMAIL_PROVIDER,
  );
  const connected = Boolean(
    integration &&
      integration.status === "connected" &&
      integration.accessTokenEncrypted,
  );
  const state = integration
    ? await resolved.syncStates.getByIntegration(userId, integration._id)
    : null;
  const lastSyncAt = state?.lastSuccessAt ?? integration?.lastSuccessAt ?? null;
  const stale =
    !connected ||
    !lastSyncAt ||
    resolved.now().getTime() - lastSyncAt.getTime() > GMAIL_FRESHNESS_MS;
  return {
    configured,
    connected,
    stale,
    needsReconnect: integration?.status === "reauth_required",
    lastSyncAt: lastSyncAt?.toISOString() ?? null,
  };
}

/* ------------------------------------------------------------------ *
 * Overview
 * ------------------------------------------------------------------ */

export async function getDashboardOverview(
  userId: string,
  rawQuery: unknown = {},
  deps: DashboardServiceDeps = {},
): Promise<DashboardOverviewDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const now = resolved.now();
  const range = parseDashboardRange(rawQuery, now);

  const [jobCounts, byStatus, submitted, interviews, offers, rejections, followUps, gmail] =
    await Promise.all([
      resolved.dashboard.countJobs(userId, range.from, range.toExclusive),
      resolved.dashboard.countApplicationsByStatus(userId),
      resolved.dashboard.countSubmitted(userId, range.from, range.toExclusive),
      resolved.dashboard.countOutcomeEvents(userId, range.from, range.toExclusive, "interview"),
      resolved.dashboard.countOutcomeEvents(userId, range.from, range.toExclusive, "offer"),
      resolved.dashboard.countOutcomeEvents(userId, range.from, range.toExclusive, "rejected"),
      resolved.followUpLister(userId),
      gmailHealth(userId, resolved),
    ]);
  const items = followUps.items;
  const overdueItems = items.filter(
    (item) =>
      new Date(item.reminder.dueDate).getTime() < now.getTime() &&
      ["active", "due", "draft_ready"].includes(item.reminder.state),
  );
  const attentionItems = items.filter(
    (item) =>
      item.eligibility.manualInterventionRequired ||
      item.sendAttempts.some((attempt) => attempt.state === "unknown"),
  );
  const previewSource = [...overdueItems, ...attentionItems]
    .filter(
      (item, index, arr) =>
        arr.findIndex((other) => other.reminder.id === item.reminder.id) === index,
    )
    .sort((a, b) => a.reminder.dueDate.localeCompare(b.reminder.dueDate));

  const followUpSummary: FollowUpOverviewDto = {
    upcoming: items.filter((item) => item.reminder.state === "active").length,
    due: items.filter((item) => item.reminder.state === "due").length,
    overdue: overdueItems.length,
    draftsAwaitingReview: items.filter(
      (item) => item.reminder.state === "draft_ready" && !item.approvalValid,
    ).length,
    approvedAwaitingSend: items.filter((item) => item.approvalValid).length,
    attentionNeeded: attentionItems.length,
    suppressed: items.filter((item) => item.reminder.state === "suppressed").length,
    items: previewSource.slice(0, 5).map((item) => ({
      reminderId: item.reminder.id,
      applicationId: item.application.id,
      company: item.application.company,
      jobTitle: item.application.jobTitle,
      sequence: item.reminder.followupSequence,
      dueDate: item.reminder.dueDate,
      state: item.reminder.state,
      recipientEmail: item.recipientEmail,
    })),
  };

  return {
    generatedAt: now.toISOString(),
    range: rangeDto(range),
    metrics: metricsFromCounts(byStatus, jobCounts.total),
    period: {
      applicationsSubmitted: submitted,
      jobsCollected: jobCounts.inPeriod,
      interviews,
      offers,
      rejections,
    },
    rates: rates(submitted, interviews, offers),
    statusBreakdown: statusBreakdown(byStatus),
    breakdownBasis: "current_state",
    followUps: followUpSummary,
    gmail,
  };
}

/* ------------------------------------------------------------------ *
 * Analytics
 * ------------------------------------------------------------------ */

export async function getApplicationsAnalytics(
  userId: string,
  rawQuery: unknown = {},
  deps: DashboardServiceDeps = {},
): Promise<AnalyticsApplicationsDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const now = resolved.now();
  const range = parseDashboardRange(rawQuery, now);

  const [submitted, interviews, offers, rejections, seriesRows, byStatus] =
    await Promise.all([
      resolved.dashboard.countSubmitted(userId, range.from, range.toExclusive),
      resolved.dashboard.countOutcomeEvents(userId, range.from, range.toExclusive, "interview"),
      resolved.dashboard.countOutcomeEvents(userId, range.from, range.toExclusive, "offer"),
      resolved.dashboard.countOutcomeEvents(userId, range.from, range.toExclusive, "rejected"),
      resolved.dashboard.series(userId, range.from, range.toExclusive, range.granularity),
      resolved.dashboard.countApplicationsByStatus(userId),
    ]);

  const grouped = groupRows(seriesRows);
  const series = bucketSpecs(range).map((spec) => ({
    bucketStart: spec.bucketStart,
    label: spec.label,
    submitted: countForBucket(grouped.get("submitted"), spec, range.granularity),
    interviews: countForBucket(grouped.get("interview"), spec, range.granularity),
    offers: countForBucket(grouped.get("offer"), spec, range.granularity),
    rejections: countForBucket(grouped.get("rejected"), spec, range.granularity),
  }));

  return {
    range: rangeDto(range),
    granularity: range.granularity,
    series,
    totals: {
      applicationsSubmitted: submitted,
      jobsCollected: 0,
      interviews,
      offers,
      rejections,
    },
    rates: rates(submitted, interviews, offers),
    statusBreakdown: statusBreakdown(byStatus),
    breakdownBasis: "current_state",
  };
}

export async function getJobSearchAnalytics(
  userId: string,
  rawQuery: unknown = {},
  deps: DashboardServiceDeps = {},
): Promise<AnalyticsJobSearchDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const now = resolved.now();
  const range = parseDashboardRange(rawQuery, now);

  const [jobCounts, submitted, seriesRows] = await Promise.all([
    resolved.dashboard.countJobs(userId, range.from, range.toExclusive),
    resolved.dashboard.countSubmitted(userId, range.from, range.toExclusive),
    resolved.dashboard.series(userId, range.from, range.toExclusive, range.granularity),
  ]);

  const grouped = groupRows(seriesRows);
  const series = bucketSpecs(range).map((spec) => ({
    bucketStart: spec.bucketStart,
    label: spec.label,
    jobsCollected: countForBucket(grouped.get("jobsCreated"), spec, range.granularity),
    applicationsCreated: countForBucket(
      grouped.get("applicationsCreated"),
      spec,
      range.granularity,
    ),
    applicationsSubmitted: countForBucket(
      grouped.get("submitted"),
      spec,
      range.granularity,
    ),
  }));

  return {
    range: rangeDto(range),
    granularity: range.granularity,
    series,
    totals: {
      jobsCollected: jobCounts.inPeriod,
      applicationsCreated: series.reduce(
        (sum, item) => sum + item.applicationsCreated,
        0,
      ),
      applicationsSubmitted: submitted,
    },
  };
}

/* ------------------------------------------------------------------ *
 * Recent activity (derived read model over real timestamped records)
 * ------------------------------------------------------------------ */

function activityKey(item: RecentActivityItemDto): string {
  return item.id;
}

function encodeActivityCursor(item: RecentActivityItemDto): string {
  return Buffer.from(
    JSON.stringify({ at: item.at, key: activityKey(item) }),
    "utf8",
  ).toString("base64url");
}

function decodeActivityCursor(raw: string): { at: string; key: string } {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as { at?: unknown }).at === "string" &&
      typeof (parsed as { key?: unknown }).key === "string"
    ) {
      const value = parsed as { at: string; key: string };
      if (!Number.isNaN(Date.parse(value.at))) return value;
    }
  } catch {
    // fall through
  }
  throw new AppError("VALIDATION_ERROR", "Invalid pagination cursor.", 400);
}

const ARTIFACT_LABELS: Record<string, string> = {
  tailored_cv: "tailored CV",
  cover_letter: "cover letter",
  application_email: "application email",
  recruiter_intro: "recruiter introduction",
  linkedin_message: "LinkedIn message",
  followup_email: "follow-up email",
};

export async function getRecentActivity(
  userId: string,
  rawQuery: unknown = {},
  deps: DashboardServiceDeps = {},
): Promise<RecentActivityDto> {
  requireUser(userId);
  const resolved = resolveDeps(deps);
  const parsed = recentActivityQuerySchema.safeParse(rawQuery ?? {});
  if (!parsed.success) throw zodValidationError(parsed.error, "activity query");
  const { limit, cursor } = parsed.data;
  const fetchLimit = Math.min(250, Math.max(limit * 5, limit + 5));

  const [jobs, applications, recruiters, documents, artifacts, attempts] =
    await Promise.all([
      resolved.dashboard.listRecentJobs(userId, fetchLimit),
      resolved.dashboard.listRecentApplications(userId, fetchLimit),
      resolved.dashboard.listRecentRecruiters(userId, fetchLimit),
      resolved.dashboard.listRecentDocuments(userId, fetchLimit),
      resolved.dashboard.listRecentArtifacts(userId, fetchLimit),
      resolved.dashboard.listRecentSendAttempts(userId, fetchLimit),
    ]);

  const jobById = new Map(jobs.map((job) => [job._id.toHexString(), job]));
  const applicationById = new Map(
    applications.map((application) => [application._id.toHexString(), application]),
  );
  const appLabel = (application: ApplicationDocument): string => {
    const job = jobById.get(application.jobId.toHexString());
    return job ? `${job.company} · ${job.title}` : "Application";
  };
  const push = (
    items: RecentActivityItemDto[],
    item: Omit<RecentActivityItemDto, "id"> & { sourceId: string },
  ) => {
    items.push({
      ...item,
      id: `${item.type}:${item.sourceId}:${item.at}`,
    });
  };

  const events: RecentActivityItemDto[] = [];

  for (const job of jobs) {
    push(events, {
      sourceId: job._id.toHexString(),
      type: "job_added",
      title: `Saved job at ${job.company}`,
      description: job.title,
      at: job.createdAt.toISOString(),
      jobId: job._id.toHexString(),
      applicationId: null,
      recruiterId: null,
      documentId: null,
    });
  }

  for (const application of applications) {
    const appId = application._id.toHexString();
    const jobId = application.jobId.toHexString();
    push(events, {
      sourceId: appId,
      type: "application_created",
      title: `Started application: ${appLabel(application)}`,
      description: APPLICATION_STATUS_LABELS[application.status],
      at: application.createdAt.toISOString(),
      applicationId: appId,
      jobId,
      recruiterId: application.recruiterId?.toHexString() ?? null,
      documentId: null,
    });
    for (const entry of application.statusHistory) {
      if (!entry.from) continue; // creation entry duplicates application_created
      const isInterview = entry.to === "interview";
      push(events, {
        sourceId: `${appId}:${entry.to}:${entry.at.toISOString()}`,
        type: isInterview ? "interview_scheduled" : "application_status_changed",
        title: isInterview
          ? `Interview stage: ${appLabel(application)}`
          : `Moved ${appLabel(application)} to ${APPLICATION_STATUS_LABELS[entry.to]}`,
        description: entry.note ?? `${APPLICATION_STATUS_LABELS[entry.from]} → ${APPLICATION_STATUS_LABELS[entry.to]}`,
        at: entry.at.toISOString(),
        toStatus: entry.to,
        applicationId: appId,
        jobId,
        recruiterId: application.recruiterId?.toHexString() ?? null,
        documentId: null,
      });
    }
  }

  for (const recruiter of recruiters) {
    push(events, {
      sourceId: recruiter._id.toHexString(),
      type: "recruiter_added",
      title: `Added recruiter ${recruiter.fullName}`,
      description: recruiter.company,
      at: recruiter.createdAt.toISOString(),
      recruiterId: recruiter._id.toHexString(),
      applicationId: null,
      jobId: null,
      documentId: null,
    });
    for (const entry of recruiter.verificationHistory) {
      if (entry.status !== "user_confirmed") continue;
      push(events, {
        sourceId: `${recruiter._id.toHexString()}:${entry.at.toISOString()}`,
        type: "recruiter_verified",
        title: `Confirmed recruiter ${recruiter.fullName}`,
        description: entry.reason ?? recruiter.company,
        at: entry.at.toISOString(),
        recruiterId: recruiter._id.toHexString(),
        applicationId: null,
        jobId: null,
        documentId: null,
      });
    }
  }

  for (const doc of documents) {
    push(events, {
      sourceId: doc._id.toHexString(),
      type: "document_uploaded",
      title:
        doc.kind === "master_cv"
          ? "Master CV uploaded"
          : `Document uploaded: ${doc.originalName ?? "file"}`,
      description: doc.kind,
      at: doc.createdAt.toISOString(),
      documentId: doc._id.toHexString(),
      applicationId: doc.applicationId?.toHexString() ?? null,
      jobId: null,
      recruiterId: null,
    });
  }

  for (const artifact of artifacts) {
    const application = applicationById.get(artifact.applicationId.toHexString());
    const label = application ? appLabel(application) : "Application";
    const appId = artifact.applicationId.toHexString();
    if (artifact.type === "followup_email") {
      const draftVersion = [...artifact.versions]
        .reverse()
        .find((version) => version.kind === "draft");
      const at = draftVersion?.savedAt ?? artifact.working?.savedAt;
      if (at) {
        push(events, {
          sourceId: `${artifact._id.toHexString()}:draft`,
          type: "followup_drafted",
          title: `Follow-up drafted for ${label}`,
          description: artifact.type,
          at: at.toISOString(),
          applicationId: appId,
          jobId: application?.jobId.toHexString() ?? null,
          recruiterId: application?.recruiterId?.toHexString() ?? null,
          documentId: null,
        });
      }
      continue;
    }
    const at =
      artifact.working?.savedAt ??
      [...artifact.versions].reverse()[0]?.savedAt ??
      artifact.updatedAt;
    push(events, {
      sourceId: artifact._id.toHexString(),
      type: "artifact_generated",
      title: `Generated ${ARTIFACT_LABELS[artifact.type] ?? artifact.type} for ${label}`,
      description: artifact.type,
      at: at.toISOString(),
      applicationId: appId,
      jobId: application?.jobId.toHexString() ?? null,
      recruiterId: application?.recruiterId?.toHexString() ?? null,
      documentId: null,
    });
  }

  for (const attempt of attempts) {
    const application = applicationById.get(attempt.applicationId.toHexString());
    const label = application ? appLabel(application) : "Application";
    push(events, {
      sourceId: `${attempt._id.toHexString()}:approved`,
      type: "followup_approved",
      title: `Follow-up #${attempt.sequence} approved for ${label}`,
      description: attempt.recipient.email,
      at: attempt.approvedAt.toISOString(),
      applicationId: attempt.applicationId.toHexString(),
      jobId: application?.jobId.toHexString() ?? null,
      recruiterId: application?.recruiterId?.toHexString() ?? null,
      documentId: null,
    });
    if (attempt.state === "sent" && attempt.sentAt) {
      push(events, {
        sourceId: `${attempt._id.toHexString()}:sent`,
        type: "email_sent",
        title: `Follow-up #${attempt.sequence} sent to ${attempt.recipient.email}`,
        description: label,
        at: attempt.sentAt.toISOString(),
        applicationId: attempt.applicationId.toHexString(),
        jobId: application?.jobId.toHexString() ?? null,
        recruiterId: application?.recruiterId?.toHexString() ?? null,
        documentId: null,
      });
    }
  }

  events.sort((a, b) => {
    const byAt = Date.parse(b.at) - Date.parse(a.at);
    if (byAt !== 0) return byAt;
    return activityKey(b) < activityKey(a) ? -1 : activityKey(b) > activityKey(a) ? 1 : 0;
  });

  let filtered = events;
  if (cursor) {
    const decoded = decodeActivityCursor(cursor);
    filtered = events.filter((item) => {
      const atMs = Date.parse(item.at);
      const cursorMs = Date.parse(decoded.at);
      if (atMs !== cursorMs) return atMs < cursorMs;
      return activityKey(item) < decoded.key;
    });
  }

  const page = filtered.slice(0, limit + 1);
  const hasMore = page.length > limit;
  const items = hasMore ? page.slice(0, limit) : page;
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: hasMore && last ? encodeActivityCursor(last) : null,
  };
}
