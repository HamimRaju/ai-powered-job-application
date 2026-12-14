'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AiConsentDto,
  AnalyticsApplicationsDto,
  ApplicationStatus,
  ApplicationSummaryDto,
  DashboardOverviewDto,
  DashboardRangeKey,
  GitHubConnectionDto,
  RecentActivityItemDto,
} from '@careerpilot/server/contracts';
import { APPLICATION_STATUS_LABELS } from '@careerpilot/server/contracts';
import { apiFetch, ApiRequestError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import {
  fetchApplicationsAnalytics,
  fetchDashboardOverview,
  fetchJobSearchAnalytics,
  fetchRecentActivity,
  type DashboardRangeSelection,
} from '@/lib/dashboard';
import { fetchGitHubConnection } from '@/lib/integrations';
import OverviewMobile, { type DashboardHealthItem } from './overview-mobile';

const RANGE_OPTIONS: { key: DashboardRangeKey; label: string }[] = [
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: '90d', label: '90 days' },
  { key: 'year', label: 'This year' },
  { key: 'all', label: 'All time' },
];

const STATUS_BAR_CLASSES: Record<ApplicationStatus, string> = {
  saved: 'bg-light-outline/40',
  preparing: 'bg-light-secondary/60',
  ready_for_review: 'bg-light-secondary/80',
  applied: 'bg-light-secondary',
  assessment: 'bg-warning',
  interview: 'bg-light-primary',
  offer: 'bg-success',
  rejected: 'bg-light-error/60',
  withdrawn: 'bg-light-outline',
};

const STATUS_DOT_CLASSES: Record<ApplicationStatus, string> = {
  saved: 'bg-light-outline',
  preparing: 'bg-light-secondary/60',
  ready_for_review: 'bg-light-secondary/80',
  applied: 'bg-light-secondary',
  assessment: 'bg-warning',
  interview: 'bg-light-primary',
  offer: 'bg-success',
  rejected: 'bg-light-error',
  withdrawn: 'bg-light-outline',
};

function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiRequestError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function activityHref(item: RecentActivityItemDto): string | null {
  if (item.applicationId) return `/applications/${item.applicationId}`;
  if (item.jobId) return `/my-jobs/${item.jobId}`;
  if (item.recruiterId) return `/recruiters/${item.recruiterId}`;
  if (item.documentId) return '/documents';
  return null;
}

/**
 * Overview dashboard (live, Step 25): current-state pipeline counts,
 * selected-period analytics, follow-up visibility, and a derived
 * recent-activity feed. Period figures use Asia/Dhaka calendar ranges;
 * status breakdowns are current-state, never historical snapshots.
 */
