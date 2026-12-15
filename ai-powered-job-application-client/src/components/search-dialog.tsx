'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type {
  ApplicationSummaryDto,
  DocumentSummaryDto,
  JobSummaryDto,
  RecruiterSummaryDto,
} from '@careerpilot/server/contracts';
import { apiFetch } from '@/lib/api';
import { SearchIcon } from './icons';

const QUICK_LINKS = [
  { label: 'Overview dashboard', href: '/', type: 'Page' },
  { label: 'My Jobs', href: '/my-jobs', type: 'Page' },
  { label: 'Applications', href: '/applications', type: 'Page' },
  { label: 'Recruiters', href: '/recruiters', type: 'Page' },
  { label: 'Documents', href: '/documents', type: 'Page' },
  { label: 'Follow-ups', href: '/follow-ups', type: 'Page' },
  { label: 'Communications', href: '/communications', type: 'Page' },
  { label: 'Integrations', href: '/integrations', type: 'Page' },
  { label: 'Profile & base resume', href: '/profile', type: 'Page' },
  { label: 'Workspace settings', href: '/settings', type: 'Page' },
];

interface SearchResult {
  label: string;
  type: string;
  href: string;
}

interface SearchResults {
  applications: SearchResult[];
  jobs: SearchResult[];
  recruiters: SearchResult[];
  documents: SearchResult[];
}

const EMPTY_RESULTS: SearchResults = {
  applications: [],
  jobs: [],
  recruiters: [],
  documents: [],
};

/** Open the global search dialog (same getElementById pattern as the mobile drawer). */
export function openSearchDialog() {
  const dialog = document.getElementById('search-dialog');
  if (dialog instanceof HTMLDialogElement && !dialog.open) {
    dialog.showModal();
    document.getElementById('command-search-input')?.focus();
  }
}

/**
 * Global search command modal: live server-side search across applications,
 * jobs and recruiters (each list API already supports `?search=`), plus the
 * document library filtered client-side (its list API has no search param).
 * Keyboard: ↑/↓ to move, Enter to open, ⌘K/Ctrl+K anywhere to open, Esc to close.
 */
