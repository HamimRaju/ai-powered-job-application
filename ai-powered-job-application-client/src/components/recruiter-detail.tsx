'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  APPLICATION_STATUS_LABELS,
  type ApplicationSummaryDto,
  type ApplicationStatus,
  type CommunicationDto,
  type RecruiterDetailDto,
} from '@careerpilot/server/contracts';
import { apiFetch, ApiRequestError } from '@/lib/api';
import { fetchCommunications } from '@/lib/communications';
import { formatDateTime, formatLongDate } from '@/lib/format';
import RecruiterForm, { type RecruiterFormValues } from './recruiter-form';
import { VerificationBadge } from './recruiters';

type LoadState = 'loading' | 'ready' | 'not-found' | 'error';

const inputClass =
  'rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none';

const cardClass =
  'bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md';

const sectionTitleClass =
  'font-title text-title-md text-light-on-surface dark:text-dark-on-surface';

function StatusBadge({ status }: { status: ApplicationStatus }) {
  return (
    <span className="px-sm py-xs rounded-full text-label-sm font-label bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container shrink-0">
      {APPLICATION_STATUS_LABELS[status]}
    </span>
  );
}

/**
 * Recruiter detail screen: contact card with verification state, notes,
 * associated applications (server-side paged, with unlink), edit and safe
 * delete. The communication timeline shows the live Gmail cache (Step 23).
 */
