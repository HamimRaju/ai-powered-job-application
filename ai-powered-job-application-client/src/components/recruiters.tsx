'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  RECRUITER_VERIFICATION_LABELS,
  RECRUITER_VERIFICATION_STATUSES,
  type RecruiterDetailDto,
  type RecruiterSort,
  type RecruiterSummaryDto,
  type RecruiterVerificationStatus,
} from '@careerpilot/server/contracts';
import { apiFetch } from '@/lib/api';
import { formatShortDate } from '@/lib/format';
import RecruiterForm, { type RecruiterFormValues } from './recruiter-form';

const PAGE_SIZE = 20;

const SORT_OPTIONS: { value: RecruiterSort; label: string }[] = [
  { value: 'created_desc', label: 'Recently added' },
  { value: 'name_asc', label: 'Name (A–Z)' },
  { value: 'company_asc', label: 'Company' },
  { value: 'last_contacted_desc', label: 'Last contacted' },
];

const VERIFICATION_BADGE_STYLES: Record<RecruiterVerificationStatus, string> = {
  unverified:
    'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant',
  user_confirmed:
    'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  verified_work_email: 'bg-success-container text-on-success-container',
  stale: 'bg-warning-container text-on-warning-container',
};

const inputClass =
  'rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none';

const selectClass = `${inputClass} h-8 px-sm`;

export function VerificationBadge({
  status,
  label,
}: {
  status: RecruiterVerificationStatus;
  label: string;
}) {
  return (
    <span
      className={`px-sm py-xs rounded-full text-label-sm font-label ${VERIFICATION_BADGE_STYLES[status]}`}
    >
      {label}
    </span>
  );
}

/**
 * Recruiters directory: server-side search / company / verification filters,
 * sorting and cursor pagination over a responsive table (desktop) and card
 * list (mobile), with an inline manual-entry form (W7.1).
 */
