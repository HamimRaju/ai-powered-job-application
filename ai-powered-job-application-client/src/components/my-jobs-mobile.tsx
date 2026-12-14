'use client';

import Link from 'next/link';
import type {
  ApplicationStatus,
  JobSort,
  JobSummaryDto,
  JobWorkMode,
} from '@careerpilot/server/contracts';
import { APPLICATION_STATUS_LABELS } from '@careerpilot/server/contracts';
import { PlusIcon, SearchIcon } from './icons';
import {
  employmentTypeLabel,
  formatShortDate,
  workModeLabel,
} from '@/lib/format';
import type { JobsQueryProps } from './my-jobs-view';

const STATUS_BADGE_STYLES: Record<ApplicationStatus, { wrapper: string; dot: string }> = {
  saved: {
    wrapper:
      'bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant',
    dot: 'bg-light-outline dark:bg-dark-outline',
  },
  preparing: {
    wrapper:
      'bg-light-secondary-container dark:bg-dark-secondary-container text-light-on-secondary-container dark:text-dark-on-secondary-container',
    dot: 'bg-light-secondary dark:bg-dark-secondary',
  },
  ready_for_review: {
    wrapper:
      'bg-light-secondary-container dark:bg-dark-secondary-container text-light-on-secondary-container dark:text-dark-on-secondary-container',
    dot: 'bg-light-secondary dark:bg-dark-secondary',
  },
  applied: {
    wrapper: 'bg-success-container text-on-success-container',
    dot: 'bg-success',
  },
  assessment: {
    wrapper: 'bg-warning-container text-on-warning-container',
    dot: 'bg-warning',
  },
  interview: {
    wrapper:
      'bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container',
    dot: 'bg-light-primary dark:bg-dark-primary',
  },
  offer: {
    wrapper: 'bg-success-container text-on-success-container',
    dot: 'bg-success',
  },
  rejected: {
    wrapper:
      'bg-light-error-container dark:bg-dark-error-container text-light-on-error-container dark:text-dark-on-error-container',
    dot: 'bg-light-error dark:bg-dark-error',
  },
  withdrawn: {
    wrapper:
      'bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant',
    dot: 'bg-light-outline dark:bg-dark-outline',
  },
};

const mobileInputClass =
  'rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none';

function ApplicationBadge({ job }: { job: JobSummaryDto }) {
  if (!job.application) {
    return (
      <span className="inline-flex items-center gap-xs px-sm py-xs rounded-full bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
        <span className="w-1.5 h-1.5 rounded-full bg-light-outline dark:bg-dark-outline" />
        <span className="font-label text-label-sm">No application</span>
      </span>
    );
  }
  const badge = STATUS_BADGE_STYLES[job.application.status];
  return (
    <span
      className={`inline-flex items-center gap-xs px-sm py-xs rounded-full shrink-0 ${badge.wrapper}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
      <span className="font-label text-label-sm">
        {APPLICATION_STATUS_LABELS[job.application.status]}
      </span>
    </span>
  );
}

/**
 * My Jobs content for mobile (< lg), driven by the same server-backed query
 * state as the desktop layout. The shell (mobile topbar + bottom nav) is
 * rendered separately by Topbar / BottomNav.
 */
export default function MyJobsMobile({
  jobs,
  loading,
  loadingMore,
  error,
  search,
  onSearchChange,
  workMode,
  onWorkModeChange,
  sort,
  onSortChange,
  nextCursor,
  onLoadMore,
  onRetry,
  hasFilters,
}: JobsQueryProps) {
  return (
    <div className="lg:hidden max-w-5xl mx-auto px-lg py-xl pb-24 flex flex-col gap-lg">
      {/* Page Header */}
      <div className="flex items-start justify-between gap-md">
        <div className="flex flex-col gap-xs min-w-0">
          <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            My Jobs
          </h1>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Manage and organize opportunities.
          </p>
        </div>
        <Link
          href="/my-jobs/new"
          className="inline-flex items-center justify-center gap-xs h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
        >
          <PlusIcon className="w-3.5 h-3.5 shrink-0" />
          <span className="font-label text-label-md">Add Job</span>
        </Link>
      </div>

      {/* Search + Filters */}
      <div className="flex flex-col gap-sm">
        <div className="relative flex items-center">
          <SearchIcon className="w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant absolute left-md pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search jobs or companies…"
            aria-label="Search jobs"
            className={`${mobileInputClass} w-full h-9 pl-2xl pr-md`}
          />
        </div>

        <div className="grid grid-cols-2 gap-sm">
          <select
            aria-label="Filter by work mode"
            value={workMode}
            onChange={(e) => onWorkModeChange(e.target.value as 'all' | JobWorkMode)}
            className={`${mobileInputClass} h-8 px-sm`}
          >
            <option value="all">All modes</option>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">On-site</option>
          </select>
          <select
            aria-label="Sort jobs"
            value={sort}
            onChange={(e) => onSortChange(e.target.value as JobSort)}
            className={`${mobileInputClass} h-8 px-sm`}
          >
            <option value="created_desc">Newest first</option>
            <option value="created_asc">Oldest first</option>
            <option value="deadline_asc">Deadline soonest</option>
            <option value="company_asc">Company A–Z</option>
          </select>
        </div>
      </div>

      {/* Job List */}
      {loading ? (
        <div
          role="status"
          className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-xl text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          Loading jobs…
        </div>
      ) : error && jobs.length === 0 ? (
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-xl flex flex-col items-center text-center gap-md">
          <span className="font-title text-title-md text-light-error dark:text-dark-error">
            {error}
          </span>
          <button
            type="button"
            onClick={onRetry}
            className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            Retry
          </button>
        </div>
      ) : jobs.length === 0 ? (
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-dashed border-light-outline-variant dark:border-dark-outline-variant rounded-md p-xl text-center flex flex-col items-center gap-sm">
          <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            {hasFilters ? 'No matching jobs' : 'No jobs yet'}
          </span>
          <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {hasFilters
              ? 'Adjust your search or filters to view saved roles.'
              : 'Capture your first opportunity to see it here.'}
          </span>
        </div>
      ) : (
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
          {jobs.map((job) => (
            <article key={job.id} className="p-lg flex flex-col gap-sm">
              <div className="flex items-start justify-between gap-sm">
                <div className="flex flex-col min-w-0">
                  <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    {job.title}
                  </span>
                  <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {job.company} · {workModeLabel(job.workMode)} ·{' '}
                    {employmentTypeLabel(job.employmentType)}
                  </span>
                </div>
                <ApplicationBadge job={job} />
              </div>
              <div className="flex items-center justify-between pt-xs">
                <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Added {formatShortDate(job.createdAt)}
                </span>
                <Link
                  href={`/my-jobs/${job.id}`}
                  className="inline-flex items-center h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-sm font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                >
                  Inspect
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Pagination */}
      {!loading && (nextCursor || error) && (
        <div className="flex items-center justify-between gap-md">
          <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {jobs.length} shown
            {error ? ` · ${error}` : ''}
          </span>
          {nextCursor && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={onLoadMore}
              className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
            >
              {loadingMore ? 'Loading…' : 'Load more'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
