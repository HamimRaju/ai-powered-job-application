/**
 * Thin data access layer for the Dashboard (client-safe).
 *
 * Server computes every metric; the browser only renders. Range presets
 * and custom Dhaka calendar dates map to the same query contract.
 */
import type {
  AnalyticsApplicationsDto,
  AnalyticsJobSearchDto,
  DashboardOverviewDto,
  DashboardRangeKey,
  RecentActivityDto,
} from '@careerpilot/server/contracts';
import { apiFetch } from '@/lib/api';

export type DashboardRangeSelection =
  | { range: DashboardRangeKey }
  | { from: string; to: string };

function rangeSuffix(selection: DashboardRangeSelection): string {
  const params = new URLSearchParams();
  if ('from' in selection) {
    params.set('from', selection.from);
    params.set('to', selection.to);
  } else {
    params.set('range', selection.range);
  }
  return params.toString();
}

export async function fetchDashboardOverview(
  selection: DashboardRangeSelection = { range: '30d' },
): Promise<DashboardOverviewDto> {
  const result = await apiFetch<{ data: DashboardOverviewDto }>(
    `/api/v1/dashboard/overview?${rangeSuffix(selection)}`,
  );
  return result.data;
}

export async function fetchApplicationsAnalytics(
  selection: DashboardRangeSelection = { range: '30d' },
): Promise<AnalyticsApplicationsDto> {
  const result = await apiFetch<{ data: AnalyticsApplicationsDto }>(
    `/api/v1/analytics/applications?${rangeSuffix(selection)}`,
  );
  return result.data;
}

export async function fetchJobSearchAnalytics(
  selection: DashboardRangeSelection = { range: '30d' },
): Promise<AnalyticsJobSearchDto> {
  const result = await apiFetch<{ data: AnalyticsJobSearchDto }>(
    `/api/v1/analytics/job-search?${rangeSuffix(selection)}`,
  );
  return result.data;
}

export async function fetchRecentActivity(query: {
  limit?: number;
  cursor?: string;
} = {}): Promise<RecentActivityDto> {
  const params = new URLSearchParams();
  if (query.limit) params.set('limit', String(query.limit));
  if (query.cursor) params.set('cursor', query.cursor);
  const suffix = params.toString();
  const result = await apiFetch<{ data: RecentActivityDto }>(
    `/api/v1/dashboard/recent-activity${suffix ? `?${suffix}` : ''}`,
  );
  return result.data;
}
