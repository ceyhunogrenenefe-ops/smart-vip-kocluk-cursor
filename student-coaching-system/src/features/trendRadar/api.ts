import { apiFetch } from '../../lib/session';

export type TrendPlatformStatus = {
  platform: string;
  status: 'pending' | 'configured' | 'configured_fetch_not_enabled' | 'unknown' | string;
  missingEnv: string[];
  officialApiOnly: boolean;
};

export type TrendRadarStatus = {
  module: string;
  phase: number;
  role: string | null;
  canManageAccounts: boolean;
  schemaApplied: boolean | null;
  schemaState: 'ok' | 'not_ready' | 'unavailable' | string;
  counts: { accounts: number } | null;
  poolCapPerGroup: number;
  poolCapFromDatabase: number | null;
  platforms: TrendPlatformStatus[];
  discovery: { enabled: boolean };
  viewsAloneAreNotViral: boolean;
};

export function fetchTrendRadarStatus() {
  return apiFetch('/api/trend-radar?op=status');
}

export function submitManualAccount(body: Record<string, unknown>) {
  return apiFetch('/api/trend-radar?op=manual-account', {
    method: 'POST',
    body: JSON.stringify(body)
  });
}
