'use client';

import { useState } from 'react';
import Link from 'next/link';
import type {
  ApplicationStatus,
  JobSort,
  JobSummaryDto,
  JobWorkMode,
} from '@careerpilot/server/contracts';
import { APPLICATION_STATUS_LABELS } from '@careerpilot/server/contracts';
import { ListIcon, PlusIcon, SearchIcon, TableIcon } from './icons';
import {
  employmentTypeLabel,
  formatShortDate,
  workModeLabel,
} from '@/lib/format';
import type { JobsQueryProps } from './my-jobs-view';

type ViewMode = 'table' | 'list';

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

const inputClass =
  'rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none';

const selectClass = `${inputClass} h-8 px-sm`;

const viewBtnClass = (active: boolean) =>
  `p-xs rounded-sm ${
    active
      ? 'bg-light-surface-container-lowest dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface shadow-sm'
      : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
  }`;

const thClass =
  'px-lg py-sm font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant';

function ApplicationBadge({ job }: { job: JobSummaryDto }) {
  if (!job.application) {
    return (
      <span className="inline-flex items-center gap-xs px-sm py-xs rounded-full bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant">
        <span className="w-1.5 h-1.5 rounded-full bg-light-outline dark:bg-dark-outline" />
        <span className="font-label text-label-sm">No application</span>
      </span>
    );
  }
  const badge = STATUS_BADGE_STYLES[job.application.status];
  return (
    <span className={`inline-flex items-center gap-xs px-sm py-xs rounded-full ${badge.wrapper}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
      <span className="font-label text-label-sm">
        {APPLICATION_STATUS_LABELS[job.application.status]}
      </span>
    </span>
  );
}

/**
 * My Jobs (desktop, lg+): server-backed search / work-mode filter / sort
 * with table⇄list views and cursor-based pagination.
 */
export default function MyJobsDesktop({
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
  const [viewMode, setViewMode] = useState<ViewMode>('table');

  return (
    <div className="hidden lg:flex max-w-5xl mx-auto px-xl py-2xl flex-col gap-xl">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            My Jobs
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Manage and organize opportunities.
          </p>
        </div>
        <Link
          href="/my-jobs/new"
          className="inline-flex items-center justify-center gap-xs h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-on-primary-container dark:hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change shrink-0"
        >
          <PlusIcon className="w-3.5 h-3.5 shrink-0" />
          <span className="font-label text-label-lg">Add Job</span>
        </Link>
      </div>

      {/* Filter & View Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-md bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-md">
        <div className="flex flex-wrap items-center gap-sm flex-1 min-w-0">
          <div className="relative flex items-center w-56">
            <SearchIcon className="w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant absolute left-md pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search jobs…"
              aria-label="Search jobs"
              className={`${inputClass} w-full h-8 pl-2xl pr-sm`}
            />
          </div>

          <select
            aria-label="Filter by work mode"
            value={workMode}
            onChange={(e) => onWorkModeChange(e.target.value as 'all' | JobWorkMode)}
            className={selectClass}
          >
            <option value="all">All work modes</option>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">On-site</option>
          </select>

          <select
            aria-label="Sort jobs"
            value={sort}
            onChange={(e) => onSortChange(e.target.value as JobSort)}
            className={selectClass}
          >
            <option value="created_desc">Newest first</option>
            <option value="created_asc">Oldest first</option>
            <option value="deadline_asc">Deadline soonest</option>
            <option value="company_asc">Company A–Z</option>
          </select>
        </div>

        {/* View Switcher */}
        <div
          className="inline-flex items-center p-xs bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant rounded"
          role="tablist"
          aria-label="View mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'table'}
            aria-label="Table view"
            onClick={() => setViewMode('table')}
            className={viewBtnClass(viewMode === 'table')}
          >
            <TableIcon className="w-4 h-4" />
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'list'}
            aria-label="List view"
            onClick={() => setViewMode('list')}
            className={viewBtnClass(viewMode === 'list')}
          >
            <ListIcon className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Content Area */}
      {loading ? (
        <div
          role="status"
          className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          Loading jobs…
        </div>
      ) : error && jobs.length === 0 ? (
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl flex flex-col items-center text-center gap-md">
          <span className="font-title text-title-md text-light-error dark:text-dark-error">
            {error}
          </span>
          <button
            type="button"
            onClick={onRetry}
            className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            Retry
          </button>
        </div>
      ) : jobs.length === 0 ? (
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-dashed border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl flex flex-col items-center text-center gap-md">
          <div className="flex flex-col gap-xs max-w-sm">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              {hasFilters ? 'No matching jobs found' : 'No jobs yet'}
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {hasFilters
                ? 'Clear your active filters to see every saved opportunity.'
                : 'Capture your first opportunity — paste a job description and it will appear here.'}
            </p>
          </div>
          <Link
            href="/my-jobs/new"
            className="inline-flex items-center justify-center gap-xs h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">Add Job</span>
          </Link>
        </div>
      ) : viewMode === 'table' ? (
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md overflow-x-auto">
          <table className="w-full border-collapse text-left min-w-[900px]">
            <thead className="bg-light-surface-container-low dark:bg-dark-surface-container border-b border-light-outline-variant dark:border-dark-outline-variant">
              <tr>
                <th scope="col" className={thClass}>
                  Position
                </th>
                <th scope="col" className={thClass}>
                  Company
                </th>
                <th scope="col" className={thClass}>
                  Location
                </th>
                <th scope="col" className={thClass}>
                  Work mode
                </th>
                <th scope="col" className={thClass}>
                  Type
                </th>
                <th scope="col" className={thClass}>
                  Added
                </th>
                <th scope="col" className={thClass}>
                  Application
                </th>
                <th scope="col" className={`${thClass} text-right`}>
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
              {jobs.map((job) => (
                <tr
                  key={job.id}
                  className="hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors duration-state-change"
                >
                  <td className="px-lg py-md">
                    <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                      {job.title}
                    </span>
                  </td>
                  <td className="px-lg py-md">
                    <span className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                      {job.company}
                    </span>
                  </td>
                  <td className="px-lg py-md">
                    <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {job.location ?? '—'}
                    </span>
                  </td>
                  <td className="px-lg py-md">
                    <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {workModeLabel(job.workMode)}
                    </span>
                  </td>
                  <td className="px-lg py-md">
                    <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {employmentTypeLabel(job.employmentType)}
                    </span>
                  </td>
                  <td className="px-lg py-md">
                    <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {formatShortDate(job.createdAt)}
                    </span>
                  </td>
                  <td className="px-lg py-md">
                    <ApplicationBadge job={job} />
                  </td>
                  <td className="px-lg py-md text-right">
                    <Link
                      href={`/my-jobs/${job.id}`}
                      className="inline-flex items-center h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                    >
                      <span className="font-label text-label-sm">Inspect</span>
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
          {jobs.map((job) => (
            <div
              key={job.id}
              className="p-lg flex items-center justify-between gap-md hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors duration-state-change"
            >
              <div className="flex flex-col gap-xs min-w-0">
                <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  {job.title} — {job.company}
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {job.location ?? 'Location not set'} · {workModeLabel(job.workMode)} ·{' '}
                  {employmentTypeLabel(job.employmentType)} · Added{' '}
                  {formatShortDate(job.createdAt)}
                </span>
              </div>
              <div className="flex items-center gap-md shrink-0">
                <ApplicationBadge job={job} />
                <Link
                  href={`/my-jobs/${job.id}`}
                  className="inline-flex items-center h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                >
                  Inspect
                </Link>
              </div>
            </div>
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
              className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
            >
              {loadingMore ? 'Loading…' : 'Load more'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
