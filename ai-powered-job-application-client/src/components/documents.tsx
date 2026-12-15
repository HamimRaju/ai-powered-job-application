'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type {
  ApplicationSummaryDto,
  DocumentDetailDto,
  DocumentSummaryDto,
  DocumentVersionDto,
} from '@careerpilot/server/contracts';
import { apiFetch, ApiRequestError } from '@/lib/api';
import { formatShortDate } from '@/lib/format';
import { UploadIcon } from './icons';

type DocumentCategory = 'All' | 'Master CV' | 'Tailored CVs' | 'Cover Letters' | 'Other';

const PAGE_SIZE = 20;

const CATEGORIES: DocumentCategory[] = [
  'All',
  'Master CV',
  'Tailored CVs',
  'Cover Letters',
  'Other',
];

/**
 * Authoritative category from stored metadata (D-43). The server always
 * sends `doc.category` (kind-derived for the Master CV, stored-or-`other`
 * for uploads) — filenames are never used for classification.
 */
function categoryOf(doc: DocumentSummaryDto): Exclude<DocumentCategory, 'All'> {
  switch (doc.category) {
    case 'master_cv':
      return 'Master CV';
    case 'tailored_cv':
      return 'Tailored CVs';
    case 'cover_letter':
      return 'Cover Letters';
    default:
      return 'Other';
  }
}

const CATEGORY_QUERY: Record<Exclude<DocumentCategory, 'All'>, string> = {
  'Master CV': 'master_cv',
  'Tailored CVs': 'tailored_cv',
  'Cover Letters': 'cover_letter',
  Other: 'other',
};

function subtitleOf(doc: DocumentSummaryDto): string {
  switch (categoryOf(doc)) {
    case 'Master CV':
      return 'Master CV';
    case 'Tailored CVs':
      return 'Tailored CV';
    case 'Cover Letters':
      return 'Cover Letter';
    default:
      return 'Other application document';
  }
}

