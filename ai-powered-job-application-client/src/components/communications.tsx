'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ApplicationSummaryDto,
  CommunicationDetailDto,
  CommunicationDto,
  GmailSyncStatusDto,
  RecruiterSummaryDto,
} from '@careerpilot/server/contracts';
import { GmailTestingHint } from '@/components/gmail-testing-hint';
import { apiFetch, ApiRequestError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import {
  fetchCommunication,
  fetchCommunications,
  fetchUnmatchedCommunications,
  matchCommunication,
  rejectCommunicationMatch,
  type CommunicationQuery,
} from '@/lib/communications';
import {
  disconnectGmail,
  fetchGmailSyncStatus,
  gmailBannerFromOutcome,
  GMAIL_AUTHORIZE_URL,
  syncGmail,
} from '@/lib/gmail';

type FilterKey =
  | 'all'
  | 'needs_review'
  | 'not_confirmed'
  | 'confirmed'
  | 'inbound'
  | 'outbound';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'needs_review', label: 'Needs review' },
  { key: 'not_confirmed', label: 'Not confirmed' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'inbound', label: 'Inbound' },
  { key: 'outbound', label: 'Outbound' },
];

const PAGE_SIZE = 50;

function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiRequestError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function matchPill(item: CommunicationDto): { label: string; className: string } {
  if (item.matchState === 'confirmed') {
    return {
      label: 'Matched',
      className: 'bg-success-container text-on-success-container',
    };
  }
  if (item.matchState === 'needs_review') {
    return {
      label: 'Manual review',
      className: 'bg-warning-container text-on-warning-container',
    };
  }
  return {
    label: 'Unmatched',
    className:
      'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant',
  };
}

function senderLabel(item: CommunicationDto): string {
  return item.fromName ?? item.from ?? 'Unknown sender';
}

function companyLabel(item: CommunicationDto): string {
  return (
    item.recruiter?.company ??
    item.application?.company ??
    item.from.split('@')[1] ??
    '—'
  );
}

/**
 * Communications (live, Step 23): owner-scoped Gmail cache with sync
 * status, manual sync, filters/search, thread detail, and manual
 * match/reject. Renders the same Stitch layout as the former demo screen;
 * all rows are real API data now.
 */