export default function Recruiters() {
  const router = useRouter();

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [companyInput, setCompanyInput] = useState('');
  const [company, setCompany] = useState('');
  const [verification, setVerification] = useState<'all' | RecruiterVerificationStatus>('all');
  const [sort, setSort] = useState<RecruiterSort>('created_desc');

  const [items, setItems] = useState<RecruiterSummaryDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const [createOpen, setCreateOpen] = useState(false);

  // Debounce free-text inputs before they reach the server.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => {
    const timer = setTimeout(() => setCompany(companyInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [companyInput]);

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
        if (company) params.set('company', company);
        if (verification !== 'all') params.set('verificationStatus', verification);
        if (cursor) params.set('cursor', cursor);
        const result = await apiFetch<{
          data: { items: RecruiterSummaryDto[]; nextCursor: string | null };
        }>(`/api/v1/recruiters?${params.toString()}`);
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
    [search, company, verification, sort],
  );

  useEffect(() => {
    // Defer to a microtask: the React lint rule forbids synchronous state
    // updates in an effect body, and fetchPage() sets the loading state.
    queueMicrotask(() => void fetchPage());
  }, [fetchPage]);

  const handleCreate = useCallback(
    async (values: RecruiterFormValues, options?: { acknowledgeDuplicate?: boolean }) => {
      const body: Record<string, unknown> = {
        fullName: values.fullName,
        company: values.company,
        contactSource: values.contactSource,
      };
      if (values.designation) body.designation = values.designation;
      if (values.email) body.email = values.email;
      if (values.linkedinUrl) body.linkedinUrl = values.linkedinUrl;
      if (values.notes) body.notes = values.notes;
      if (options?.acknowledgeDuplicate) body.acknowledgeDuplicate = true;

      const result = await apiFetch<{ data: RecruiterDetailDto }>(
        '/api/v1/recruiters',
        { method: 'POST', body: JSON.stringify(body) },
      );
      router.push(`/recruiters/${result.data.id}`);
    },
    [router],
  );

  const hasFilters =
    search !== '' || company !== '' || verification !== 'all';

  const renderEmpty = () => {
    if (loading) {
      return (
        <div
          role="status"
          className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          Loading recruiters…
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
            {hasFilters ? 'No matching recruiters' : 'No recruiters yet'}
          </h2>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {hasFilters
              ? 'Adjust your search or filters to see more results.'
              : 'Save hiring contacts you find on careers pages, referrals or emails — they link to your applications.'}
          </p>
        </div>
        {!hasFilters && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-xs h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">Add recruiter</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl pb-24 lg:pb-2xl flex flex-col gap-lg lg:gap-xl">
      {/* Desktop Page Intro */}
      <div className="hidden lg:flex flex-row items-end justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            Recruiters
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Hiring contacts you save, with their linked applications.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen((open) => !open)}
          className="inline-flex items-center gap-xs h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
        >
          <span className="font-label text-label-lg">Add recruiter</span>
        </button>
      </div>

      {/* Mobile header */}
      <div className="flex lg:hidden items-start justify-between gap-md">
        <div className="flex flex-col gap-xs min-w-0">
          <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            Recruiters
          </h1>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Your saved hiring contacts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen((open) => !open)}
          className="inline-flex items-center gap-xs h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
        >
          <span className="font-label text-label-md">Add</span>
        </button>
      </div>

      {/* Inline manual-entry form (W7.1) */}
      {createOpen && (
        <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-sm">
          <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Add recruiter
          </h2>
          <RecruiterForm
            request={handleCreate}
            submitLabel="Save recruiter"
            onCancel={() => setCreateOpen(false)}
          />
        </section>
      )}

      {/* Responsive Search, Filter, Sort Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-sm lg:bg-light-surface-container-lowest dark:lg:bg-dark-surface-container-low lg:border lg:border-light-outline-variant dark:lg:border-dark-outline-variant lg:rounded-md lg:p-md">
        <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-sm">
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search recruiter or company…"
            aria-label="Search recruiters"
            className={`${inputClass} w-full sm:w-56 h-9 lg:h-8 px-md`}
          />
          <input
            type="search"
            value={companyInput}
            onChange={(e) => setCompanyInput(e.target.value)}
            placeholder="Company…"
            aria-label="Filter by company"
            className={`${inputClass} w-full sm:w-40 h-9 lg:h-8 px-md`}
          />

          <div className="grid grid-cols-2 sm:flex items-center gap-sm">
            <select
              aria-label="Filter by verification status"
              value={verification}
              onChange={(e) =>
                setVerification(
                  e.target.value as 'all' | RecruiterVerificationStatus,
                )
              }
              className={selectClass}
            >
              <option value="all">All contacts</option>
              {RECRUITER_VERIFICATION_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {RECRUITER_VERIFICATION_LABELS[status]}
                </option>
              ))}
            </select>

            <select
              aria-label="Sort recruiters (mobile)"
              value={sort}
              onChange={(e) => setSort(e.target.value as RecruiterSort)}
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
          aria-label="Sort recruiters"
          value={sort}
          onChange={(e) => setSort(e.target.value as RecruiterSort)}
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
            {items.map((recruiter) => (
              <article key={recruiter.id} className="p-lg flex flex-col gap-xs">
                <div className="flex items-center justify-between gap-sm">
                  <Link
                    href={`/recruiters/${recruiter.id}`}
                    className="font-title text-title-md text-light-primary dark:text-dark-primary hover:underline"
                  >
                    {recruiter.fullName}
                  </Link>
                  <VerificationBadge
                    status={recruiter.verificationStatus}
                    label={recruiter.verificationStatusLabel}
                  />
                </div>
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {recruiter.designation
                    ? `${recruiter.designation} · ${recruiter.company}`
                    : recruiter.company}
                </span>
                {recruiter.email && (
                  <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                    {recruiter.email}
                  </span>
                )}
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {recruiter.applicationCount} application
                  {recruiter.applicationCount === 1 ? '' : 's'} · Last contacted{' '}
                  {formatShortDate(recruiter.lastContactedAt)}
                </span>
              </article>
            ))}
          </div>

          {/* Desktop Recruiters Table */}
          <div className="hidden lg:block bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md overflow-x-auto">
            <table className="w-full border-collapse text-left min-w-[880px]">
              <thead className="bg-light-surface-container-low dark:bg-dark-surface-container border-b border-light-outline-variant dark:border-dark-outline-variant">
                <tr>
                  <th scope="col" className="px-lg py-sm">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Recruiter
                    </span>
                  </th>
                  <th scope="col" className="px-lg py-sm">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Company
                    </span>
                  </th>
                  <th scope="col" className="px-lg py-sm">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Email
                    </span>
                  </th>
                  <th scope="col" className="px-lg py-sm">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Verification
                    </span>
                  </th>
                  <th scope="col" className="px-lg py-sm">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Applications
                    </span>
                  </th>
                  <th scope="col" className="px-lg py-sm text-right">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Last contacted
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {items.map((recruiter) => (
                  <tr
                    key={recruiter.id}
                    className="hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors duration-state-change"
                  >
                    <td className="px-lg py-md">
                      <div className="flex flex-col">
                        <Link
                          href={`/recruiters/${recruiter.id}`}
                          className="font-label text-label-lg text-light-primary dark:text-dark-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded"
                        >
                          {recruiter.fullName}
                        </Link>
                        <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {recruiter.designation ?? '—'}
                        </span>
                      </div>
                    </td>
                    <td className="px-lg py-md">
                      <span className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                        {recruiter.company}
                      </span>
                    </td>
                    <td className="px-lg py-md">
                      {recruiter.email ? (
                        <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                          {recruiter.email}
                        </span>
                      ) : (
                        <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          —
                        </span>
                      )}
                    </td>
                    <td className="px-lg py-md">
                      <VerificationBadge
                        status={recruiter.verificationStatus}
                        label={recruiter.verificationStatusLabel}
                      />
                    </td>
                    <td className="px-lg py-md">
                      <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {recruiter.applicationCount}
                      </span>
                    </td>
                    <td className="px-lg py-md text-right">
                      <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {formatShortDate(recruiter.lastContactedAt)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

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
        </>
      )}
    </div>
  );
}
