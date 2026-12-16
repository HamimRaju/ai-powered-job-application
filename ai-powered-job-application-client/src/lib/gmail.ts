/**
 * Thin data access layer for the Gmail integration screen (client-safe).
 *
 * Everything here is a browser-safe call against our own Route Handlers —
 * the Google client secret, the OAuth exchange, and the access/refresh
 * tokens never leave the server.
 */
import {
  GMAIL_CALLBACK_MESSAGES,
  GMAIL_CALLBACK_OUTCOMES,
  type GmailCallbackOutcome,
  type GmailConnectionDto,
  type GmailDisconnectResultDto,
  type GmailSyncResultDto,
  type GmailSyncStatusDto,
} from '@careerpilot/server/contracts';
import { apiFetch } from '@/lib/api';

export const GMAIL_ENDPOINT = '/api/v1/integrations/gmail';

export type GmailBannerTone = 'success' | 'info' | 'error';

export type GmailBanner = {
  tone: GmailBannerTone;
  text: string;
};

const SUCCESS_OUTCOMES: readonly string[] = [
  'connected',
  'connected_sync_failed',
];
const NEUTRAL_OUTCOMES: readonly string[] = ['denied'];

/**
 * Maps the fixed `?gmail=<outcome>` callback value into a safe banner.
 * Unknown values are swallowed rather than reflected — the query string
 * is attacker-controlled input.
 */
export function gmailBannerFromOutcome(
  raw: string | null,
): GmailBanner | null {
  if (!raw) return null;
  if (!GMAIL_CALLBACK_OUTCOMES.includes(raw as GmailCallbackOutcome)) {
    return null;
  }
  const outcome = raw as GmailCallbackOutcome;
  const text = GMAIL_CALLBACK_MESSAGES[outcome];
  if (!text) return null;
  if (SUCCESS_OUTCOMES.includes(outcome)) {
    return { tone: outcome === 'connected' ? 'success' : 'info', text };
  }
  if (NEUTRAL_OUTCOMES.includes(outcome)) return { tone: 'info', text };
  return { tone: 'error', text };
}

/** Fixed authorize URL — the connect route sets the one-time state cookie. */
export const GMAIL_AUTHORIZE_URL = `${GMAIL_ENDPOINT}/connect`;

/**
 * Google Auth Platform deep links for the `403: access_denied` remedy (see
 * GmailTestingHint). No project id is embedded: Google's console redirects
 * to the project picker, and the operator must select the project that owns
 * the deployed `GMAIL_OAUTH_CLIENT_ID` — hard-coding one here would invite
 * adding test users to the wrong project.
 */
export const GOOGLE_AUTH_AUDIENCE_URL = 'https://console.cloud.google.com/auth/audience';
export const GOOGLE_AUTH_CLIENTS_URL = 'https://console.cloud.google.com/auth/clients';

export async function fetchGmailConnection(): Promise<GmailConnectionDto> {
  const result = await apiFetch<{ data: GmailConnectionDto }>(GMAIL_ENDPOINT);
  return result.data;
}

export async function fetchGmailSyncStatus(): Promise<GmailSyncStatusDto> {
  const result = await apiFetch<{ data: GmailSyncStatusDto }>(
    `${GMAIL_ENDPOINT}/sync-status`,
  );
  return result.data;
}

export async function syncGmail(): Promise<GmailSyncResultDto> {
  const result = await apiFetch<{ data: GmailSyncResultDto }>(
    `${GMAIL_ENDPOINT}/sync`,
    { method: 'POST' },
  );
  return result.data;
}

export async function disconnectGmail(): Promise<GmailDisconnectResultDto> {
  const result = await apiFetch<{ data: GmailDisconnectResultDto }>(
    `${GMAIL_ENDPOINT}/disconnect`,
    { method: 'POST' },
  );
  return result.data;
}
