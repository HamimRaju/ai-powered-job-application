'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { AiConsentDto } from '@careerpilot/server/contracts';
import { apiFetch, ApiRequestError } from '@/lib/api';

interface AiConsentDialogProps {
  open: boolean;
  /** Server-owned disclosure, rendered verbatim (D-34). */
  consent: AiConsentDto | null;
  onClose: () => void;
  /** Called after the server records consent — the caller may retry its action. */
  onGranted: (consent: AiConsentDto) => void;
}

/**
 * D-34 one-time consent gate: shown before the first external AI call and on
 * any AI_CONSENT_REQUIRED response. Displays exactly what the server says is
 * sent / never sent, plus the free-tier privacy limitations — no marketing
 * copy, no decorative AI styling. Nothing leaves the browser until the user
 * accepts here.
 */
export default function AiConsentDialog({
  open,
  consent,
  onClose,
  onGranted,
}: AiConsentDialogProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const provider = consent?.provider ?? null;
  const notice = consent?.notice ?? null;

  const accept = async () => {
    if (submitting || !provider) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await apiFetch<{ data: AiConsentDto }>(
        '/api/v1/ai/consent',
        {
          method: 'POST',
          body: JSON.stringify({ provider: provider.name }),
        },
      );
      onGranted(result.data);
    } catch (caught) {
      setError(
        caught instanceof ApiRequestError || caught instanceof Error
          ? caught.message
          : 'Could not save consent. Please try again.',
      );
      setSubmitting(false);
    }
  };

  // Portal to <body>: callers render this inside `overflow-hidden` cards, and
  // a transformed/filtered ancestor would otherwise clip or re-anchor the
  // fixed overlay, breaking the dialog layout.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-consent-title"
      className="fixed inset-0 z-50 flex items-end lg:items-center justify-center p-lg bg-light-scrim/40 dark:bg-dark-scrim/40"
    >
      <div className="w-full max-w-lg max-h-[85vh] overflow-y-auto bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md shadow-lg flex flex-col gap-md p-lg lg:p-xl">
        <div className="flex flex-col gap-xs">
          <h2
            id="ai-consent-title"
            className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface"
          >
            Enable external AI processing
          </h2>
          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            AI features stay off until you agree. This one-time consent can be
            revoked at any time in Settings.
          </p>
        </div>

        <div className="p-md rounded bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-xs">
          <div className="flex items-center justify-between gap-sm">
            <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
              Provider
            </span>
            <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface text-right">
              {provider ? `${provider.label} · ${provider.model}` : '—'}
            </span>
          </div>
          {provider && (
            <div className="flex items-center justify-between gap-sm">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Free-plan limits
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant text-right">
                {provider.limits.requestsPerMinute}/min ·{' '}
                {provider.limits.requestsPerDay}/day
              </span>
            </div>
          )}
          {provider && (
            <div className="flex items-center justify-between gap-sm">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Limits verified
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {provider.verifiedOn}
              </span>
            </div>
          )}
        </div>

        {notice && (
          <>
            <div className="flex flex-col gap-xs">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Sent when you run an AI action
              </span>
              <ul className="list-disc pl-lg flex flex-col gap-xs text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {notice.dataSent.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>

            <div className="flex flex-col gap-xs">
              <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface">
                Never sent
              </span>
              <ul className="list-disc pl-lg flex flex-col gap-xs text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {notice.dataNotSent.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>

            <div className="p-md rounded bg-warning-container/50 border border-warning/30 flex flex-col gap-xs">
              <span className="font-label text-label-sm text-on-warning-container">
                Free-tier limitations
              </span>
              <p className="font-body text-body-sm text-on-warning-container">
                {notice.freeTierNote}
              </p>
            </div>

            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {notice.revokeHint}
            </p>
          </>
        )}

        {error && (
          <span role="alert" className="text-body-sm text-light-error dark:text-dark-error">
            {error}
          </span>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-sm">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="h-9 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">Not now</span>
          </button>
          <button
            type="button"
            onClick={() => void accept()}
            disabled={submitting || !provider}
            className="h-9 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary disabled:opacity-50 hover:bg-light-on-primary-container dark:hover:bg-dark-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change"
          >
            <span className="font-label text-label-lg">
              {submitting ? 'Saving…' : 'I agree — enable AI'}
            </span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
