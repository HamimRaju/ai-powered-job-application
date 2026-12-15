'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  APPLICATION_STATUSES,
  APPLICATION_STATUS_LABELS,
  type ApplicationSort,
  type ApplicationStatus,
  type ApplicationSummaryDto,
  type JobSummaryDto,
} from '@careerpilot/server/contracts';
import { apiFetch, ApiRequestError } from '@/lib/api';
import { formatShortDate } from '@/lib/format';

type ViewMode = 'table' | 'kanban';

const PAGE_SIZE = 20;

const SORT_OPTIONS: { value: ApplicationSort; label: string }[] = [
  { value: 'updated_desc', label: 'Recently updated' },
  { value: 'created_desc', label: 'Application date (newest)' },
  { value: 'last_comm_desc', label: 'Last communication' },
  { value: 'status_asc', label: 'Status (A–Z)' },
];

const KANBAN_GROUPS: { title: string; statuses: ApplicationStatus[] }[] = [
  { title: 'Saved / Preparing', statuses: ['saved', 'preparing'] },
  { title: 'Ready for Review', statuses: ['ready_for_review'] },
  { title: 'Applied', statuses: ['applied'] },
  { title: 'Assessment / Interview', statuses: ['assessment', 'interview'] },
  { title: 'Offer / Closed', statuses: ['offer', 'rejected', 'withdrawn'] },
];

const STATUS_BADGE_STYLES: Record<ApplicationStatus, string> = {
  saved:
    'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant',
  preparing:
    'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant',
  ready_for_review:
    'bg-light-surface-container text-light-on-surface dark:bg-dark-surface-container dark:text-dark-on-surface',
  applied:
    'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  assessment: 'bg-warning-container text-on-warning-container',
  interview:
    'bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container',
  offer: 'bg-success-container text-on-success-container',
  rejected:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  withdrawn:
    'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant',
};

const inputClass =
  'rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none';

const selectClass = `${inputClass} h-8 px-sm`;

function StatusBadge({ status, label }: { status: ApplicationStatus; label: string }) {
  return (
    <span
      className={`px-sm py-xs rounded-full text-label-sm font-label ${STATUS_BADGE_STYLES[status]}`}
    >
      {label}
    </span>
  );
}

/**
 * Application Tracker: server-backed search / status filter / sort with a
 * table⇄kanban view switcher (desktop), responsive card list (mobile) and
 * cursor-based pagination. Rows link to the live application detail screen.
 */
