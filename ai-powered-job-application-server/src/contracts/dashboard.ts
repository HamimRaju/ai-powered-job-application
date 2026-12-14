import { z } from "zod";
import type { ApplicationStatus } from "./applications";

/**
 * Dashboard & basic analytics contracts (Step 25).
 *
 * Metric definitions (all user-scoped; no deleted/archived records exist in
 * Release 1 — deletes are hard deletes):
 *
 * Current-state metrics (all time, independent of the selected range):
 * - `totalJobs` — every saved job row.
 * - `totalApplications` — every application row.
 * - `inProgress` — statuses `applied|assessment|interview`.
 * - `awaitingResponse` — statuses `applied|assessment`.
 * - `interviews` / `offers` / `rejected` / `withdrawn` — that exact status.
 * - `notYetSubmitted` — `saved|preparing|ready_for_review`.
 *
 * Period metrics (selected Dhaka-calendar range, `[from, toExclusive)`):
 * - `applicationsSubmitted` — `submittedAt` (fallback: first applied-family
 *   status-history instant) inside the range.
 * - `jobsCollected` — job `createdAt` inside the range.
 * - `interviews`/`offers`/`rejections` — status-history transitions into
 *   that status inside the range (historical events, not current status).
 *
 * Conversion rates are period-based:
 * `interviewRatePct = 100 × interviewEventsInPeriod / submissionsInPeriod`
 * (same shape for offers), or `null` when there were no submissions in the
 * period. Current-status breakdowns are never presented as historical
 * snapshots.
 */

export const DASHBOARD_RANGES = ["7d", "30d", "90d", "year", "all"] as const;
export type DashboardRangeKey = (typeof DASHBOARD_RANGES)[number];

export const dashboardRangeQuerySchema = z
  .object({
    range: z.enum(DASHBOARD_RANGES).default("30d"),
    /** Custom inclusive Dhaka calendar dates (YYYY-MM-DD). */
    from: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
      .optional(),
    to: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
      .optional(),
  })
  .strict()
  .refine((value) => !(value.from && !value.to) && !(!value.from && value.to), {
    message: "from and to must be provided together",
    path: ["from"],
  });

export type DashboardRangeQuery = z.infer<typeof dashboardRangeQuerySchema>;

export const recentActivityQuerySchema = z
  .object({
    cursor: z.string().max(500).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export type DashboardRangeDto = {
  /** Preset key, or `"custom"` when from/to were supplied. */
  key: DashboardRangeKey | "custom";
  /** Inclusive Dhaka calendar dates (YYYY-MM-DD). */
  fromDate: string;
  toDate: string;
  /** UTC instants: [fromInstant, toInstantExclusive). */
  fromInstant: string;
  toInstantExclusive: string;
};

export type StatusBreakdownItemDto = {
  status: ApplicationStatus;
  label: string;
  count: number;
};

export type DashboardMetricsDto = {
  totalJobs: number;
  totalApplications: number;
  inProgress: number;
  awaitingResponse: number;
  interviews: number;
  offers: number;
  rejected: number;
  withdrawn: number;
  notYetSubmitted: number;
};

export type DashboardPeriodDto = {
  applicationsSubmitted: number;
  jobsCollected: number;
  interviews: number;
  offers: number;
  rejections: number;
};

export type ConversionRatesDto = {
  /** Null when the period had no submissions (never divides by zero). */
  interviewRatePct: number | null;
  offerRatePct: number | null;
  /** Denominator actually used (submissions in the selected period). */
  submissions: number;
  basis: "period_submissions";
};

export type FollowUpPreviewDto = {
  reminderId: string;
  applicationId: string;
  company: string | null;
  jobTitle: string | null;
  sequence: 1 | 2;
  dueDate: string;
  state: string;
  recipientEmail: string | null;
};

export type FollowUpOverviewDto = {
  upcoming: number;
  due: number;
  overdue: number;
  draftsAwaitingReview: number;
  approvedAwaitingSend: number;
  attentionNeeded: number;
  suppressed: number;
  items: FollowUpPreviewDto[];
};

export type GmailHealthDto = {
  configured: boolean;
  connected: boolean;
  stale: boolean;
  needsReconnect: boolean;
  lastSyncAt: string | null;
};

export type DashboardOverviewDto = {
  generatedAt: string;
  range: DashboardRangeDto;
  metrics: DashboardMetricsDto;
  period: DashboardPeriodDto;
  rates: ConversionRatesDto;
  /** Current-state counts only — never a historical snapshot. */
  statusBreakdown: StatusBreakdownItemDto[];
  breakdownBasis: "current_state";
  followUps: FollowUpOverviewDto;
  gmail: GmailHealthDto;
};

export type AnalyticsBucketDto = {
  /** Bucket start as a Dhaka calendar date (YYYY-MM-DD) or month (YYYY-MM). */
  bucketStart: string;
  label: string;
};

export type ApplicationAnalyticsSeriesItemDto = AnalyticsBucketDto & {
  submitted: number;
  interviews: number;
  offers: number;
  rejections: number;
};

export type JobSearchAnalyticsSeriesItemDto = AnalyticsBucketDto & {
  jobsCollected: number;
  applicationsCreated: number;
  applicationsSubmitted: number;
};

export type AnalyticsApplicationsDto = {
  range: DashboardRangeDto;
  granularity: "day" | "week" | "month";
  series: ApplicationAnalyticsSeriesItemDto[];
  totals: DashboardPeriodDto & { applicationsSubmitted: number };
  rates: ConversionRatesDto;
  statusBreakdown: StatusBreakdownItemDto[];
  breakdownBasis: "current_state";
};

export type AnalyticsJobSearchDto = {
  range: DashboardRangeDto;
  granularity: "day" | "week" | "month";
  series: JobSearchAnalyticsSeriesItemDto[];
  totals: {
    jobsCollected: number;
    applicationsCreated: number;
    applicationsSubmitted: number;
  };
};

export const RECENT_ACTIVITY_TYPES = [
  "job_added",
  "application_created",
  "application_status_changed",
  "interview_scheduled",
  "recruiter_added",
  "recruiter_verified",
  "document_uploaded",
  "artifact_generated",
  "followup_drafted",
  "followup_approved",
  "email_sent",
] as const;
export type RecentActivityType = (typeof RECENT_ACTIVITY_TYPES)[number];

export type RecentActivityItemDto = {
  /** Stable opaque id: `${source}:${sourceId}:${atISO}`. */
  id: string;
  type: RecentActivityType;
  title: string;
  description: string;
  /** Actual stored event timestamp (UTC ISO). */
  at: string;
  toStatus?: string;
  applicationId: string | null;
  jobId: string | null;
  recruiterId: string | null;
  documentId: string | null;
};

export type RecentActivityDto = {
  items: RecentActivityItemDto[];
  nextCursor: string | null;
};
