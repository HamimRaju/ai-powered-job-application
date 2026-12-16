import {
  GOOGLE_AUTH_AUDIENCE_URL,
  GOOGLE_AUTH_CLIENTS_URL,
} from '@/lib/gmail';

const linkClass =
  'font-label text-label-md text-light-primary dark:text-dark-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary rounded';

/**
 * Pre-flight remedy for Google's `Error 403: access_denied` (“has not
 * completed the Google verification process … app is currently being
 * tested”).
 *
 * That error is produced by Google on its own consent page, before any
 * redirect back to this app, so no code path here can bypass it: while the
 * OAuth consent screen is in *Testing* publishing status, only accounts
 * listed as test users may authorize. This hint is shown next to every
 * Connect/Reconnect Gmail button (Integrations + Communications) when Gmail
 * is configured but not connected, because the block happens before the user
 * ever returns to a page that could explain it. Full runbook:
 * `README.md` “OAuth setup” and `docs/INTEGRATIONS.md` §3.2.
 */
export function GmailTestingHint() {
  return (
    <div
      role="note"
      className="bg-light-error-container/50 dark:bg-dark-error-container/50 border border-light-error/30 dark:border-dark-error/30 rounded-md px-md py-sm flex flex-col gap-xs"
    >
      <span className="font-label text-label-md text-light-on-error-container dark:text-dark-on-error-container">
        If Google shows “403: access_denied” / “app is currently being tested”:
      </span>
      <span className="font-body text-body-sm text-light-on-error-container dark:text-dark-on-error-container">
        That block is from Google (before this app is contacted), not an app
        error: while the OAuth app is in Testing mode, only listed test users
        can authorize. Using the Google account that owns this deployment:
      </span>
      <ol className="list-decimal ml-lg font-body text-body-sm text-light-on-error-container dark:text-dark-on-error-container flex flex-col gap-xs">
        <li>
          Confirm the project: open{' '}
          <a
            href={GOOGLE_AUTH_CLIENTS_URL}
            target="_blank"
            rel="noreferrer"
            className={linkClass}
          >
            Google Auth Platform → Clients
          </a>{' '}
          and select the project whose client ID matches{' '}
          <span className="font-mono text-mono-sm">GMAIL_OAUTH_CLIENT_ID</span>{' '}
          in Vercel — test users added to any other project do nothing.
        </li>
        <li>
          Open{' '}
          <a
            href={GOOGLE_AUTH_AUDIENCE_URL}
            target="_blank"
            rel="noreferrer"
            className={linkClass}
          >
            Audience → Test users → Add users
          </a>{' '}
          and add the exact Google account you will pick on the consent screen.
        </li>
        <li>Save, then retry Connect Gmail with that same account.</li>
      </ol>
      <span className="font-body text-body-sm text-light-on-error-container dark:text-dark-on-error-container">
        No redeploy is needed — the change takes effect immediately. While the
        app stays in Testing, Google expires the authorization after 7 days, so
        reconnect then if asked. Publishing the app instead requires Google
        verification for the restricted <span className="font-mono text-mono-sm">gmail.readonly</span>{' '}
        scope (see docs/DECISIONS.md D-27).
      </span>
    </div>
  );
}
