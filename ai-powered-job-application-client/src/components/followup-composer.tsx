'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FollowupViewDto } from '@careerpilot/server/contracts';
import { ApiRequestError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import {
  approveFollowUp,
  fetchFollowUp,
  generateFollowUp,
  reconcileSendAttempt,
  saveFollowUpDraft,
  sendFollowUp,
  startFollowUpSendAuthorization,
} from '@/lib/followups';
import { ArrowLeftIcon } from './icons';

function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiRequestError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function errorDetails(error: unknown): Record<string, unknown> {
  return error instanceof ApiRequestError ? (error.details ?? {}) : {};
}

const REASON_LABELS: Record<string, string> = {
  not_due: 'Not due yet',
  not_submitted: 'Application not submitted yet',
  recruiter_replied: 'Recruiter already replied',
  rejected: 'Application rejected',
  interview_scheduled: 'Interview already scheduled',
  withdrawn: 'Application withdrawn',
  closed: 'Application closed (offer)',
  stale_sync: 'Gmail history could not be verified as current — sync Gmail first',
  ambiguous_communication: 'Ambiguous email needs your review in Communications first',
  unknown_send_attempt: 'A previous send outcome is uncertain — reconcile it first',
  already_sent: 'Already sent',
  max_followups: 'Maximum of 2 follow-ups reached',
  no_recruiter: 'No recruiter linked yet',
};

/**
 * Follow-up composer (live, Step 24): review the exact draft, edit it,
 * explicitly approve that exact version, then explicitly send. Editing
 * after approval invalidates the approval server-side. Nothing sends
 * automatically; an uncertain Gmail outcome is reconciled — never retried.
 */
export default function FollowupComposer({ followUpId }: { followUpId: string }) {
  const [view, setView] = useState<FollowupViewDto | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'not-found' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [reviewChecked, setReviewChecked] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: 'success' | 'info' | 'error'; text: string } | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyView = useCallback((next: FollowupViewDto) => {
    setView(next);
    setSubject(next.draft?.subject ?? '');
    setBody(next.draft?.body ?? '');
    setReviewChecked(false);
    setConfirmed(false);
  }, []);

  const load = useCallback(async () => {
    setLoadState('loading');
    setLoadError(null);
    try {
      const detail = await fetchFollowUp(followUpId);
      if (!mountedRef.current) return;
      applyView(detail);
      setLoadState('ready');
    } catch (error) {
      if (!mountedRef.current) return;
      if (error instanceof ApiRequestError && error.status === 404) {
        setLoadState('not-found');
        return;
      }
      setLoadState('error');
      setLoadError(errorText(error, 'This follow-up could not be loaded.'));
    }
  }, [applyView, followUpId]);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  const draftDirty =
    view !== null &&
    (subject !== (view.draft?.subject ?? '') ||
      body !== (view.draft?.body ?? ''));

  const unknownAttempt = view?.sendAttempts.find(
    (attempt) => attempt.state === 'unknown',
  );

  const act = async (key: string, run: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setBanner(null);
    try {
      await run();
    } catch (error) {
      if (mountedRef.current) {
        setBanner({
          tone: 'error',
          text: errorText(error, 'Something went wrong. Please try again.'),
        });
      }
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const handleGenerate = () =>
    act('generate', async () => {
      const next = await generateFollowUp(followUpId, {});
      if (!mountedRef.current) return;
      applyView(next);
      setBanner({ tone: 'success', text: 'Draft generated. Review and edit before approving.' });
    });

  const handleSave = () =>
    act('save', async () => {
      const next = await saveFollowUpDraft(followUpId, { subject, body });
      if (!mountedRef.current) return;
      applyView(next);
      setBanner({ tone: 'success', text: 'Draft saved.' });
    });

  const handleApprove = () =>
    act('approve', async () => {
      if (draftDirty) {
        const saved = await saveFollowUpDraft(followUpId, { subject, body });
        if (!mountedRef.current) return;
        applyView(saved);
      }
      await approveFollowUp(followUpId, {});
      if (!mountedRef.current) return;
      const next = await fetchFollowUp(followUpId);
      if (!mountedRef.current) return;
      applyView(next);
      setBanner({
        tone: 'success',
        text: 'Approved this exact version. Sending still needs your explicit send action below.',
      });
    });

  const handleSend = () =>
    act('send', async () => {
      try {
        const result = await sendFollowUp(followUpId);
        if (!mountedRef.current) return;
        setBanner({
          tone: result.outcome === 'duplicate' ? 'info' : 'success',
          text:
            result.outcome === 'duplicate'
              ? 'This follow-up was already sent — Gmail was not called again.'
              : 'Gmail accepted the message. That confirms acceptance, not inbox delivery.',
        });
      } catch (error) {
        const details = errorDetails(error);
        if (details.requiresSendAuthorization) {
          const session = await startFollowUpSendAuthorization(followUpId);
          if (session.authorizeUrl && mountedRef.current) {
            window.location.href = session.authorizeUrl;
            return;
          }
        }
        throw error;
      }
      const next = await fetchFollowUp(followUpId);
      if (mountedRef.current) applyView(next);
    });

  const handleReconcile = () =>
    act('reconcile', async () => {
      if (!unknownAttempt) return;
      const result = await reconcileSendAttempt(unknownAttempt.id);
      if (!mountedRef.current) return;
      setBanner({
        tone: result.outcome === 'sent' ? 'success' : result.outcome === 'not_found' ? 'info' : 'error',
        text:
          result.outcome === 'sent'
            ? 'Reconciled: Gmail Sent contains this message. The follow-up is recorded as sent exactly once.'
            : result.outcome === 'not_found'
              ? 'Reconciled: no matching sent message was found. You may approve and send again.'
              : 'Reconciliation is inconclusive — manual intervention is required. Do not send again yet.',
      });
      const next = await fetchFollowUp(followUpId);
      if (mountedRef.current) applyView(next);
    });

  if (loadState === 'loading') {
    return (
      <div className="flex-1 flex items-center justify-center bg-light-background dark:bg-dark-background p-lg">
        <div role="status" className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Loading follow-up…
        </div>
      </div>
    );
  }

  if (loadState === 'not-found' || loadState === 'error' || !view) {
    return (
      <div className="flex-1 flex items-center justify-center bg-light-background dark:bg-dark-background p-lg">
        <div className="max-w-md w-full bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl flex flex-col items-center text-center gap-md">
          <h1 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
            {loadState === 'not-found' ? 'Follow-up not found' : 'Could not load this follow-up'}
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
              className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
            >
              Retry
            </button>
            <Link
              href="/follow-ups"
              className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary inline-flex items-center hover:bg-light-on-primary-container dark:hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
            >
              <span className="font-label text-label-md">Follow-up Center</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const followupLabel = `Follow-up #${view.reminder.followupSequence}`;
  const canSend =
    view.approvalValid && !draftDirty && !busy && !unknownAttempt;

  const inputClass =
    'h-9 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm lg:text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none';

  return (
    <div className="flex-1 flex flex-col bg-light-background dark:bg-dark-background text-light-on-background dark:text-dark-on-background font-body antialiased">
      <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-sm lg:gap-lg">
        <div className="flex items-center gap-sm min-w-0">
          <Link
            href="/follow-ups"
            className="inline-flex items-center gap-xs rounded text-label-md font-label text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change shrink-0"
          >
            <ArrowLeftIcon className="w-4 h-4" />
            <span className="font-label text-label-md">Follow-ups</span>
          </Link>
          <span className="hidden lg:inline text-light-outline dark:text-dark-outline" aria-hidden="true">|</span>
          <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface truncate">
            {view.application.company ?? 'Application'} — {followupLabel}
          </span>
        </div>
        <div className="flex items-center gap-sm shrink-0">
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void handleSave()}
            className="hidden lg:inline-flex h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            <span className="font-label text-label-md">{busy === 'save' ? 'Saving…' : 'Save draft'}</span>
          </button>
          <button
            type="button"
            disabled={!canSend || !confirmed}
            onClick={() => void handleSend()}
            className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-40 hover:bg-light-on-primary-container dark:hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-opacity duration-state-change"
          >
            <span className="font-label text-label-lg">
              {busy === 'send' ? 'Sending…' : view.reminder.state === 'sent' ? 'Sent' : 'Send'}
            </span>
          </button>
        </div>
      </header>

      <main className="flex-1">
        <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl pb-24 lg:pb-2xl grid grid-cols-1 lg:grid-cols-12 gap-lg lg:gap-2xl items-start">
          <aside className="lg:col-span-4 flex flex-col gap-lg">
            <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-xs">
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Application context
              </h2>
              <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                {view.application.jobTitle ?? 'Application'} · {view.application.company ?? '—'}
              </span>
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Status: {view.application.status}
                {view.application.submittedAt
                  ? ` · Applied ${formatDateTime(view.application.submittedAt)}`
                  : ''}
                {' · '}Due {formatDateTime(view.reminder.dueDate)}
              </span>
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {view.eligibility.eligible
                  ? 'Eligible now.'
                  : view.eligibility.reasons.map((r) => REASON_LABELS[r] ?? r).join(' · ') || 'Not eligible.'}
                {view.eligibility.gmailVerified
                  ? ''
                  : ' Gmail history is not verified as current.'}
              </span>
            </div>

            <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-xs">
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Recruiter context
              </h2>
              {view.recruiter ? (
                <>
                  <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                    {view.recruiter.fullName}
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {view.recipientEmail ?? 'No email on file'}
                  </span>
                </>
              ) : (
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  No recruiter linked. Link one on the application before approving a send.
                </span>
              )}
            </div>

            <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-xs">
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Previous communication
              </h2>
              {view.previousCommunications.length === 0 ? (
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  No confirmed prior messages for this application yet.
                  {view.eligibility.lastRecruiterReplyAt
                    ? ` Last recruiter reply ${formatDateTime(view.eligibility.lastRecruiterReplyAt)}.`
                    : ''}
                </span>
              ) : (
                <ul className="flex flex-col gap-xs">
                  {view.previousCommunications.map((item) => (
                    <li key={item.id} className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      <span className="font-label text-label-sm capitalize">
                        {item.direction} · {formatDateTime(item.internalDate)}
                      </span>
                      <span className="block text-light-on-surface dark:text-dark-on-surface">
                        {item.subject || '(no subject)'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>

          <section className="lg:col-span-8 bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-md lg:gap-lg">
            <div className="flex flex-wrap items-center justify-between gap-md">
              <h1 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                {view.draft ? 'Follow-up draft' : 'No draft yet'} #{view.reminder.followupSequence}
              </h1>
              <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {view.reminder.state}
                {view.approvalValid ? ' · Approved (exact version)' : ''}
                {draftDirty ? ' · Unsaved changes invalidate approval' : ''}
              </span>
            </div>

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

            <div className="flex flex-wrap items-center gap-sm">
              <button
                type="button"
                disabled={Boolean(busy) || view.reminder.state === 'sent'}
                onClick={() => void handleGenerate()}
                className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
              >
                <span className="font-label text-label-md">
                  {busy === 'generate' ? 'Generating…' : view.draft ? 'Regenerate with AI' : 'Generate with AI'}
                </span>
              </button>
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                If AI is unavailable, write or edit the draft manually below — follow-up management keeps working.
              </span>
            </div>

            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">Subject</span>
              <input
                type="text"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                disabled={view.reminder.state === 'sent'}
                className={inputClass}
              />
            </label>

            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">Message body</span>
              <textarea
                rows={9}
                value={body}
                onChange={(event) => setBody(event.target.value)}
                disabled={view.reminder.state === 'sent'}
                className="w-full p-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-sm lg:text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none resize-y"
              />
            </label>

            <div className="p-md rounded bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-sm">
              <label className="flex items-center gap-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={reviewChecked}
                  onChange={(event) => setReviewChecked(event.target.checked)}
                  className="rounded-sm border-light-outline text-light-primary focus:ring-light-primary dark:border-dark-outline dark:text-dark-primary dark:focus:ring-dark-primary"
                />
                <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                  I reviewed the recipient, subject, and body below and approve this exact version.
                </span>
              </label>
              <button
                type="button"
                disabled={!reviewChecked || Boolean(busy) || view.reminder.state === 'sent'}
                onClick={() => void handleApprove()}
                className="self-start h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
              >
                <span className="font-label text-label-md">
                  {busy === 'approve' ? 'Approving…' : view.approvalValid && !draftDirty ? 'Approved ✓' : 'Approve this version'}
                </span>
              </button>
              {draftDirty && (
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Unsaved edits invalidate any previous approval — save, then approve again.
                </span>
              )}
            </div>

            {/* Final confirmation */}
            <div className="p-md rounded border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-sm">
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Final confirmation before sending
              </h2>
              <dl className="flex flex-col gap-xs text-body-sm">
                <div className="flex justify-between gap-sm">
                  <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">Recipient</dt>
                  <dd className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">{view.recipientEmail ?? '—'}</dd>
                </div>
                <div className="flex justify-between gap-sm">
                  <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">Application</dt>
                  <dd className="text-light-on-surface dark:text-dark-on-surface text-right">
                    {view.application.jobTitle ?? 'Application'} · {view.application.company ?? '—'}
                  </dd>
                </div>
                <div className="flex justify-between gap-sm">
                  <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">Sequence</dt>
                  <dd className="text-light-on-surface dark:text-dark-on-surface">Follow-up #{view.reminder.followupSequence}</dd>
                </div>
                <div className="flex flex-col gap-xs">
                  <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">Subject</dt>
                  <dd className="text-light-on-surface dark:text-dark-on-surface">{subject || '—'}</dd>
                </div>
                <div className="flex flex-col gap-xs">
                  <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">Body</dt>
                  <dd className="whitespace-pre-line text-light-on-surface dark:text-dark-on-surface">{body || '—'}</dd>
                </div>
              </dl>
              <label className="flex items-center gap-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(event) => setConfirmed(event.target.checked)}
                  className="rounded-sm border-light-outline text-light-primary focus:ring-light-primary dark:border-dark-outline dark:text-dark-primary dark:focus:ring-dark-primary"
                />
                <span className="text-body-sm text-light-on-surface dark:text-dark-on-surface">
                  I confirm I want to send this approved email now via Gmail.
                </span>
              </label>
              {unknownAttempt ? (
                <div className="flex flex-col gap-sm">
                  <span role="alert" className="text-body-sm text-light-error dark:text-dark-error">
                    A previous send has an uncertain outcome. Reconcile it against Gmail Sent mail — do not send again blindly.
                  </span>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => void handleReconcile()}
                    className="self-start h-8 px-md rounded border border-light-error/40 dark:border-dark-error/40 text-light-error dark:text-dark-error hover:bg-light-error-container dark:hover:bg-dark-error-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                  >
                    <span className="font-label text-label-md">
                      {busy === 'reconcile' ? 'Reconciling…' : 'Reconcile sent mail'}
                    </span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={!canSend || !confirmed}
                  onClick={() => void handleSend()}
                  className="self-start h-9 px-lg rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-40 hover:bg-light-on-primary-container dark:hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-opacity duration-state-change"
                >
                  <span className="font-label text-label-lg">
                    {busy === 'send' ? 'Sending…' : view.reminder.state === 'sent' ? 'Sent via Gmail' : 'Send approved email'}
                  </span>
                </button>
              )}
              {!view.approvalValid && view.reminder.state !== 'sent' && (
                <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Sending unlocks after the exact current version is approved above.
                </span>
              )}
            </div>

            {view.sendAttempts.length > 0 && (
              <div className="flex flex-col gap-xs">
                <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Send history
                </h2>
                {view.sendAttempts.map((attempt) => (
                  <div key={attempt.id} className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <span className="font-label text-label-sm capitalize">{attempt.state}</span>
                    {' · '}{formatDateTime(attempt.createdAt)}
                    {attempt.gmailMessageId ? ` · Gmail ${attempt.gmailMessageId}` : ''}
                    {attempt.failureMessage ? ` · ${attempt.failureMessage}` : ''}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </main>

      {/* Mobile Sticky Bottom Action Bar */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 px-lg py-md bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-t border-light-outline-variant dark:border-dark-outline-variant grid grid-cols-3 gap-sm">
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={() => void handleSave()}
          className="h-9 rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-sm font-label text-light-on-surface dark:text-dark-on-surface disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
        >
          {busy === 'save' ? 'Saving…' : 'Save draft'}
        </button>
        <button
          type="button"
          disabled={!reviewChecked || Boolean(busy) || view.reminder.state === 'sent'}
          onClick={() => void handleApprove()}
          className="h-9 rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-sm font-label text-light-on-surface dark:text-dark-on-surface disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
        >
          {busy === 'approve' ? 'Approving…' : 'Approve'}
        </button>
        <button
          type="button"
          disabled={!canSend || !confirmed}
          onClick={() => void handleSend()}
          className="h-9 rounded bg-light-primary dark:bg-dark-primary text-label-sm font-label text-light-on-primary dark:text-dark-on-primary disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-opacity duration-state-change"
        >
          {busy === 'send' ? 'Sending…' : view.reminder.state === 'sent' ? 'Sent' : 'Send'}
        </button>
      </div>
    </div>
  );
}
