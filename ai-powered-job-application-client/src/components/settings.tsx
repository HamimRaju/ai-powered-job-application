'use client';

import { useEffect, useState } from 'react';
import type { AiConsentDto } from '@careerpilot/server/contracts';
import { apiFetch } from '@/lib/api';

type ThemeMode = 'light' | 'dark';

const WORKING_DAYS = [
  { label: 'Sun', off: false },
  { label: 'Mon', off: false },
  { label: 'Tue', off: false },
  { label: 'Wed', off: false },
  { label: 'Thu', off: false },
  { label: 'Fri (Off)', off: true },
  { label: 'Sat (Off)', off: true },
];

const inputClass =
  'h-9 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary focus:outline-none';

const selectClass = `${inputClass} h-9`;

const checkboxClass =
  'rounded-sm border-light-outline text-light-primary focus:ring-light-primary dark:border-dark-outline dark:text-dark-primary dark:focus:ring-dark-primary';

const outlineButtonClass =
  'h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change';

const themeButtonActive =
  'border-light-primary dark:border-dark-primary bg-light-primary-container/30 dark:bg-dark-primary-container/30';
const themeButtonIdle =
  'border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container';

/**
 * Settings workspace: account, appearance, follow-up cadence with the
 * Bangladesh working week, notification/privacy toggles, export and
 * security actions — all driving a dismissible status banner. Renders
 * its own sticky header (Save is page state), so the shell topbar
 * stands aside on this route.
 */
