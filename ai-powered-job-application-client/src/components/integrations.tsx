'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AiConsentDto,
  GitHubConnectionDto,
  GitHubRepositoryDto,
  GmailSyncStatusDto,
} from '@careerpilot/server/contracts';
import { ApiRequestError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import {
  disconnectGmail,
  fetchGmailSyncStatus,
  gmailBannerFromOutcome,
  GMAIL_AUTHORIZE_URL,
  syncGmail,
} from '@/lib/gmail';
import {
  bannerFromOutcome,
  disconnectGitHub,
  fetchAiConsent,
  fetchGitHubConnection,
  fetchGitHubRepositories,
  githubAuthorizeUrl,
  setGitHubEvidenceSharing,
  setGitHubRepositorySelected,
  syncGitHubRepositories,
  type GitHubBanner,
} from '@/lib/integrations';

const REPO_PAGE_SIZE = 50;

type RepoSelectedFilter = 'all' | 'true' | 'false';

const statusPillConnected = 'bg-success-container text-on-success-container';
const statusPillDisconnected =
  'bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant';

const connectToggleClass = (connected: boolean) =>
  `self-start sm:self-auto h-8 px-md rounded border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change ${
    connected
      ? 'border-light-outline-variant dark:border-dark-outline-variant text-light-error dark:text-dark-error hover:bg-light-error-container dark:hover:bg-dark-error-container'
      : 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary border-transparent hover:opacity-95'
  }`;

const secondaryButtonClass =
  'h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change';

const inputClass =
  'h-8 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change';

/** Safe, human-readable error text from an API failure. */
function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiRequestError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

/** Compact "14 mins ago" style label; falls back to an absolute date. */
function relativeTime(iso: string | null): string {
  if (!iso) return 'never';
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return 'unknown';
  const deltaSeconds = Math.round((timestamp - Date.now()) / 1000);
  const formatter = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ['second', 60],
    ['minute', 60],
    ['hour', 24],
    ['day', 7],
    ['week', 4.35],
    ['month', 12],
  ];
  let value = deltaSeconds;
  for (const [unit, size] of units) {
    if (Math.abs(value) < size) return formatter.format(Math.round(value), unit);
    value /= size;
  }
  return formatter.format(Math.round(value), 'year');
}

/**
 * Integrations workspace: live Gmail sync (Step 23), the **live** GitHub
 * repository-evidence selector (Step 22), and AI provider status. Renders
 * its own sticky header (the live connected count lives there), so the
 * shell topbar stands aside.
 */
