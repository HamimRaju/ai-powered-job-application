import Link from "next/link";
import {
  APPLICATION_STATUS_LABELS,
  type ApplicationSummaryDto,
  DashboardOverviewDto,
  DashboardRangeKey,
  RecentActivityItemDto,
} from "@careerpilot/server/contracts";
import { formatDateTime } from "@/lib/format";

export type DashboardHealthItem = {
  label: string;
  detail: string;
  status: string;
  good: boolean;
};

type OverviewMobileProps = {
  overview: DashboardOverviewDto;
  recentApps: ApplicationSummaryDto[];
  activity: RecentActivityItemDto[];
  health: DashboardHealthItem[];
  range: DashboardRangeKey | "custom";
  onRangeChange: (range: DashboardRangeKey) => void;
};

const RANGE_OPTIONS: { key: DashboardRangeKey; label: string }[] = [
  { key: "7d", label: "7d" },
  { key: "30d", label: "30d" },
  { key: "90d", label: "90d" },
  { key: "year", label: "Year" },
  { key: "all", label: "All" },
];

/**
 * Mobile dashboard content (< lg), fed by the live Overview data fetch.
 * The shell (mobile topbar + bottom nav) is rendered separately.
 */
export default function OverviewMobile({
  overview,
  recentApps,
  activity,
  health,
  range,
  onRangeChange,
}: OverviewMobileProps) {
  const { metrics, followUps } = overview;
  const stats = [
    { label: "Jobs saved", value: metrics.totalJobs },
    { label: "Submitted", value: metrics.totalApplications },
    { label: "Interviews", value: metrics.interviews },
    { label: "Offers", value: metrics.offers },
    { label: "Awaiting reply", value: metrics.awaitingResponse },
    { label: "Follow-ups due", value: followUps.due + followUps.overdue },
  ];

  return (
    <div className="lg:hidden max-w-5xl mx-auto px-lg py-xl pb-24 flex flex-col gap-xl">
      <div className="flex items-start justify-between gap-md">
        <div className="flex flex-col gap-xs min-w-0">
          <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            Overview
          </h1>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            A clear view of your job search activity.
          </p>
        </div>
        <Link
          href="/my-jobs/new"
          className="inline-flex items-center justify-center h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
        >
          <span className="font-label text-label-md">+ Add Job</span>
        </Link>
      </div>

      <div className="flex flex-wrap items-center gap-xs" role="group" aria-label="Date range">
        {RANGE_OPTIONS.map((option) => (
          <button
            key={option.key}
            type="button"
            aria-pressed={range === option.key}
            onClick={() => onRangeChange(option.key)}
            className={`h-7 px-sm rounded shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change ${
              range === option.key
                ? "bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary"
                : "border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant"
            }`}
          >
            <span className="font-label text-label-sm">{option.label}</span>
          </button>
        ))}
        <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {overview.range.fromDate} → {overview.range.toDate}
        </span>
      </div>

      <section
        aria-label="Key statistics"
        className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md grid grid-cols-2 divide-x divide-y divide-light-outline-variant dark:divide-dark-outline-variant"
      >
        {stats.map((stat) => (
          <div key={stat.label} className="p-md flex flex-col gap-xs">
            <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {stat.label}
            </span>
            <span className="font-mono text-headline-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
              {stat.value}
            </span>
          </div>
        ))}
      </section>

      <section
        aria-labelledby="m-pipeline"
        className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-md"
      >
        <div className="flex items-center justify-between">
          <h2 id="m-pipeline" className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Application pipeline
          </h2>
          <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {metrics.totalApplications} total
          </span>
        </div>
        <ul className="flex flex-col gap-xs">
          {overview.statusBreakdown.map((item) => (
            <li key={item.status}>
              <Link
                href={`/applications?status=${item.status}`}
                className="flex items-center justify-between gap-sm rounded px-sm py-xs hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
              >
                <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">{item.label}</span>
                <span className="font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">{item.count}</span>
              </Link>
            </li>
          ))}
        </ul>
        <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Current-state counts. Interviews {overview.rates.interviewRatePct ?? "—"}% · Offers {overview.rates.offerRatePct ?? "—"}% of period submissions.
        </span>
      </section>

      <section aria-labelledby="m-actions" className="flex flex-col gap-md">
        <h2 id="m-actions" className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
          Follow-ups
        </h2>
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
          {followUps.items.length === 0 ? (
            <div className="p-lg font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Nothing due right now. {followUps.upcoming} upcoming.
            </div>
          ) : (
            followUps.items.slice(0, 3).map((item) => (
              <div key={item.reminderId} className="p-lg flex flex-col gap-sm">
                <div className="flex items-center justify-between gap-sm">
                  <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    {item.company ?? "Application"} · {item.jobTitle ?? ""}
                  </span>
                  <span className="inline-flex items-center gap-xs px-sm py-xs rounded-full shrink-0 bg-warning-container text-on-warning-container">
                    <span className="w-1.5 h-1.5 rounded-full bg-warning" />
                    <span className="font-label text-label-sm">#{item.sequence}</span>
                  </span>
                </div>
                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Due {formatDateTime(item.dueDate)} · {item.state}
                </span>
                <Link
                  href={`/follow-ups/${item.reminderId}`}
                  className="self-start h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container inline-flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                >
                  Review follow-up
                </Link>
              </div>
            ))
          )}
        </div>
      </section>

      <section aria-labelledby="m-recent" className="flex flex-col gap-md">
        <h2 id="m-recent" className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
          Recent applications
        </h2>
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
          {recentApps.length === 0 ? (
            <div className="p-lg font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              No applications yet.
            </div>
          ) : (
            recentApps.slice(0, 4).map((app) => (
              <div key={app.id} className="p-lg flex flex-col gap-xs">
                <div className="flex items-center justify-between gap-sm">
                  <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                    {app.job?.company ?? "—"} · {app.job?.title ?? "Application"}
                  </span>
                  <span className="inline-flex items-center gap-xs px-sm py-xs rounded-full shrink-0 bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">
                    <span className="font-label text-label-sm">{APPLICATION_STATUS_LABELS[app.status]}</span>
                  </span>
                </div>
                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {app.submittedAt ? `Applied ${formatDateTime(app.submittedAt)}` : `Created ${formatDateTime(app.createdAt)}`}
                </span>
              </div>
            ))
          )}
        </div>
      </section>

      <section aria-labelledby="m-activity" className="flex flex-col gap-md">
        <h2 id="m-activity" className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
          Recent activity
        </h2>
        <ul className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
          {activity.length === 0 ? (
            <li className="p-lg font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              No activity yet.
            </li>
          ) : (
            activity.slice(0, 5).map((entry) => (
              <li key={entry.id} className="p-lg flex items-center justify-between gap-sm">
                <span className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                  {entry.title}
                </span>
                <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                  {formatDateTime(entry.at)}
                </span>
              </li>
            ))
          )}
        </ul>
      </section>

      <section aria-labelledby="m-health" className="flex flex-col gap-md">
        <h2 id="m-health" className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
          Integration health
        </h2>
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
          {health.map((item) => (
            <div key={item.label} className="p-lg flex items-center justify-between">
              <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                {item.label}
              </span>
              <span
                className={`inline-flex items-center gap-xs px-sm py-xs rounded-full ${
                  item.good
                    ? "bg-success-container text-on-success-container"
                    : "bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant"
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${item.good ? "bg-success" : "bg-light-outline"}`} />
                <span className="font-label text-label-sm">{item.status}</span>
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