export default function Settings() {
  const [email, setEmail] = useState('arifur.rahman@gmail.com');
  const [timezone, setTimezone] = useState('Asia/Dhaka (UTC+6)');
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [requireApproval, setRequireApproval] = useState(true);
  const [replyAlerts, setReplyAlerts] = useState(true);
  const [evidenceOnlyAI, setEvidenceOnlyAI] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // D-34 consent is server-owned: load the live state, revoke from here.
  const [aiConsent, setAiConsent] = useState<AiConsentDto | null>(null);
  const [aiConsentError, setAiConsentError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      apiFetch<{ data: AiConsentDto }>('/api/v1/ai/consent')
        .then((result) => {
          if (!cancelled) setAiConsent(result.data);
        })
        .catch((caught: unknown) => {
          if (!cancelled) {
            setAiConsentError(
              caught instanceof Error ? caught.message : 'Could not load AI consent.',
            );
          }
        });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const revokeAiConsent = async () => {
    if (revoking) return;
    setRevoking(true);
    try {
      const result = await apiFetch<{ data: AiConsentDto }>('/api/v1/ai/consent', {
        method: 'DELETE',
      });
      setAiConsent(result.data);
      setStatusMessage('AI consent revoked — no further data will be sent to the AI provider.');
    } catch (caught) {
      setStatusMessage(
        caught instanceof Error ? caught.message : 'Could not revoke AI consent.',
      );
    } finally {
      setRevoking(false);
    }
  };

  const handleSavePreferences = () => {
    setStatusMessage('Preferences saved.');
  };

  const handleExportWorkspace = () => {
    setStatusMessage('Preparing workspace JSON export...');
  };

  const handleSignOutAll = () => {
    setStatusMessage('Signed out of all other active sessions.');
  };

  return (
    <>
      {/* Responsive Sticky Header (owned by this screen: save is stateful) */}
      <header className="sticky top-0 z-20 h-12 px-lg lg:px-xl bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between">
        {/* Mobile Header */}
        <div className="flex lg:hidden items-center justify-between w-full">
          <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
            Settings
          </span>
          <button
            type="button"
            onClick={handleSavePreferences}
            className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-opacity duration-state-change hover:opacity-95"
          >
            <span className="font-label text-label-md">Save</span>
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
              Settings
            </span>
          </nav>
          <button
            type="button"
            onClick={handleSavePreferences}
            className="h-8 px-md rounded bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary hover:opacity-95 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2"
          >
            <span className="font-label text-label-md">Save Preferences</span>
          </button>
        </div>
      </header>

      <main className="flex-1">
        <div className="max-w-5xl mx-auto px-lg lg:px-xl py-xl lg:py-2xl pb-24 lg:pb-2xl flex flex-col gap-lg lg:gap-xl">
          {/* Desktop Page Heading */}
          <div className="hidden lg:flex flex-col gap-xs">
            <h1 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
              Settings
            </h1>
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Configure account, appearance, notifications, Bangladesh working-week follow-up
              rules, privacy, and security.
            </p>
          </div>

          {statusMessage && (
            <div
              role="status"
              className="flex items-center justify-between gap-md px-md py-sm rounded-md bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant"
            >
              <span className="font-body text-body-sm text-light-on-surface dark:text-dark-on-surface">
                {statusMessage}
              </span>
              <button
                type="button"
                onClick={() => setStatusMessage(null)}
                className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Account & Appearance */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-lg lg:gap-xl">
            {/* Mobile Combined Account & Appearance */}
            <section className="lg:hidden bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-sm">
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Account &amp; Appearance
              </h2>
              <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {email} · {timezone}
              </span>
              <div className="grid grid-cols-2 gap-sm pt-xs">
                <button
                  type="button"
                  aria-pressed={theme === 'light'}
                  onClick={() => setTheme('light')}
                  className={`h-9 px-md rounded border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change ${
                    theme === 'light'
                      ? `${themeButtonActive} text-light-on-surface dark:text-dark-on-surface`
                      : `${themeButtonIdle} text-light-on-surface-variant dark:text-dark-on-surface-variant`
                  }`}
                >
                  <span className="font-label text-label-md">Light</span>
                </button>
                <button
                  type="button"
                  aria-pressed={theme === 'dark'}
                  onClick={() => setTheme('dark')}
                  className={`h-9 px-md rounded border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change ${
                    theme === 'dark'
                      ? `${themeButtonActive} text-light-on-surface dark:text-dark-on-surface`
                      : `${themeButtonIdle} text-light-on-surface-variant dark:text-dark-on-surface-variant`
                  }`}
                >
                  <span className="font-label text-label-md">Dark</span>
                </button>
              </div>
            </section>

            {/* Desktop Account Settings */}
            <section className="hidden lg:flex bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-xl flex-col gap-md">
              <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                Account settings
              </h2>
              <div className="flex flex-col gap-xs">
                <label
                  htmlFor="set-email"
                  className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
                >
                  Primary email
                </label>
                <input
                  id="set-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-xs">
                <label
                  htmlFor="set-tz"
                  className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
                >
                  Timezone
                </label>
                <select
                  id="set-tz"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className={selectClass}
                >
                  <option value="Asia/Dhaka (UTC+6)">Asia/Dhaka (UTC+6)</option>
                  <option value="UTC">UTC</option>
                </select>
              </div>
            </section>

            {/* Desktop Appearance */}
            <section className="hidden lg:flex bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-xl flex-col gap-md">
              <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                Appearance
              </h2>
              <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Choose your preferred interface theme.
              </p>
              <div className="grid grid-cols-2 gap-md">
                <button
                  type="button"
                  aria-pressed={theme === 'light'}
                  onClick={() => setTheme('light')}
                  className={`p-md rounded-md border flex items-center justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change ${
                    theme === 'light' ? themeButtonActive : themeButtonIdle
                  }`}
                >
                  <span
                    className={`font-label text-label-lg ${
                      theme === 'light'
                        ? 'text-light-on-surface dark:text-dark-on-surface'
                        : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                    }`}
                  >
                    Light
                  </span>
                  {theme === 'light' && (
                    <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary">
                      Active
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  aria-pressed={theme === 'dark'}
                  onClick={() => setTheme('dark')}
                  className={`p-md rounded-md border flex items-center justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change ${
                    theme === 'dark' ? themeButtonActive : themeButtonIdle
                  }`}
                >
                  <span
                    className={`font-label text-label-lg ${
                      theme === 'dark'
                        ? 'text-light-on-surface dark:text-dark-on-surface'
                        : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'
                    }`}
                  >
                    Dark
                  </span>
                  {theme === 'dark' && (
                    <span className="font-mono text-mono-sm text-light-primary dark:text-dark-primary">
                      Active
                    </span>
                  )}
                </button>
              </div>
            </section>
          </div>

          {/* Follow-up Preferences & Bangladesh Working Week */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-lg lg:gap-xl">
            {/* Mobile Combined Follow-up & Working Week */}
            <section className="lg:hidden bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg flex flex-col gap-sm">
              <h2 className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Follow-up &amp; Working Week
              </h2>
              <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                1st follow-up: 5 BD · 2nd: 7 BD ·{' '}
                {requireApproval ? 'Never auto-send' : 'Auto-send enabled'}
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                Bangladesh: Sun–Thu (Fri &amp; Sat off)
              </span>
            </section>

            {/* Desktop Follow-up Preferences */}
            <section className="hidden lg:flex bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-xl flex-col gap-md">
              <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                Follow-up preferences
              </h2>
              <div className="flex items-center justify-between py-xs border-b border-light-outline-variant dark:border-dark-outline-variant">
                <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                  1st follow-up cadence
                </span>
                <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                  5 business days
                </span>
              </div>
              <div className="flex items-center justify-between py-xs border-b border-light-outline-variant dark:border-dark-outline-variant">
                <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                  2nd follow-up cadence
                </span>
                <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                  7 business days
                </span>
              </div>
              <label className="flex items-center justify-between py-xs cursor-pointer">
                <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                  Require explicit send approval
                </span>
                <input
                  type="checkbox"
                  checked={requireApproval}
                  onChange={(e) => setRequireApproval(e.target.checked)}
                  className={checkboxClass}
                />
              </label>
            </section>

            {/* Desktop Bangladesh Working Week */}
            <section className="hidden lg:flex bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-xl flex-col gap-md">
              <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                Bangladesh working week
              </h2>
              <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Working days: Sunday – Thursday. Non-working days: Friday &amp; Saturday.
              </p>
              <div className="flex flex-wrap gap-xs">
                {WORKING_DAYS.map((day) => (
                  <span
                    key={day.label}
                    className={`px-sm py-xs rounded text-label-md font-label ${
                      day.off
                        ? 'bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant'
                        : 'bg-light-primary-container dark:bg-dark-primary-container text-light-on-primary-container dark:text-dark-on-primary-container'
                    }`}
                  >
                    {day.label}
                  </span>
                ))}
              </div>
            </section>
          </div>

          {/* Notifications, Data Privacy, Export & Security */}
          <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-sm lg:gap-md">
            <h2 className="font-title text-title-md lg:font-headline lg:text-headline-md text-light-on-surface dark:text-dark-on-surface">
              Notifications, Privacy &amp; Security
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:gap-lg">
              <label className="flex items-center justify-between py-xs lg:p-md lg:rounded lg:border lg:border-light-outline-variant dark:lg:border-dark-outline-variant cursor-pointer">
                <span className="font-body text-body-sm lg:text-body-md text-light-on-surface dark:text-dark-on-surface">
                  <span className="lg:hidden">Recruiter reply &amp; follow-up alerts</span>
                  <span className="hidden lg:inline">
                    Follow-up due &amp; recruiter reply alerts
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={replyAlerts}
                  onChange={(e) => setReplyAlerts(e.target.checked)}
                  className={checkboxClass}
                />
              </label>

              <label className="flex items-center justify-between py-xs lg:p-md lg:rounded lg:border lg:border-light-outline-variant dark:lg:border-dark-outline-variant cursor-pointer">
                <span className="font-body text-body-sm lg:text-body-md text-light-on-surface dark:text-dark-on-surface">
                  <span className="lg:hidden">Evidence-only AI privacy mode</span>
                  <span className="hidden lg:inline">
                    Strict evidence-only AI (never train on CVs)
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={evidenceOnlyAI}
                  onChange={(e) => setEvidenceOnlyAI(e.target.checked)}
                  className={checkboxClass}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-md lg:border-t lg:border-light-outline-variant dark:lg:border-dark-outline-variant pt-xs lg:pt-md">
              <div className="hidden lg:flex flex-col gap-xs">
                <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                  Export data &amp; account security
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Two-factor authentication enabled · 1 active session
                </span>
              </div>

              <div className="flex items-center gap-sm w-full lg:w-auto">
                <button
                  type="button"
                  onClick={handleExportWorkspace}
                  className={`flex-1 lg:flex-initial ${outlineButtonClass}`}
                >
                  <span className="font-label text-label-md">
                    <span className="lg:hidden">Export data</span>
                    <span className="hidden lg:inline">Export Workspace (JSON)</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleSignOutAll}
                  className="flex-1 lg:flex-initial h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-light-error dark:text-dark-error hover:bg-light-error-container dark:hover:bg-dark-error-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                >
                  <span className="font-label text-label-md">
                    <span className="lg:hidden">Security</span>
                    <span className="hidden lg:inline">Sign out all sessions</span>
                  </span>
                </button>
              </div>
            </div>
          </section>

          {/* AI consent (D-34 — server-owned, revocable here) */}
          <section className="bg-light-surface-container-lowest dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant rounded-md p-lg lg:p-xl flex flex-col gap-sm lg:gap-md">
            <h2 className="font-title text-title-md lg:font-headline lg:text-headline-md text-light-on-surface dark:text-dark-on-surface">
              AI consent
            </h2>
            {aiConsentError && (
              <span role="alert" className="text-body-sm text-light-error dark:text-dark-error">
                {aiConsentError}
              </span>
            )}
            {!aiConsent && !aiConsentError && (
              <span className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Loading AI consent state…
              </span>
            )}
            {aiConsent && (
              <>
                <div className="flex items-center justify-between py-xs border-b border-light-outline-variant dark:border-dark-outline-variant">
                  <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                    Provider
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                    {aiConsent.provider
                      ? `${aiConsent.provider.label} · ${aiConsent.provider.model}`
                      : 'Not configured'}
                  </span>
                </div>
                <div className="flex items-center justify-between py-xs border-b border-light-outline-variant dark:border-dark-outline-variant">
                  <span className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                    External AI processing
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface">
                    {!aiConsent.configured
                      ? 'Unavailable — AI off'
                      : aiConsent.consent.granted
                        ? `Granted ${aiConsent.consent.grantedAt ?? ''}`.trim()
                        : 'Not granted'}
                  </span>
                </div>
                <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {!aiConsent.configured
                    ? 'No AI provider is configured, so no data leaves the server for AI processing.'
                    : aiConsent.consent.granted
                      ? aiConsent.notice.revokeHint
                      : 'AI stays off until consent is granted from a job or studio screen, where the full data disclosure is shown first.'}
                </p>
                {aiConsent.configured && aiConsent.consent.granted && (
                  <button
                    type="button"
                    disabled={revoking}
                    onClick={() => void revokeAiConsent()}
                    className="self-start h-8 px-md rounded border border-light-outline-variant dark:border-dark-outline-variant text-light-error dark:text-dark-error hover:bg-light-error-container dark:hover:bg-dark-error-container disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change"
                  >
                    <span className="font-label text-label-md">
                      {revoking ? 'Revoking…' : 'Revoke AI consent'}
                    </span>
                  </button>
                )}
              </>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
