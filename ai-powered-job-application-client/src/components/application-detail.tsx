'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  APPLICATION_ALLOWED_TRANSITIONS,
  APPLICATION_STATUS_LABELS,
  type ApplicationDetailDto,
  type ApplicationHistoryDto,
  type ApplicationStatus,
  type CommunicationDto,
  type DocumentSummaryDto,
  type FollowupViewDto,
  type RecruiterSummaryDto,
} from '@careerpilot/server/contracts';
import { apiFetch, ApiRequestError } from '@/lib/api';
import { fetchCommunications } from '@/lib/communications';
import { fetchApplicationFollowUps } from '@/lib/followups';
import { formatDateTime, formatLongDate, workModeLabel, employmentTypeLabel } from '@/lib/format';

type LoadState = 'loading' | 'ready' | 'not-found' | 'error';

const inputClass =
  'rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none';

const cardClass =
  'bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md';

const sectionTitleClass =
  'font-title text-title-md text-light-on-surface dark:text-dark-on-surface';

/**
 * Application detail screen: fetches the live application (and its status
 * history) by id, supports status transitions, notes editing and deletion.
 * Responsive: single column on mobile, 8/4 column split on desktop.
 */
export default function ApplicationDetail({
  applicationId,
}: {
  applicationId: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<LoadState>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [application, setApplication] = useState<ApplicationDetailDto | null>(null);
  const [history, setHistory] = useState<ApplicationHistoryDto['items']>([]);

  const [nextStatus, setNextStatus] = useState<ApplicationStatus | ''>('');
  const [statusNote, setStatusNote] = useState('');
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [notes, setNotes] = useState('');
  const [notesBusy, setNotesBusy] = useState(false);
  const [notesMessage, setNotesMessage] = useState<string | null>(null);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Linked library documents (Step 20 — document → application association)
  const [linkedDocuments, setLinkedDocuments] = useState<DocumentSummaryDto[]>([]);
  const [linkedDocumentsError, setLinkedDocumentsError] = useState<string | null>(null);

  // Synced Gmail communications linked to this application (Step 23)
  const [communications, setCommunications] = useState<CommunicationDto[]>([]);
  const [communicationsError, setCommunicationsError] = useState<string | null>(null);

  // Follow-up reminders for this application (Step 24)
  const [followUps, setFollowUps] = useState<FollowupViewDto[]>([]);
  const [followUpsError, setFollowUpsError] = useState<string | null>(null);

  // Recruiter association (Step 19)
  const [recruiterPickerOpen, setRecruiterPickerOpen] = useState(false);
  const [recruiterOptions, setRecruiterOptions] = useState<
    RecruiterSummaryDto[] | null
  >(null);
  const [recruiterLoading, setRecruiterLoading] = useState(false);
  const [recruiterBusy, setRecruiterBusy] = useState(false);
  const [recruiterMessage, setRecruiterMessage] = useState<string | null>(null);
  const [pickedRecruiterId, setPickedRecruiterId] = useState('');

  const load = useCallback(async () => {
    setState('loading');
    setLoadError(null);
    try {
      const [detailResult, historyResult, documentsResult, communicationsResult, followUpsResult] =
        await Promise.all([
          apiFetch<{ data: ApplicationDetailDto }>(
            `/api/v1/applications/${applicationId}`,
          ),
          apiFetch<{ data: ApplicationHistoryDto }>(
            `/api/v1/applications/${applicationId}/history`,
          ),
          apiFetch<{ data: { items: DocumentSummaryDto[] } }>(
            `/api/v1/documents?applicationId=${applicationId}&limit=50`,
          ).catch(() => null),
          fetchCommunications({ applicationId, limit: 50 }).catch(() => null),
          fetchApplicationFollowUps(applicationId).catch(() => null),
        ]);
      setApplication(detailResult.data);
      setHistory(historyResult.data.items);
      setLinkedDocuments(documentsResult?.data.items ?? []);
      setLinkedDocumentsError(
        documentsResult ? null : 'Linked documents could not be loaded.',
      );
      setCommunications(communicationsResult?.items ?? []);
      setCommunicationsError(
        communicationsResult ? null : 'Communications could not be loaded.',
      );
      setFollowUps(followUpsResult?.items ?? []);
      setFollowUpsError(
        followUpsResult ? null : 'Follow-ups could not be loaded.',
      );
      setNotes(detailResult.data.notes ?? '');
      setState('ready');
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.status === 404) {
        setState('not-found');
        return;
      }
      setState('error');
      setLoadError(
        caught instanceof Error ? caught.message : 'Request failed.',
      );
    }
  }, [applicationId]);

  useEffect(() => {
    // Defer to a microtask: the React lint rule forbids synchronous state
    // updates in an effect body, and load() sets the loading state.
    queueMicrotask(() => void load());
  }, [load]);

  // Default the transition select to the first allowed destination.
  useEffect(() => {
    if (!application) return;
    const allowed = APPLICATION_ALLOWED_TRANSITIONS[application.status];
    queueMicrotask(() => {
      setNextStatus(allowed[0] ?? '');
      setStatusNote('');
      setStatusError(null);
    });
  }, [application?.status, application]);

  const allowedTransitions = application
    ? APPLICATION_ALLOWED_TRANSITIONS[application.status]
    : [];

  const handleStatusChange = useCallback(async () => {
    if (!application || !nextStatus || statusBusy) return;
    setStatusBusy(true);
    setStatusError(null);
    try {
      const body: { status: ApplicationStatus; note?: string } = {
        status: nextStatus,
      };
      if (statusNote.trim()) body.note = statusNote.trim().slice(0, 500);
      const result = await apiFetch<{ data: ApplicationDetailDto }>(
        `/api/v1/applications/${applicationId}/status`,
        { method: 'POST', body: JSON.stringify(body) },
      );
      setApplication(result.data);
      setNotes(result.data.notes ?? '');
      const historyResult = await apiFetch<{ data: ApplicationHistoryDto }>(
        `/api/v1/applications/${applicationId}/history`,
      );
      setHistory(historyResult.data.items);
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.status === 409) {
        setStatusError(caught.message);
        void load(); // refresh after a concurrent change
      } else {
        setStatusError(
          caught instanceof Error ? caught.message : 'Request failed.',
        );
      }
    } finally {
      setStatusBusy(false);
    }
  }, [application, nextStatus, statusNote, statusBusy, applicationId, load]);

  const handleSaveNotes = useCallback(async () => {
    if (!application || notesBusy) return;
    setNotesBusy(true);
    setNotesMessage(null);
    try {
      const result = await apiFetch<{ data: ApplicationDetailDto }>(
        `/api/v1/applications/${applicationId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            notes: notes.trim() ? notes.trim() : null,
            expectedUpdatedAt: application.updatedAt,
          }),
        },
      );
      setApplication(result.data);
      setNotes(result.data.notes ?? '');
      setNotesMessage('Notes saved.');
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.status === 409) {
        setNotesMessage(caught.message);
        void load();
      } else {
        setNotesMessage(
          caught instanceof Error ? caught.message : 'Request failed.',
        );
      }
    } finally {
      setNotesBusy(false);
    }
  }, [application, notes, notesBusy, applicationId, load]);

  const handleDelete = useCallback(async () => {
    if (deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await apiFetch<void>(
        `/api/v1/applications/${applicationId}?confirm=true`,
        { method: 'DELETE' },
      );
      router.push('/applications');
    } catch (caught) {
      setDeleteError(
        caught instanceof Error ? caught.message : 'Request failed.',
      );
      setDeleteBusy(false);
      setConfirmDelete(false);
    }
  }, [deleteBusy, applicationId, router]);

  /** Loads the recruiter options once when the picker opens (server-side page). */
  const openRecruiterPicker = useCallback(async () => {
    setRecruiterPickerOpen(true);
    setRecruiterMessage(null);
    if (recruiterOptions !== null || recruiterLoading) return;
    setRecruiterLoading(true);
    try {
      const result = await apiFetch<{
        data: { items: RecruiterSummaryDto[] };
      }>('/api/v1/recruiters?limit=50&sort=name_asc');
      setRecruiterOptions(result.data.items);
    } catch (caught) {
      setRecruiterOptions([]);
      setRecruiterMessage(
        caught instanceof Error ? caught.message : 'Could not load recruiters.',
      );
    } finally {
      setRecruiterLoading(false);
    }
  }, [recruiterOptions, recruiterLoading]);

  const handleRecruiterLink = useCallback(
    async (recruiterId: string | null) => {
      if (!application || recruiterBusy) return;
      setRecruiterBusy(true);
      setRecruiterMessage(null);
      try {
        const result = await apiFetch<{ data: ApplicationDetailDto }>(
          `/api/v1/applications/${applicationId}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              recruiterId,
              expectedUpdatedAt: application.updatedAt,
            }),
          },
        );
        setApplication(result.data);
        setRecruiterPickerOpen(false);
        setPickedRecruiterId('');
        setRecruiterMessage(
          recruiterId ? 'Recruiter linked.' : 'Recruiter removed.',
        );
      } catch (caught) {
        if (caught instanceof ApiRequestError && caught.status === 409) {
          setRecruiterMessage(caught.message);
          void load(); // refresh after a concurrent change
        } else {
          setRecruiterMessage(
            caught instanceof Error ? caught.message : 'Request failed.',
          );
        }
      } finally {
        setRecruiterBusy(false);
      }
    },
    [application, recruiterBusy, applicationId, load],
  );

  if (state === 'loading') {
    return (
      <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl">
        <div
          role="status"
          className={`${cardClass} p-2xl text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant`}
        >
          Loading application…
        </div>
      </div>
    );
  }

  if (state === 'not-found') {
    return (
      <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl">
        <div className={`${cardClass} p-2xl flex flex-col items-center text-center gap-md`}>
          <h1 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
            Application not found
          </h1>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            It may have been deleted, or it belongs to another account.
          </p>
          <Link
            href="/applications"
            className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary inline-flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">Back to tracker</span>
          </Link>
        </div>
      </div>
    );
  }

  if (state === 'error' || !application) {
    return (
      <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl">
        <div className={`${cardClass} p-2xl flex flex-col items-center text-center gap-md`}>
          <span className="font-title text-title-md text-light-error dark:text-dark-error">
            {loadError ?? 'Could not load this application.'}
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

  const job = application.job;

  return (
    <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl pb-24 lg:pb-2xl grid grid-cols-1 lg:grid-cols-12 gap-lg lg:gap-2xl items-start">
      {/* Left 8 cols: Overview, Submitted Materials, Communications, Notes */}
      <div className="lg:col-span-8 flex flex-col gap-lg lg:gap-xl">
        <section className={`${cardClass} p-lg lg:p-xl flex flex-col gap-xs lg:gap-md`}>
          <div className="flex items-start justify-between gap-md">
            <div className="flex flex-col gap-xs">
              <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {job ? `${job.company}` : 'Job'} · Created{' '}
                {formatLongDate(application.createdAt)}
              </span>
              <h1 className="font-headline text-headline-md lg:text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                {job ? `${job.title} — ${job.company}` : 'Application'}
              </h1>
            </div>
            <span className="hidden sm:inline-flex px-sm py-xs rounded-full bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container text-label-sm font-label shrink-0">
              {application.statusLabel}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-md pt-md border-t border-light-outline-variant dark:border-dark-outline-variant">
            <div className="flex flex-col">
              <span className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Status
              </span>
              <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                {application.statusLabel}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Applied
              </span>
              <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                {application.submittedAt
                  ? formatLongDate(application.submittedAt)
                  : 'Not submitted'}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Location
              </span>
              <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                {job ? (job.location ?? '—') : '—'}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Role
              </span>
              <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                {job
                  ? `${employmentTypeLabel(job.employmentType)} · ${workModeLabel(job.workMode)}`
                  : '—'}
              </span>
            </div>
          </div>
        </section>

        {/* Submitted CV & Cover Letter */}
        <section className={`${cardClass} divide-y divide-light-outline-variant dark:divide-dark-outline-variant`}>
          <div className="px-lg py-md bg-light-surface-container-low dark:bg-dark-surface-container">
            <h2 className={sectionTitleClass}>Submitted materials</h2>
          </div>
          {application.submittedDocumentVersions.length === 0 ? (
            <div className="p-lg flex flex-col gap-xs">
              <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                No submitted materials yet.
              </span>
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Immutable document snapshots arrive with the Documents step —
                nothing is attached to this application yet.
              </span>
            </div>
          ) : (
            application.submittedDocumentVersions.map((version) => (
              <div key={version.documentId} className="p-lg flex items-center justify-between gap-md">
                <div className="flex flex-col">
                  <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                    {version.format.toUpperCase()} snapshot
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {formatDateTime(version.submittedAt)} · sha256{' '}
                    {version.sha256.slice(0, 12)}…
                  </span>
                </div>
              </div>
            ))
          )}
        </section>

        {/* Linked Library Documents (association set from the Documents screen) */}
        <section className={`${cardClass} divide-y divide-light-outline-variant dark:divide-dark-outline-variant`}>
          <div className="px-lg py-md bg-light-surface-container-low dark:bg-dark-surface-container">
            <h2 className={sectionTitleClass}>Linked documents</h2>
          </div>
          {linkedDocumentsError ? (
            <div className="p-lg flex flex-col gap-xs">
              <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                {linkedDocumentsError}
              </span>
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Open the Documents screen to review your library.
              </span>
            </div>
          ) : linkedDocuments.length === 0 ? (
            <div className="p-lg flex flex-col gap-xs">
              <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                No documents linked to this application yet.
              </span>
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Link supporting documents from the Documents screen — nothing is
                attached automatically.
              </span>
            </div>
          ) : (
            linkedDocuments.map((doc) => (
              <div key={doc.id} className="p-lg flex items-center justify-between gap-md">
                <div className="flex flex-col min-w-0">
                  <Link
                    href="/documents"
                    className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface hover:text-light-primary dark:hover:text-dark-primary truncate"
                  >
                    {doc.originalName ?? 'Untitled document'}
                  </Link>
                  <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {doc.format.toUpperCase()}
                    {doc.version ? ` · v${doc.version}` : ''} · updated{' '}
                    {formatDateTime(doc.updatedAt)}
                  </span>
                </div>
                <a
                  href={`/api/v1/documents/${doc.id}/download`}
                  className="h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface font-label text-label-sm inline-flex items-center shrink-0"
                >
                  Download
                </a>
              </div>
            ))
          )}
        </section>

        {/* Communication History (live Gmail cache, Step 23) */}
        <section className={`${cardClass} divide-y divide-light-outline-variant dark:divide-dark-outline-variant`}>
          <div className="px-lg py-md bg-light-surface-container-low dark:bg-dark-surface-container flex items-center justify-between gap-sm">
            <h2 className={sectionTitleClass}>Communication history</h2>
            <Link
              href="/communications"
              className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline shrink-0"
            >
              View in Communications
            </Link>
          </div>
          <div className="p-lg flex flex-col gap-sm">
            {communicationsError ? (
              <span role="alert" className="text-body-sm text-light-error dark:text-dark-error">
                {communicationsError}
              </span>
            ) : communications.length === 0 ? (
              <>
                <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                  No communications recorded.
                </span>
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Connect Gmail and sync from Integrations — confirmed matches
                  for this application will appear here.
                </span>
              </>
            ) : (
              <>
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Last activity{' '}
                  {formatDateTime(communications[0].internalDate)} ·{' '}
                  {communications.length} message{communications.length === 1 ? '' : 's'}
                </span>
                <ul className="flex flex-col gap-xs">
                  {communications.map((item) => (
                    <li
                      key={item.id}
                      className="p-sm rounded border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-xs"
                    >
                      <span className="flex items-center justify-between gap-sm">
                        <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface capitalize">
                          {item.direction} · {item.fromName ?? item.from}
                        </span>
                        <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {formatDateTime(item.internalDate)}
                        </span>
                      </span>
                      <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                        {item.subject || '(no subject)'}
                      </span>
                      {item.snippet && (
                        <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-2">
                          {item.snippet}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </section>

        {/* Follow-ups (Step 24) */}
        <section className={`${cardClass} divide-y divide-light-outline-variant dark:divide-dark-outline-variant`}>
          <div className="px-lg py-md bg-light-surface-container-low dark:bg-dark-surface-container flex items-center justify-between gap-sm">
            <h2 className={sectionTitleClass}>Follow-ups</h2>
            <Link
              href="/follow-ups"
              className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline shrink-0"
            >
              Follow-up Center
            </Link>
          </div>
          <div className="p-lg flex flex-col gap-sm">
            {followUpsError ? (
              <span role="alert" className="text-body-sm text-light-error dark:text-dark-error">
                {followUpsError}
              </span>
            ) : followUps.length === 0 ? (
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                No follow-up scheduled yet. After you apply, the 5-business-day
                reminder appears here.
              </span>
            ) : (
              <ul className="flex flex-col gap-xs">
                {followUps.map((item) => (
                  <li
                    key={item.reminder.id}
                    className="p-sm rounded border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-sm"
                  >
                    <span className="flex flex-col gap-xs">
                      <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                        Follow-up #{item.reminder.followupSequence} · {item.reminder.state}
                      </span>
                      <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Due {formatDateTime(item.reminder.dueDate)}
                        {item.eligibility.eligible ? ' · Eligible now' : ''}
                        {!item.eligibility.gmailVerified ? ' · Gmail not verified current' : ''}
                      </span>
                    </span>
                    <Link
                      href={`/follow-ups/${item.reminder.id}`}
                      className="font-label text-label-sm text-light-primary dark:text-dark-primary hover:underline shrink-0"
                    >
                      Review
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Notes */}
        <section className={`${cardClass} p-lg flex flex-col gap-sm`}>
          <div className="flex items-center justify-between gap-sm">
            <h2 className={sectionTitleClass}>Notes</h2>
            <button
              type="button"
              disabled={notesBusy}
              onClick={() => void handleSaveNotes()}
              className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
            >
              <span className="font-label text-label-md">
                {notesBusy ? 'Saving…' : 'Save notes'}
              </span>
            </button>
          </div>
          <textarea
            rows={4}
            aria-label="Application notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Interview talking points, salary expectations, referral context…"
            className={`${inputClass} w-full p-sm resize-y`}
          />
          {notesMessage && (
            <span
              role="status"
              className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              {notesMessage}
            </span>
          )}
        </section>
      </div>

      {/* Right 4 cols: Status change, History, Job, Recruiter, Follow-ups, Delete */}
      <aside className="lg:col-span-4 flex flex-col gap-lg lg:gap-xl">
        {/* Status transition */}
        <section className={`${cardClass} p-lg flex flex-col gap-sm`}>
          <h2 className={sectionTitleClass}>Change status</h2>
          {allowedTransitions.length === 0 ? (
            <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              “{application.statusLabel}” is a terminal status — no further
              transitions are allowed.
            </span>
          ) : (
            <>
              <div className="flex flex-col gap-sm">
                <select
                  aria-label="New status"
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value as ApplicationStatus)}
                  className={`${inputClass} h-9 px-sm`}
                >
                  {allowedTransitions.map((status) => (
                    <option key={status} value={status}>
                      {APPLICATION_STATUS_LABELS[status]}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  aria-label="Transition note (optional)"
                  value={statusNote}
                  onChange={(e) => setStatusNote(e.target.value)}
                  placeholder="Note (optional, max 500 characters)"
                  maxLength={500}
                  className={`${inputClass} h-9 px-md`}
                />
                <button
                  type="button"
                  disabled={statusBusy || !nextStatus}
                  onClick={() => void handleStatusChange()}
                  className="h-9 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
                >
                  <span className="font-label text-label-lg">
                    {statusBusy ? 'Updating…' : 'Update status'}
                  </span>
                </button>
              </div>
              {statusError && (
                <span role="alert" className="text-body-sm text-light-error dark:text-dark-error">
                  {statusError}
                </span>
              )}
            </>
          )}
        </section>

        {/* Status history */}
        <section className={`${cardClass} p-lg flex flex-col gap-md`}>
          <h2 className={sectionTitleClass}>Status history</h2>
          <ul className="flex flex-col gap-sm text-body-sm">
            {history.map((entry, index) => (
              <li
                key={`${entry.at}-${index}`}
                className="flex flex-col gap-xs border-b border-light-outline-variant dark:border-dark-outline-variant pb-sm last:border-0"
              >
                <div className="flex justify-between gap-sm">
                  <span className="text-light-on-surface dark:text-dark-on-surface">
                    {entry.from
                      ? `${APPLICATION_STATUS_LABELS[entry.from]} → ${APPLICATION_STATUS_LABELS[entry.to]}`
                      : `Created · ${APPLICATION_STATUS_LABELS[entry.to]}`}
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                    {formatDateTime(entry.at)}
                  </span>
                </div>
                {entry.note && (
                  <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {entry.note}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>

        {/* Linked job */}
        {job && (
          <section className={`${cardClass} p-lg flex flex-col gap-sm`}>
            <h2 className={sectionTitleClass}>Job</h2>
            <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
              {job.title}
            </span>
            <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {job.company}
              {job.location ? ` · ${job.location}` : ''} · Deadline{' '}
              {job.deadline ? formatLongDate(job.deadline) : '—'}
            </span>
            <Link
              href={`/my-jobs/${job.id}`}
              className="text-label-md font-label text-light-primary dark:text-dark-primary hover:underline"
            >
              Open job detail
            </Link>
          </section>
        )}

        {/* Recruiter */}
        <section className={`${cardClass} p-lg flex flex-col gap-sm`}>
          <h2 className={sectionTitleClass}>Recruiter</h2>
          {application.recruiter ? (
            <>
              <div className="flex flex-col gap-xs">
                <Link
                  href={`/recruiters/${application.recruiter.id}`}
                  className="font-label text-label-lg text-light-primary dark:text-dark-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded"
                >
                  {application.recruiter.fullName}
                </Link>
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {application.recruiter.designation
                    ? `${application.recruiter.designation} · `
                    : ''}
                  {application.recruiter.company} ·{' '}
                  {application.recruiter.verificationStatusLabel}
                </span>
              </div>
              <div className="flex items-center gap-sm">
                <button
                  type="button"
                  disabled={recruiterBusy}
                  onClick={() => void openRecruiterPicker()}
                  className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                >
                  Change
                </button>
                <button
                  type="button"
                  disabled={recruiterBusy}
                  onClick={() => void handleRecruiterLink(null)}
                  className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-error dark:text-dark-error hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error transition-colors duration-state-change"
                >
                  Remove
                </button>
              </div>
            </>
          ) : (
            <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              No recruiter linked.
            </span>
          )}

          {recruiterPickerOpen && (
            <div className="flex flex-col gap-sm border-t border-light-outline-variant dark:border-dark-outline-variant pt-sm">
              <span className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {application.recruiter
                  ? 'Choose a different primary recruiter'
                  : 'Link your primary recruiter for this application'}
              </span>
              {recruiterLoading ? (
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Loading recruiters…
                </span>
              ) : (recruiterOptions ?? []).length === 0 ? (
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  No recruiters saved yet — add one from the Recruiters page.
                </span>
              ) : (
                <div className="flex flex-col sm:flex-row gap-sm">
                  <select
                    aria-label="Choose a recruiter"
                    value={pickedRecruiterId}
                    onChange={(e) => setPickedRecruiterId(e.target.value)}
                    className={`${inputClass} h-9 px-sm flex-1`}
                  >
                    <option value="">Select a recruiter…</option>
                    {(recruiterOptions ?? []).map((recruiter) => (
                      <option key={recruiter.id} value={recruiter.id}>
                        {recruiter.fullName} — {recruiter.company}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!pickedRecruiterId || recruiterBusy}
                    onClick={() => void handleRecruiterLink(pickedRecruiterId)}
                    className="h-9 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
                  >
                    <span className="font-label text-label-lg">
                      {recruiterBusy ? 'Linking…' : 'Link recruiter'}
                    </span>
                  </button>
                </div>
              )}
              <button
                type="button"
                disabled={recruiterBusy}
                onClick={() => setRecruiterPickerOpen(false)}
                className="self-start text-label-md font-label text-light-primary dark:text-dark-primary hover:underline"
              >
                Cancel
              </button>
            </div>
          )}

          {recruiterMessage && (
            <span
              role="status"
              className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              {recruiterMessage}
            </span>
          )}
        </section>

        {/* Follow-ups */}
        <section className={`${cardClass} p-lg flex flex-col gap-sm`}>
          <h2 className={sectionTitleClass}>Follow-ups</h2>
          <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {application.followupCount === 0
              ? 'None scheduled yet.'
              : `${application.followupCount} follow-up(s) recorded.`}{' '}
            Scheduling and approval arrive with the Follow-ups step.
          </span>
        </section>

        {/* Delete */}
        <section className={`${cardClass} p-lg flex flex-col gap-sm`}>
          <h2 className={sectionTitleClass}>Delete application</h2>
          {confirmDelete ? (
            <>
              <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                This permanently removes the application and its status history.
              </span>
              <div className="flex items-center gap-sm">
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={() => void handleDelete()}
                  className="h-8 px-md rounded bg-light-error dark:bg-dark-error text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error transition-colors duration-state-change"
                >
                  <span className="font-label text-label-md">
                    {deleteBusy ? 'Deleting…' : 'Yes, delete'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={() => setConfirmDelete(false)}
                  className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                >
                  Cancel
                </button>
              </div>
              {deleteError && (
                <span role="alert" className="text-body-sm text-light-error dark:text-dark-error">
                  {deleteError}
                </span>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-error dark:text-dark-error hover:bg-light-surface-container dark:hover:bg-dark-surface-container self-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error transition-colors duration-state-change"
            >
              Delete application
            </button>
          )}
        </section>
      </aside>
    </div>
  );
}