export default function Overview() {
  const [range, setRange] = useState<DashboardRangeKey>('30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [customSelection, setCustomSelection] = useState<{ from: string; to: string } | null>(null);
  const [overview, setOverview] = useState<DashboardOverviewDto | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsApplicationsDto | null>(null);
  const [jobsCollected, setJobsCollected] = useState<number | null>(null);
  const [activity, setActivity] = useState<RecentActivityItemDto[]>([]);
  const [activityCursor, setActivityCursor] = useState<string | null>(null);
  const [recentApps, setRecentApps] = useState<ApplicationSummaryDto[]>([]);
  const [health, setHealth] = useState<DashboardHealthItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadHealth = useCallback(async () => {
    const [github, consent] = await Promise.all([
      fetchGitHubConnection().catch(() => null),
      apiFetch<{ data: AiConsentDto }>('/api/v1/ai/consent').catch(() => null),
    ]);
    if (!mountedRef.current) return;
    const githubDto: GitHubConnectionDto | null = github;
    setHealth((previous) => {
      const gmail = previous.find((item) => item.label.startsWith('Gmail'));
      const items: DashboardHealthItem[] = [];
      if (gmail) items.push(gmail);
      items.push({
        label: 'GitHub',
        detail: githubDto?.connected
          ? `Connected · ${githubDto.selectedCount} selected`
          : githubDto?.configured
            ? 'Disconnected'
            : 'Not configured',
        status: githubDto?.connected ? 'Connected' : 'Disconnected',
        good: Boolean(githubDto?.connected),
      });
      const ai = consent?.data;
      items.push({
        label: 'AI provider',
        detail: ai?.configured
          ? ai.consent.granted
            ? 'Consent granted'
            : 'Consent needed'
          : 'Not configured',
        status: ai?.configured ? (ai.consent.granted ? 'Active' : 'Consent needed') : 'Off',
        good: Boolean(ai?.configured && ai.consent.granted),
      });
      return items;
    });
  }, []);

  const load = useCallback(async () => {
    const currentSelection: DashboardRangeSelection =
      customSelection ?? { range };
    setLoading(true);
    setLoadError(null);
    try {
      const [overviewResult, analyticsResult, jobSearchResult, activityResult, appsResult] =
        await Promise.all([
          fetchDashboardOverview(currentSelection),
          fetchApplicationsAnalytics(currentSelection),
          fetchJobSearchAnalytics(currentSelection).catch(() => null),
          fetchRecentActivity({ limit: 10 }),
          apiFetch<{ data: { items: ApplicationSummaryDto[] } }>(
            '/api/v1/applications?sort=updated_desc&limit=5',
          ).catch(() => null),
        ]);
      if (!mountedRef.current) return;
      setOverview(overviewResult);
      setAnalytics(analyticsResult);
      setJobsCollected(jobSearchResult?.totals.jobsCollected ?? null);
      setActivity(activityResult.items);
      setActivityCursor(activityResult.nextCursor);
      setRecentApps(appsResult?.data.items ?? []);
      setHealth([
        {
          label: 'Gmail',
          detail: overviewResult.gmail.connected
            ? `Synced ${overviewResult.gmail.lastSyncAt ? formatDateTime(overviewResult.gmail.lastSyncAt) : 'never'}${overviewResult.gmail.stale ? ' · stale' : ''}`
            : overviewResult.gmail.needsReconnect
              ? 'Reconnect needed'
              : overviewResult.gmail.configured
                ? 'Disconnected'
                : 'Not configured',
          status: overviewResult.gmail.connected
            ? overviewResult.gmail.stale
              ? 'Stale'
              : 'Connected'
            : overviewResult.gmail.needsReconnect
              ? 'Reconnect'
              : 'Disconnected',
          good: overviewResult.gmail.connected && !overviewResult.gmail.stale,
        },
      ]);
      void loadHealth();
    } catch (error) {
      if (mountedRef.current) {
        setLoadError(errorText(error, 'Dashboard could not be loaded.'));
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [customSelection, loadHealth, range]);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  const loadMoreActivity = async () => {
    if (!activityCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const result = await fetchRecentActivity({ limit: 10, cursor: activityCursor });
      if (!mountedRef.current) return;
      setActivity((previous) => {
        const seen = new Set(previous.map((item) => item.id));
        return [...previous, ...result.items.filter((item) => !seen.has(item.id))];
      });
      setActivityCursor(result.nextCursor);
    } catch {
      // Keep the already-loaded activity visible on a transient failure.
    } finally {
      if (mountedRef.current) setLoadingMore(false);
    }
  };

  if (loading && !overview) {
    return (
      <main className="flex-1">
        <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl">
          <div
            role="status"
            className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            Loading dashboard…
          </div>
        </div>
      </main>
    );
  }

  if (loadError || !overview) {
    return (
      <main className="flex-1">
        <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl">
          <div
            role="alert"
            className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl flex flex-col items-center text-center gap-md"
          >
            <span className="font-title text-title-md text-light-error dark:text-dark-error">{loadError}</span>
            <button
              type="button"
              onClick={() => void load()}
              className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
            >
              Retry
            </button>
          </div>
        </div>
      </main>
    );
  }

  const { metrics, period, rates } = overview;
  const totalApps = Math.max(1, metrics.totalApplications);
  const maxSubmitted = Math.max(
    1,
    ...(analytics?.series.map((item) => item.submitted) ?? [1]),
  );
  const followUpByApplication = new Map(
    (analytics ? overview.followUps.items : []).map((item) => [
      item.applicationId,
      item,
    ]),
  );

  const statTiles: Array<{
    label: string;
    value: number;
    sub: string;
    href: string;
  }> = [
    { label: 'Total jobs saved', value: metrics.totalJobs, sub: `+${period.jobsCollected} in range`, href: '/my-jobs' },
    { label: 'Total applications', value: metrics.totalApplications, sub: `${period.applicationsSubmitted} submitted in range`, href: '/applications' },
    { label: 'In progress', value: metrics.inProgress, sub: 'Applied · Assessment · Interview', href: '/applications?status=applied' },
    { label: 'Awaiting response', value: metrics.awaitingResponse, sub: 'Applied + assessment', href: '/applications?status=applied' },
    { label: 'Interviews', value: metrics.interviews, sub: `${period.interviews} new in range`, href: '/applications?status=interview' },
    { label: 'Offers', value: metrics.offers, sub: `${period.offers} new in range`, href: '/applications?status=offer' },
    { label: 'Rejected', value: metrics.rejected, sub: `${period.rejections} new in range`, href: '/applications?status=rejected' },
    { label: 'Upcoming follow-ups', value: overview.followUps.upcoming + overview.followUps.due, sub: `${overview.followUps.due} due now`, href: '/follow-ups' },
    { label: 'Overdue follow-ups', value: overview.followUps.overdue, sub: `${overview.followUps.draftsAwaitingReview} draft${overview.followUps.draftsAwaitingReview === 1 ? '' : 's'} awaiting review`, href: '/follow-ups' },
  ];

  return (
    <main className="flex-1">
      <OverviewMobile
        overview={overview}
        recentApps={recentApps}
        activity={activity}
        health={health}
        range={customSelection ? 'custom' : range}
        onRangeChange={(key) => {
          setCustomSelection(null);
          setRange(key);
        }}
      />

      <div className="hidden lg:flex max-w-5xl mx-auto px-xl py-2xl flex-col gap-2xl">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-md">
          <div className="flex flex-col gap-xs">
            <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
              Overview
            </h1>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              A clear view of your job search activity.
            </p>
            <p className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {overview.range.fromDate} → {overview.range.toDate} (Asia/Dhaka) · Updated {formatDateTime(overview.generatedAt)}
            </p>
          </div>
          <Link
            href="/my-jobs/new"
            className="inline-flex items-center justify-center gap-xs h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change shrink-0"
          >
            <span className="font-label text-label-lg">+ Add Job</span>
          </Link>
        </div>

        {/* Date range */}
        <div className="flex flex-wrap items-center gap-sm" role="group" aria-label="Date range">
          {RANGE_OPTIONS.map((option) => (
            <button
              key={option.key}
              type="button"
              aria-pressed={!customSelection && range === option.key}
              onClick={() => {
                setCustomSelection(null);
                setRange(option.key);
              }}
              className={`h-7 px-sm rounded shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change ${
                !customSelection && range === option.key
                  ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                  : 'border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
              }`}
            >
              <span className="font-label text-label-sm">{option.label}</span>
            </button>
          ))}
          <span className="flex items-center gap-xs">
            <input
              type="date"
              value={customFrom}
              onChange={(event) => setCustomFrom(event.target.value)}
              aria-label="Custom range start"
              className="h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
            />
            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">→</span>
            <input
              type="date"
              value={customTo}
              onChange={(event) => setCustomTo(event.target.value)}
              aria-label="Custom range end"
              className="h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
            />
            <button
              type="button"
              disabled={!customFrom || !customTo}
              onClick={() => setCustomSelection({ from: customFrom, to: customTo })}
              className="h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
            >
              <span className="font-label text-label-sm">Custom</span>
            </button>
          </span>
        </div>

        {/* Key statistics */}
        <section
          aria-label="Key statistics"
          className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md grid grid-cols-3 divide-x divide-y divide-light-outline-variant dark:divide-dark-outline-variant overflow-hidden"
        >
          {statTiles.map((tile) => (
            <Link
              key={tile.label}
              href={tile.href}
              className="p-lg flex flex-col gap-xs hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
            >
              <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">{tile.label}</span>
              <div className="flex items-baseline justify-between gap-sm">
                <span className="font-mono text-headline-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">{tile.value}</span>
                <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant text-right">{tile.sub}</span>
              </div>
            </Link>
          ))}
        </section>

        {/* Pipeline (current state) */}
        <section
          aria-labelledby="pipeline-heading"
          className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-md"
        >
          <div className="flex items-center justify-between gap-md">
            <h2 id="pipeline-heading" className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Application pipeline
            </h2>
            <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {metrics.totalApplications} total · current state
            </span>
          </div>
          <div
            className="h-2 w-full rounded-full bg-light-surface-container dark:bg-dark-surface-container overflow-hidden flex gap-xs"
            role="img"
            aria-label={`Application pipeline: ${overview.statusBreakdown.map((item) => `${item.label} ${item.count}`).join(', ')}`}
          >
            {overview.statusBreakdown.map((item) =>
              item.count > 0 ? (
                <div
                  key={item.status}
                  className={`h-full ${STATUS_BAR_CLASSES[item.status]}`}
                  style={{ width: `${Math.max(2, (item.count / totalApps) * 100)}%` }}
                />
              ) : null,
            )}
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-md pt-xs">
            {overview.statusBreakdown.map((item) => (
              <Link
                key={item.status}
                href={`/applications?status=${item.status}`}
                className="flex flex-col gap-xs rounded px-sm py-xs hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
              >
                <span className="flex items-center gap-xs text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <span className={`w-1.5 h-1.5 rounded-full ${STATUS_DOT_CLASSES[item.status]}`} />
                  <span>{item.label}</span>
                </span>
                <span className="font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {item.count}
                </span>
              </Link>
            ))}
          </div>
        </section>

        {/* Analytics */}
        <section
          aria-labelledby="analytics-heading"
          className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-md"
        >
          <div className="flex flex-wrap items-center justify-between gap-md">
            <h2 id="analytics-heading" className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              Application activity
            </h2>
            <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Interview rate {rates.interviewRatePct ?? '—'}% · Offer rate {rates.offerRatePct ?? '—'}%
              {rates.submissions === 0 ? ' (no submissions in range)' : ` of ${rates.submissions} submissions`}
              {jobsCollected !== null ? ` · ${jobsCollected} jobs collected` : ''}
            </span>
          </div>
          {analytics && analytics.series.length > 0 ? (
            <div
              className="flex items-end gap-xs h-32"
              role="img"
              aria-label={`Applications submitted per ${analytics.granularity}: ${analytics.series.map((item) => `${item.label} ${item.submitted}`).join(', ')}`}
            >
              {analytics.series.map((item) => (
                <div
                  key={item.bucketStart}
                  className="flex-1 min-w-1 rounded-t bg-light-primary/80 dark:bg-dark-primary/80"
                  style={{ height: `${item.submitted > 0 ? Math.max(8, (item.submitted / maxSubmitted) * 100) : 4}%` }}
                  title={`${item.label}: ${item.submitted} submitted`}
                />
              ))}
            </div>
          ) : (
            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              No submissions in this range yet.
            </p>
          )}
          {analytics && analytics.series.length > 0 && (
            <div className="flex justify-between font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <span>{analytics.series[0].label}</span>
              <span>{analytics.granularity} buckets · Asia/Dhaka</span>
              <span>{analytics.series[analytics.series.length - 1].label}</span>
            </div>
          )}
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Period figures count submissions and status transitions inside the selected range.
            The pipeline above is today&apos;s current state, not a historical snapshot.
          </p>
        </section>

        {/* Follow-ups */}
        <section aria-labelledby="actions-heading" className="flex flex-col gap-md">
          <div className="flex items-center justify-between">
            <h2 id="actions-heading" className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Follow-ups needing attention
            </h2>
            <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {overview.followUps.due} due · {overview.followUps.overdue} overdue · {overview.followUps.approvedAwaitingSend} approved · {overview.followUps.attentionNeeded} attention
            </span>
          </div>
          {!overview.gmail.connected || overview.gmail.stale ? (
            <div role="status" className="px-md py-sm rounded-md bg-warning-container/50 border border-warning/30 font-body text-body-sm text-on-warning-container">
              Gmail {overview.gmail.needsReconnect ? 'needs reconnecting' : 'history is not verified as current'} — follow-up eligibility may be stale. Sync from Integrations or Communications.
            </div>
          ) : null}
          <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
            {overview.followUps.items.length === 0 ? (
              <div className="px-lg py-md font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Nothing due, overdue, drafted, or uncertain right now.
                {overview.followUps.upcoming > 0 ? ` ${overview.followUps.upcoming} upcoming.` : ''}
                {overview.followUps.suppressed > 0 ? ` ${overview.followUps.suppressed} suppressed.` : ''}
              </div>
            ) : (
              overview.followUps.items.map((item) => (
                <div
                  key={item.reminderId}
                  className="px-lg py-md flex flex-col sm:flex-row sm:items-center justify-between gap-md hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors duration-state-change"
                >
                  <div className="flex flex-col gap-xs">
                    <span className="flex flex-wrap items-center gap-sm">
                      <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                        {item.company ?? 'Application'} · {item.jobTitle ?? ''}
                      </span>
                      <span className="inline-flex items-center gap-xs px-sm py-xs rounded-full bg-warning-container text-on-warning-container">
                        <span className="w-1.5 h-1.5 rounded-full bg-warning" />
                        <span className="font-label text-label-sm">Follow-up #{item.sequence}</span>
                      </span>
                    </span>
                    <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Due {formatDateTime(item.dueDate)} · {item.state}
                      {item.recipientEmail ? ` · ${item.recipientEmail}` : ''}
                    </span>
                  </div>
                  <Link
                    href={`/follow-ups/${item.reminderId}`}
                    className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low shrink-0 inline-flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                  >
                    <span className="font-label text-label-md">Review follow-up</span>
                  </Link>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Recent applications */}
        <section aria-labelledby="recent-apps-heading" className="flex flex-col gap-md">
          <div className="flex items-center justify-between gap-md">
            <h2 id="recent-apps-heading" className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Recent applications
            </h2>
            <Link href="/applications" className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline">
              Open tracker
            </Link>
          </div>
          {recentApps.length === 0 ? (
            <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-dashed border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl flex flex-col items-center text-center gap-md">
              <div className="flex flex-col gap-xs max-w-sm">
                <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  No applications yet
                </h3>
                <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Add a job posting to start tracking stages, recruiter messages, and tailored resumes.
                </p>
              </div>
              <Link
                href="/my-jobs/new"
                className="inline-flex items-center gap-xs h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
              >
                <span className="font-label text-label-lg">+ Add Job</span>
              </Link>
            </div>
          ) : (
            <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md overflow-x-auto">
              <table className="w-full border-collapse text-left min-w-[720px]">
                <thead className="bg-light-surface-container-low dark:bg-dark-surface-container border-b border-light-outline-variant dark:border-dark-outline-variant">
                  <tr>
                    <th scope="col" className="px-lg py-sm font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Company</th>
                    <th scope="col" className="px-lg py-sm font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Position</th>
                    <th scope="col" className="px-lg py-sm font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Application status</th>
                    <th scope="col" className="px-lg py-sm font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Date applied</th>
                    <th scope="col" className="px-lg py-sm font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Follow-up</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                  {recentApps.map((app) => {
                    const followUp = followUpByApplication.get(app.id);
                    return (
                      <tr key={app.id} className="hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors duration-state-change">
                        <td className="px-lg py-md">
                          <Link href={`/applications/${app.id}`} className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface hover:underline">
                            {app.job?.company ?? '—'}
                          </Link>
                        </td>
                        <td className="px-lg py-md font-body text-body-md text-light-on-surface dark:text-dark-on-surface">{app.job?.title ?? '—'}</td>
                        <td className="px-lg py-md">
                          <span className="inline-flex items-center gap-xs px-sm py-xs rounded-full bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">
                            <span className={`w-1.5 h-1.5 rounded-full ${STATUS_DOT_CLASSES[app.status]}`} />
                            <span className="font-label text-label-sm">{APPLICATION_STATUS_LABELS[app.status]}</span>
                          </span>
                        </td>
                        <td className="px-lg py-md font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {app.submittedAt ? formatDateTime(app.submittedAt) : formatDateTime(app.createdAt)}
                        </td>
                        <td className="px-lg py-md font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {followUp ? (
                            <Link href={`/follow-ups/${followUp.reminderId}`} className="text-light-primary dark:text-dark-primary hover:underline">
                              #{followUp.sequence} · {followUp.state}
                            </Link>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Recent activity + integration health */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-xl items-start">
          <section aria-labelledby="activity-heading" className="lg:col-span-2 flex flex-col gap-md">
            <h2 id="activity-heading" className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Recent activity
            </h2>
            <ul className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
              {activity.length === 0 ? (
                <li className="px-lg py-md font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  No activity recorded yet.
                </li>
              ) : (
                activity.map((entry) => {
                  const href = activityHref(entry);
                  const content = (
                    <>
                      <span className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">{entry.title}</span>
                      <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                        {formatDateTime(entry.at)}
                      </span>
                    </>
                  );
                  return (
                    <li key={entry.id} className="px-lg py-md">
                      {href ? (
                        <Link href={href} className="flex items-center justify-between gap-md rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary">
                          {content}
                        </Link>
                      ) : (
                        <span className="flex items-center justify-between gap-md">{content}</span>
                      )}
                    </li>
                  );
                })
              )}
            </ul>
            {activityCursor && (
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void loadMoreActivity()}
                className="self-start h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
              >
                <span className="font-label text-label-md">{loadingMore ? 'Loading…' : 'Load more activity'}</span>
              </button>
            )}
          </section>

          <section aria-labelledby="integrations-heading" className="flex flex-col gap-md">
            <h2 id="integrations-heading" className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Integration health
            </h2>
            <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
              {health.map((integration) => (
                <div key={integration.label} className="px-lg py-md flex items-center justify-between gap-md">
                  <div className="flex flex-col gap-xs">
                    <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">{integration.label}</span>
                    <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {integration.detail}
                    </span>
                  </div>
                  <span className={`inline-flex items-center gap-xs px-sm py-xs rounded-full ${integration.good ? 'bg-success-container text-on-success-container' : 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant'}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${integration.good ? 'bg-success' : 'bg-light-outline'}`} />
                    <span className="font-label text-label-sm">{integration.status}</span>
                  </span>
                </div>
              ))}
            </div>
            <Link href="/integrations" className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline">
              Manage integrations
            </Link>
          </section>
        </div>
      </div>
    </main>
  );
}
