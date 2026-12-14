'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FollowupViewDto } from '@careerpilot/server/contracts';
import { ApiRequestError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { fetchFollowUps, updateReminder } from '@/lib/followups';
import { fetchGmailSyncStatus } from '@/lib/gmail';

function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiRequestError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

const REASON_LABELS: Record<string, string> = {
  not_due: 'Not due yet',
  not_submitted: 'Application not submitted yet',
  recruiter_replied: 'Recruiter already replied',
  rejected: 'Application rejected',
  interview_scheduled: 'Interview already scheduled',
  withdrawn: 'Application withdrawn',
  closed: 'Application closed (offer)',
  stale_sync: 'Gmail history could not be verified as current',
  ambiguous_communication: 'Ambiguous email needs your review first',
  unknown_send_attempt: 'A previous send outcome is uncertain — reconcile it',
  already_sent: 'Already sent',
  max_followups: 'Maximum of 2 follow-ups reached',
  no_recruiter: 'No recruiter linked yet',
};

function reasonText(item: FollowupViewDto): string {
  const reasons = item.eligibility.reasons
    .map((reason) => REASON_LABELS[reason] ?? reason)
    .join(' · ');
  return reasons || 'Eligible now';
}

function groupOf(item: FollowupViewDto): string {
  if (item.sendAttempts.some((attempt) => attempt.state === 'unknown')) {
    return 'attention';
  }
  switch (item.reminder.state) {
    case 'due':
      return 'due';
    case 'draft_ready':
      return 'draft';
    case 'active':
      return 'upcoming';
    case 'sent':
      return 'completed';
    case 'suppressed':
    case 'cancelled':
      return 'suppressed';
    default:
      return 'upcoming';
  }
}

const GROUPS: Array<{ key: string; title: string }> = [
  { key: 'due', title: 'Due today' },
  { key: 'draft', title: 'Drafts awaiting review' },
  { key: 'attention', title: 'Needs attention' },
  { key: 'upcoming', title: 'Upcoming' },
  { key: 'completed', title: 'Completed' },
  { key: 'suppressed', title: 'Suppressed / dismissed' },
];

/**
 * Follow-up Center (live, Step 24): Bangladesh business-day (Sun–Thu)
 * cadence — 1st follow-up after 5 business days, 2nd after 7 business days
 * from the first send. Max 2. Nothing sends without explicit approval.
 */
export default function FollowupCenter() {
  const [items, setItems] = useState<FollowupViewDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [gmailNote, setGmailNote] = useState<string | null>(null);
  const [busyReminderId, setBusyReminderId] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [result, gmail] = await Promise.all([
        fetchFollowUps(),
        fetchGmailSyncStatus().catch(() => null),
      ]);
      if (!mountedRef.current) return;
      setItems(result.items);
      if (gmail) {
        const connection = gmail.connection;
        setGmailNote(
          !connection.configured
            ? 'Gmail is not configured on this deployment, so reply/suppression checks cannot be verified.'
            : !connection.connected
              ? 'Gmail is disconnected — reply/suppression checks cannot be verified. Reconnect from Integrations.'
              : connection.sync.locked
                ? 'Gmail sync is running…'
                : connection.sync.lastSuccessAt
                  ? `Gmail verified as of ${formatDateTime(connection.sync.lastSuccessAt)}${connection.scheduledSyncConfigured ? ' · Scheduled sync configured' : ' · Manual sync (scheduled sync not configured)'}.`
                  : 'Gmail has not synced successfully yet.',
        );
      }
    } catch (error) {
      if (mountedRef.current) {
        setLoadError(errorText(error, 'Follow-ups could not be loaded.'));
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => void load());
  }, [load]);

  const dismiss = async (item: FollowupViewDto) => {
    if (busyReminderId) return;
    setBusyReminderId(item.reminder.id);
    try {
      await updateReminder(item.reminder.id, { status: 'cancelled' });
      if (mountedRef.current) await load();
    } catch {
      if (mountedRef.current) await load();
    } finally {
      if (mountedRef.current) setBusyReminderId(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl pb-24 lg:pb-2xl flex flex-col gap-lg lg:gap-xl">
      {/* Desktop Intro Header */}
      <div className="hidden lg:flex flex-col gap-xs">
        <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
          Follow-up Center
        </h1>
        <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          Bangladesh business-day cadence (Sun–Thu; Fri &amp; Sat non-working): 1st follow-up
          after 5 business days, 2nd after 7 business days from the first send. Max 2
          follow-ups. Nothing sends without your explicit approval.
        </p>
      </div>

      {gmailNote && (
        <div
          role="status"
          className="px-md py-sm rounded-md bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          {gmailNote}
        </div>
      )}

      {loading ? (
        <div
          role="status"
          className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl text-center font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          Loading follow-ups…
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl flex flex-col items-center text-center gap-md"
        >
          <span className="font-title text-title-md text-light-error dark:text-dark-error">{loadError}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-2xl flex flex-col items-center text-center gap-sm">
          <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            No follow-ups yet
          </span>
          <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Once an application is submitted, its 5-business-day follow-up reminder appears here.
          </span>
        </div>
      ) : (
        GROUPS.map((group) => {
          const groupItems = items.filter((item) => groupOf(item) === group.key);
          if (groupItems.length === 0) return null;
          return (
            <section key={group.key} className="flex flex-col gap-sm">
              <h2 className="font-title lg:font-headline text-title-md lg:text-headline-md text-light-on-surface dark:text-dark-on-surface">
                {group.title} ({groupItems.length})
              </h2>
              <div className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {groupItems.map((item) => (
                  <div
                    key={item.reminder.id}
                    className="p-lg flex flex-col gap-xs md:flex-row md:items-center md:justify-between"
                  >
                    <div className="flex flex-col gap-xs">
                      <span className="flex flex-wrap items-center gap-sm">
                        <span className="font-label lg:font-title text-label-lg lg:text-title-md text-light-on-surface dark:text-dark-on-surface">
                          {item.application.company ?? '—'} · {item.application.jobTitle ?? 'Application'}
                        </span>
                        <span className="px-sm py-xs rounded-full bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container text-label-sm font-label shrink-0">
                          Follow-up #{item.reminder.followupSequence}
                        </span>
                        {item.eligibility.manualInterventionRequired && (
                          <span className="px-sm py-xs rounded-full bg-light-error-container text-light-error dark:text-dark-error text-label-sm font-label shrink-0">
                            Reconcile send
                          </span>
                        )}
                      </span>
                      <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Due {formatDateTime(item.reminder.dueDate)}
                        {item.recruiter ? ` · Recruiter: ${item.recruiter.fullName}` : ''}
                        {item.application.submittedAt
                          ? ` · Applied ${formatDateTime(item.application.submittedAt)}`
                          : ''}
                      </span>
                      <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {reasonText(item)}
                        {item.eligibility.lastRecruiterReplyAt
                          ? ` · Last recruiter reply ${formatDateTime(item.eligibility.lastRecruiterReplyAt)}`
                          : ''}
                        {!item.eligibility.gmailVerified
                          ? ' · Gmail history not verified as current'
                          : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-sm shrink-0">
                      {(item.reminder.state === 'active' ||
                        item.reminder.state === 'due') && (
                        <button
                          type="button"
                          disabled={busyReminderId === item.reminder.id}
                          onClick={() => void dismiss(item)}
                          className="h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-label-md font-label text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                        >
                          Dismiss
                        </button>
                      )}
                      <Link
                        href={`/follow-ups/${item.reminder.id}`}
                        className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary inline-flex items-center hover:bg-light-on-primary-container dark:hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
                      >
                        <span className="font-label text-label-md">
                          <span className="lg:hidden">Review</span>
                          <span className="hidden lg:inline">Review &amp; compose</span>
                        </span>
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