export default function Communications() {
  const [gmailStatus, setGmailStatus] = useState<GmailSyncStatusDto | null>(null);
  const [items, setItems] = useState<CommunicationDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [banner, setBanner] = useState<{ tone: 'success' | 'info' | 'error'; text: string } | null>(null);

  const [selected, setSelected] = useState<CommunicationDetailDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [applications, setApplications] = useState<ApplicationSummaryDto[]>([]);
  const [recruiters, setRecruiters] = useState<RecruiterSummaryDto[]>([]);
  const [matchApplicationId, setMatchApplicationId] = useState('');
  const [matchRecruiterId, setMatchRecruiterId] = useState('');
  const [matchBusy, setMatchBusy] = useState(false);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    const outcome = new URLSearchParams(window.location.search).get('gmail');
    const next = gmailBannerFromOutcome(outcome);
    if (next || outcome) {
      queueMicrotask(() => {
        if (next) setBanner(next);
        if (outcome) window.history.replaceState(null, '', window.location.pathname);
      });
    }
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const handle = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(handle);
  }, [search]);

  const buildQuery = useCallback(
    (cursor?: string): CommunicationQuery => {
      const query: CommunicationQuery = { limit: PAGE_SIZE };
      if (debouncedSearch) query.search = debouncedSearch;
      if (cursor) query.cursor = cursor;
      switch (filter) {
        case 'needs_review':
          query.matchState = 'needs_review';
          break;
        case 'confirmed':
          query.matchState = 'confirmed';
          break;
        case 'inbound':
          query.direction = 'inbound';
          break;
        case 'outbound':
          query.direction = 'outbound';
          break;
        default:
          break;
      }
      return query;
    },
    [debouncedSearch, filter],
  );

  const loadList = useCallback(
    async (cursor?: string) => {
      const query = buildQuery(cursor);
      const result =
        filter === 'not_confirmed'
          ? await fetchUnmatchedCommunications(query)
          : await fetchCommunications(query);
      if (!mountedRef.current) return;
      if (cursor) {
        setItems((previous) => {
          const seen = new Set(previous.map((item) => item.id));
          return [
            ...previous,
            ...result.items.filter((item) => !seen.has(item.id)),
          ];
        });
      } else {
        setItems(result.items);
      }
      setNextCursor(result.nextCursor);
    },
    [buildQuery, filter],
  );

  const loadStatus = useCallback(async () => {
    try {
      const status = await fetchGmailSyncStatus();
      if (mountedRef.current) setGmailStatus(status);
    } catch {
      // Status is supplementary — the list/error state stays authoritative.
    }
  }, []);

  const loadPickers = useCallback(async () => {
    try {
      const [applicationResult, recruiterResult] = await Promise.all([
        apiFetch<{ data: { items: ApplicationSummaryDto[] } }>(
          '/api/v1/applications?limit=50',
        ),
        apiFetch<{ data: { items: RecruiterSummaryDto[] } }>(
          '/api/v1/recruiters?limit=50',
        ),
      ]);
      if (!mountedRef.current) return;
      setApplications(applicationResult.data.items);
      setRecruiters(recruiterResult.data.items);
    } catch {
      // Pickers degrade to free selection via suggestions only.
    }
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      await Promise.all([loadList(), loadStatus(), loadPickers()]);
    } catch (error) {
      if (mountedRef.current) {
        setLoadError(errorText(error, 'Communications could not be loaded.'));
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [loadList, loadPickers, loadStatus]);

  useEffect(() => {
    // Defer to a microtask: reload() sets state synchronously.
    queueMicrotask(() => void reload());
  }, [reload]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      await loadList(nextCursor);
    } catch (error) {
      if (mountedRef.current) {
        setBanner({
          tone: 'error',
          text: errorText(error, 'More communications could not be loaded.'),
        });
      }
    } finally {
      if (mountedRef.current) setLoadingMore(false);
    }
  };

  const openDetail = async (item: CommunicationDto) => {
    setDetailLoading(true);
    try {
      const detail = await fetchCommunication(item.id);
      if (!mountedRef.current) return;
      setSelected(detail);
      setMatchApplicationId(
        detail.matchSuggestion?.applicationId ?? detail.applicationId ?? '',
      );
      setMatchRecruiterId(
        detail.matchSuggestion?.recruiterId ?? detail.recruiterId ?? '',
      );
    } catch (error) {
      if (mountedRef.current) {
        setBanner({
          tone: 'error',
          text: errorText(error, 'This message could not be loaded.'),
        });
      }
    } finally {
      if (mountedRef.current) setDetailLoading(false);
    }
  };

  const handleSync = async () => {
    if (syncing) return;
    setSyncing(true);
    setBanner(null);
    try {
      const result = await syncGmail();
      if (!mountedRef.current) return;
      setBanner(
        result.outcome === 'skipped'
          ? {
              tone: 'info',
              text: 'A Gmail sync is already running. Nothing was queued twice.',
            }
          : {
              tone: result.outcome === 'partial' ? 'info' : 'success',
              text:
                result.outcome === 'partial'
                  ? `Sync partially completed: ${result.counters.added} new, ${result.counters.deduped} already known. Sync again to finish.`
                  : `Synced: ${result.counters.added} new, ${result.counters.deduped} already known, ${result.counters.needsReview} need review.`,
            },
      );
      await reload();
      if (selected && mountedRef.current) {
        await openDetail(selected);
      }
    } catch (error) {
      if (mountedRef.current) {
        setBanner({
          tone: 'error',
          text: errorText(error, 'Gmail could not be synchronized.'),
        });
      }
      await loadStatus();
    } finally {
      if (mountedRef.current) setSyncing(false);
    }
  };

  const handleMatch = async () => {
    if (!selected || matchBusy) return;
    if (!matchApplicationId && !matchRecruiterId) {
      setBanner({ tone: 'error', text: 'Choose an application or a recruiter first.' });
      return;
    }
    setMatchBusy(true);
    setBanner(null);
    try {
      await matchCommunication(selected.id, {
        applicationId: matchApplicationId || null,
        recruiterId: matchRecruiterId || null,
      });
      if (!mountedRef.current) return;
      setBanner({ tone: 'success', text: 'Match confirmed.' });
      await reload();
      await openDetail(selected);
    } catch (error) {
      if (mountedRef.current) {
        setBanner({
          tone: 'error',
          text: errorText(error, 'The match could not be saved.'),
        });
      }
    } finally {
      if (mountedRef.current) setMatchBusy(false);
    }
  };

  const handleReject = async () => {
    if (!selected || matchBusy) return;
    setMatchBusy(true);
    setBanner(null);
    try {
      await rejectCommunicationMatch(selected.id);
      if (!mountedRef.current) return;
      setBanner({ tone: 'info', text: 'Match rejected — message is unmatched again.' });
      await reload();
      await openDetail(selected);
    } catch (error) {
      if (mountedRef.current) {
        setBanner({
          tone: 'error',
          text: errorText(error, 'The match could not be rejected.'),
        });
      }
    } finally {
      if (mountedRef.current) setMatchBusy(false);
    }
  };

  const connection = gmailStatus?.connection ?? null;
  const connected = connection?.connected === true;
  const configured = connection?.configured === true;
  const needsReconnect = connection?.status === 'reauth_required';
  const needsReviewCount = connection?.needsReviewCount ?? 0;

  const filterButtons = useMemo(
    () =>
      FILTERS.map((item) => ({
        ...item,
        label:
          item.key === 'needs_review' && needsReviewCount > 0
            ? `Needs review (${needsReviewCount})`
            : item.label,
      })),
    [needsReviewCount],
  );

  const selectClass =
    'h-9 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary';

  return (
    <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl pb-24 lg:pb-2xl flex flex-col gap-lg lg:gap-xl">
      {/* Desktop Intro Header */}
      <div className="hidden lg:flex flex-col gap-xs">
        <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
          Communications
        </h1>
        <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Gmail threads linked to your applications, plus uncertain matches
          requiring your review. Nothing is linked automatically unless the
          sender or thread is already known.
        </p>
      </div>

      {/* Gmail sync status */}
      <section
        aria-label="Gmail sync status"
        className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-sm lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="flex flex-col gap-xs">
          <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
            {!configured
              ? 'Gmail is not configured on this deployment yet'
              : connected
                ? `Connected · ${connection?.account?.emailAddress ?? 'Gmail account'}`
                : needsReconnect
                  ? 'Gmail needs reconnecting'
                  : 'Gmail is not connected'}
          </span>
          <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {connected
              ? `Last successful sync: ${connection?.sync.lastSuccessAt ? formatDateTime(connection.sync.lastSuccessAt) : 'never'} · ${connection?.communicationCount ?? 0} cached · ${needsReviewCount} need review${gmailStatus?.lastRun ? ` · Last run ${gmailStatus.lastRun.outcome}` : ''}`
              : configured
                ? 'Connect Gmail to sync the last 15 days of messages. Manual sync only — scheduled sync arrives in Step 24.'
                : 'Set the Gmail OAuth environment variables to enable connection.'}
          </span>
          {connection?.sync.locked && (
            <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              A sync is currently running…
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-sm">
          {connected ? (
            <button
              type="button"
              onClick={() => void handleSync()}
              disabled={syncing}
              className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 hover:bg-light-on-primary-container dark:hover:bg-dark-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
            >
              <span className="font-label text-label-md">
                {syncing ? 'Syncing…' : 'Sync now'}
              </span>
            </button>
          ) : configured ? (
            <a
              href={GMAIL_AUTHORIZE_URL}
              className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary inline-flex items-center hover:bg-light-on-primary-container dark:hover:bg-dark-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
            >
              <span className="font-label text-label-md">
                {needsReconnect ? 'Reconnect Gmail' : 'Connect Gmail'}
              </span>
            </a>
          ) : null}
          {connected && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => {
                void (async () => {
                  try {
                    await disconnectGmail();
                    await loadStatus();
                  } catch {
                    // Status reload surfaces the failure state.
                  }
                })();
              }}
              className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-light-error dark:text-dark-error hover:bg-light-error-container dark:hover:bg-dark-error-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
            >
              <span className="font-label text-label-md">Disconnect</span>
            </button>
          )}
        </div>
      </section>

      {configured && !connected ? <GmailTestingHint /> : null}

      {banner && (
        <div
          role={banner.tone === 'error' ? 'alert' : 'status'}
          className={`px-md py-sm rounded-md border text-body-sm ${
            banner.tone === 'error'
              ? 'bg-light-error-container/60 dark:bg-dark-error-container/60 border-light-error/30 text-light-error dark:text-dark-error'
              : banner.tone === 'success'
                ? 'bg-success-container/60 border-success/30 text-on-success-container'
                : 'bg-light-surface-container-low dark:bg-dark-surface-container border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Search + filter pills */}
      <div className="flex flex-col gap-sm">
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search subject, sender, or snippet…"
          aria-label="Search communications"
          className="h-9 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
        />
        <div className="flex items-center gap-xs overflow-x-auto lg:flex-wrap pb-xs lg:pb-0">
          {filterButtons.map((btn) => {
            const isActive = filter === btn.key;
            return (
              <button
                key={btn.key}
                type="button"
                aria-pressed={isActive}
                onClick={() => setFilter(btn.key)}
                className={`h-7 px-sm rounded shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change ${
                  isActive
                    ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary'
                    : 'border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
                }`}
              >
                <span className="font-label text-label-sm">{btn.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <div
          role="status"
          className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          Loading communications…
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl flex flex-col items-center text-center gap-md"
        >
          <span className="font-title text-title-md text-light-error dark:text-dark-error">
            {loadError}
          </span>
          <button
            type="button"
            onClick={() => void reload()}
            className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl flex flex-col items-center text-center gap-sm">
          <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            No communications here yet
          </span>
          <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {connected
              ? 'Nothing matches this filter. Try another filter, or sync again.'
              : 'Connect Gmail and run a sync to import the last 15 days of messages.'}
          </span>
        </div>
      ) : (
        <>
          {/* Mobile Card List */}
          <div className="lg:hidden bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
            {items.map((item) => {
              const pill = matchPill(item);
              const isSelected = selected?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void openDetail(item)}
                  aria-pressed={isSelected}
                  className={`w-full text-left p-lg flex flex-col gap-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                    item.matchState === 'needs_review' ? 'bg-warning-container/25' : ''
                  }`}
                >
                  <span className="flex items-center justify-between gap-sm w-full">
                    <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                      {senderLabel(item)} · {companyLabel(item)}
                    </span>
                    <span
                      className={`px-sm py-xs rounded-full text-label-sm font-label shrink-0 ${pill.className}`}
                    >
                      {pill.label}
                    </span>
                  </span>
                  <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                    {item.subject || '(no subject)'}
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {item.direction} · {formatDateTime(item.internalDate)}
                    {item.application
                      ? ` · ${item.application.jobTitle ?? 'Application'}`
                      : ''}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="hidden lg:block bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md overflow-x-auto">
            <table className="w-full border-collapse text-left min-w-[900px]">
              <thead className="bg-light-surface-container-low dark:bg-dark-surface-container border-b border-light-outline-variant dark:border-dark-outline-variant">
                <tr>
                  <th scope="col" className="px-lg py-sm">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Recruiter &amp; Company
                    </span>
                  </th>
                  <th scope="col" className="px-lg py-sm">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Subject
                    </span>
                  </th>
                  <th scope="col" className="px-lg py-sm">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Related application
                    </span>
                  </th>
                  <th scope="col" className="px-lg py-sm">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Direction
                    </span>
                  </th>
                  <th scope="col" className="px-lg py-sm">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Match status
                    </span>
                  </th>
                  <th scope="col" className="px-lg py-sm text-right">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Date
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {items.map((item) => {
                  const pill = matchPill(item);
                  const isSelected = selected?.id === item.id;
                  return (
                    <tr
                      key={item.id}
                      onClick={() => void openDetail(item)}
                      className={`cursor-pointer ${
                        item.matchState === 'needs_review'
                          ? 'bg-warning-container/25'
                          : 'hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors duration-state-change'
                        } ${isSelected ? 'outline outline-1 outline-light-primary dark:outline-dark-primary' : ''}`}
                    >
                      <td className="px-lg py-md">
                        <span className="flex flex-col">
                          <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                            {senderLabel(item)}
                          </span>
                          <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {companyLabel(item)}
                          </span>
                        </span>
                      </td>
                      <td className="px-lg py-md">
                        <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                          {item.subject || '(no subject)'}
                        </span>
                      </td>
                      <td className="px-lg py-md">
                        <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                          {item.application
                            ? `${item.application.jobTitle ?? 'Application'} · ${item.application.company ?? ''}`
                            : item.matchState === 'confirmed'
                              ? '—'
                              : 'Review needed'}
                        </span>
                      </td>
                      <td className="px-lg py-md">
                        <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant capitalize">
                          {item.direction}
                        </span>
                      </td>
                      <td className="px-lg py-md">
                        <span
                          className={`px-sm py-xs rounded-full text-label-sm font-label ${pill.className}`}
                        >
                          {pill.label}
                        </span>
                      </td>
                      <td className="px-lg py-md text-right">
                        <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {formatDateTime(item.internalDate)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {nextCursor && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadMore()}
              className="self-center h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
            >
              <span className="font-label text-label-md">
                {loadingMore ? 'Loading…' : 'Load more'}
              </span>
            </button>
          )}
        </>
      )}

      {/* Detail / thread / manual match */}
      {detailLoading && (
        <div role="status" className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Loading message…
        </div>
      )}
      {selected && !detailLoading && (
        <section
          aria-label="Communication detail"
          className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-md"
        >
          <div className="flex flex-col gap-xs">
            <span className="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {selected.direction} · {formatDateTime(selected.internalDate)}
              {selected.deletedInGmail ? ' · Deleted in Gmail (kept locally)' : ''}
            </span>
            <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              {selected.subject || '(no subject)'}
            </h2>
            <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              From {selected.fromName ? `${selected.fromName} <${selected.from}>` : selected.from}
              {selected.to.length > 0 ? ` · To: ${selected.to.join(', ')}` : ''}
              {selected.cc.length > 0 ? ` · Cc: ${selected.cc.join(', ')}` : ''}
            </span>
          </div>

          {selected.snippet && (
            <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface whitespace-pre-line">
              {selected.snippet}
            </p>
          )}

          {selected.attachmentMeta.length > 0 && (
            <div className="flex flex-col gap-xs">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Attachments (metadata only)
              </span>
              {selected.attachmentMeta.map((attachment) => (
                <span
                  key={`${attachment.name}-${attachment.sizeBytes}`}
                  className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  {attachment.name} · {attachment.mimeType} · {attachment.sizeBytes} bytes
                </span>
              ))}
            </div>
          )}

          {selected.matchSuggestion && (
            <div
              role="status"
              className="p-md rounded bg-warning-container/50 border border-warning/30 flex flex-col gap-xs"
            >
              <span className="font-label text-label-md text-on-warning-container">
                Suggested match — confirm before linking
              </span>
              <p className="font-body text-body-sm text-on-warning-container">
                {selected.matchSuggestion.reason}
              </p>
            </div>
          )}

          <div className="flex flex-col gap-sm lg:flex-row lg:items-end">
            <label className="flex flex-col gap-xs flex-1">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Application
              </span>
              <select
                value={matchApplicationId}
                onChange={(event) => setMatchApplicationId(event.target.value)}
                className={selectClass}
              >
                <option value="">No application</option>
                {applications.map((application) => (
                  <option key={application.id} value={application.id}>
                    {application.job?.title ?? 'Application'} · {application.job?.company ?? '—'}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-xs flex-1">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Recruiter (optional)
              </span>
              <select
                value={matchRecruiterId}
                onChange={(event) => setMatchRecruiterId(event.target.value)}
                className={selectClass}
              >
                <option value="">None / from application</option>
                {recruiters.map((recruiter) => (
                  <option key={recruiter.id} value={recruiter.id}>
                    {recruiter.fullName} · {recruiter.company}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center gap-sm">
              <button
                type="button"
                disabled={matchBusy}
                onClick={() => void handleMatch()}
                className="h-9 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 hover:bg-light-on-primary-container dark:hover:bg-dark-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
              >
                <span className="font-label text-label-lg">
                  {matchBusy ? 'Saving…' : 'Confirm match'}
                </span>
              </button>
              <button
                type="button"
                disabled={matchBusy}
                onClick={() => void handleReject()}
                className="h-9 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
              >
                <span className="font-label text-label-md">Reject match</span>
              </button>
            </div>
          </div>

          {selected.thread.length > 1 && (
            <div className="flex flex-col gap-sm pt-md border-t border-light-outline-variant dark:border-dark-outline-variant">
              <h3 className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Thread ({selected.thread.length} messages)
              </h3>
              <ol className="flex flex-col gap-xs">
                {selected.thread.map((threadItem) => (
                  <li
                    key={threadItem.id}
                    className={`p-sm rounded border text-body-sm ${
                      threadItem.id === selected.id
                        ? 'border-light-primary dark:border-dark-primary bg-light-primary-container/30 dark:bg-dark-primary-container/30 text-light-on-surface dark:text-dark-on-surface'
                        : 'border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant'
                    }`}
                  >
                    <span className="font-label text-label-sm">
                      {senderLabel(threadItem)} · {formatDateTime(threadItem.internalDate)}
                    </span>
                    <span className="block">{threadItem.subject || '(no subject)'}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
