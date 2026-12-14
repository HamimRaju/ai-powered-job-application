'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  JobSort,
  JobSummaryDto,
  JobWorkMode,
} from '@careerpilot/server/contracts';
import { apiFetch } from '@/lib/api';
import MyJobsDesktop from './my-jobs-desktop';
import MyJobsMobile from './my-jobs-mobile';

/** Shared server-query state handed to both responsive layouts. */
export type JobsQueryProps = {
  jobs: JobSummaryDto[];
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  search: string;
  onSearchChange: (value: string) => void;
  workMode: 'all' | JobWorkMode;
  onWorkModeChange: (value: 'all' | JobWorkMode) => void;
  sort: JobSort;
  onSortChange: (value: JobSort) => void;
  nextCursor: string | null;
  onLoadMore: () => void;
  onRetry: () => void;
  hasFilters: boolean;
};

const PAGE_SIZE = 20;

/**
 * Fetches the live jobs list once for the My Jobs screen and renders both
 * responsive layouts from the same server-backed query state (search and
 * filters run server-side; pagination is cursor-based).
 */
export default function MyJobsView() {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [workMode, setWorkMode] = useState<'all' | JobWorkMode>('all');
  const [sort, setSort] = useState<JobSort>('created_desc');

  const [items, setItems] = useState<JobSummaryDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  // Debounce free-text search before it reaches the server.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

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
        if (workMode !== 'all') params.set('workMode', workMode);
        if (cursor) params.set('cursor', cursor);
        const result = await apiFetch<{
          data: { items: JobSummaryDto[]; nextCursor: string | null };
        }>(`/api/v1/jobs?${params.toString()}`);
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
    [search, workMode, sort],
  );

  useEffect(() => {
    // Defer to a microtask: the React lint rule forbids synchronous state
    // updates in an effect body, and fetchPage() sets the loading state.
    queueMicrotask(() => void fetchPage());
  }, [fetchPage]);

  const loadMore = useCallback(() => {
    if (nextCursor) void fetchPage(nextCursor);
  }, [nextCursor, fetchPage]);

  const retry = useCallback(() => {
    void fetchPage();
  }, [fetchPage]);

  const props: JobsQueryProps = {
    jobs: items,
    loading,
    loadingMore,
    error,
    search: searchInput,
    onSearchChange: setSearchInput,
    workMode,
    onWorkModeChange: setWorkMode,
    sort,
    onSortChange: setSort,
    nextCursor,
    onLoadMore: loadMore,
    onRetry: retry,
    hasFilters: search !== '' || workMode !== 'all',
  };

  return (
    <>
      {/* Mobile content (< lg) */}
      <MyJobsMobile {...props} />
      {/* Desktop content (lg+) */}
      <MyJobsDesktop {...props} />
    </>
  );
}