export default function RecruiterDetail({ recruiterId }: { recruiterId: string }) {
  const router = useRouter();
  const [state, setState] = useState<LoadState>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [recruiter, setRecruiter] = useState<RecruiterDetailDto | null>(null);
  const [applications, setApplications] = useState<ApplicationSummaryDto[]>([]);

  const [editing, setEditing] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [notes, setNotes] = useState('');
  const [notesBusy, setNotesBusy] = useState(false);
  const [notesMessage, setNotesMessage] = useState<string | null>(null);

  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmMessage, setConfirmMessage] = useState<string | null>(null);

  const [unlinkId, setUnlinkId] = useState<string | null>(null);
  const [unlinkBusy, setUnlinkBusy] = useState(false);
  const [unlinkMessage, setUnlinkMessage] = useState<string | null>(null);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Synced Gmail communications for this recruiter (Step 23)
  const [communications, setCommunications] = useState<CommunicationDto[]>([]);
  const [communicationsError, setCommunicationsError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState('loading');
    setLoadError(null);
    try {
      const [detailResult, applicationsResult, communicationsResult] =
        await Promise.all([
          apiFetch<{ data: RecruiterDetailDto }>(
            `/api/v1/recruiters/${recruiterId}`,
          ),
          apiFetch<{
            data: { items: ApplicationSummaryDto[]; nextCursor: string | null };
          }>(`/api/v1/recruiters/${recruiterId}/applications?limit=50&sort=updated_desc`),
          fetchCommunications({ recruiterId, limit: 50 }).catch(() => null),
        ]);
      setRecruiter(detailResult.data);
      setApplications(applicationsResult.data.items);
      setCommunications(communicationsResult?.items ?? []);
      setCommunicationsError(
        communicationsResult ? null : 'Communications could not be loaded.',
      );
      setNotes(detailResult.data.notes ?? '');
      setState('ready');
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.status === 404) {
        setState('not-found');
        return;
      }
      setState('error');
      setLoadError(caught instanceof Error ? caught.message : 'Request failed.');
    }
  }, [recruiterId]);

  useEffect(() => {
    // Defer to a microtask: the React lint rule forbids synchronous state
    // updates in an effect body, and load() sets the loading state.
    queueMicrotask(() => void load());
  }, [load]);

  const handleEdit = useCallback(
    async (values: RecruiterFormValues) => {
      if (!recruiter) return;
      setEditBusy(true);
      setEditError(null);
      try {
        const body: Record<string, unknown> = {
          fullName: values.fullName,
          company: values.company,
          contactSource: values.contactSource,
          expectedUpdatedAt: recruiter.updatedAt,
        };
        if (values.designation) body.designation = values.designation;
        else body.designation = null;
        if (values.email) body.email = values.email;
        else body.email = null;
        if (values.linkedinUrl) body.linkedinUrl = values.linkedinUrl;
        else body.linkedinUrl = null;
        if (values.notes) body.notes = values.notes;
        else body.notes = null;

        const result = await apiFetch<{ data: RecruiterDetailDto }>(
          `/api/v1/recruiters/${recruiterId}`,
          { method: 'PATCH', body: JSON.stringify(body) },
        );
        setRecruiter(result.data);
        setNotes(result.data.notes ?? '');
        setEditing(false);
      } catch (caught) {
        if (caught instanceof ApiRequestError && caught.status === 409) {
          setEditError(caught.message);
          void load(); // refresh after a concurrent change
        } else {
          setEditError(caught instanceof Error ? caught.message : 'Request failed.');
        }
      } finally {
        setEditBusy(false);
      }
    },
    [recruiter, recruiterId, load],
  );

  const handleSaveNotes = useCallback(async () => {
    if (!recruiter || notesBusy) return;
    setNotesBusy(true);
    setNotesMessage(null);
    try {
      const result = await apiFetch<{ data: RecruiterDetailDto }>(
        `/api/v1/recruiters/${recruiterId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            notes: notes.trim() ? notes.trim() : null,
            expectedUpdatedAt: recruiter.updatedAt,
          }),
        },
      );
      setRecruiter(result.data);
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
  }, [recruiter, notes, notesBusy, recruiterId, load]);

  const handleConfirm = useCallback(async () => {
    if (!recruiter || confirmBusy) return;
    setConfirmBusy(true);
    setConfirmMessage(null);
    try {
      const result = await apiFetch<{ data: RecruiterDetailDto }>(
        `/api/v1/recruiters/${recruiterId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            verificationStatus: 'user_confirmed',
            verificationReason: 'confirmed by user',
            expectedUpdatedAt: recruiter.updatedAt,
          }),
        },
      );
      setRecruiter(result.data);
      setConfirmMessage('Details confirmed.');
    } catch (caught) {
      setConfirmMessage(
        caught instanceof Error ? caught.message : 'Request failed.',
      );
    } finally {
      setConfirmBusy(false);
    }
  }, [recruiter, confirmBusy, recruiterId]);

  const handleUnlink = useCallback(
    async (application: ApplicationSummaryDto) => {
      if (unlinkBusy) return;
      setUnlinkId(application.id);
      setUnlinkBusy(true);
      setUnlinkMessage(null);
      try {
        await apiFetch(`/api/v1/applications/${application.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            recruiterId: null,
            expectedUpdatedAt: application.updatedAt,
          }),
        });
        setApplications((previous) =>
          previous.filter((item) => item.id !== application.id),
        );
        setRecruiter((previous) =>
          previous
            ? { ...previous, applicationCount: Math.max(0, previous.applicationCount - 1) }
            : previous,
        );
        setUnlinkMessage(`Removed from ${application.job ? application.job.title : 'application'}.`);
      } catch (caught) {
        setUnlinkMessage(
          caught instanceof ApiRequestError && caught.status === 409
            ? `${caught.message} Reload and try again.`
            : caught instanceof Error
              ? caught.message
              : 'Request failed.',
        );
        if (caught instanceof ApiRequestError && caught.status === 409) {
          void load();
        }
      } finally {
        setUnlinkBusy(false);
        setUnlinkId(null);
      }
    },
    [unlinkBusy, load],
  );

  const handleDelete = useCallback(async () => {
    if (deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await apiFetch<void>(`/api/v1/recruiters/${recruiterId}`, {
        method: 'DELETE',
      });
      router.push('/recruiters');
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.status === 409) {
        setDeleteError(caught.message);
      } else {
        setDeleteError(
          caught instanceof Error ? caught.message : 'Request failed.',
        );
      }
      setDeleteBusy(false);
      setConfirmDelete(false);
    }
  }, [deleteBusy, recruiterId, router]);

  if (state === 'loading') {
    return (
      <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl">
        <div
          role="status"
          className={`${cardClass} p-2xl text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant`}
        >
          Loading recruiter…
        </div>
      </div>
    );
  }

  if (state === 'not-found') {
    return (
      <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl">
        <div className={`${cardClass} p-2xl flex flex-col items-center text-center gap-md`}>
          <h1 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
            Recruiter not found
          </h1>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            It may have been deleted, or it belongs to another account.
          </p>
          <Link
            href="/recruiters"
            className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary inline-flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">Back to recruiters</span>
          </Link>
        </div>
      </div>
    );
  }

  if (state === 'error' || !recruiter) {
    return (
      <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl">
        <div className={`${cardClass} p-2xl flex flex-col items-center text-center gap-md`}>
          <span className="font-title text-title-md text-light-error dark:text-dark-error">
            {loadError ?? 'Could not load this recruiter.'}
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

  return (
    <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl pb-24 lg:pb-2xl grid grid-cols-1 lg:grid-cols-12 gap-lg lg:gap-2xl items-start">
      {/* Left 4 cols: Contact card, Edit/Notes, Delete */}
      <div className="lg:col-span-4 flex flex-col gap-lg lg:gap-xl">
        <section className={`${cardClass} p-lg lg:p-xl flex flex-col gap-md`}>
          <div className="flex flex-col gap-xs">
            <div className="flex items-start justify-between gap-sm">
              <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                {recruiter.fullName}
              </h1>
              <VerificationBadge
                status={recruiter.verificationStatus}
                label={recruiter.verificationStatusLabel}
              />
            </div>
            <span className="font-body text-body-sm lg:text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {recruiter.designation ? `${recruiter.designation} · ` : ''}
              {recruiter.company}
            </span>
          </div>

          <div className="border-t border-light-outline-variant dark:border-dark-outline-variant pt-md flex flex-col gap-sm">
            <div className="flex flex-col">
              <span className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Work email
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface break-all">
                {recruiter.email ?? '—'}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                LinkedIn
              </span>
              {recruiter.linkedinUrl ? (
                <a
                  href={recruiter.linkedinUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-body-sm text-light-primary dark:text-dark-primary hover:underline break-all"
                >
                  {recruiter.linkedinUrl}
                </a>
              ) : (
                <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                  —
                </span>
              )}
            </div>
            <div className="flex flex-col">
              <span className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Contact source
              </span>
              <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                {recruiter.contactSource}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Last contacted
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                {recruiter.lastContactedAt
                  ? formatLongDate(recruiter.lastContactedAt)
                  : 'Never'}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Added
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                {formatLongDate(recruiter.createdAt)} · Updated{' '}
                {formatDateTime(recruiter.updatedAt)}
              </span>
            </div>
          </div>

          {/* Verification action — W7.2: only an explicit user confirmation. */}
          <div className="border-t border-light-outline-variant dark:border-dark-outline-variant pt-md flex flex-col gap-xs">
            {recruiter.verificationStatus === 'unverified' ? (
              <>
                <button
                  type="button"
                  disabled={confirmBusy}
                  onClick={() => void handleConfirm()}
                  className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 self-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
                >
                  <span className="font-label text-label-md">
                    {confirmBusy ? 'Confirming…' : 'Mark details as confirmed'}
                  </span>
                </button>
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  You entered these details — confirming records that you vouch
                  for them. “Verified work email” is set automatically only
                  after a follow-up email is confirmed sent to that exact
                  address; that confirmed send also updates “Last contacted”.
                </span>
              </>
            ) : (
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {recruiter.verificationHistory.length > 0
                  ? `History: ${recruiter.verificationHistory
                      .map((entry) => entry.status.replaceAll('_', ' '))
                      .join(' → ')}`
                  : 'No verification changes recorded.'}
              </span>
            )}
            {confirmMessage && (
              <span role="status" className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {confirmMessage}
              </span>
            )}
          </div>
        </section>

        {/* Edit */}
        <section className={`${cardClass} p-lg flex flex-col gap-sm`}>
          <div className="flex items-center justify-between gap-sm">
            <h2 className={sectionTitleClass}>Details</h2>
            {!editing && (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
              >
                Edit
              </button>
            )}
          </div>
          {editing ? (
            <>
              <RecruiterForm
                request={handleEdit}
                submitLabel={editBusy ? 'Saving…' : 'Save changes'}
                initial={{
                  fullName: recruiter.fullName,
                  designation: recruiter.designation ?? '',
                  company: recruiter.company,
                  email: recruiter.email ?? '',
                  linkedinUrl: recruiter.linkedinUrl ?? '',
                  contactSource: recruiter.contactSource,
                  notes: recruiter.notes ?? '',
                }}
                onCancel={() => {
                  setEditing(false);
                  setEditError(null);
                }}
              />
              {editError && (
                <span role="alert" className="text-body-sm text-light-error dark:text-dark-error">
                  {editError}
                </span>
              )}
            </>
          ) : (
            <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {recruiter.createdVia === 'manual' ? 'Manually entered' : 'From Gmail'} ·{' '}
              {recruiter.verificationStatusLabel}
            </span>
          )}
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
            aria-label="Recruiter notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Conversation context, preferences, referral details…"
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

        {/* Delete */}
        <section className={`${cardClass} p-lg flex flex-col gap-sm`}>
          <h2 className={sectionTitleClass}>Delete recruiter</h2>
          {confirmDelete ? (
            <>
              <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                This permanently removes the recruiter. Linked applications are
                never deleted — remove the link first if any remain.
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
              Delete recruiter
            </button>
          )}
        </section>
      </div>

      {/* Right 8 cols: Associated applications, Communication timeline */}
      <div className="lg:col-span-8 flex flex-col gap-lg lg:gap-xl">
        <section className={`${cardClass} overflow-hidden`}>
          <div className="px-lg py-md border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container flex items-center justify-between gap-sm">
            <h2 className={sectionTitleClass}>Associated applications</h2>
            <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {recruiter.applicationCount}
            </span>
          </div>
          {applications.length === 0 ? (
            <div className="p-lg flex flex-col gap-xs">
              <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                No applications linked yet.
              </span>
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Open an application and link this recruiter as its primary
                contact — one recruiter can serve many applications.
              </span>
            </div>
          ) : (
            <ul className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
              {applications.map((application) => (
                <li
                  key={application.id}
                  className="p-lg flex flex-col sm:flex-row sm:items-center justify-between gap-sm"
                >
                  <div className="flex flex-col min-w-0">
                    <Link
                      href={`/applications/${application.id}`}
                      className="font-label text-label-lg text-light-primary dark:text-dark-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded"
                    >
                      {application.job
                        ? `${application.job.title} · ${application.job.company}`
                        : 'Job no longer exists'}
                    </Link>
                    <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Created {formatLongDate(application.createdAt)} · Updated{' '}
                      {formatLongDate(application.updatedAt)}
                    </span>
                  </div>
                  <div className="flex items-center gap-sm shrink-0">
                    <StatusBadge status={application.status} />
                    {unlinkId === application.id || unlinkBusy ? (
                      <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {unlinkId === application.id ? 'Removing…' : ''}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleUnlink(application)}
                        className="h-7 px-sm rounded border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                      >
                        <span className="font-label text-label-sm">Unlink</span>
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {unlinkMessage && (
            <div
              role="status"
              className="px-lg py-sm border-t border-light-outline-variant dark:border-dark-outline-variant text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              {unlinkMessage}
            </div>
          )}
        </section>

        {/* Communication timeline (live Gmail cache, Step 23) */}
        <section className={`${cardClass} overflow-hidden`}>
          <div className="px-lg py-md border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container flex items-center justify-between gap-sm">
            <h2 className={sectionTitleClass}>Communication timeline</h2>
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
                  Connect Gmail and sync from Integrations — messages matching
                  this recruiter will appear here.
                </span>
              </>
            ) : (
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
                    <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {item.matchState === 'confirmed'
                        ? `Matched${item.application ? ` · ${item.application.jobTitle ?? 'Application'}` : ''}`
                        : item.matchState === 'needs_review'
                          ? 'Needs review'
                          : 'Unmatched'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