export default function ApplicationTracker() {
  const router = useRouter();

  const [viewMode, setViewMode] = useState<ViewMode>('table');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ApplicationStatus>('all');
  const [sort, setSort] = useState<ApplicationSort>('updated_desc');

  const [items, setItems] = useState<ApplicationSummaryDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  // New-application flow
  const [createOpen, setCreateOpen] = useState(false);
  const [jobs, setJobs] = useState<JobSummaryDto[] | null>(null);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [selectedJobId, setSelectedJobId] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createConflictId, setCreateConflictId] = useState<string | null>(null);

  // Debounce free-text search before it reaches the server.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Dashboard deep links: /applications?status=interview pre-filters the tracker.
  useEffect(() => {
    const status = new URLSearchParams(window.location.search).get('status');
    if (
      status &&
      (APPLICATION_STATUSES as readonly string[]).includes(status)
    ) {
      queueMicrotask(() => setStatusFilter(status as ApplicationStatus));
    }
  }, []);

  const fetchPage = useCallback(
    async (cursor?: string) => {
      const requestId = ++requestIdRef.current;
      if (cursor) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setError(null);
      }
      try {
        const params = new URLSearchParams({ limit: String(PAGE_SIZE), sort });
        if (search) params.set('search', search);
        if (statusFilter !== 'all') params.set('status', statusFilter);
        if (cursor) params.set('cursor', cursor);
        const result = await apiFetch<{
          data: { items: ApplicationSummaryDto[]; nextCursor: string | null };
        }>(`/api/v1/applications?${params.toString()}`);
        if (requestId !== requestIdRef.current) return;
        setItems((previous) =>
          cursor ? [...previous, ...result.data.items] : result.data.items,
        );
        setNextCursor(result.data.nextCursor);
        setError(null);
      } catch (caught) {
        if (requestId !== requestIdRef.current) return;
        setError(caught instanceof Error ? caught.message : 'Request failed.');
        if (!cursor) {
          setItems([]);
          setNextCursor(null);
        }
      } finally {
        if (requestId === requestIdRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [search, statusFilter, sort],
  );

  useEffect(() => {
    // Defer to a microtask: the React lint rule forbids synchronous state
    // updates in an effect body, and fetchPage() sets the loading state.
    queueMicrotask(() => void fetchPage());
  }, [fetchPage]);

  const openCreate = useCallback(async () => {
    const next = !createOpen;
    setCreateOpen(next);
    if (!next || jobs !== null) return;
    setJobsLoading(true);
    try {
      const result = await apiFetch<{ data: { items: JobSummaryDto[] } }>(
        '/api/v1/jobs?limit=50&sort=created_desc',
      );
      setJobs(result.data.items);
    } catch (caught) {
      setJobs([]);
      setCreateError(
        caught instanceof Error ? caught.message : 'Could not load jobs.',
      );
    } finally {
      setJobsLoading(false);
    }
  }, [createOpen, jobs]);

  // Topbar "New application" deep link: /applications?new=1 opens the
  // create panel (and loads eligible jobs) on first mount only.
  const deepLinkHandledRef = useRef(false);
  useEffect(() => {
    if (deepLinkHandledRef.current) return;
    deepLinkHandledRef.current = true;
    if (new URLSearchParams(window.location.search).get('new') === '1') {
      queueMicrotask(() => void openCreate());
    }
  }, [openCreate]);

  const handleCreate = useCallback(async () => {
    if (!selectedJobId || creating) return;
    setCreating(true);
    setCreateError(null);
    setCreateConflictId(null);
    try {
      const result = await apiFetch<{ data: { id: string } }>(
        '/api/v1/applications',
        { method: 'POST', body: JSON.stringify({ jobId: selectedJobId }) },
      );
      router.push(`/applications/${result.data.id}`);
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.code === 'CONFLICT') {
        const existingId =
          typeof caught.details?.existingId === 'string'
            ? caught.details.existingId
            : null;
        setCreateConflictId(existingId);
        setCreateError(caught.message);
      } else {
        setCreateError(
          caught instanceof Error ? caught.message : 'Request failed.',
        );
      }
      setCreating(false);
    }
  }, [selectedJobId, creating, router]);

  const eligibleJobs = (jobs ?? []).filter((job) => job.application === null);
  const hasFilters = search !== '' || statusFilter !== 'all';

  const renderEmpty = () => {
    if (loading) {
      return (
        <div
          role="status"
          className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          Loading applications…
        </div>
      );
    }
    if (error && items.length === 0) {
      return (
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl flex flex-col items-center text-center gap-md">
          <span className="font-title text-title-md text-light-error dark:text-dark-error">
            {error}
          </span>
          <button
            type="button"
            onClick={() => void fetchPage()}
            className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            Retry
          </button>
        </div>
      );
    }
    return (
      <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-dashed border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl flex flex-col items-center text-center gap-md">
        <div className="flex flex-col gap-xs max-w-sm">
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            {hasFilters ? 'No matching applications' : 'No applications yet'}
          </h2>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {hasFilters
              ? 'Adjust your search or status filter to see more results.'
              : 'Add a job, then start an application from its detail page — every change is tracked here.'}
          </p>
        </div>
        {!hasFilters && (
          <button
            type="button"
            onClick={() => void openCreate()}
            className="inline-flex items-center gap-xs h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">New application</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="max-w-6xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl pb-24 lg:pb-2xl flex flex-col gap-lg lg:gap-xl">
      {/* Desktop Intro + Table/Kanban Switcher */}
      <div className="hidden lg:flex flex-row items-end justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            Application Tracker
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Track every application across nine pipeline stages.
          </p>
        </div>

        <div className="flex items-center gap-sm">
          <button
            type="button"
            onClick={() => void openCreate()}
            className="inline-flex items-center gap-xs h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">New application</span>
          </button>

          <div
            className="inline-flex items-center p-xs bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant rounded"
            role="tablist"
            aria-label="View mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'table'}
              onClick={() => setViewMode('table')}
              className={`px-md py-xs rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change ${
                viewMode === 'table'
                  ? 'bg-light-surface-container-lowest dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface shadow-sm'
                  : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
              }`}
            >
              <span className="font-label text-label-md">Table</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'kanban'}
              onClick={() => setViewMode('kanban')}
              className={`px-md py-xs rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change ${
                viewMode === 'kanban'
                  ? 'bg-light-surface-container-lowest dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface shadow-sm'
                  : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
              }`}
            >
              <span className="font-label text-label-md">Kanban</span>
            </button>
          </div>
        </div>
      </div>

      {/* Mobile header */}
      <div className="flex lg:hidden items-start justify-between gap-md">
        <div className="flex flex-col gap-xs min-w-0">
          <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            Application Tracker
          </h1>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Nine pipeline stages, one live list.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void openCreate()}
          className="inline-flex items-center gap-xs h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
        >
          <span className="font-label text-label-md">New</span>
        </button>
      </div>

      {/* New application panel */}
      {createOpen && (
        <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-sm">
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            New application
          </h2>
          {jobsLoading ? (
            <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Loading jobs…
            </span>
          ) : eligibleJobs.length === 0 ? (
            <div className="flex flex-wrap items-center gap-sm">
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Every saved job already has an active application.
              </span>
              <Link
                href="/my-jobs/new"
                className="text-label-md font-label text-light-primary dark:text-dark-primary hover:underline"
              >
                Add a job first
              </Link>
            </div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row gap-sm">
                <select
                  aria-label="Choose a job"
                  value={selectedJobId}
                  onChange={(e) => setSelectedJobId(e.target.value)}
                  className={`${selectClass} h-9 flex-1`}
                >
                  <option value="">Select a job…</option>
                  {eligibleJobs.map((job) => (
                    <option key={job.id} value={job.id}>
                      {job.title} — {job.company}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!selectedJobId || creating}
                  onClick={() => void handleCreate()}
                  className="h-9 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
                >
                  <span className="font-label text-label-lg">
                    {creating ? 'Creating…' : 'Create application'}
                  </span>
                </button>
              </div>
              {createError && (
                <div className="flex flex-wrap items-center gap-sm" role="alert">
                  <span className="text-body-sm text-light-error dark:text-dark-error">
                    {createError}
                  </span>
                  {createConflictId && (
                    <Link
                      href={`/applications/${createConflictId}`}
                      className="text-label-md font-label text-light-primary dark:text-dark-primary hover:underline"
                    >
                      Open the existing application
                    </Link>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* Responsive Search, Filter, Sort */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-sm lg:bg-light-surface-container-lowest dark:lg:bg-dark-surface-container-low lg:border lg:border-light-outline-variant dark:lg:border-dark-outline-variant lg:rounded-md lg:p-md">
        <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-sm">
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search company, position, or location…"
            aria-label="Search applications"
            className={`${inputClass} w-full sm:w-64 h-9 lg:h-8 px-md`}
          />

          <div className="grid grid-cols-2 sm:flex items-center gap-sm">
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'all' | ApplicationStatus)
              }
              className={selectClass}
            >
              <option value="all">All statuses</option>
              {APPLICATION_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {APPLICATION_STATUS_LABELS[status]}
                </option>
              ))}
            </select>

            <select
              aria-label="Sort applications (mobile)"
              value={sort}
              onChange={(e) => setSort(e.target.value as ApplicationSort)}
              className={`${selectClass} lg:hidden`}
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <select
          aria-label="Sort applications"
          value={sort}
          onChange={(e) => setSort(e.target.value as ApplicationSort)}
          className={`${selectClass} hidden lg:block`}
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {error && items.length > 0 && (
        <div
          role="alert"
          className="px-md py-sm rounded border border-light-error/30 dark:border-dark-error/30 bg-light-error-container/40 dark:bg-dark-error-container/40 text-body-sm text-light-error dark:text-dark-error"
        >
          {error}
        </div>
      )}

      {/* Content */}
      {items.length === 0 && !loading ? (
        renderEmpty()
      ) : (
        <>
          {/* Mobile Card List */}
          <div className="lg:hidden bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
            {items.map((app) => (
              <article key={app.id} className="p-lg flex flex-col gap-xs">
                <div className="flex items-center justify-between gap-sm">
                  <Link
                    href={`/applications/${app.id}`}
                    className="font-title text-title-md text-light-primary dark:text-dark-primary hover:underline"
                  >
                    {app.job ? `${app.job.company} · ${app.job.title}` : 'Unknown job'}
                  </Link>
                  <StatusBadge status={app.status} label={app.statusLabel} />
                </div>
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Applied {formatShortDate(app.submittedAt)} · Updated{' '}
                  {formatShortDate(app.updatedAt)} · Last communication{' '}
                  {formatShortDate(app.lastCommunicationAt)}
                </span>
              </article>
            ))}
          </div>

          {/* Desktop Table or Kanban View */}
          {viewMode === 'table' ? (
            <div className="hidden lg:block bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md overflow-x-auto">
              <table className="w-full border-collapse text-left min-w-[840px]">
                <thead className="bg-light-surface-container-low dark:bg-dark-surface-container border-b border-light-outline-variant dark:border-dark-outline-variant">
                  <tr>
                    <th scope="col" className="px-lg py-sm">
                      <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Company &amp; Position
                      </span>
                    </th>
                    <th scope="col" className="px-lg py-sm">
                      <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Applied
                      </span>
                    </th>
                    <th scope="col" className="px-lg py-sm">
                      <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Status
                      </span>
                    </th>
                    <th scope="col" className="px-lg py-sm">
                      <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Last communication
                      </span>
                    </th>
                    <th scope="col" className="px-lg py-sm">
                      <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Updated
                      </span>
                    </th>
                    <th scope="col" className="px-lg py-sm text-right">
                      <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Notes
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                  {items.map((app) => (
                    <tr
                      key={app.id}
                      className="hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors duration-state-change"
                    >
                      <td className="px-lg py-md">
                        <Link
                          href={`/applications/${app.id}`}
                          className="flex flex-col rounded hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
                        >
                          <span className="font-label text-label-lg text-light-primary dark:text-dark-primary">
                            {app.job ? app.job.company : 'Unknown company'}
                          </span>
                          <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {app.job ? app.job.title : 'Job no longer exists'}
                          </span>
                        </Link>
                      </td>
                      <td className="px-lg py-md">
                        <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {formatShortDate(app.submittedAt)}
                        </span>
                      </td>
                      <td className="px-lg py-md">
                        <StatusBadge status={app.status} label={app.statusLabel} />
                      </td>
                      <td className="px-lg py-md">
                        <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {formatShortDate(app.lastCommunicationAt)}
                        </span>
                      </td>
                      <td className="px-lg py-md">
                        <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {formatShortDate(app.updatedAt)}
                        </span>
                      </td>
                      <td className="px-lg py-md text-right">
                        <Link
                          href={`/applications/${app.id}`}
                          className="inline-flex items-center h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                        >
                          <span className="font-label text-label-sm">Open</span>
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="hidden lg:grid grid-cols-5 gap-md overflow-x-auto pb-md">
              {KANBAN_GROUPS.map((group) => {
                const grouped = items.filter((app) =>
                  group.statuses.includes(app.status),
                );
                return (
                  <div
                    key={group.title}
                    className="bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-sm flex flex-col gap-sm min-w-[200px]"
                  >
                    <div className="flex items-center justify-between px-xs">
                      <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                        {group.title}
                      </span>
                      <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {grouped.length}
                      </span>
                    </div>
                    {grouped.length === 0 ? (
                      <span className="p-md rounded border border-dashed border-light-outline-variant dark:border-dark-outline-variant text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        None
                      </span>
                    ) : (
                      grouped.map((app) => (
                        <Link
                          key={app.id}
                          href={`/applications/${app.id}`}
                          className="p-md rounded bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-xs hover:border-light-primary dark:hover:border-dark-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                        >
                          <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                            {app.job ? app.job.company : 'Unknown company'}
                          </span>
                          <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {app.job ? app.job.title : 'Job no longer exists'}
                          </span>
                          <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {app.statusLabel}
                          </span>
                        </Link>
                      ))
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          <div className="flex items-center justify-between gap-md">
            <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {loading ? 'Loading…' : `${items.length} shown`}
            </span>
            {nextCursor && (
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void fetchPage(nextCursor)}
                className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
              >
                {loadingMore ? 'Loading…' : 'Load more'}
              </button>
            )}
          </div>

          {/* Kanban scope note */}
          {viewMode === 'kanban' && (
            <p className="hidden lg:block font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              The board groups the applications loaded so far — use “Load more”
              to include older records.
            </p>
          )}
        </>
      )}
    </div>
  );
}
