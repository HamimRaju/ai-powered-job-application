'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { APPLICATION_STATUS_LABELS, type JobDto } from '@careerpilot/server/contracts';
import { apiFetch, ApiRequestError } from '@/lib/api';
import JobAlignmentPanel from '@/components/ai/job-alignment-panel';
import {
  employmentTypeLabel,
  formatLongDate,
  formatShortDate,
  workModeLabel,
} from '@/lib/format';

type LoadState = 'loading' | 'ready' | 'not-found' | 'error';

const cardClass =
  'bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md';

const sectionTitleClass =
  'font-title text-title-md text-light-on-surface dark:text-dark-on-surface';

/**
 * Job detail screen: fetches the live job by id, shows its posting facts and
 * application state, offers the Step 18 "start application" action, and
 * renders the live Step 21 profile-alignment analysis panel.
 */
export default function JobDetail({ jobId }: { jobId: string }) {
  const router = useRouter();
  const [state, setState] = useState<LoadState>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [job, setJob] = useState<JobDto | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState('loading');
    setLoadError(null);
    try {
      const result = await apiFetch<{ data: JobDto }>(`/api/v1/jobs/${jobId}`);
      setJob(result.data);
      setState('ready');
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.status === 404) {
        setState('not-found');
        return;
      }
      setState('error');
      setLoadError(caught instanceof Error ? caught.message : 'Request failed.');
    }
  }, [jobId]);

  useEffect(() => {
    // Defer to a microtask: the React lint rule forbids synchronous state
    // updates in an effect body, and load() sets the loading state.
    queueMicrotask(() => void load());
  }, [load]);

  const startApplication = useCallback(async () => {
    if (starting) return;
    setStarting(true);
    setStartError(null);
    try {
      const result = await apiFetch<{ data: { id: string } }>(
        '/api/v1/applications',
        { method: 'POST', body: JSON.stringify({ jobId }) },
      );
      router.push(`/applications/${result.data.id}`);
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.code === 'CONFLICT') {
        const existingId =
          typeof caught.details?.existingId === 'string'
            ? caught.details.existingId
            : null;
        if (existingId) {
          router.push(`/applications/${existingId}`);
          return;
        }
      }
      setStartError(
        caught instanceof Error ? caught.message : 'Request failed.',
      );
      setStarting(false);
    }
  }, [starting, jobId, router]);

  if (state === 'loading') {
    return (
      <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl">
        <div
          role="status"
          className={`${cardClass} p-2xl text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant`}
        >
          Loading job…
        </div>
      </div>
    );
  }

  if (state === 'not-found') {
    return (
      <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl">
        <div className={`${cardClass} p-2xl flex flex-col items-center text-center gap-md`}>
          <h1 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
            Job not found
          </h1>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            It may have been deleted, or it belongs to another account.
          </p>
          <Link
            href="/my-jobs"
            className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary inline-flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">Back to My Jobs</span>
          </Link>
        </div>
      </div>
    );
  }

  if (state === 'error' || !job) {
    return (
      <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl">
        <div className={`${cardClass} p-2xl flex flex-col items-center text-center gap-md`}>
          <span className="font-title text-title-md text-light-error dark:text-dark-error">
            {loadError ?? 'Could not load this job.'}
          </span>
          <button
            type="button"
            onClick={() => void load()}
            className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const application = job.application;

  return (
    <>
      <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl pb-24 lg:pb-2xl grid grid-cols-1 lg:grid-cols-12 gap-xl lg:gap-2xl items-start">
        {/* Role Header */}
        <div className="lg:col-span-7 lg:col-start-1 flex flex-col gap-xs lg:gap-sm border-b border-light-outline-variant dark:border-dark-outline-variant pb-lg lg:pb-xl">
          <div className="flex items-center gap-sm">
            <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {job.company}
            </span>
            <span
              className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
              aria-hidden="true"
            >
              ·
            </span>
            <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {job.deadline ? `Deadline ${formatShortDate(job.deadline)}` : 'No deadline'}
            </span>
          </div>
          <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
            {job.title}
          </h1>
          <div className="flex flex-wrap items-center gap-sm lg:gap-md pt-xs text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <span>
              {job.location ?? 'Location not set'} ({workModeLabel(job.workMode)})
            </span>
            <span aria-hidden="true">·</span>
            <span>{employmentTypeLabel(job.employmentType)}</span>
            {job.salaryRange && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-mono-sm tabular-nums">{job.salaryRange}</span>
              </>
            )}
            {job.url && (
              <>
                <span aria-hidden="true">·</span>
                <a
                  href={job.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-light-primary dark:text-dark-primary hover:underline"
                >
                  Open posting
                </a>
              </>
            )}
          </div>
        </div>

        {/* Application + AI state (right 5 cols on desktop) */}
        <aside
          aria-label="Application and analysis"
          className="lg:col-span-5 lg:col-start-8 lg:row-start-1 lg:row-span-3 flex flex-col gap-lg"
        >
          {/* Application state */}
          <section className={`${cardClass} overflow-hidden flex flex-col`}>
            <div className="p-lg border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container flex items-center justify-between gap-md">
              <div className="flex flex-col">
                <h2 className={sectionTitleClass}>Application</h2>
                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {application
                    ? 'One active application per job (D-09)'
                    : 'No application started yet'}
                </span>
              </div>
              {application && (
                <span className="px-sm py-xs rounded-full bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container text-label-sm font-label shrink-0">
                  {APPLICATION_STATUS_LABELS[application.status]}
                </span>
              )}
            </div>
            <div className="p-lg flex flex-col gap-sm">
              {application ? (
                <Link
                  href={`/applications/${application.id}`}
                  className="w-full h-9 rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:bg-light-on-primary-container dark:hover:bg-dark-on-primary-container transition-colors duration-state-change flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2"
                >
                  <span className="font-label text-label-lg">Open application</span>
                </Link>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={starting}
                    onClick={() => void startApplication()}
                    className="w-full h-9 rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 hover:bg-light-on-primary-container dark:hover:bg-dark-on-primary-container transition-colors duration-state-change flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2"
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
                </>
              )}
            </div>
          </section>

          {/* Profile alignment (live AI analysis — Step 21) */}
          <JobAlignmentPanel jobId={jobId} />

          {/* Posting facts */}
          <section className={`${cardClass} overflow-hidden flex flex-col`}>
            <div className="p-lg border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container">
              <h2 className={sectionTitleClass}>Posting</h2>
            </div>
            <dl className="p-lg grid grid-cols-2 gap-md text-body-sm">
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Source
              </dt>
              <dd className="text-light-on-surface dark:text-dark-on-surface capitalize">
                {job.source}
              </dd>
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Added
              </dt>
              <dd className="text-light-on-surface dark:text-dark-on-surface">
                {formatLongDate(job.createdAt)}
              </dd>
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Deadline
              </dt>
              <dd className="text-light-on-surface dark:text-dark-on-surface">
                {job.deadline ? formatLongDate(job.deadline) : '—'}
              </dd>
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Last updated
              </dt>
              <dd className="text-light-on-surface dark:text-dark-on-surface">
                {formatLongDate(job.updatedAt)}
              </dd>
            </dl>
          </section>
        </aside>

        {/* Job Description */}
        <div className="lg:col-span-7 lg:col-start-1 flex flex-col gap-xl">
          <section className="flex flex-col gap-sm">
            <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Job description
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-pretty whitespace-pre-line">
              {job.description}
            </p>
          </section>
        </div>
      </div>

      {/* Mobile Sticky Application Bar (replaces the bottom nav on this screen) */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 p-md bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-t border-light-outline-variant dark:border-dark-outline-variant">
        {application ? (
          <Link
            href={`/applications/${application.id}`}
            className="w-full h-10 rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">Open application</span>
          </Link>
        ) : (
          <button
            type="button"
            disabled={starting}
            onClick={() => void startApplication()}
            className="w-full h-10 rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">
              {starting ? 'Starting…' : 'Start application'}
            </span>
          </button>
        )}
      </div>
    </>
  );
}
