/**
 * Thin data access layer for the Communications screen (client-safe).
 *
 * Message bodies are never fetched — the API returns the approved minimal
 * cache (headers + capped snippet) only.
 */
import type {
  CommunicationDetailDto,
  CommunicationDto,
  CommunicationListDto,
} from '@careerpilot/server/contracts';
import { apiFetch } from '@/lib/api';

export const COMMUNICATIONS_ENDPOINT = '/api/v1/communications';

export type CommunicationQuery = {
  search?: string;
  direction?: 'inbound' | 'outbound';
  matchState?: 'unmatched' | 'needs_review' | 'confirmed';
  applicationId?: string;
  recruiterId?: string;
  threadId?: string;
  cursor?: string;
  limit?: number;
};

function withQuery(
  path: string,
  query: CommunicationQuery = {},
): string {
  const params = new URLSearchParams();
  if (query.search) params.set('search', query.search);
  if (query.direction) params.set('direction', query.direction);
  if (query.matchState) params.set('matchState', query.matchState);
  if (query.applicationId) params.set('applicationId', query.applicationId);
  if (query.recruiterId) params.set('recruiterId', query.recruiterId);
  if (query.threadId) params.set('threadId', query.threadId);
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit) params.set('limit', String(query.limit));
  const suffix = params.toString();
  return suffix ? `${path}?${suffix}` : path;
}

export async function fetchCommunications(
  query: CommunicationQuery = {},
): Promise<CommunicationListDto> {
  const result = await apiFetch<{ data: CommunicationListDto }>(
    withQuery(COMMUNICATIONS_ENDPOINT, query),
  );
  return result.data;
}

export async function fetchUnmatchedCommunications(
  query: CommunicationQuery = {},
): Promise<CommunicationListDto> {
  const result = await apiFetch<{ data: CommunicationListDto }>(
    withQuery(`${COMMUNICATIONS_ENDPOINT}/unmatched`, query),
  );
  return result.data;
}

export async function fetchCommunication(
  communicationId: string,
): Promise<CommunicationDetailDto> {
  const result = await apiFetch<{ data: CommunicationDetailDto }>(
    `${COMMUNICATIONS_ENDPOINT}/${encodeURIComponent(communicationId)}`,
  );
  return result.data;
}

export async function matchCommunication(
  communicationId: string,
  body: { applicationId?: string | null; recruiterId?: string | null },
): Promise<CommunicationDto> {
  const result = await apiFetch<{ data: CommunicationDto }>(
    `${COMMUNICATIONS_ENDPOINT}/${encodeURIComponent(communicationId)}/match`,
    { method: 'POST', body: JSON.stringify(body) },
  );
  return result.data;
}

export async function rejectCommunicationMatch(
  communicationId: string,
): Promise<CommunicationDto> {
  const result = await apiFetch<{ data: CommunicationDto }>(
    `${COMMUNICATIONS_ENDPOINT}/${encodeURIComponent(communicationId)}/reject-match`,
    { method: 'POST', body: JSON.stringify({}) },
  );
  return result.data;
}