function formatSize(bytes: number | null): string {
  if (bytes === null) return '—';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const formatChipClass = (format: string) =>
  format === 'DOCX'
    ? 'bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container'
    : 'bg-light-surface-container text-light-on-surface dark:bg-dark-surface-container dark:text-dark-on-surface';

type Banner = { tone: 'success' | 'error'; text: string } | null;

/**
 * Documents workspace (Step 20): server-backed category tabs, mobile card
 * list / desktop table, and a preview + version-history panel with upload,
 * download, replace, rename, application linking and delete confirmation.
 * Renders its own sticky header — the shell topbar stands aside on this route.
 */
export default function Documents() {
  // List state (server-paginated, filtered by kind where the schema allows)
  const [activeCategory, setActiveCategory] = useState<DocumentCategory>('All');
  const [items, setItems] = useState<DocumentSummaryDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  // Detail panel state
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DocumentDetailDto | null>(null);
  const [versions, setVersions] = useState<DocumentVersionDto[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Action state
  const [banner, setBanner] = useState<Banner>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadCategory, setUploadCategory] = useState<'tailored_cv' | 'cover_letter' | 'other'>('other');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const [applicationOptions, setApplicationOptions] = useState<ApplicationSummaryDto[] | null>(null);
  const [linkValue, setLinkValue] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const requestIdRef = useRef(0);
  const detailRequestRef = useRef(0);

  const fetchList = useCallback(
    async (category: DocumentCategory, cursor?: string) => {
      const requestId = ++requestIdRef.current;
      if (cursor) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setListError(null);
      }
      try {
        const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
        if (category !== 'All') params.set('category', CATEGORY_QUERY[category]);
        if (cursor) params.set('cursor', cursor);
        const result = await apiFetch<{
          data: { items: DocumentSummaryDto[]; nextCursor: string | null };
        }>(`/api/v1/documents?${params.toString()}`);
        if (requestId !== requestIdRef.current) return;
        setItems((previous) =>
          cursor ? [...previous, ...result.data.items] : result.data.items,
        );
        setNextCursor(result.data.nextCursor);
        setListError(null);
      } catch (caught) {
        if (requestId !== requestIdRef.current) return;
        setListError(caught instanceof Error ? caught.message : 'Request failed.');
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
    [],
  );

  const fetchDetail = useCallback(async (id: string) => {
    const requestId = ++detailRequestRef.current;
    setDetailLoading(true);
    setDetailError(null);
    try {
      const [detailResult, versionsResult] = await Promise.all([
        apiFetch<{ data: DocumentDetailDto }>(`/api/v1/documents/${id}`),
        apiFetch<{ data: { documentId: string; items: DocumentVersionDto[] } }>(
          `/api/v1/documents/${id}/versions`,
        ),
      ]);
      if (requestId !== detailRequestRef.current) return;
      setDetail(detailResult.data);
      setVersions(versionsResult.data.items);
    } catch (caught) {
      if (requestId !== detailRequestRef.current) return;
      setDetail(null);
      setVersions([]);
      setDetailError(caught instanceof Error ? caught.message : 'Request failed.');
    } finally {
      if (requestId === detailRequestRef.current) {
        setDetailLoading(false);
      }
    }
  }, []);

  // Refetch whenever the category tab changes (server-side kind filter).
  useEffect(() => {
    // Defer to a microtask: the React lint rule forbids synchronous state
    // updates in an effect body, and fetchList() sets the loading state.
    queueMicrotask(() => void fetchList(activeCategory));
  }, [activeCategory, fetchList]);

  // Server-side category filter (D-43) — the loaded page is already the tab's documents.
  const visibleItems = items;

  const selectedDoc = useMemo(() => {
    if (!selectedId) return null;
    return items.find((doc) => doc.id === selectedId) ?? detail;
  }, [items, detail, selectedId]);

  const handleSelectDocument = (id: string) => {
    setSelectedId(id);
    setShowDeleteConfirm(false);
    setRenameOpen(false);
    setLinkOpen(false);
    setBanner(null);
    void fetchDetail(id);
  };

  const refresh = useCallback(async () => {
    await fetchList(activeCategory);
  }, [activeCategory, fetchList]);

  const reportError = (caught: unknown, fallback: string) => {
    setBanner({
      tone: 'error',
      text: caught instanceof Error ? caught.message : fallback,
    });
    // A 409 means our copy is stale — reload the row so the token refreshes.
    if (caught instanceof ApiRequestError && caught.status === 409 && selectedId) {
      void fetchDetail(selectedId);
    }
  };

  const handleUploadClick = () => {
    uploadInputRef.current?.click();
  };

  const handleUploadChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    setBanner(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('category', uploadCategory);
      const result = await apiFetch<{ data: DocumentDetailDto }>(
        '/api/v1/documents/upload',
        { method: 'POST', body: form },
      );
      setBanner({ tone: 'success', text: `Uploaded ${result.data.originalName ?? file.name}.` });
      setActiveCategory('All');
      await refresh();
      handleSelectDocument(result.data.id);
    } catch (caught) {
      reportError(caught, 'Upload failed. Please retry.');
    } finally {
      setUploading(false);
    }
  };

  const handleReplaceClick = () => {
    replaceInputRef.current?.click();
  };

  const handleReplaceChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !detail) return;
    setActionBusy(true);
    setBanner(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('expectedUpdatedAt', detail.updatedAt);
      const result = await apiFetch<{ data: DocumentDetailDto }>(
        `/api/v1/documents/${detail.id}/replace`,
        { method: 'POST', body: form },
      );
      setBanner({
        tone: 'success',
        text: `Replaced ${result.data.originalName ?? file.name}. Previous versions are kept in history.`,
      });
      setDetail(result.data);
      await Promise.all([refresh(), fetchDetail(result.data.id)]);
    } catch (caught) {
      reportError(caught, 'Replace failed. The previous version was not changed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRename = async () => {
    if (!detail) return;
    const value = renameValue.trim();
    if (!value) return;
    setRenameBusy(true);
    setBanner(null);
    try {
      const result = await apiFetch<{ data: DocumentDetailDto }>(
        `/api/v1/documents/${detail.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            originalName: value,
            expectedUpdatedAt: detail.updatedAt,
          }),
        },
      );
      setDetail(result.data);
      setRenameOpen(false);
      setBanner({ tone: 'success', text: 'Document name updated.' });
      await refresh();
    } catch (caught) {
      reportError(caught, 'Rename failed.');
    } finally {
      setRenameBusy(false);
    }
  };

  const loadApplicationOptions = useCallback(async () => {
    if (applicationOptions !== null) return;
    try {
      const result = await apiFetch<{ data: { items: ApplicationSummaryDto[] } }>(
        '/api/v1/applications?limit=50',
      );
      setApplicationOptions(result.data.items);
    } catch {
      setApplicationOptions([]);
    }
  }, [applicationOptions]);

  const handleLinkToggle = async () => {
    if (!linkOpen) {
      setLinkOpen(true);
      setLinkValue(detail?.applicationId ?? '');
      await loadApplicationOptions();
      return;
    }
    if (!detail) return;
    setLinkBusy(true);
    setBanner(null);
    try {
      const result = await apiFetch<{ data: DocumentDetailDto }>(
        `/api/v1/documents/${detail.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            applicationId: linkValue || null,
            expectedUpdatedAt: detail.updatedAt,
          }),
        },
      );
      setDetail(result.data);
      setLinkOpen(false);
      setBanner({
        tone: 'success',
        text: result.data.application
          ? `Linked to ${result.data.application.company} application.`
          : 'Unlinked from the application.',
      });
      await refresh();
    } catch (caught) {
      reportError(caught, 'Could not update the application link.');
    } finally {
      setLinkBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!detail) return;
    setDeleting(true);
    setBanner(null);
    try {
      await apiFetch<{ data: { deleted: boolean } }>(`/api/v1/documents/${detail.id}`, {
        method: 'DELETE',
      });
      setShowDeleteConfirm(false);
      setBanner({ tone: 'success', text: `Removed ${detail.originalName ?? 'document'} from the library.` });
      setSelectedId(null);
      setDetail(null);
      setVersions([]);
      await refresh();
    } catch (caught) {
      reportError(caught, 'Delete failed.');
      setShowDeleteConfirm(false);
    } finally {
      setDeleting(false);
    }
  };

  const countLabel = (category: DocumentCategory) =>
    category === 'All' ? `All (${items.length})` : category;

  const renderLoadMore = () =>
    nextCursor ? (
      <button
        type="button"
        disabled={loadingMore}
        onClick={() => void fetchList(activeCategory, nextCursor)}
        className="self-center h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface font-label text-label-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-opacity duration-state-change hover:opacity-95 disabled:opacity-60"
      >
        {loadingMore ? 'Loading…' : 'Load more'}
      </button>
    ) : null;

  const listBody = () => {
    if (loading && items.length === 0) {
      return (
        <div
          role="status"
          className="px-lg py-xl text-center font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          Loading documents…
        </div>
      );
    }
    if (listError && items.length === 0) {
      return (
        <div className="px-lg py-xl flex flex-col items-center gap-sm text-center">
          <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
            {listError}
          </span>
          <button
            type="button"
            onClick={() => void fetchList(activeCategory)}
            className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-label text-label-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-opacity hover:opacity-95"
          >
            Retry
          </button>
        </div>
      );
    }
    if (visibleItems.length === 0) {
      return (
        <div className="px-lg py-xl text-center font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          No documents in this category yet. Upload a PDF or DOCX to get started.
        </div>
      );
    }
    return null;
  };

  return (
    <>
      <input
        ref={uploadInputRef}
        type="file"
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        aria-label="Upload document file"
        className="hidden"
        onChange={(e) => void handleUploadChange(e)}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        aria-label="Replace document file"
        className="hidden"
        onChange={(e) => void handleReplaceChange(e)}
      />

      {/* Responsive Sticky Header (owned by this screen: upload is stateful) */}
      <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between">
        {/* Mobile Header */}
        <div className="flex lg:hidden items-center justify-between w-full">
          <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Documents
          </span>
          <button
            type="button"
            onClick={handleUploadClick}
            disabled={uploading}
            className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-opacity duration-state-change hover:opacity-95 disabled:opacity-60"
          >
            <span className="font-label text-label-md">{uploading ? 'Uploading…' : 'Upload'}</span>
          </button>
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
              Documents
            </span>
          </nav>

          <div className="flex items-center gap-sm">
            <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              PDF &amp; DOCX supported
            </span>
            <label className="flex items-center gap-xs">
              <span className="sr-only">Category for the next upload</span>
              <select
                value={uploadCategory}
                onChange={(e) =>
                  setUploadCategory(e.target.value as 'tailored_cv' | 'cover_letter' | 'other')
                }
                disabled={uploading}
                className="h-8 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface px-sm"
              >
                <option value="tailored_cv">Tailored CV</option>
                <option value="cover_letter">Cover Letter</option>
                <option value="other">Other</option>
              </select>
            </label>
            <button
              type="button"
              onClick={handleUploadClick}
              disabled={uploading}
              className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary inline-flex items-center gap-xs hover:opacity-95 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 disabled:opacity-60"
            >
              <UploadIcon className="w-4 h-4 shrink-0" />
              <span className="font-label text-label-md">
                {uploading ? 'Uploading…' : 'Upload Document'}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        <div className="max-w-6xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl pb-24 lg:pb-2xl flex flex-col gap-lg lg:gap-xl">
          {/* Desktop Page Header + Filter Tabs */}
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-md">
            <div className="hidden lg:flex flex-col gap-xs">
              <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                Documents
              </h1>
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Manage your Master CV, tailored CVs, cover letters, and supporting application
                files.
              </p>
            </div>

            {/* Category Filter Tabs */}
            <div
              className="flex items-center gap-xs overflow-x-auto pb-xs lg:pb-0 lg:bg-light-surface-container-low lg:p-xs lg:rounded-md lg:border lg:border-light-outline-variant dark:lg:bg-dark-surface-container dark:lg:border-dark-outline-variant shrink-0"
              role="tablist"
              aria-label="Document categories"
            >
              {CATEGORIES.map((category) => {
                const isActive = activeCategory === category;
                const label = countLabel(category);

                return (
                  <button
                    key={category}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveCategory(category)}
                    className={`px-md py-xs rounded shrink-0 transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                      isActive
                        ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary lg:bg-light-surface-container-lowest lg:text-light-on-surface lg:shadow-sm dark:lg:bg-dark-surface-container-low dark:lg:text-dark-on-surface'
                        : 'border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant lg:border-transparent lg:bg-transparent lg:hover:text-light-on-surface dark:lg:border-transparent dark:lg:bg-transparent dark:lg:hover:text-dark-on-surface'
                    }`}
                  >
                    <span className="font-label text-label-md">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {banner && (
            <div
              role={banner.tone === 'error' ? 'alert' : 'status'}
              className={`flex items-center justify-between gap-md px-md py-sm rounded-md border ${
                banner.tone === 'error'
                  ? 'bg-light-error-container/50 dark:bg-dark-error-container/50 border-light-error/30 dark:border-dark-error/30'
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
                className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Split Workspace: Document List + Preview & Version History */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-lg xl:gap-xl items-start">
            {/* Mobile Document Cards */}
            <section className="flex flex-col gap-md lg:hidden" aria-label="Document cards">
              {listBody()}
              {visibleItems.map((doc) => {
                const isSelected = selectedDoc?.id === doc.id;
                const metaText = doc.application
                  ? `${doc.application.company} · ${doc.application.title} · ${formatShortDate(doc.updatedAt)}`
                  : `${subtitleOf(doc)} · ${formatShortDate(doc.updatedAt)}`;

                return (
                  <div
                    key={doc.id}
                    className={`bg-light-surface-container-lowest dark:bg-dark-surface-container-low border rounded-md p-lg flex flex-col gap-sm transition-colors duration-state-change ${
                      isSelected
                        ? 'border-light-primary dark:border-dark-primary'
                        : 'border-light-outline-variant dark:border-dark-outline-variant'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-sm">
                      <div className="flex flex-col gap-xs min-w-0">
                        <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface break-all">
                          {doc.originalName ?? 'Untitled document'}
                        </span>
                        <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {metaText}
                        </span>
                      </div>
                      <span
                        className={`font-mono text-mono-sm px-sm py-xs rounded shrink-0 ${formatChipClass(doc.format.toUpperCase())}`}
                      >
                        {doc.format.toUpperCase()} {doc.version ? `v${doc.version}` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-sm pt-xs">
                      <button
                        type="button"
                        onClick={() => handleSelectDocument(doc.id)}
                        className={`flex-1 h-8 px-md rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change ${
                          isSelected
                            ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                            : 'border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface'
                        }`}
                      >
                        <span className="font-label text-label-md">Preview</span>
                      </button>
                      <a
                        href={`/api/v1/documents/${doc.id}/download`}
                        className="flex-1 h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change inline-flex items-center justify-center"
                      >
                        <span className="font-label text-label-md">Download</span>
                      </a>
                    </div>
                  </div>
                );
              })}
              {visibleItems.length > 0 && (
                <div className="flex">{renderLoadMore()}</div>
              )}
            </section>

            {/* Desktop Document Table (8 cols) */}
            <section
              className="hidden lg:block xl:col-span-8 bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md overflow-hidden"
              aria-label="Document list"
            >
              {listBody()}
              {visibleItems.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container">
                        <th className="px-lg py-md">
                          <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            File name
                          </span>
                        </th>
                        <th className="px-md py-md">
                          <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Type
                          </span>
                        </th>
                        <th className="px-md py-md">
                          <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Application
                          </span>
                        </th>
                        <th className="px-md py-md">
                          <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Version
                          </span>
                        </th>
                        <th className="px-md py-md">
                          <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Updated
                          </span>
                        </th>
                        <th className="px-lg py-md text-right">
                          <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Actions
                          </span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                      {visibleItems.map((doc) => {
                        const isSelected = selectedDoc?.id === doc.id;

                        return (
                          <tr
                            key={doc.id}
                            onClick={() => handleSelectDocument(doc.id)}
                            className={`cursor-pointer transition-colors duration-state-change ${
                              isSelected
                                ? 'bg-light-primary-container/40 dark:bg-dark-primary-container/40'
                                : 'hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container'
                            }`}
                          >
                            <td className="px-lg py-md">
                              <div className="flex flex-col">
                                <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                                  {doc.originalName ?? 'Untitled document'}
                                </span>
                                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  {subtitleOf(doc)}
                                </span>
                              </div>
                            </td>
                            <td className="px-md py-md">
                              <span
                                className={`font-mono text-mono-sm px-sm py-xs rounded ${formatChipClass(doc.format.toUpperCase())}`}
                              >
                                {doc.format.toUpperCase()}
                              </span>
                            </td>
                            <td className="px-md py-md">
                              {doc.application ? (
                                <div className="flex flex-col">
                                  <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                                    {doc.application.company}
                                  </span>
                                  <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                    {doc.application.title}
                                  </span>
                                </div>
                              ) : (
                                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  {doc.kind === 'master_cv'
                                    ? 'Global profile baseline'
                                    : 'Not linked'}
                                </span>
                              )}
                            </td>
                            <td className="px-md py-md">
                              <span
                                className={`font-mono text-mono-sm tabular-nums ${
                                  isSelected
                                    ? 'text-light-primary dark:text-dark-primary'
                                    : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                                }`}
                              >
                                {doc.version ? `v${doc.version}` : '—'}
                              </span>
                            </td>
                            <td className="px-md py-md">
                              <span className="font-body text-body-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {formatShortDate(doc.updatedAt)}
                              </span>
                            </td>
                            <td className="px-lg py-md">
                              <div
                                className="flex items-center justify-end gap-xs"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  aria-label={`Preview ${doc.originalName ?? 'document'}`}
                                  onClick={() => handleSelectDocument(doc.id)}
                                  className={`h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change ${
                                    isSelected
                                      ? 'text-light-on-surface dark:text-dark-on-surface'
                                      : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
                                  }`}
                                >
                                  <span className="font-label text-label-sm">Preview</span>
                                </button>
                                <a
                                  href={`/api/v1/documents/${doc.id}/download`}
                                  aria-label={`Download ${doc.originalName ?? 'document'}`}
                                  className="h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change inline-flex items-center"
                                >
                                  <span className="font-label text-label-sm">Download</span>
                                </a>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <div className="flex justify-center py-md border-t border-light-outline-variant dark:border-dark-outline-variant">
                    {renderLoadMore()}
                  </div>
                </div>
              )}
            </section>

            {/* Preview & Version History Panel (4 cols on desktop, stacked on mobile) */}
            {selectedDoc && (
              <aside
                className="xl:col-span-4 flex flex-col gap-lg"
                aria-label="Document preview and version history"
              >
                {/* Document Preview Card */}
                <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-md">
                  <div className="flex items-start justify-between gap-sm border-b border-light-outline-variant dark:border-dark-outline-variant pb-md">
                    <div className="flex flex-col gap-xs min-w-0">
                      <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface break-all">
                        {detail?.originalName ?? selectedDoc.originalName ?? 'Untitled document'}
                      </span>
                      <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {selectedDoc.format.toUpperCase()} · {formatSize(selectedDoc.sizeBytes)} ·
                        {selectedDoc.version ? ` v${selectedDoc.version} ·` : ''}{' '}
                        {formatShortDate(selectedDoc.updatedAt)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowDeleteConfirm((prev) => !prev)}
                      className="h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant text-light-error dark:text-dark-error hover:bg-light-error-container dark:hover:bg-dark-error-container shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                    >
                      <span className="font-label text-label-sm">Delete</span>
                    </button>
                  </div>

                  {detailLoading ? (
                    <div
                      role="status"
                      className="bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant rounded p-md font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    >
                      Loading document…
                    </div>
                  ) : detailError ? (
                    <div
                      role="alert"
                      className="bg-light-error-container/50 dark:bg-dark-error-container/50 border border-light-error/30 dark:border-dark-error/30 rounded p-md font-body text-body-sm text-light-on-error-container dark:text-dark-on-error-container"
                    >
                      {detailError}
                    </div>
                  ) : (
                    <>
                      {/* Document Page Preview */}
                      {selectedDoc.format === 'pdf' ? (
                        <iframe
                          title={`Preview of ${detail?.originalName ?? 'document'}`}
                          src={`/api/v1/documents/${selectedDoc.id}/content?mode=inline`}
                          referrerPolicy="no-referrer"
                          className="w-full h-72 bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant rounded"
                        />
                      ) : (
                        <div className="bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant rounded p-md flex flex-col gap-sm">
                          <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                            DOCX files download instead of previewing
                          </span>
                          <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Inline DOCX rendering is intentionally unsupported:
                            uploaded files are never rendered as HTML. Download
                            to open it in Word or Google Docs. (PDFs preview inline.)
                          </span>
                        </div>
                      )}

                      <div className="flex flex-col gap-xs">
                        {detail?.application && (
                          <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Linked to {detail.application.company} — {detail.application.title}
                          </span>
                        )}
                        <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant break-all">
                          sha256 {(selectedDoc.sha256 ?? '').slice(0, 16) || '—'}…
                        </span>
                      </div>

                      <div className="flex items-center gap-sm">
                        <a
                          href={`/api/v1/documents/${selectedDoc.id}/download`}
                          className="flex-1 h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-opacity duration-state-change hover:opacity-95 inline-flex items-center justify-center"
                        >
                          <span className="font-label text-label-md">Download</span>
                        </a>
                        <button
                          type="button"
                          onClick={handleReplaceClick}
                          disabled={actionBusy}
                          className="flex-1 h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change disabled:opacity-60"
                        >
                          <span className="font-label text-label-md">
                            {actionBusy ? 'Replacing…' : 'Replace'}
                          </span>
                        </button>
                      </div>

                      <div className="flex items-center gap-sm">
                        <button
                          type="button"
                          onClick={() => {
                            setRenameOpen((prev) => !prev);
                            setRenameValue(detail?.originalName ?? '');
                          }}
                          className="flex-1 h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                        >
                          <span className="font-label text-label-md">Rename</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleLinkToggle()}
                          disabled={linkBusy}
                          className="flex-1 h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change disabled:opacity-60"
                        >
                          <span className="font-label text-label-md">
                            {linkBusy ? 'Saving…' : detail?.application ? 'Change link' : 'Link to application'}
                          </span>
                        </button>
                      </div>

                      {renameOpen && (
                        <div className="flex items-center gap-sm">
                          <input
                            type="text"
                            value={renameValue}
                            onChange={(event) => setRenameValue(event.target.value)}
                            maxLength={255}
                            aria-label="Document file name"
                            className="flex-1 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-sm h-8 text-body-sm text-light-on-surface dark:text-dark-on-surface focus:border-light-primary dark:focus:border-dark-primary focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRename()}
                            disabled={renameBusy || !renameValue.trim()}
                            className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-label text-label-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-60"
                          >
                            {renameBusy ? 'Saving…' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenameOpen(false)}
                            className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface font-label text-label-md"
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      {linkOpen && (
                        <div className="flex flex-col gap-sm border-t border-light-outline-variant dark:border-dark-outline-variant pt-md">
                          <select
                            value={linkValue}
                            onChange={(event) => setLinkValue(event.target.value)}
                            aria-label="Link to application"
                            className="rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container h-8 px-sm text-body-sm text-light-on-surface dark:text-dark-on-surface focus:border-light-primary dark:focus:border-dark-primary focus:outline-none"
                          >
                            <option value="">
                              {applicationOptions === null
                                ? 'Loading applications…'
                                : 'No application (not linked)'}
                            </option>
                            {(applicationOptions ?? []).map((option) => (
                              <option key={option.id} value={option.id}>
                                {option.job
                                  ? `${option.job.company} — ${option.job.title}`
                                  : `Application ${option.id.slice(-6)}`}
                              </option>
                            ))}
                          </select>
                          <div className="flex items-center gap-sm">
                            <button
                              type="button"
                              onClick={() => void handleLinkToggle()}
                              disabled={linkBusy}
                              className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-label text-label-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-60"
                            >
                              {linkBusy ? 'Saving…' : 'Save link'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setLinkOpen(false)}
                              className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface font-label text-label-md"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Version History */}
                <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-md">
                  <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    <span className="lg:hidden">{subtitleOf(selectedDoc)} version history</span>
                    <span className="hidden lg:inline">Version history</span>
                  </h2>
                  {detailLoading ? (
                    <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Loading versions…
                    </span>
                  ) : versions.length === 0 ? (
                    <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      No version history recorded.
                    </span>
                  ) : (
                    <div className="flex flex-col divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                      {versions.map((version) => (
                        <div
                          key={version.id}
                          className="py-sm flex items-center justify-between gap-sm"
                        >
                          <div className="flex flex-col">
                            <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                              {version.version ? `v${version.version}` : version.format.toUpperCase()}{' '}
                              {version.isCurrent ? '(Current)' : ''}
                            </span>
                            <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant break-all">
                              {version.originalName ?? 'Untitled'}
                            </span>
                          </div>
                          <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                            {formatShortDate(version.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Delete Confirmation State */}
                {showDeleteConfirm && (
                  <div
                    role="alert"
                    className="bg-light-error-container/50 dark:bg-dark-error-container/50 border border-light-error/30 dark:border-dark-error/30 rounded-md p-lg flex flex-col gap-sm"
                  >
                    <span className="font-label text-label-lg text-light-on-error-container dark:text-dark-on-error-container">
                      Delete document confirmation
                    </span>
                    <p className="font-body text-body-sm text-light-on-error-container dark:text-dark-on-error-container">
                      Removing a document does not alter already-submitted application snapshots,
                      but unlinks it from drafts.
                    </p>
                    <div className="flex items-center gap-sm">
                      <button
                        type="button"
                        onClick={() => void handleConfirmDelete()}
                        disabled={deleting}
                        className="h-8 px-md rounded bg-light-error dark:bg-dark-error text-light-on-error dark:text-dark-on-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-opacity duration-state-change hover:opacity-95 disabled:opacity-60"
                      >
                        <span className="font-label text-label-md">
                          {deleting ? 'Deleting…' : 'Confirm delete'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowDeleteConfirm(false)}
                        className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                      >
                        <span className="font-label text-label-md">Cancel</span>
                      </button>
                    </div>
                  </div>
                )}
              </aside>
            )}
          </div>
        </div>
      </main>
    </>
  );
}
