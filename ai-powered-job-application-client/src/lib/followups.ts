/**
 * Thin data access layer for follow-ups, reminders, and email delivery
 * (client-safe). Every call goes to our own Route Handlers — Gmail tokens,
 * the scheduler secret, and AI keys never reach the browser.
 */
import type {
  ApplicationFollowUpsDto,
  EmailSendAttemptDto,
  FollowUpApprovalDto,
  FollowUpReconcileDto,
  FollowUpSendResultDto,
  FollowupListDto,
  FollowupViewDto,
  ReminderDto,
  ReminderListDto,
} from '@careerpilot/server/contracts';
import { apiFetch } from '@/lib/api';

export const FOLLOWUPS_ENDPOINT = '/api/v1/follow-ups';
export const REMINDERS_ENDPOINT = '/api/v1/reminders';
export const SEND_ATTEMPTS_ENDPOINT = '/api/v1/email-send-attempts';

export async function fetchFollowUps(query: {
  state?: string;
  applicationId?: string;
} = {}): Promise<FollowupListDto> {
  const params = new URLSearchParams();
  if (query.state) params.set('state', query.state);
  if (query.applicationId) params.set('applicationId', query.applicationId);
  const suffix = params.toString();
  const result = await apiFetch<{ data: FollowupListDto }>(
    `${FOLLOWUPS_ENDPOINT}${suffix ? `?${suffix}` : ''}`,
  );
  return result.data;
}

export async function fetchFollowUp(followUpId: string): Promise<FollowupViewDto> {
  const result = await apiFetch<{ data: FollowupViewDto }>(
    `${FOLLOWUPS_ENDPOINT}/${encodeURIComponent(followUpId)}`,
  );
  return result.data;
}

export async function generateFollowUp(
  followUpId: string,
  body: { instruction?: string; regenerate?: boolean } = {},
): Promise<FollowupViewDto> {
  const result = await apiFetch<{ data: FollowupViewDto }>(
    `${FOLLOWUPS_ENDPOINT}/${encodeURIComponent(followUpId)}/generate`,
    { method: 'POST', body: JSON.stringify(body) },
  );
  return result.data;
}

export async function saveFollowUpDraft(
  followUpId: string,
  body: { subject: string; body: string },
): Promise<FollowupViewDto> {
  const result = await apiFetch<{ data: FollowupViewDto }>(
    `${FOLLOWUPS_ENDPOINT}/${encodeURIComponent(followUpId)}/draft`,
    { method: 'PATCH', body: JSON.stringify(body) },
  );
  return result.data;
}

export async function approveFollowUp(
  followUpId: string,
  body: { recipientEmail?: string } = {},
): Promise<FollowUpApprovalDto> {
  const result = await apiFetch<{ data: FollowUpApprovalDto }>(
    `${FOLLOWUPS_ENDPOINT}/${encodeURIComponent(followUpId)}/approve`,
    { method: 'POST', body: JSON.stringify(body) },
  );
  return result.data;
}

export async function sendFollowUp(
  followUpId: string,
): Promise<FollowUpSendResultDto> {
  const result = await apiFetch<{ data: FollowUpSendResultDto }>(
    `${FOLLOWUPS_ENDPOINT}/${encodeURIComponent(followUpId)}/send`,
    { method: 'POST', body: JSON.stringify({}) },
  );
  return result.data;
}

export async function startFollowUpSendAuthorization(
  followUpId: string,
): Promise<{ authorized: boolean; authorizeUrl: string | null }> {
  const result = await apiFetch<{
    data: { authorized: boolean; authorizeUrl: string | null };
  }>(
    `${FOLLOWUPS_ENDPOINT}/${encodeURIComponent(followUpId)}/send-authorization`,
    { method: 'POST', body: JSON.stringify({}) },
  );
  return result.data;
}

export async function fetchApplicationFollowUps(
  applicationId: string,
): Promise<ApplicationFollowUpsDto> {
  const result = await apiFetch<{ data: ApplicationFollowUpsDto }>(
    `/api/v1/applications/${encodeURIComponent(applicationId)}/follow-ups`,
  );
  return result.data;
}

export async function fetchReminders(query: {
  state?: string;
  applicationId?: string;
} = {}): Promise<ReminderListDto> {
  const params = new URLSearchParams();
  if (query.state) params.set('state', query.state);
  if (query.applicationId) params.set('applicationId', query.applicationId);
  const suffix = params.toString();
  const result = await apiFetch<{ data: ReminderListDto }>(
    `${REMINDERS_ENDPOINT}${suffix ? `?${suffix}` : ''}`,
  );
  return result.data;
}

export async function updateReminder(
  reminderId: string,
  body: { status: 'cancelled' | 'active' },
): Promise<ReminderDto> {
  const result = await apiFetch<{ data: ReminderDto }>(
    `${REMINDERS_ENDPOINT}/${encodeURIComponent(reminderId)}`,
    { method: 'PATCH', body: JSON.stringify(body) },
  );
  return result.data;
}

export async function fetchSendAttempt(
  attemptId: string,
): Promise<EmailSendAttemptDto> {
  const result = await apiFetch<{ data: EmailSendAttemptDto }>(
    `${SEND_ATTEMPTS_ENDPOINT}/${encodeURIComponent(attemptId)}`,
  );
  return result.data;
}

export async function reconcileSendAttempt(
  attemptId: string,
): Promise<FollowUpReconcileDto> {
  const result = await apiFetch<{ data: FollowUpReconcileDto }>(
    `${SEND_ATTEMPTS_ENDPOINT}/${encodeURIComponent(attemptId)}/reconcile`,
    { method: 'POST', body: JSON.stringify({}) },
  );
  return result.data;
}
