'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  APPLICATION_STATUS_LABELS,
  type AiArtifactDto,
  type AiArtifactKind,
  type AiArtifactType,
  type AiConsentDto,
  type AiUsageDto,
  type GenerateArtifactResultDto,
  type JobAnalysisDto,
  type JobDto,
} from '@careerpilot/server/contracts';
import { apiFetch, ApiRequestError } from '@/lib/api';
import { formatDateTime, formatShortDate } from '@/lib/format';
import {
  ArrowLeftIcon,
  ChevronDownIcon,
  CloseIcon,
  PlusIcon,
  RedoIcon,
  RefreshIcon,
  UndoIcon,
} from './icons';
import AiConsentDialog from './ai/ai-consent-dialog';
import {
  describeAiError,
  formatRetryAfter,
  isConsentError,
  type AiUiError,
} from './ai/ai-errors';

type LoadState = 'loading' | 'ready' | 'not-found' | 'error';
type MobilePanel = 'editor' | 'context' | 'ai';
type DocKind = Exclude<AiArtifactKind, 'section'>;
type Busy = { generate: AiArtifactKind } | { save: true } | { version: true } | null;

const busyKind = (busy: Busy): AiArtifactKind | null =>
  busy && 'generate' in busy ? busy.generate : null;
const busySave = (busy: Busy): boolean => Boolean(busy && 'save' in busy);
const busyVersion = (busy: Busy): boolean => Boolean(busy && 'version' in busy);

type DocTabDef = { kind: DocKind; type: AiArtifactType; label: string; mobileLabel: string };

const DOC_TABS: DocTabDef[] = [
  { kind: 'cv', type: 'tailored_cv', label: 'Tailored CV', mobileLabel: 'Tailored CV' },
  { kind: 'cover-letter', type: 'cover_letter', label: 'Cover Letter', mobileLabel: 'Cover Letter' },
  { kind: 'application-email', type: 'application_email', label: 'Application Email', mobileLabel: 'Email' },
  { kind: 'recruiter-message', type: 'recruiter_intro', label: 'Recruiter Introduction', mobileLabel: 'Intro' },
  { kind: 'linkedin-message', type: 'linkedin_message', label: 'LinkedIn Message', mobileLabel: 'LinkedIn' },
];

type CvDraft = { title: string; summary: string | null; sections: { heading: string; blocks: string[] }[] };
type CoverDraft = { paragraphs: string[] };
type EmailDraft = { subject: string; body: string };
type BodyDraft = { body: string };

const fieldClass =
  'w-full font-body text-body-sm lg:text-body-md text-light-on-surface dark:text-dark-on-surface bg-transparent border border-transparent hover:border-light-outline-variant dark:hover:border-dark-outline-variant focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary rounded p-xs -mx-xs';

const outlineButtonClass =
  'h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change';

const primaryButtonClass =
  'h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 hover:bg-light-on-primary-container dark:hover:bg-dark-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change';

