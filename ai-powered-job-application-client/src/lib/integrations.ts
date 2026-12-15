/**
 * Thin data access layer for the GitHub integration screen (client-safe).
 *
 * Everything here is a browser-safe call against our own Route Handlers —
 * the GitHub client id/secret, the OAuth exchange and the access token
 * never leave the server (SECURITY §6.2).
 */
import {
  GITHUB_CALLBACK_MESSAGES,
  GITHUB_CALLBACK_OUTCOMES,
  type AiConsentDto,
  type GitHubCallbackOutcome,
  type GitHubConnectionDto,
  type GitHubRepositoryDto,
  type GitHubRepositoryListDto,
  type GitHubSyncResultDto,
} from '@careerpilot/server/contracts';
import { apiFetch } from '@/lib/api';

export const GITHUB_ENDPOINT = '/api/v1/integrations/github';

export type GitHubBannerTone = 'success' | 'info' | 'error';

export type GitHubBanner = {
  tone: GitHubBannerTone;
  text: string;
};

/** Callback outcomes that are user-visible successes. */
const SUCCESS_OUTCOMES: readonly string[] = ['connected', 'connected_sync_failed'];
/** Callback outcomes that are neutral (the user simply changed their mind). */
const NEUTRAL_OUTCOMES: readonly string[] = ['denied'];

/**
 * Maps the fixed `?github=<outcome>` value left by the OAuth callback into
 * a safe banner. Unknown values are swallowed rather than reflected — the
 * query string is attacker-controlled input.
 */
export function bannerFromOutcome(raw: string | null): GitHubBanner | null {
  if (!raw) return null;
  if (!GITHUB_CALLBACK_OUTCOMES.includes(raw as GitHubCallbackOutcome)) return null;
  const outcome = raw as GitHubCallbackOutcome;
  const text = GITHUB_CALLBACK_MESSAGES[outcome];
  if (!text) return null;
  if (SUCCESS_OUTCOMES.includes(outcome)) {
    return { tone: outcome === 'connected' ? 'success' : 'info', text };
  }
  if (NEUTRAL_OUTCOMES.includes(outcome)) return { tone: 'info', text };
  return { tone: 'error', text };
}

/** Fixed authorize URL — `access` is the only variable (D-24 consent). */
export function githubAuthorizeUrl(access: 'public' | 'private'): string {
  const params = new URLSearchParams({ access });
  return `${GITHUB_ENDPOINT}/connect?${params.toString()}`;
}

export async function fetchGitHubConnection(): Promise<GitHubConnectionDto> {
  const result = await apiFetch<{ data: GitHubConnectionDto }>(GITHUB_ENDPOINT);
  return result.data;
}

export type GitHubRepositoryQuery = {
  search?: string;
  language?: string;
  selected?: 'true' | 'false';
  cursor?: string;
  limit?: number;
};

export async function fetchGitHubRepositories(
  query: GitHubRepositoryQuery = {},
): Promise<GitHubRepositoryListDto> {
  const params = new URLSearchParams();
  if (query.search) params.set('search', query.search);
  if (query.language) params.set('language', query.language);
  if (query.selected) params.set('selected', query.selected);
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit) params.set('limit', String(query.limit));
  const suffix = params.toString();
  const result = await apiFetch<{ data: GitHubRepositoryListDto }>(
    `${GITHUB_ENDPOINT}/repositories${suffix ? `?${suffix}` : ''}`,
  );
  return result.data;
}

export async function syncGitHubRepositories(): Promise<GitHubSyncResultDto> {
  const result = await apiFetch<{ data: GitHubSyncResultDto }>(
    `${GITHUB_ENDPOINT}/sync`,
    { method: 'POST' },
  );
  return result.data;
}

export async function setGitHubRepositorySelected(
  repositoryId: string,
  selected: boolean,
  expectedUpdatedAt?: string,
): Promise<GitHubRepositoryDto> {
  const result = await apiFetch<{ data: GitHubRepositoryDto }>(
    `${GITHUB_ENDPOINT}/repositories/${encodeURIComponent(repositoryId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(
        expectedUpdatedAt ? { selected, expectedUpdatedAt } : { selected },
      ),
    },
  );
  return result.data;
}

export type GitHubDisconnectResult = {
  disconnected: true;
  retainedRepositoryCount: number;
  revokedAtGitHub: boolean;
};

/** Current AI consent state incl. the separate GitHub-evidence sharing gate (D-47). */
export async function fetchAiConsent(): Promise<AiConsentDto> {
  const result = await apiFetch<{ data: AiConsentDto }>('/api/v1/ai/consent');
  return result.data;
}

/** Sets only the GitHub-evidence sharing consent (never the main AI consent). */
export async function setGitHubEvidenceSharing(granted: boolean): Promise<AiConsentDto> {
  const result = await apiFetch<{ data: AiConsentDto }>(
    '/api/v1/ai/github-evidence-consent',
    { method: 'POST', body: JSON.stringify({ granted }) },
  );
  return result.data;
}

export async function disconnectGitHub(): Promise<GitHubDisconnectResult> {
  const result = await apiFetch<{ data: GitHubDisconnectResult }>(
    `${GITHUB_ENDPOINT}/disconnect`,
    { method: 'POST' },
  );
  return result.data;
}