export default function SearchDialog() {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestIdRef = useRef(0);
  const documentsRef = useRef<DocumentSummaryDto[] | null>(null);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResults>(EMPTY_RESULTS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const trimmed = query.trim();
  const flatResults: SearchResult[] =
    trimmed === ''
      ? QUICK_LINKS
      : [
          ...results.applications,
          ...results.jobs,
          ...results.recruiters,
          ...results.documents,
        ];

  const close = useCallback(() => dialogRef.current?.close(), []);

  const openResult = useCallback(
    (result: SearchResult) => {
      close();
      router.push(result.href);
    },
    [close, router],
  );

  // ⌘K / Ctrl+K opens search from anywhere in the authenticated shell.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        openSearchDialog();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // Debounced live search; stale responses are dropped by request id.
  useEffect(() => {
    if (trimmed === '') {
      queueMicrotask(() => {
        setResults(EMPTY_RESULTS);
        setLoading(false);
        setError(null);
        setActiveIndex(0);
      });
      return;
    }
    const requestId = ++requestIdRef.current;
    const timer = setTimeout(() => {
      setLoading(true);
      const encoded = encodeURIComponent(trimmed);
      const documentSearch = async (): Promise<SearchResult[]> => {
        if (documentsRef.current === null) {
          const result = await apiFetch<{
            data: { items: DocumentSummaryDto[] };
          }>('/api/v1/documents?limit=50');
          documentsRef.current = result.data.items;
        }
        const needle = trimmed.toLowerCase();
        return documentsRef.current
          .filter(
            (doc) =>
              doc.originalName?.toLowerCase().includes(needle) ||
              doc.kindLabel.toLowerCase().includes(needle),
          )
          .slice(0, 5)
          .map((doc) => ({
            label: doc.originalName ?? doc.kindLabel,
            type: 'Document',
            href: '/documents',
          }));
      };

      void Promise.allSettled([
        apiFetch<{ data: { items: ApplicationSummaryDto[] } }>(
          `/api/v1/applications?search=${encoded}&limit=5`,
        ),
        apiFetch<{ data: { items: JobSummaryDto[] } }>(
          `/api/v1/jobs?search=${encoded}&limit=5`,
        ),
        apiFetch<{ data: { items: RecruiterSummaryDto[] } }>(
          `/api/v1/recruiters?search=${encoded}&limit=5`,
        ),
        documentSearch(),
      ]).then(([applications, jobs, recruiters, documents]) => {
        if (requestId !== requestIdRef.current) return;
        const fulfilled = <T,>(r: PromiseSettledResult<T>): T | null =>
          r.status === 'fulfilled' ? r.value : null;
        const appData = fulfilled(applications);
        const jobData = fulfilled(jobs);
        const recruiterData = fulfilled(recruiters);
        const documentData = fulfilled(documents);
        setResults({
          applications: (appData?.data.items ?? []).map((app) => ({
            label: app.job
              ? `${app.job.company} — ${app.job.title}`
              : 'Application',
            type: 'Application',
            href: `/applications/${app.id}`,
          })),
          jobs: (jobData?.data.items ?? []).map((job) => ({
            label: `${job.title} — ${job.company}`,
            type: 'Job',
            href: `/my-jobs/${job.id}`,
          })),
          recruiters: (recruiterData?.data.items ?? []).map((recruiter) => ({
            label: `${recruiter.fullName} — ${recruiter.company}`,
            type: 'Recruiter',
            href: `/recruiters/${recruiter.id}`,
          })),
          documents: documentData ?? [],
        });
        setError(
          appData || jobData || recruiterData || documentData
            ? null
            : 'Search is unavailable right now.',
        );
        setActiveIndex(0);
        setLoading(false);
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [trimmed]);

  function onInputKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((i) =>
        flatResults.length ? (i + 1) % flatResults.length : 0,
      );
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((i) =>
        flatResults.length
          ? (i - 1 + flatResults.length) % flatResults.length
          : 0,
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const result = flatResults[activeIndex];
      if (result) openResult(result);
    }
  }

  const rowClass = (active: boolean) =>
    `px-sm py-sm rounded flex items-center justify-between gap-sm text-left w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change ${
      active
        ? 'bg-light-surface-container-low dark:bg-dark-surface-container'
        : 'hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container'
    }`;

  const renderGroup = (title: string, group: SearchResult[], offset: number) =>
    group.length > 0 ? (
      <li key={title}>
        <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant px-sm py-xs">
          {title}
        </p>
        <ul className="flex flex-col">
          {group.map((item, i) => (
            <li key={`${item.href}-${item.label}`} role="option" id={`search-result-${offset + i}`} aria-selected={activeIndex === offset + i}>
              <button
                type="button"
                className={rowClass(activeIndex === offset + i)}
                onMouseEnter={() => setActiveIndex(offset + i)}
                onClick={() => openResult(item)}
              >
                <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                  {item.label}
                </span>
                <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                  {item.type}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </li>
    ) : null;

  const applicationsOffset = 0;
  const jobsOffset = applicationsOffset + results.applications.length;
  const recruitersOffset = jobsOffset + results.jobs.length;
  const documentsOffset = recruitersOffset + results.recruiters.length;

  return (
    <dialog
      id="search-dialog"
      ref={dialogRef}
      aria-label="Global search"
      onClick={(e) => {
        if (e.target === dialogRef.current) close();
      }}
      className="w-full max-w-xl rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-0 shadow-xl backdrop:bg-light-scrim/35"
    >
      <div className="flex items-center gap-sm px-lg py-md border-b border-light-outline-variant dark:border-dark-outline-variant">
        <SearchIcon className="w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
        <input
          id="command-search-input"
          ref={inputRef}
          type="search"
          role="combobox"
          aria-expanded={flatResults.length > 0}
          aria-controls="search-results"
          aria-activedescendant={
            flatResults[activeIndex]
              ? `search-result-${activeIndex}`
              : undefined
          }
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onInputKeyDown}
          placeholder="Search applications, jobs, recruiters, documents, or jump to view…"
          className="w-full border-0 bg-transparent font-body text-body-md text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:ring-0 focus:outline-none p-0"
        />
        <button
          id="close-search-btn"
          type="button"
          onClick={close}
          className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant px-xs py-xs rounded-sm shrink-0"
        >
          ESC
        </button>
      </div>
      <div className="p-sm max-h-96 overflow-y-auto">
        {trimmed === '' ? (
          <>
            <p className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant px-sm py-xs">
              Jump to
            </p>
            <ul id="search-results" role="listbox" className="flex flex-col">
              {QUICK_LINKS.map((item, i) => (
                <li key={item.href} role="option" id={`search-result-${i}`} aria-selected={activeIndex === i}>
                  <button
                    type="button"
                    className={rowClass(activeIndex === i)}
                    onMouseEnter={() => setActiveIndex(i)}
                    onClick={() => openResult(item)}
                  >
                    <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                      {item.label}
                    </span>
                    <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {item.type}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : loading ? (
          <p role="status" className="px-sm py-md font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Searching…
          </p>
        ) : error ? (
          <p role="alert" className="px-sm py-md font-body text-body-sm text-light-error dark:text-dark-error">
            {error}
          </p>
        ) : flatResults.length === 0 ? (
          <p className="px-sm py-md font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            No results for “{trimmed}”.
          </p>
        ) : (
          <ul id="search-results" role="listbox" className="flex flex-col">
            {renderGroup('Applications', results.applications, applicationsOffset)}
            {renderGroup('Jobs', results.jobs, jobsOffset)}
            {renderGroup('Recruiters', results.recruiters, recruitersOffset)}
            {renderGroup('Documents', results.documents, documentsOffset)}
          </ul>
        )}
      </div>
    </dialog>
  );
}