function countEvidencePlaceholders(content: unknown): number {
  if (content === null || content === undefined) return 0;
  return (JSON.stringify(content).match(/\[Evidence needed:/g) ?? []).length;
}

/**
 * Application Studio — live three-panel document workspace (Step 21).
 * Documents are real artifacts per application: generated drafts land in the
 * editable working copy, saving appends an immutable version, regenerating
 * never rewrites history. AI is optional and consent-gated (D-34); every AI
 * failure surfaces as a normalized, honest state.
 */
export default function ApplicationStudio({ jobId }: { jobId: string }) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [job, setJob] = useState<JobDto | null>(null);
  const [analysis, setAnalysis] = useState<JobAnalysisDto | null>(null);
  const [artifacts, setArtifacts] = useState<AiArtifactDto[]>([]);
  const [applicationId, setApplicationId] = useState<string | null>(null);
  const [consent, setConsent] = useState<AiConsentDto | null>(null);
  const [usage, setUsage] = useState<AiUsageDto | null>(null);

  const [mobilePanel, setMobilePanel] = useState<MobilePanel>('editor');
  const [activeKind, setActiveKind] = useState<DocKind>('cv');
  const [localContent, setLocalContent] = useState<unknown>(null);
  const [past, setPast] = useState<unknown[]>([]);
  const [future, setFuture] = useState<unknown[]>([]);
  const [dirty, setDirty] = useState(false);
  const [viewingVersion, setViewingVersion] = useState<number | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [aiError, setAiError] = useState<AiUiError | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  const [pendingGenerate, setPendingGenerate] = useState<{
    kind: AiArtifactKind;
    opts: { regenerate?: boolean; section?: string };
  } | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const activeTab = DOC_TABS.find((tab) => tab.kind === activeKind)!;
  const activeArtifact = artifacts.find((artifact) => artifact.type === activeTab.type) ?? null;

  const load = useCallback(async () => {
    setLoadState('loading');
    setLoadError(null);
    try {
      const jobResult = await apiFetch<{ data: JobDto }>(`/api/v1/jobs/${jobId}`);
      const [analysisResult, artifactsResult, consentResult, usageResult] = await Promise.all([
        apiFetch<{ data: { latest: JobAnalysisDto | null } }>(
          `/api/v1/ai/job-analysis?jobId=${encodeURIComponent(jobId)}`,
        ),
        apiFetch<{ data: { applicationId: string | null; items: AiArtifactDto[] } }>(
          `/api/v1/ai/artifacts?jobId=${encodeURIComponent(jobId)}`,
        ),
        apiFetch<{ data: AiConsentDto }>('/api/v1/ai/consent'),
        apiFetch<{ data: AiUsageDto }>('/api/v1/ai/usage'),
      ]);
      setJob(jobResult.data);
      setAnalysis(analysisResult.data.latest);
      setApplicationId(artifactsResult.data.applicationId);
      setArtifacts(artifactsResult.data.items);
      setConsent(consentResult.data);
      setUsage(usageResult.data);
      setLoadState('ready');
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.status === 404) {
        setLoadState('not-found');
        return;
      }
      setLoadState('error');
      setLoadError(caught instanceof Error ? caught.message : 'Request failed.');
    }
  }, [jobId]);

  useEffect(() => {
    // Defer to a microtask: load() sets state, and the lint rule forbids
    // synchronous state updates in an effect body.
    queueMicrotask(() => void load());
  }, [load]);

  // Reset the editor whenever the active artifact changes (tab switch,
  // generated draft, saved version) — local edits are explicit from here.
  // Deferred to a microtask to satisfy the set-state-in-effect rule.
  useEffect(() => {
    queueMicrotask(() => {
      const artifact = artifacts.find((item) => item.type === activeTab.type);
      setLocalContent(artifact?.working?.content ?? null);
      setPast([]);
      setFuture([]);
      setDirty(false);
      setViewingVersion(null);
    });
  }, [artifacts, activeTab.type]);

  // Close the export menu on outside clicks.
  const exportRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const closeMenu = (event: MouseEvent) => {
      if (exportRef.current && !exportRef.current.contains(event.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('click', closeMenu);
    return () => document.removeEventListener('click', closeMenu);
  }, []);

  const refreshUsage = useCallback(async () => {
    try {
      const result = await apiFetch<{ data: AiUsageDto }>('/api/v1/ai/usage');
      setUsage(result.data);
    } catch {
      // Usage is a best-effort footer — never block the workspace on it.
    }
  }, []);

  const handleAiError = useCallback((caught: unknown) => {
    if (isConsentError(caught)) {
      setConsent((current) =>
        current ? { ...current, consent: { ...current.consent, granted: false } } : current,
      );
      setConsentOpen(true);
      return;
    }
    setAiError(describeAiError(caught));
    setMobilePanel('ai');
  }, []);

  const updateArtifact = useCallback((updated: AiArtifactDto) => {
    setArtifacts((current) => {
      const index = current.findIndex((item) => item.id === updated.id);
      if (index === -1) return [...current, updated];
      const next = [...current];
      next[index] = updated;
      return next;
    });
  }, []);

  const patchContent = useCallback(
    (next: unknown) => {
      setPast((stack) => [...stack, localContent].slice(-50));
      setFuture([]);
      setLocalContent(next);
      setDirty(true);
    },
    [localContent],
  );

  const undo = () => {
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    setPast(past.slice(0, -1));
    setFuture((stack) => [localContent, ...stack]);
    setLocalContent(previous);
    setDirty(true);
  };

  const redo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture(future.slice(1));
    setPast((stack) => [...stack, localContent]);
    setLocalContent(next);
    setDirty(true);
  };

  const saveWorking = useCallback(async (): Promise<boolean> => {
    if (!activeArtifact || localContent === null) return false;
    setBusy({ save: true });
    setAiError(null);
    try {
      const result = await apiFetch<{ data: AiArtifactDto }>(
        `/api/v1/ai/artifacts/${activeArtifact.id}`,
        { method: 'PATCH', body: JSON.stringify({ content: localContent }) },
      );
      updateArtifact(result.data);
      setDirty(false);
      return true;
    } catch (caught) {
      handleAiError(caught);
      return false;
    } finally {
      setBusy(null);
    }
  }, [activeArtifact, handleAiError, localContent, updateArtifact]);

  const saveVersion = useCallback(async () => {
    if (!activeArtifact || busy) return;
    if (dirty) {
      const saved = await saveWorking();
      if (!saved) return;
    }
    setBusy({ version: true });
    setAiError(null);
    try {
      const result = await apiFetch<{ data: AiArtifactDto }>(
        `/api/v1/ai/artifacts/${activeArtifact.id}/save`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      updateArtifact(result.data);
    } catch (caught) {
      handleAiError(caught);
    } finally {
      setBusy(null);
    }
  }, [activeArtifact, busy, dirty, handleAiError, saveWorking, updateArtifact]);

  // Consent-free execution, split from the gate below: after the dialog
  // grants consent, the captured `generate` closure still holds the old
  // (ungranted) consent and would re-open the dialog instead of generating.
  const executeGenerate = useCallback(
    async (kind: AiArtifactKind, opts: { regenerate?: boolean; section?: string } = {}) => {
      if (busy) return;
      // Section improvement reads the stored draft — persist local edits first.
      if (kind === 'section' && dirty) {
        const saved = await saveWorking();
        if (!saved) return;
      }
      setBusy({ generate: kind });
      setAiError(null);
      try {
        const result = await apiFetch<{ data: GenerateArtifactResultDto }>(
          `/api/v1/ai/generate/${kind}`,
          {
            method: 'POST',
            body: JSON.stringify({
              jobId,
              kind,
              ...(opts.regenerate ? { regenerate: true } : {}),
              ...(opts.section ? { section: opts.section } : {}),
            }),
          },
        );
        updateArtifact(result.data.artifact);
        if (kind !== 'section') setActiveKind(kind as DocKind);
        void refreshUsage();
      } catch (caught) {
        handleAiError(caught);
      } finally {
        setBusy(null);
      }
    },
    [busy, dirty, handleAiError, jobId, refreshUsage, saveWorking, updateArtifact],
  );

  const generate = useCallback(
    async (kind: AiArtifactKind, opts: { regenerate?: boolean; section?: string } = {}) => {
      if (busy) return;
      if (!consent?.configured) {
        setAiError(describeAiError({ code: 'AI_NOT_CONFIGURED', message: '', status: 409 }));
        setMobilePanel('ai');
        return;
      }
      if (!consent.consent.granted) {
        setPendingGenerate({ kind, opts });
        setConsentOpen(true);
        return;
      }
      await executeGenerate(kind, opts);
    },
    [busy, consent, executeGenerate],
  );

  const startApplication = useCallback(async () => {
    if (starting) return;
    setStarting(true);
    setStartError(null);
    try {
      await apiFetch<{ data: { id: string } }>('/api/v1/applications', {
        method: 'POST',
        body: JSON.stringify({ jobId }),
      });
      await load();
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.code === 'CONFLICT') {
        // One active application per job (D-09) — reload to pick it up.
        await load();
        return;
      }
      setStartError(caught instanceof Error ? caught.message : 'Request failed.');
      setStarting(false);
    }
  }, [jobId, load, starting]);

  // -------------------------------------------------------------------------
  // Loading / not-found / error / application-required states
  // -------------------------------------------------------------------------

  if (loadState === 'loading') {
    return (
      <div className="flex-1 flex items-center justify-center bg-light-background dark:bg-dark-background p-lg">
        <div
          role="status"
          className="p-2xl font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          Loading studio…
        </div>
      </div>
    );
  }

  if (loadState === 'not-found' || (loadState === 'error' && !job)) {
    return (
      <div className="flex-1 flex items-center justify-center bg-light-background dark:bg-dark-background p-lg">
        <div className="max-w-md w-full bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl flex flex-col items-center text-center gap-md">
          <h1 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
            {loadState === 'not-found' ? 'Job not found' : 'Could not load the studio'}
          </h1>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {loadState === 'not-found'
              ? 'It may have been deleted, or it belongs to another account.'
              : loadError}
          </p>
          <div className="flex items-center gap-sm">
            <button
              type="button"
              onClick={() => void load()}
              className={outlineButtonClass}
            >
              <span className="font-label text-label-md">Retry</span>
            </button>
            <Link
              href="/my-jobs"
              className={`${primaryButtonClass} inline-flex items-center`}
            >
              <span className="font-label text-label-md">Back to My Jobs</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Documents belong to an application (D-09): require one before the studio.
  if (applicationId === null && job) {
    return (
      <div className="flex-1 flex items-center justify-center bg-light-background dark:bg-dark-background p-lg">
        <div className="max-w-md w-full bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl flex flex-col items-center text-center gap-md">
          <h1 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
            Start an application first
          </h1>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Documents are created per application. Start the application for{' '}
            {job.company} · {job.title} to open the studio.
          </p>
          <button
            type="button"
            disabled={starting}
            onClick={() => void startApplication()}
            className={`${primaryButtonClass} h-9 px-md disabled:opacity-50`}
          >
            <span className="font-label text-label-lg">
              {starting ? 'Starting…' : 'Start application'}
            </span>
          </button>
          {startError && (
            <span role="alert" className="text-body-sm text-light-error dark:text-dark-error">
              {startError}
            </span>
          )}
          <Link
            href={`/my-jobs/${jobId}`}
            className="font-label text-label-md text-light-primary dark:text-dark-primary hover:underline"
          >
            Back to job details
          </Link>
        </div>
      </div>
    );
  }

  if (!job) return null;

  const application = job.application;
  const evidencePlaceholders = countEvidencePlaceholders(
    viewingVersion !== null
      ? (activeArtifact?.versions.find((item) => item.version === viewingVersion)?.content ?? null)
      : localContent,
  );
  const missingSkills = analysis?.missingSkills ?? [];
  const providerLabel = consent?.provider?.label ?? null;

  // -------------------------------------------------------------------------
  // Content helpers
  // -------------------------------------------------------------------------

  const asCv = localContent as CvDraft | null;
  const asCover = localContent as CoverDraft | null;
  const asEmail = localContent as EmailDraft | null;
  const asBody = localContent as BodyDraft | null;

  const cvValid =
    activeKind === 'cv' &&
    asCv !== null &&
    typeof asCv.title === 'string' &&
    Array.isArray(asCv.sections);
  const coverValid = activeKind === 'cover-letter' && asCover !== null && Array.isArray(asCover.paragraphs);
  const emailValid =
    activeKind === 'application-email' &&
    asEmail !== null &&
    typeof asEmail.subject === 'string' &&
    typeof asEmail.body === 'string';
  const bodyValid =
    (activeKind === 'recruiter-message' || activeKind === 'linkedin-message') &&
    asBody !== null &&
    typeof asBody.body === 'string';

  const contentReadable = cvValid || coverValid || emailValid || bodyValid;

  const updateCv = (mutate: (draft: CvDraft) => CvDraft) => {
    if (asCv) patchContent(mutate(structuredClone(asCv)));
  };

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  const statusBadgeClasses = 'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container';

  return (
    <div className="flex-1 flex flex-col bg-light-background dark:bg-dark-background text-light-on-background dark:text-dark-on-background font-body antialiased">
      {/* Responsive Studio Top Bar */}
      <header className="sticky top-0 z-30 h-12 px-lg bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-sm lg:gap-md">
        {/* Mobile Header */}
        <div className="flex lg:hidden items-center justify-between w-full gap-sm">
          <Link
            href={`/my-jobs/${jobId}`}
            className="inline-flex items-center gap-xs text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded transition-colors duration-state-change"
          >
            <ArrowLeftIcon className="w-4 h-4" />
            <span className="font-label text-label-md">{job.company}</span>
          </Link>
          <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Application Studio
          </span>
          <button
            type="button"
            disabled={!dirty || busy !== null}
            onClick={() => void saveWorking()}
            className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
          >
            <span className="font-label text-label-md">
              {busySave(busy) ? 'Saving…' : 'Save'}
            </span>
          </button>
        </div>

        {/* Desktop Header */}
        <div className="hidden lg:flex items-center justify-between w-full gap-md">
          <div className="flex items-center gap-md min-w-0">
            <Link
              href={`/my-jobs/${jobId}`}
              className="inline-flex items-center gap-xs text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded"
            >
              <ArrowLeftIcon className="w-4 h-4 shrink-0" />
              <span className="font-label text-label-md">Job Details</span>
            </Link>
            <span className="text-light-outline dark:text-dark-outline" aria-hidden="true">
              |
            </span>
            <div className="flex items-center gap-sm min-w-0">
              <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface truncate">
                {job.company} · {job.title}
              </span>
              {application && (
                <span
                  className={`inline-flex items-center gap-xs px-sm py-xs rounded-full ${statusBadgeClasses} shrink-0`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-light-secondary dark:bg-dark-secondary" />
                  <span className="font-label text-label-sm">
                    {APPLICATION_STATUS_LABELS[application.status]}
                  </span>
                </span>
              )}
            </div>
          </div>

          {/* Desktop Document Controls */}
          <div className="flex items-center gap-xs">
            <div className="relative" ref={exportRef}>
              <button
                type="button"
                aria-expanded={exportMenuOpen}
                aria-haspopup="true"
                onClick={() => setExportMenuOpen((open) => !open)}
                className="inline-flex items-center gap-xs h-8 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
              >
                <span className="font-label text-label-md">Export &amp; Preview</span>
                <ChevronDownIcon className="w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
              </button>

              {exportMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-xs w-48 bg-light-surface-container-lowest dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant rounded-md shadow-lg py-xs z-50"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setPreviewMode(true);
                      setExportMenuOpen(false);
                    }}
                    className="w-full px-md py-sm text-left text-body-sm text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
                  >
                    Preview mode
                  </button>
                  <div className="border-t border-light-outline-variant dark:border-dark-outline-variant my-xs" />
                  <span className="block px-md py-sm text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    PDF/DOCX export arrives with the document export step.
                  </span>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={!dirty || busy !== null || !activeArtifact}
              onClick={() => void saveWorking()}
              className={outlineButtonClass}
            >
              <span className="font-label text-label-md">
                {busySave(busy) ? 'Saving…' : 'Save draft'}
              </span>
            </button>

            <button
              type="button"
              disabled={!activeArtifact || busy !== null}
              onClick={() => void saveVersion()}
              className={outlineButtonClass}
            >
              <span className="font-label text-label-md">
                {busyVersion(busy) ? 'Saving…' : 'Save version'}
              </span>
            </button>

            {activeArtifact ? (
              <a
                href={`/api/v1/ai/artifacts/${activeArtifact.id}/export`}
                className={`${outlineButtonClass} inline-flex items-center`}
                aria-disabled={busy !== null}
              >
                <span className="font-label text-label-md">Download .txt</span>
              </a>
            ) : (
              <button type="button" disabled className={outlineButtonClass}>
                <span className="font-label text-label-md">Download .txt</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Panel Switcher */}
      <div className="lg:hidden px-lg py-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant">
        <div
          role="tablist"
          aria-label="Studio panels"
          className="grid grid-cols-3 p-xs bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant rounded"
        >
          {(['editor', 'context', 'ai'] as MobilePanel[]).map((panel) => (
            <button
              key={panel}
              type="button"
              role="tab"
              aria-selected={mobilePanel === panel}
              onClick={() => setMobilePanel(panel)}
              className={`py-xs rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                mobilePanel === panel
                  ? 'bg-light-surface-container-lowest dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface shadow-sm'
                  : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
              }`}
            >
              <span className="font-label text-label-sm">
                {panel === 'editor' ? 'Editor' : panel === 'context' ? 'Job Context' : 'AI Assist'}
                {panel === 'ai' && aiError ? ' !' : ''}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* 3-Panel Studio Workspace */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0">
        {/* LEFT PANEL: Job Context (3 cols on Desktop, tab on Mobile) */}
        <aside
          aria-label="Job context"
          className={`${
            mobilePanel === 'context' ? 'flex' : 'hidden'
          } lg:flex lg:col-span-3 bg-light-surface-container-low dark:bg-dark-surface-container-low border-b lg:border-b-0 lg:border-r border-light-outline-variant dark:border-dark-outline-variant p-lg pb-24 lg:pb-lg flex-col gap-xl overflow-y-auto`}
        >
          <div className="flex items-start justify-between gap-sm">
            <div className="flex flex-col gap-xs">
              <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Job context
              </span>
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                {job.title}
              </h2>
              <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {job.company}
                {job.workMode ? ` · ${job.workMode}` : ''}
                {job.salaryRange ? ` · ${job.salaryRange}` : ''}
              </span>
            </div>
            <div className="flex flex-col items-end shrink-0">
              <span className="font-mono text-headline-md tabular-nums text-light-primary dark:text-dark-primary">
                {analysis ? `${analysis.overallMatch}%` : '—'}
              </span>
              <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Match
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-sm">
            <h3 className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
              Evidence-backed skills
            </h3>
            {analysis && analysis.matchedSkills.length > 0 ? (
              <div className="flex flex-wrap gap-xs">
                {analysis.matchedSkills.slice(0, 12).map((item) => (
                  <span
                    key={`${item.skill}-${item.evidenceRef}`}
                    title={`Evidence: ${item.evidenceRef}`}
                    className="px-sm py-xs rounded bg-light-surface-container-lowest dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant text-label-sm font-label text-light-on-surface dark:text-dark-on-surface"
                  >
                    {item.skill}
                  </span>
                ))}
              </div>
            ) : (
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Run the profile alignment analysis on the job page to see
                skills matched to your verified profile.
              </span>
            )}
          </div>

          <div className="flex flex-col gap-sm">
            <h3 className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
              Key requirements
            </h3>
            {analysis ? (
              <ul className="list-disc pl-lg flex flex-col gap-xs text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {analysis.overview.keyRequirements.map((item) => (
                  <li key={item.label}>
                    {item.label}
                    {item.importance !== 'unclassified' && (
                      <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {' '}
                        · {item.importance}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Key requirements appear here after the alignment analysis.
              </span>
            )}
          </div>

          <div className="flex flex-col gap-sm">
            <h3 className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
              GitHub projects
            </h3>
            <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Project selection for evidence arrives with the GitHub
              integration sync.
            </span>
          </div>
        </aside>

        {/* CENTER PANEL: Document Editor (6 cols on Desktop, tab on Mobile) */}
        <main
          aria-label="Document editor"
          className={`${
            mobilePanel === 'editor' ? 'flex' : 'hidden'
          } lg:flex lg:col-span-6 flex-col min-w-0 bg-light-background dark:bg-dark-background`}
        >
          {/* Document Tabs */}
          <div
            role="tablist"
            aria-label="Application documents"
            className="px-lg pt-sm bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center gap-md lg:gap-lg overflow-x-auto"
          >
            {DOC_TABS.map((tab) => {
              const isActive = activeKind === tab.kind;
              const exists = artifacts.some((item) => item.type === tab.type);
              return (
                <button
                  key={tab.kind}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveKind(tab.kind)}
                  className={`pb-sm border-b-2 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                    isActive
                      ? 'border-light-primary dark:border-dark-primary text-light-on-surface dark:text-dark-on-surface'
                      : 'border-transparent text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface'
                  }`}
                >
                  <span className="font-label text-label-sm lg:text-label-md">
                    <span className="lg:hidden">{tab.mobileLabel}</span>
                    <span className="hidden lg:inline">{tab.label}</span>
                    {exists ? '' : ' ·'}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Desktop Editor Toolbar */}
          <div className="hidden lg:flex px-lg py-sm bg-light-surface-container-low dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex-wrap items-center justify-between gap-sm">
            <div className="flex items-center gap-xs">
              <button
                type="button"
                aria-label="Undo"
                disabled={past.length === 0}
                onClick={undo}
                className="w-7 h-7 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface disabled:opacity-40 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
              >
                <UndoIcon className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Redo"
                disabled={future.length === 0}
                onClick={redo}
                className="w-7 h-7 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface disabled:opacity-40 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
              >
                <RedoIcon className="w-3.5 h-3.5" />
              </button>
              <span
                className="text-light-outline dark:text-dark-outline mx-xs"
                aria-hidden="true"
              >
                |
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {dirty
                  ? 'Unsaved changes'
                  : activeArtifact?.working
                    ? `Saved ${formatShortDate(activeArtifact.working.savedAt)}`
                    : 'No draft yet'}
              </span>
            </div>

            <div className="flex items-center gap-sm">
              <select
                aria-label="Version history"
                value={viewingVersion !== null ? String(viewingVersion) : 'current'}
                onChange={(e) => {
                  const value = e.target.value;
                  setViewingVersion(value === 'current' ? null : Number(value));
                  if (value !== 'current') setPreviewMode(true);
                }}
                className="h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
              >
                <option value="current">Current draft</option>
                {(activeArtifact?.versions ?? []).map((item) => (
                  <option key={item.version} value={String(item.version)}>
                    v{item.version}
                    {item.label ? ` · ${item.label}` : ''} ·{' '}
                    {formatShortDate(item.savedAt)}
                  </option>
                ))}
              </select>

              <button
                type="button"
                aria-pressed={previewMode}
                onClick={() => setPreviewMode((prev) => !prev)}
                className={`h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary ${
                  previewMode
                    ? 'bg-light-surface-container dark:bg-dark-surface-container'
                    : 'bg-light-surface-container-lowest dark:bg-dark-surface-container-low'
                }`}
              >
                <span className="font-label text-label-sm">
                  {previewMode ? 'Exit preview' : 'Preview mode'}
                </span>
              </button>
            </div>
          </div>

          {/* Editable Document Canvas */}
          <div className="flex-1 px-lg py-lg pb-24 lg:p-xl overflow-y-auto flex flex-col gap-md">
            {/* Mobile Compact Version + Preview Row */}
            <div className="flex lg:hidden items-center justify-between">
              <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {activeArtifact?.currentVersion
                  ? `v${activeArtifact.currentVersion} · `
                  : ''}
                {dirty ? 'Unsaved changes' : activeArtifact?.working ? `Saved ${formatShortDate(activeArtifact.working.savedAt)}` : 'No draft yet'}
              </span>
              <button
                type="button"
                onClick={() => setPreviewMode((prev) => !prev)}
                className="h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-label-sm font-label text-light-on-surface dark:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
              >
                {previewMode ? 'Edit' : 'Preview'}
              </button>
            </div>

            {/* Evidence placeholders notice (anti-hallucination, explicit) */}
            {evidencePlaceholders > 0 && !previewMode && (
              <div
                role="alert"
                className="p-md rounded bg-warning-container/60 border border-warning/30 flex flex-col gap-xs max-w-2xl w-full mx-auto"
              >
                <span className="font-label text-label-sm lg:text-label-md text-on-warning-container">
                  {evidencePlaceholders} evidence placeholder
                  {evidencePlaceholders === 1 ? '' : 's'} in this draft
                </span>
                <span className="font-body text-body-sm text-on-warning-container">
                  Sections marked &quot;[Evidence needed: …]&quot; have no support
                  in your verified profile. Add real evidence or remove them
                  before sending anything.
                </span>
              </div>
            )}

            {/* Viewing a saved version (read-only) */}
            {viewingVersion !== null && (
              <div className="flex items-center justify-between gap-sm p-sm rounded bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant max-w-2xl w-full mx-auto">
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Viewing saved version v{viewingVersion} (read-only).
                </span>
                <button
                  type="button"
                  onClick={() => setViewingVersion(null)}
                  className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline"
                >
                  Back to draft
                </button>
              </div>
            )}

            {/* Empty state: no draft yet for this document */}
            {!activeArtifact && viewingVersion === null && (
              <article className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-2xl flex flex-col gap-md max-w-2xl w-full mx-auto">
                <h1 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  No {activeTab.label.toLowerCase()} yet
                </h1>
                <p className="font-body text-body-sm lg:text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Generate a first draft from your verified profile and this
                  posting. The result is a draft you can edit — it never
                  replaces your Master CV, and nothing is sent anywhere without
                  your consent.
                </p>
                <div className="flex flex-wrap items-center gap-sm">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void generate(activeKind)}
                    className={`${primaryButtonClass} h-9 px-md`}
                  >
                    <span className="font-label text-label-lg">
                      {busyKind(busy) === activeKind
                        ? 'Generating…'
                        : `Generate ${activeTab.label.toLowerCase()}`}
                    </span>
                  </button>
                  <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    AI is optional — the rest of the app works without it.
                  </span>
                </div>
              </article>
            )}

            {/* Document canvas */}
            {(activeArtifact || viewingVersion !== null) && (
              <article
                className={`bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-2xl flex flex-col gap-md lg:gap-xl max-w-2xl w-full mx-auto ${
                  previewMode || viewingVersion !== null ? 'shadow-md' : ''
                }`}
              >
                {viewingVersion !== null ? (
                  (() => {
                    const version = activeArtifact?.versions.find(
                      (item) => item.version === viewingVersion,
                    );
                    return version ? (
                      <VersionPreview content={version.content} kind={activeKind} />
                    ) : (
                      <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        This version could not be loaded.
                      </span>
                    );
                  })()
                ) : !contentReadable ? (
                  <div className="flex flex-col gap-sm" role="alert">
                    <span className="font-label text-label-md text-light-error dark:text-dark-error">
                      This draft could not be read
                    </span>
                    <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Regenerate the {activeTab.label.toLowerCase()} to get a
                      valid draft.
                    </p>
                  </div>
                ) : previewMode ? (
                  <ReadOnlyPreview content={localContent} kind={activeKind} />
                ) : activeKind === 'cv' && cvValid && asCv ? (
                  <CvEditor draft={asCv} onChange={updateCv} onImprove={(heading) => void generate('section', { section: heading })} busy={busy} />
                ) : activeKind === 'cover-letter' && coverValid && asCover ? (
                  <CoverEditor
                    draft={asCover}
                    onChange={(next) => patchContent(next)}
                  />
                ) : activeKind === 'application-email' && emailValid && asEmail ? (
                  <EmailEditor
                    draft={asEmail}
                    onChange={(next) => patchContent(next)}
                  />
                ) : bodyValid && asBody ? (
                  <BodyEditor
                    draft={asBody}
                    onChange={(next) => patchContent(next)}
                    label={activeTab.label}
                  />
                ) : null}
              </article>
            )}

            {/* Draft-level actions under the canvas */}
            {activeArtifact && viewingVersion === null && (
              <div className="flex flex-wrap items-center gap-sm max-w-2xl w-full mx-auto">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void generate(activeKind, { regenerate: true })}
                  className={`${outlineButtonClass} inline-flex items-center gap-xs`}
                >
                  <RefreshIcon className="w-3.5 h-3.5" />
                  <span className="font-label text-label-md">
                    {busyKind(busy) === activeKind ? 'Regenerating…' : 'Regenerate'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={!dirty || busy !== null}
                  onClick={() => void saveWorking()}
                  className={`${outlineButtonClass} lg:hidden`}
                >
                  <span className="font-label text-label-md">Save draft</span>
                </button>
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Regenerating replaces the working draft only — saved versions
                  are never rewritten.
                </span>
              </div>
            )}
          </div>
        </main>

        {/* RIGHT PANEL: AI Assistance (3 cols on Desktop, tab on Mobile) */}
        <aside
          aria-label="AI assistance"
          className={`${
            mobilePanel === 'ai' ? 'flex' : 'hidden'
          } lg:flex lg:col-span-3 bg-light-surface-container-low dark:bg-dark-surface-container-low border-t lg:border-t-0 lg:border-l border-light-outline-variant dark:border-dark-outline-variant p-lg pb-24 lg:pb-lg flex-col gap-xl overflow-y-auto`}
        >
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
              AI assistance
            </h2>
            <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {consent?.configured ? (providerLabel ?? 'Configured') : 'Off'}
            </span>
          </div>

          {/* Provider / consent state */}
          {consent && !consent.configured && (
            <div className="p-md rounded bg-light-surface-container-lowest dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-xs">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                AI not configured
              </span>
              <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                No provider API key is set on this server, so AI generation is
                disabled. Every other feature — jobs, applications, documents,
                recruiters — works normally without it.
              </p>
            </div>
          )}

          {consent?.configured && !consent.consent.granted && (
            <div className="p-md rounded bg-light-surface-container-lowest dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-sm">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Consent required
              </span>
              <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Before the first AI call, review exactly what data is sent to{' '}
                {consent.provider?.label} and agree once. Revocable anytime in
                Settings.
              </p>
              <button
                type="button"
                onClick={() => setConsentOpen(true)}
                className={`${primaryButtonClass} self-start`}
              >
                <span className="font-label text-label-md">Review &amp; enable</span>
              </button>
            </div>
          )}

          {consent?.configured && consent.consent.granted && (
            <div className="flex flex-col gap-xs">
              <span className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                Consent granted{' '}
                {consent.consent.grantedAt
                  ? formatDateTime(consent.consent.grantedAt)
                  : ''}
                .
              </span>
              <Link
                href="/settings"
                className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline"
              >
                Revoke in Settings
              </Link>
            </div>
          )}

          {/* Normalized AI error (quota / rate limit / timeout / provider) */}
          {aiError && (
            <div
              role="alert"
              className="p-md rounded bg-light-error-container/60 dark:bg-dark-error-container/60 border border-light-error/30 flex flex-col gap-xs"
            >
              <span className="font-label text-label-md text-light-error dark:text-dark-error">
                AI action failed
              </span>
              <p className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                {aiError.message}
              </p>
              {aiError.retryAfterSeconds !== null && (
                <p className="font-body text-body-sm text-light-error dark:text-dark-error">
                  Try again {formatRetryAfter(aiError.retryAfterSeconds)}.
                </p>
              )}
              <button
                type="button"
                onClick={() => setAiError(null)}
                className="self-start font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Evidence policy + missing qualification warning (real data) */}
          <div className="p-md rounded bg-light-surface-container-lowest dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-xs">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Drafts only
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Master CV untouched
              </span>
            </div>
            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Generated documents are editable drafts. Nothing is auto-approved
              or sent — you review, edit and save versions yourself.
            </p>
          </div>

          {missingSkills.length > 0 && (
            <div className="p-md rounded bg-light-error-container/40 dark:bg-dark-error-container/40 border border-light-error/25 dark:border-dark-error/25 flex flex-col gap-xs">
              <span className="font-label text-label-md text-light-error dark:text-dark-error">
                Not in your profile
              </span>
              <p className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                {missingSkills
                  .slice(0, 2)
                  .map((item) => item.skill)
                  .join(', ')}{' '}
                {missingSkills.length === 1 ? 'is' : 'are'} listed by the
                posting but absent from your verified profile. Do not invent
                this skill.
              </p>
            </div>
          )}

          {/* Generate actions for every document type */}
          <div className="flex flex-col gap-sm">
            <h3 className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
              Generate documents
            </h3>
            <div className="flex flex-col gap-xs">
              {DOC_TABS.map((tab) => {
                const exists = artifacts.some((item) => item.type === tab.type);
                return (
                  <button
                    key={tab.kind}
                    type="button"
                    disabled={busy !== null || !consent?.configured}
                    onClick={() => void generate(tab.kind, { regenerate: exists })}
                    className={`${outlineButtonClass} w-full flex items-center justify-between gap-sm`}
                  >
                    <span className="font-label text-label-md">{tab.label}</span>
                    <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {busyKind(busy) === tab.kind
                        ? 'Working…'
                        : exists
                          ? 'Regenerate'
                          : 'Generate'}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              CV section improvements are available inside the Tailored CV
              editor.
            </p>
          </div>

          {/* Usage footer — metadata only, never prompt content */}
          <div className="mt-auto pt-md border-t border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-xs">
            <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
              Usage (metadata only)
            </span>
            {usage ? (
              <>
                <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Today: {usage.windows.today.calls} calls · 7d:{' '}
                  {usage.windows.last7Days.calls} · 30d:{' '}
                  {usage.windows.last30Days.calls}
                </span>
                {usage.provider && (
                  <>
                    <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Free plan: {usage.provider.limits.requestsPerMinute}/min ·{' '}
                      {usage.provider.limits.requestsPerDay}/day (verified{' '}
                      {usage.provider.verifiedOn})
                    </span>
                    <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {usage.provider.limitsNote}
                    </span>
                  </>
                )}
              </>
            ) : (
              <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Usage unavailable right now.
              </span>
            )}
          </div>
        </aside>
      </div>

      {/* Mobile Sticky Bottom Action Bar */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 px-lg py-md bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-t border-light-outline-variant dark:border-dark-outline-variant grid grid-cols-4 gap-sm">
        <button
          type="button"
          disabled={!dirty || busy !== null || !activeArtifact}
          onClick={() => void saveWorking()}
          className="h-9 rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
        >
          {busySave(busy) ? 'Saving…' : 'Save draft'}
        </button>
        <button
          type="button"
          disabled={!activeArtifact || busy !== null}
          onClick={() => void saveVersion()}
          className="h-9 rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
        >
          {busyVersion(busy) ? 'Saving…' : 'Save version'}
        </button>
        {activeArtifact ? (
          <a
            href={`/api/v1/ai/artifacts/${activeArtifact.id}/export`}
            className="h-9 rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface inline-flex items-center justify-center"
          >
            Download .txt
          </a>
        ) : (
          <button
            type="button"
            disabled
            className="h-9 rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface disabled:opacity-50"
          >
            Download .txt
          </button>
        )}
        <button
          type="button"
          disabled={busy !== null || !consent?.configured}
          onClick={() => void generate(activeKind, { regenerate: Boolean(activeArtifact) })}
          className="h-9 rounded bg-light-primary dark:bg-dark-primary text-label-md font-label text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
        >
          {busyKind(busy) ? 'Working…' : activeArtifact ? 'Regenerate' : 'Generate'}
        </button>
      </div>

      <AiConsentDialog
        open={consentOpen}
        consent={consent}
        onClose={() => {
          setConsentOpen(false);
          setPendingGenerate(null);
        }}
        onGranted={(updated) => {
          setConsent(updated);
          setConsentOpen(false);
          const pending = pendingGenerate;
          setPendingGenerate(null);
          if (pending) {
            // Consent was just granted server-side; bypass the gate (whose
            // closure still sees the old ungranted consent) and run directly.
            queueMicrotask(() => void executeGenerate(pending.kind, pending.opts));
          }
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Per-type editors (structured content, always editable before use)
// ---------------------------------------------------------------------------

function CvEditor({
  draft,
  onChange,
  onImprove,
  busy,
}: {
  draft: CvDraft;
  onChange: (mutate: (current: CvDraft) => CvDraft) => void;
  onImprove: (heading: string) => void;
  busy: Busy;
}) {
  return (
    <>
      <header className="border-b border-light-outline-variant dark:border-dark-outline-variant pb-md lg:pb-lg flex flex-col gap-xs">
        <input
          aria-label="Document title"
          value={draft.title}
          onChange={(e) => onChange((current) => ({ ...current, title: e.target.value }))}
          className={`${fieldClass} font-headline text-headline-md lg:text-headline-lg`}
        />
        <textarea
          aria-label="Summary"
          rows={3}
          value={draft.summary ?? ''}
          placeholder="Summary — keep it evidence-backed"
          onChange={(e) =>
            onChange((current) => ({ ...current, summary: e.target.value || null }))
          }
          className={`${fieldClass} font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant`}
        />
      </header>

      {draft.sections.map((section, sectionIndex) => (
        <section key={sectionIndex} className="flex flex-col gap-xs lg:gap-md">
          <div className="flex items-center justify-between gap-sm">
            <input
              aria-label={`Section ${sectionIndex + 1} heading`}
              value={section.heading}
              onChange={(e) =>
                onChange((current) => {
                  const sections = [...current.sections];
                  sections[sectionIndex] = { ...section, heading: e.target.value };
                  return { ...current, sections };
                })
              }
              className={`${fieldClass} font-label text-label-sm lg:text-label-md uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant`}
            />
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => onImprove(section.heading)}
              title="Improve just this section with AI (draft only)"
              className="shrink-0 h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-sm font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 inline-flex items-center gap-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
            >
              <RefreshIcon className="w-3 h-3" />
              {busyKind(busy) === 'section' ? 'Improving…' : 'Improve section'}
            </button>
          </div>
          <div className="flex flex-col gap-xs">
            {section.blocks.map((block, blockIndex) => (
              <textarea
                key={blockIndex}
                rows={2}
                aria-label={`${section.heading} block ${blockIndex + 1}`}
                value={block}
                onChange={(e) =>
                  onChange((current) => {
                    const sections = [...current.sections];
                    const blocks = [...section.blocks];
                    blocks[blockIndex] = e.target.value;
                    sections[sectionIndex] = { ...section, blocks };
                    return { ...current, sections };
                  })
                }
                className={`${fieldClass} resize-y`}
              />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

function CoverEditor({
  draft,
  onChange,
}: {
  draft: CoverDraft;
  onChange: (next: CoverDraft) => void;
}) {
  return (
    <>
      {draft.paragraphs.map((paragraph, index) => (
        <section key={index} className="flex flex-col gap-xs">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Paragraph {index + 1}
            </span>
            <button
              type="button"
              aria-label={`Remove paragraph ${index + 1}`}
              disabled={draft.paragraphs.length === 1}
              onClick={() =>
                onChange({ paragraphs: draft.paragraphs.filter((_, i) => i !== index) })
              }
              className="w-6 h-6 rounded text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-error dark:hover:text-dark-error disabled:opacity-40 inline-flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary"
            >
              <CloseIcon className="w-3.5 h-3.5" />
            </button>
          </div>
          <textarea
            rows={4}
            aria-label={`Paragraph ${index + 1}`}
            value={paragraph}
            onChange={(e) => {
              const paragraphs = [...draft.paragraphs];
              paragraphs[index] = e.target.value;
              onChange({ paragraphs });
            }}
            className={`${fieldClass} resize-y`}
          />
        </section>
      ))}
      <button
        type="button"
        disabled={draft.paragraphs.length >= 12}
        onClick={() => onChange({ paragraphs: [...draft.paragraphs, ''] })}
        className="self-start h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-sm font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 inline-flex items-center gap-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
      >
        <PlusIcon className="w-3.5 h-3.5" />
        Add paragraph
      </button>
    </>
  );
}

function EmailEditor({
  draft,
  onChange,
}: {
  draft: EmailDraft;
  onChange: (next: EmailDraft) => void;
}) {
  return (
    <>
      <label className="flex flex-col gap-xs">
        <span className="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Subject
        </span>
        <input
          value={draft.subject}
          onChange={(e) => onChange({ ...draft, subject: e.target.value })}
          className={`${fieldClass} font-title text-title-md`}
        />
      </label>
      <label className="flex flex-col gap-xs">
        <span className="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Body
        </span>
        <textarea
          rows={14}
          value={draft.body}
          onChange={(e) => onChange({ ...draft, body: e.target.value })}
          className={`${fieldClass} resize-y`}
        />
      </label>
      <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        No recipient is filled in and nothing is ever sent from here — copy
        this draft into your own mail client when you are ready.
      </p>
    </>
  );
}

function BodyEditor({
  draft,
  onChange,
  label,
}: {
  draft: BodyDraft;
  onChange: (next: BodyDraft) => void;
  label: string;
}) {
  return (
    <>
      <label className="flex flex-col gap-xs">
        <span className="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {label}
        </span>
        <textarea
          rows={10}
          value={draft.body}
          onChange={(e) => onChange({ ...draft, body: e.target.value })}
          className={`${fieldClass} resize-y`}
        />
      </label>
      <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        For manual use only — this message is never sent automatically.
      </p>
    </>
  );
}

// ---------------------------------------------------------------------------
// Read-only renderings (preview mode + saved versions)
// ---------------------------------------------------------------------------

function ReadOnlyPreview({ content, kind }: { content: unknown; kind: DocKind }) {
  if (kind === 'cv') {
    const cv = content as CvDraft;
    return (
      <div className="flex flex-col gap-md lg:gap-xl">
        <header className="border-b border-light-outline-variant dark:border-dark-outline-variant pb-md lg:pb-lg flex flex-col gap-xs">
          <h1 className="font-headline text-headline-md lg:text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            {cv.title}
          </h1>
          {cv.summary && (
            <p className="font-body text-body-sm lg:text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {cv.summary}
            </p>
          )}
        </header>
        {cv.sections.map((section, index) => (
          <section key={index} className="flex flex-col gap-xs">
            <h2 className="font-label text-label-sm lg:text-label-md uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {section.heading}
            </h2>
            <ul className="list-disc pl-lg flex flex-col gap-xs text-body-sm lg:text-body-md text-light-on-surface dark:text-dark-on-surface">
              {section.blocks.map((block, blockIndex) => (
                <li key={blockIndex}>{block}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  }
  if (kind === 'cover-letter') {
    const cover = content as CoverDraft;
    return (
      <div className="flex flex-col gap-md text-body-sm lg:text-body-md text-light-on-surface dark:text-dark-on-surface">
        {cover.paragraphs.map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
      </div>
    );
  }
  if (kind === 'application-email') {
    const email = content as EmailDraft;
    return (
      <div className="flex flex-col gap-md">
        <h3 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
          {email.subject}
        </h3>
        <p className="whitespace-pre-line text-body-sm lg:text-body-md text-light-on-surface dark:text-dark-on-surface">
          {email.body}
        </p>
      </div>
    );
  }
  const body = (content as BodyDraft).body;
  return (
    <p className="whitespace-pre-line text-body-sm lg:text-body-md text-light-on-surface dark:text-dark-on-surface">
      {body}
    </p>
  );
}

function VersionPreview({ content, kind }: { content: unknown; kind: DocKind }) {
  return <ReadOnlyPreview content={content} kind={kind} />;
}