export default function Integrations() {
  // --- Gmail: connection + sync status (live, Step 23) --------------------
  const [gmailStatus, setGmailStatus] = useState<GmailSyncStatusDto | null>(null);
  const [gmailLoading, setGmailLoading] = useState(true);
  const [gmailSyncing, setGmailSyncing] = useState(false);
  const [gmailDisconnecting, setGmailDisconnecting] = useState(false);
  const [confirmGmailDisconnect, setConfirmGmailDisconnect] = useState(false);

  const [aiConnected, setAiConnected] = useState(true);

  // --- GitHub: connection status -----------------------------------------
  const [connection, setConnection] = useState<GitHubConnectionDto | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [banner, setBanner] = useState<GitHubBanner | null>(null);

  // --- GitHub: repository cache ------------------------------------------
  const [repositories, setRepositories] = useState<GitHubRepositoryDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [totalCount, setTotalCount] = useState(0);
  const [selectedCount, setSelectedCount] = useState(0);
  const [languages, setLanguages] = useState<string[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  // --- GitHub: filters ----------------------------------------------------
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [language, setLanguage] = useState('');
  const [selectedFilter, setSelectedFilter] = useState<RepoSelectedFilter>('all');

  // --- GitHub: actions ----------------------------------------------------
  const [syncing, setSyncing] = useState(false);
  const [busyRepositoryId, setBusyRepositoryId] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  // D-47: separate AI-sharing consent for selected GitHub metadata.
  const [aiConsent, setAiConsent] = useState<AiConsentDto | null>(null);
  const [githubSharingBusy, setGithubSharingBusy] = useState(false);

  const requestRef = useRef(0);
  const mountedRef = useRef(true);

  const githubConnected = connection?.connected === true;
  const privateAccess = connection?.privateAccess === true;
  const configured = connection?.configured === true;

  const gmailConnection = gmailStatus?.connection ?? null;
  const gmailConnected = gmailConnection?.connected === true;
  const gmailConfigured = gmailConnection?.configured === true;
  const gmailNeedsReconnect = gmailConnection?.status === 'reauth_required';

  const connectedCount = useMemo(() => {
    return [gmailConnected, githubConnected, aiConnected].filter(Boolean).length;
  }, [gmailConnected, githubConnected, aiConnected]);

  /**
   * Reads the OAuth callback result left in the query string, then removes
   * it so a refresh does not replay the banner. Unknown values are dropped
   * by `bannerFromOutcome` instead of being reflected into the page.
   */
  useEffect(() => {
    mountedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get('github');
    const gmailOutcome = params.get('gmail');
    const next = bannerFromOutcome(outcome);
    const gmailNext = gmailBannerFromOutcome(gmailOutcome);
    // Defer to a microtask: the React lint rule forbids synchronous state
    // updates in an effect body (same pattern as the recruiters screen).
    if (next || gmailNext || outcome || gmailOutcome) {
      queueMicrotask(() => {
        if (next) setBanner(next);
        if (gmailNext) setBanner(gmailNext);
        if (outcome || gmailOutcome) {
          window.history.replaceState(null, '', window.location.pathname);
        }
      });
    }
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const handle = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(handle);
  }, [search]);

  // D-47 GitHub-evidence sharing consent (separate from GitHub access).
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      void fetchAiConsent()
        .then((consent) => {
          if (!cancelled) setAiConsent(consent);
        })
        .catch(() => undefined);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleGithubSharing = async (granted: boolean) => {
    if (githubSharingBusy) return;
    setGithubSharingBusy(true);
    try {
      const consent = await setGitHubEvidenceSharing(granted);
      if (mountedRef.current) setAiConsent(consent);
    } catch (error) {
      if (mountedRef.current) {
        setBanner({ tone: 'error', text: errorText(error, 'GitHub evidence sharing could not be updated.') });
      }
    } finally {
      if (mountedRef.current) setGithubSharingBusy(false);
    }
  };

  const refresh = useCallback(async () => {
    const requestId = ++requestRef.current;
    try {
      const status = await fetchGitHubConnection();
      if (!mountedRef.current || requestId !== requestRef.current) return;
      setConnection(status);
      setStatusLoading(false);

      const list = await fetchGitHubRepositories({
        search: debouncedSearch || undefined,
        language: language || undefined,
        selected: selectedFilter === 'all' ? undefined : selectedFilter,
        limit: REPO_PAGE_SIZE,
      });
      if (!mountedRef.current || requestId !== requestRef.current) return;
      setRepositories(list.items);
      setNextCursor(list.nextCursor);
      setTotalCount(list.totalCount);
      setSelectedCount(list.selectedCount);
      setLanguages(list.languages);
      setListError(null);
    } catch (error) {
      if (!mountedRef.current || requestId !== requestRef.current) return;
      // A failed status call still leaves the previous state on screen.
      setListError(errorText(error, 'GitHub repositories could not be loaded.'));
      setStatusLoading(false);
    }
  }, [debouncedSearch, language, selectedFilter]);

  useEffect(() => {
    // Defer to a microtask: the React lint rule forbids synchronous state
    // updates in an effect body, and refresh() sets status/list state.
    queueMicrotask(() => void refresh());
  }, [refresh]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const list = await fetchGitHubRepositories({
        search: debouncedSearch || undefined,
        language: language || undefined,
        selected: selectedFilter === 'all' ? undefined : selectedFilter,
        cursor: nextCursor,
        limit: REPO_PAGE_SIZE,
      });
      if (!mountedRef.current) return;
      setRepositories((previous) => {
        const seen = new Set(previous.map((item) => item.id));
        return [...previous, ...list.items.filter((item) => !seen.has(item.id))];
      });
      setNextCursor(list.nextCursor);
      setTotalCount(list.totalCount);
      setSelectedCount(list.selectedCount);
    } catch (error) {
      if (!mountedRef.current) return;
      setBanner({ tone: 'error', text: errorText(error, 'More repositories could not be loaded.') });
    } finally {
      if (mountedRef.current) setLoadingMore(false);
    }
  };

  const handleSync = async () => {
    if (syncing || !githubConnected) return;
    setSyncing(true);
    setBanner(null);
    try {
      const result = await syncGitHubRepositories();
      const staleNote =
        result.staleCount > 0 ? ` · ${result.staleCount} no longer returned by GitHub` : '';
      const truncatedNote = result.truncated
        ? ' Listing was truncated at the 1,000-repository limit — additional repositories may not be included.'
        : '';
      const rateNote =
        result.rateLimit.remaining !== null
          ? ` GitHub API requests remaining this window: ${result.rateLimit.remaining}${
              result.rateLimit.resetAt ? ` (resets ${formatDateTime(result.rateLimit.resetAt)})` : ''
            }.`
          : '';
      setBanner({
        tone: 'success',
        text: `Synced ${result.syncedCount} repositories${staleNote}.${truncatedNote}${rateNote}`,
      });
      await refresh();
    } catch (error) {
      setBanner({ tone: 'error', text: errorText(error, 'GitHub could not be synchronized.') });
    } finally {
      if (mountedRef.current) setSyncing(false);
    }
  };

  const toggleRepository = async (repository: GitHubRepositoryDto) => {
    if (busyRepositoryId) return;
    const nextSelected = !repository.selected;
    setBusyRepositoryId(repository.id);
    setBanner(null);
    try {
      const updated = await setGitHubRepositorySelected(
        repository.id,
        nextSelected,
        repository.updatedAt,
      );
      if (!mountedRef.current) return;
      setRepositories((previous) =>
        previous.map((item) => (item.id === updated.id ? updated : item)),
      );
      setSelectedCount((count) => Math.max(0, count + (updated.selected ? 1 : -1)));
      // With an active selection filter the row belongs on the other page.
      if (selectedFilter !== 'all') await refresh();
    } catch (error) {
      if (!mountedRef.current) return;
      setBanner({
        tone: 'error',
        text: errorText(error, 'The repository selection could not be saved.'),
      });
    } finally {
      if (mountedRef.current) setBusyRepositoryId(null);
    }
  };

  const handleDisconnect = async () => {
    if (disconnecting) return;
    setDisconnecting(true);
    setBanner(null);
    try {
      const result = await disconnectGitHub();
      if (!mountedRef.current) return;
      setBanner({
        tone: 'info',
        text: `GitHub disconnected. ${result.retainedRepositoryCount} cached repositories and your selections were kept.`,
      });
      setConfirmDisconnect(false);
      await refresh();
    } catch (error) {
      if (!mountedRef.current) return;
      setBanner({ tone: 'error', text: errorText(error, 'GitHub could not be disconnected.') });
    } finally {
      if (mountedRef.current) setDisconnecting(false);
    }
  };

  const loadGmail = useCallback(async () => {
    try {
      const status = await fetchGmailSyncStatus();
      if (!mountedRef.current) return;
      setGmailStatus(status);
    } catch (error) {
      if (!mountedRef.current) return;
      setBanner({
        tone: 'error',
        text: errorText(error, 'Gmail status could not be loaded.'),
      });
    } finally {
      if (mountedRef.current) setGmailLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void loadGmail());
  }, [loadGmail]);

  const handleSyncGmail = async () => {
    if (!gmailConnected || gmailSyncing) return;
    setGmailSyncing(true);
    setBanner(null);
    try {
      const result = await syncGmail();
      if (!mountedRef.current) return;
      if (result.outcome === 'skipped') {
        setBanner({
          tone: 'info',
          text: 'A Gmail sync is already running. Nothing was queued twice.',
        });
      } else {
        setBanner({
          tone: result.outcome === 'partial' ? 'info' : 'success',
          text:
            result.outcome === 'partial'
              ? `Gmail sync partially completed: ${result.counters.added} new, ${result.counters.deduped} already known. Sync again to finish.`
              : `Gmail synced: ${result.counters.added} new, ${result.counters.deduped} already known, ${result.counters.needsReview} need review.`,
        });
      }
      await loadGmail();
    } catch (error) {
      if (!mountedRef.current) return;
      setBanner({
        tone: 'error',
        text: errorText(error, 'Gmail could not be synchronized.'),
      });
      await loadGmail();
    } finally {
      if (mountedRef.current) setGmailSyncing(false);
    }
  };

  const handleDisconnectGmail = async () => {
    if (gmailDisconnecting) return;
    setGmailDisconnecting(true);
    setBanner(null);
    try {
      const result = await disconnectGmail();
      if (!mountedRef.current) return;
      setBanner({
        tone: 'info',
        text: `Gmail disconnected. ${result.retainedCommunicationCount} cached communications were kept for a same-account reconnect.`,
      });
      setConfirmGmailDisconnect(false);
      await loadGmail();
    } catch (error) {
      if (!mountedRef.current) return;
      setBanner({
        tone: 'error',
        text: errorText(error, 'Gmail could not be disconnected.'),
      });
    } finally {
      if (mountedRef.current) setGmailDisconnecting(false);
    }
  };

  const needsReconnect = connection?.status === 'reauth_required';
  const statusPillLabel = statusLoading
    ? '…'
    : needsReconnect
      ? 'Reconnect'
      : githubConnected
        ? 'Connected'
        : 'Disconnected';

  const permissionSummary = privateAccess
    ? 'Read repository metadata · Private repositories (repo)'
    : 'Read-only public repository metadata';

  return (
    <>
      {/* Responsive Sticky Header (owned by this screen: live connected count) */}
      <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between">
        {/* Mobile Header */}
        <div className="flex lg:hidden items-center justify-between w-full">
          <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Integrations
          </span>
          <span className="font-mono text-mono-sm text-success" role="status">
            {connectedCount} connected
          </span>
        </div>

        {/* Desktop Header */}
        <div className="hidden lg:flex items-center justify-between w-full">
          <nav aria-label="Breadcrumb" className="flex items-center gap-sm">
            <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Workspace
            </span>
            <span
              className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
              aria-hidden="true"
            >
              /
            </span>
            <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
              Integrations
            </span>
          </nav>
          <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Credentials encrypted · Never exposed in UI
          </span>
        </div>
      </header>

      <main className="flex-1">
        <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl pb-24 lg:pb-2xl flex flex-col gap-lg lg:gap-xl">
          {/* Desktop Page Heading */}
          <div className="hidden lg:flex flex-col gap-xs">
            <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
              Integrations
            </h1>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Manage Gmail communication sync, GitHub project evidence repositories, and AI
              provider status.
            </p>
          </div>

          {/* 1. Gmail Integration */}
          <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-sm lg:gap-lg">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-sm lg:gap-md lg:border-b lg:border-light-outline-variant dark:lg:border-dark-outline-variant lg:pb-md">
              <div className="flex flex-col gap-xs">
                <div className="flex items-center justify-between sm:justify-start gap-sm">
                  <h2 className="font-title text-title-md lg:font-headline lg:text-headline-md text-light-on-surface dark:text-dark-on-surface">
                    Gmail
                  </h2>
                  <span
                    className={`px-sm py-xs rounded-full text-label-sm font-label ${
                      gmailConnected ? statusPillConnected : statusPillDisconnected
                    }`}
                    role="status"
                  >
                    {gmailLoading
                      ? '…'
                      : gmailConnected
                        ? 'Connected'
                        : gmailNeedsReconnect
                          ? 'Reconnect'
                          : gmailConfigured
                            ? 'Disconnected'
                            : 'Not configured'}
                  </span>
                </div>

                {/* Mobile summary line */}
                <span className="lg:hidden font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {gmailConnected
                    ? `${gmailConnection?.account?.emailAddress ?? 'Gmail account'} · Synced ${relativeTime(gmailConnection?.sync.lastSuccessAt ?? null)}`
                    : gmailNeedsReconnect
                      ? 'Gmail needs reconnecting'
                      : gmailConfigured
                        ? 'No Gmail account connected'
                        : 'Gmail OAuth is not configured on this deployment yet'}
                </span>
                <span className="lg:hidden font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                  15-day initial sync · Manual or scheduled sync
                </span>

                {/* Desktop summary line */}
                <span className="hidden lg:inline font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {!gmailConfigured && !gmailLoading
                    ? 'Gmail OAuth is not configured on this deployment yet'
                    : gmailConnected
                      ? `Account: ${gmailConnection?.account?.emailAddress ?? 'unknown'} · Last successful sync: ${relativeTime(gmailConnection?.sync.lastSuccessAt ?? null)} · ${gmailConnection?.communicationCount ?? 0} cached · ${gmailConnection?.needsReviewCount ?? 0} need review`
                      : gmailNeedsReconnect
                        ? 'Gmail access was revoked or expired · Reconnect to resume sync'
                        : 'Account disconnected · Reconnect to resume inbox & thread sync'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-sm pt-xs sm:pt-0">
                {gmailConnected && !confirmGmailDisconnect && (
                  <button
                    type="button"
                    onClick={() => void handleSyncGmail()}
                    disabled={gmailSyncing || gmailLoading}
                    className="hidden lg:inline-flex items-center h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                  >
                    <span className="font-label text-label-md">
                      {gmailSyncing ? 'Syncing...' : 'Sync now'}
                    </span>
                  </button>
                )}
                {gmailConnected && confirmGmailDisconnect ? (
                  <>
                    <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Disconnect Gmail? Cached messages are kept for a same-account reconnect.
                    </span>
                    <button
                      type="button"
                      disabled={gmailDisconnecting}
                      onClick={() => void handleDisconnectGmail()}
                      className="h-8 px-md rounded border border-light-error/40 dark:border-dark-error/40 text-light-error dark:text-dark-error hover:bg-light-error-container dark:hover:bg-dark-error-container disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                    >
                      <span className="font-label text-label-md">
                        {gmailDisconnecting ? 'Disconnecting…' : 'Confirm disconnect'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={gmailDisconnecting}
                      onClick={() => setConfirmGmailDisconnect(false)}
                      className={secondaryButtonClass}
                    >
                      <span className="font-label text-label-md">Cancel</span>
                    </button>
                  </>
                ) : gmailConnected ? (
                  <button
                    type="button"
                    onClick={() => setConfirmGmailDisconnect(true)}
                    className={connectToggleClass(true)}
                  >
                    <span className="font-label text-label-md">Disconnect</span>
                  </button>
                ) : gmailConfigured ? (
                  <a
                    href={GMAIL_AUTHORIZE_URL}
                    className={`${connectToggleClass(false)} inline-flex items-center`}
                  >
                    <span className="font-label text-label-md">
                      {gmailNeedsReconnect ? 'Reconnect Gmail' : 'Connect Gmail'}
                    </span>
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    className={connectToggleClass(false)}
                  >
                    <span className="font-label text-label-md">Not configured</span>
                  </button>
                )}
              </div>
            </div>

            {/* Desktop Metadata Grid */}
            <div className="hidden lg:grid grid-cols-1 md:grid-cols-3 gap-lg">
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Permissions
                </span>
                <span className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                  Read-only Gmail metadata (`gmail.readonly` only) · No sending permission requested
                </span>
              </div>
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Initial sync policy
                </span>
                <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                  15-day lookback window
                </span>
              </div>
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Sync status &amp; cadence
                </span>
                <span
                  className={`font-mono text-mono-sm ${
                    gmailConnected
                      ? 'text-success'
                      : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                  }`}
                >
                  {gmailLoading
                    ? 'Loading…'
                    : gmailNeedsReconnect
                      ? 'Reconnect required'
                      : gmailConnected
                        ? gmailConnection?.sync.locked
                          ? 'Sync running…'
                          : `Manual sync${gmailConnection?.scheduledSyncConfigured ? ' · Scheduler configured' : ' · Scheduler not configured'} · Last run ${gmailStatus?.lastRun ? `${gmailStatus.lastRun.outcome} · ${relativeTime(gmailStatus.lastRun.finishedAt)}` : 'never'}`
                        : 'Paused'}
                </span>
              </div>
            </div>

            {gmailConfigured && !gmailConnected && !gmailLoading ? (
              <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Blocked by Google with “403: access_denied” / “app is currently
                being tested”? The Google OAuth app is in Testing mode, so only
                accounts listed as test users can authorize: add your Google
                account under Google Auth Platform → Audience → Test users in
                the same project as <span className="font-mono text-mono-sm">GMAIL_OAUTH_CLIENT_ID</span>,
                or publish the app (see docs/DEPLOYMENT.md). In Testing mode the
                refresh token expires every 7 days — reconnect then.
              </p>
            ) : null}
          </section>

          {/* 2. GitHub Integration (live, Step 22) */}
          <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-sm lg:gap-lg">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-sm lg:gap-md lg:border-b lg:border-light-outline-variant dark:lg:border-dark-outline-variant lg:pb-md">
              <div className="flex flex-col gap-xs">
                <div className="flex items-center justify-between sm:justify-start gap-sm">
                  <h2 className="font-title text-title-md lg:font-headline lg:text-headline-md text-light-on-surface dark:text-dark-on-surface">
                    <span className="lg:hidden">
                      GitHub{connection?.account?.login ? ` (@${connection.account.login})` : ''}
                    </span>
                    <span className="hidden lg:inline">GitHub</span>
                  </h2>
                  <span
                    className={`px-sm py-xs rounded-full text-label-sm font-label ${
                      githubConnected ? statusPillConnected : statusPillDisconnected
                    }`}
                    role="status"
                  >
                    {statusPillLabel}
                  </span>
                </div>

                {/* Mobile summary */}
                <span className="lg:hidden font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {githubConnected
                    ? `Evidence repos: ${selectedCount} of ${totalCount} selected`
                    : 'Reconnect GitHub to attach repository evidence.'}
                </span>

                {/* Desktop summary */}
                <span className="hidden lg:inline font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {!configured
                    ? 'GitHub OAuth is not configured on this deployment yet'
                    : githubConnected
                      ? `Account: @${connection?.account?.login ?? 'unknown'} · Permissions: ${permissionSummary} · Last sync: ${
                          connection?.lastSuccessAt
                            ? relativeTime(connection.lastSuccessAt)
                            : 'never'
                        }`
                      : 'Account disconnected · Reconnect to sync repository evidence'}
                </span>

                <span className="hidden lg:block font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {githubConnected
                    ? `${selectedCount} selected for AI evidence · ${totalCount} cached · manual sync only`
                    : 'Public repositories by default · private access needs a second consent'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-sm pt-xs sm:pt-0">
                {githubConnected && (
                  <>
                    <span className="hidden lg:inline font-mono text-mono-sm text-success">
                      {connection?.status === 'reauth_required' ? 'Sync: Reconnect' : 'Sync: Ready'}
                    </span>
                    <button
                      type="button"
                      onClick={handleSync}
                      disabled={syncing || statusLoading}
                      className={`${secondaryButtonClass} hidden lg:inline-flex items-center`}
                    >
                      <span className="font-label text-label-md">
                        {syncing ? 'Syncing...' : 'Sync now'}
                      </span>
                    </button>
                    {!privateAccess && configured && (
                      <a
                        href={githubAuthorizeUrl('private')}
                        className={`${secondaryButtonClass} inline-flex items-center no-underline`}
                      >
                        <span className="font-label text-label-md">Grant private access</span>
                      </a>
                    )}
                  </>
                )}
                {githubConnected ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDisconnect((prev) => !prev)}
                    disabled={disconnecting}
                    className={connectToggleClass(true)}
                  >
                    <span className="font-label text-label-md">Disconnect</span>
                  </button>
                ) : (
                  <a
                    href={githubAuthorizeUrl('public')}
                    className={`${connectToggleClass(false)} inline-flex items-center no-underline ${
                      configured ? '' : 'pointer-events-none opacity-60'
                    }`}
                    aria-disabled={!configured}
                  >
                    <span className="font-label text-label-md">
                      {connection?.status === 'reauth_required' ? 'Reconnect GitHub' : 'Connect GitHub'}
                    </span>
                  </a>
                )}
              </div>
            </div>

            {/* Callback / action banner */}
            {banner && (
              <div
                role={banner.tone === 'error' ? 'alert' : 'status'}
                className={`flex items-center justify-between gap-md px-md py-sm rounded-md border ${
                  banner.tone === 'error'
                    ? 'bg-light-error-container/50 dark:bg-dark-error-container/50 border-light-error/30 dark:border-dark-error/30'
                    : banner.tone === 'success'
                      ? 'bg-success-container/40 border-success/30'
                      : 'bg-light-surface-container-low dark:bg-dark-surface-container border-light-outline-variant dark:border-dark-outline-variant'
                }`}
              >
                <span
                  className={`font-body text-body-sm ${
                    banner.tone === 'error'
                      ? 'text-light-on-error-container dark:text-dark-on-error-container'
                      : 'text-light-on-surface dark:text-dark-on-surface'
                  }`}
                >
                  {banner.text}
                </span>
                <button
                  type="button"
                  onClick={() => setBanner(null)}
                  className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Disconnect confirmation */}
            {confirmDisconnect && githubConnected && (
              <div
                role="alert"
                className="bg-light-error-container/50 dark:bg-dark-error-container/50 border border-light-error/30 dark:border-dark-error/30 rounded-md p-lg flex flex-col gap-sm"
              >
                <span className="font-label text-label-lg text-light-on-error-container dark:text-dark-on-error-container">
                  Disconnect GitHub confirmation
                </span>
                <p className="font-body text-body-sm text-light-on-error-container dark:text-dark-on-error-container">
                  Your access token is revoked at GitHub and the connection is removed. The{' '}
                  {totalCount} cached repositories and your {selectedCount} evidence selections
                  are kept, and no further syncs run.
                </p>
                <div className="flex items-center gap-sm">
                  <button
                    type="button"
                    onClick={handleDisconnect}
                    disabled={disconnecting}
                    className="h-8 px-md rounded border border-transparent bg-light-error dark:bg-dark-error text-light-on-error dark:text-dark-error font-label text-label-md disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                  >
                    {disconnecting ? 'Disconnecting...' : 'Disconnect GitHub'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDisconnect(false)}
                    disabled={disconnecting}
                    className={`${secondaryButtonClass} font-label text-label-md`}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Desktop Metadata Grid */}
            <div className="hidden lg:grid grid-cols-1 md:grid-cols-3 gap-lg">
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Permissions
                </span>
                <span className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                  {permissionSummary}
                </span>
              </div>
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Sync policy
                </span>
                <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                  Manual only · no background jobs
                </span>
              </div>
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Last outcome
                </span>
                <span
                  className={`font-mono text-mono-sm ${
                    githubConnected && connection?.status !== 'reauth_required'
                      ? 'text-success'
                      : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                  }`}
                >
                  {statusLoading
                    ? 'Loading…'
                    : githubConnected
                      ? `${connection?.lastOutcome ?? 'connected'} · ${
                          connection?.consecutiveFailures ?? 0
                        } failures`
                      : connection?.status === 'reauth_required'
                        ? 'Reauthorization required'
                        : 'Not connected'}
                </span>
              </div>
            </div>

            {/* D-47: separate AI-sharing consent for selected repo metadata */}
            <div className="flex flex-col gap-xs border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-md">
              <div className="flex flex-wrap items-center justify-between gap-sm">
                <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                  Share selected repositories with the AI provider
                </span>
                <button
                  type="button"
                  disabled={!aiConsent?.configured || githubSharingBusy}
                  onClick={() =>
                    void toggleGithubSharing(!(aiConsent?.githubEvidenceConsent.granted ?? false))
                  }
                  className={`${secondaryButtonClass} disabled:opacity-60`}
                  aria-label="Toggle GitHub evidence sharing with the AI provider"
                >
                  <span className="font-label text-label-md">
                    {githubSharingBusy
                      ? 'Saving…'
                      : aiConsent?.githubEvidenceConsent.granted
                        ? 'Sharing on — turn off'
                        : 'Sharing off — turn on'}
                  </span>
                </button>
              </div>
              <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Separate from GitHub access and from AI consent: only metadata (name, description,
                language, topics) of repositories you select is shared, always labeled unverified
                supplementary context — never as your verified experience. No source code, URLs or
                tokens are shared. Requires AI consent to be granted for AI features to run at all.
              </span>
            </div>

            {/* Repository selector */}
            <div className="flex flex-col gap-sm">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-sm">
                <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                  Selected repositories for project evidence ({selectedCount} selected)
                </span>
                <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {statusLoading
                    ? 'Loading…'
                    : `${repositories.length} of ${totalCount} shown`}
                </span>
              </div>

              {/* Filters */}
              <div className="flex flex-col sm:flex-row gap-sm">
                <label className="flex flex-col gap-xs sm:flex-1">
                  <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Search repositories
                  </span>
                  <input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="name, owner or description"
                    className={inputClass}
                  />
                </label>
                <label className="flex flex-col gap-xs">
                  <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Language
                  </span>
                  <select
                    value={language}
                    onChange={(event) => setLanguage(event.target.value)}
                    className={inputClass}
                  >
                    <option value="">All languages</option>
                    {languages.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-xs">
                  <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Selection
                  </span>
                  <select
                    value={selectedFilter}
                    onChange={(event) =>
                      setSelectedFilter(event.target.value as RepoSelectedFilter)
                    }
                    className={inputClass}
                  >
                    <option value="all">All repositories</option>
                    <option value="true">Selected only</option>
                    <option value="false">Unselected only</option>
                  </select>
                </label>
              </div>

              {listError && (
                <div
                  role="alert"
                  className="bg-light-error-container/50 dark:bg-dark-error-container/50 border border-light-error/30 dark:border-dark-error/30 rounded-md px-md py-sm font-body text-body-sm text-light-on-error-container dark:text-dark-on-error-container"
                >
                  {listError}
                </div>
              )}

              {/* List */}
              {!listError && statusLoading && (
                <div
                  role="status"
                  className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  Loading repositories…
                </div>
              )}

              {!listError && !statusLoading && repositories.length === 0 && (
                <div className="p-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container flex flex-col gap-xs">
                  <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                    {githubConnected ? 'No repositories match' : 'No cached repositories'}
                  </span>
                  <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {githubConnected
                      ? 'Adjust the filters, or run a sync to refresh the cache from GitHub.'
                      : 'Connect GitHub to fetch the repositories you want to use as AI evidence.'}
                  </span>
                </div>
              )}

              {repositories.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-md">
                  {repositories.map((repository) => {
                    const busy = busyRepositoryId === repository.id;
                    return (
                      <label
                        key={repository.id}
                        className={`p-md rounded border flex items-start gap-sm transition-colors duration-state-change focus-within:ring-2 focus-within:ring-light-primary ${
                          repository.selected
                            ? 'border-light-primary dark:border-dark-primary bg-light-primary-container/25 dark:bg-dark-primary-container/25'
                            : 'border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container'
                        } ${busy ? 'opacity-60' : 'cursor-pointer'}`}
                      >
                        <input
                          type="checkbox"
                          checked={repository.selected}
                          disabled={busy || busyRepositoryId !== null}
                          onChange={() => toggleRepository(repository)}
                          className="mt-xs rounded-sm border-light-outline text-light-primary focus:ring-light-primary dark:border-dark-outline dark:text-dark-primary dark:focus:ring-dark-primary disabled:cursor-not-allowed"
                        />
                        <div className="flex flex-col gap-xs min-w-0">
                          <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface break-words">
                            {repository.fullName}
                            {repository.isPrivate && (
                              <span className="ml-sm px-sm rounded-full bg-light-surface-container dark:bg-dark-surface-container text-label-sm font-label text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                Private
                              </span>
                            )}
                            {repository.stale && (
                              <span className="ml-sm px-sm rounded-full bg-light-error-container/60 dark:bg-dark-error-container/60 text-label-sm font-label text-light-on-error-container dark:text-dark-on-error-container">
                                Not returned by last sync
                              </span>
                            )}
                          </span>
                          <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant break-words">
                            {[
                              repository.language,
                              `${repository.stars} stars`,
                              repository.isFork ? 'fork' : null,
                              repository.isArchived ? 'archived' : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                          {repository.description && (
                            <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant break-words">
                              {repository.description}
                            </span>
                          )}
                          <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {repository.topics.slice(0, 4).join(' · ')}
                            {repository.topics.length > 4 ? ' …' : ''}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              {nextCursor && (
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore}
                  className={`${secondaryButtonClass} self-start font-label text-label-md`}
                >
                  {loadingMore ? 'Loading…' : 'Load more repositories'}
                </button>
              )}

              <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {githubConnected
                  ? `Last successful sync: ${
                      connection?.lastSuccessAt
                        ? `${formatDateTime(connection.lastSuccessAt)} (${relativeTime(connection.lastSuccessAt)})`
                        : 'never'
                    }`
                  : 'Cached list stays readable after a disconnect'}
              </span>
            </div>
          </section>

          {/* 3. AI Provider */}
          <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-sm lg:gap-lg">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-sm lg:gap-md lg:border-b lg:border-light-outline-variant dark:lg:border-dark-outline-variant lg:pb-md">
              <div className="flex flex-col gap-xs">
                <div className="flex items-center justify-between sm:justify-start gap-sm">
                  <h2 className="font-title text-title-md lg:font-headline lg:text-headline-md text-light-on-surface dark:text-dark-on-surface">
                    <span className="lg:hidden">AI Provider (Gemini)</span>
                    <span className="hidden lg:inline">AI Provider</span>
                  </h2>
                  <span
                    className={`px-sm py-xs rounded-full text-label-sm font-label ${
                      aiConnected ? statusPillConnected : statusPillDisconnected
                    }`}
                  >
                    {aiConnected ? (
                      <>
                        <span className="lg:hidden">Operational</span>
                        <span className="hidden lg:inline">Connected</span>
                      </>
                    ) : (
                      'Disconnected'
                    )}
                  </span>
                </div>

                {/* Mobile summary */}
                <span className="lg:hidden font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                  {aiConnected
                    ? 'gemini-2.5-flash · 412 / 1,500 daily quota'
                    : 'Provider disconnected'}
                </span>

                {/* Desktop summary */}
                <span className="hidden lg:inline font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {aiConnected
                    ? 'Provider: Google Gemini · Last health check: 1 min ago'
                    : 'Provider disconnected · Reconnect to enable AI Studio & tailoring'}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setAiConnected((prev) => !prev)}
                className={connectToggleClass(aiConnected)}
              >
                <span className="font-label text-label-md">
                  {aiConnected ? 'Disconnect' : 'Connect Provider'}
                </span>
              </button>
            </div>

            {/* Desktop Metadata Grid */}
            <div className="hidden lg:grid grid-cols-1 md:grid-cols-3 gap-lg">
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Active model
                </span>
                <span className="font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface">
                  gemini-2.5-flash
                </span>
              </div>
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Free quota usage (daily)
                </span>
                <span className="font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  412 / 1,500 requests (27%)
                </span>
              </div>
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Availability status
                </span>
                <span
                  className={`font-mono text-mono-md ${
                    aiConnected
                      ? 'text-success'
                      : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                  }`}
                >
                  {aiConnected ? 'Operational · 99.9%' : 'Offline'}
                </span>
              </div>
            </div>
          </section>
        </div>
      </main>
    </>
  );
}
