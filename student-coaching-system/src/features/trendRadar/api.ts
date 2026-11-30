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
  cronArmed?: boolean;
};

export type TrendBranch = {
  id: string;
  slug: string;
  name: string;
  kind: string;
  examCode: string | null;
  groupCode: string | null;
  groupName: string | null;
};

export type TrendAccount = {
  id: string;
  name: string;
  platform: string | null;
  profileUrl: string;
  username: string | null;
  followers: number | null;
  followerGroup: 'A' | 'B' | 'C' | null;
  subcategory: string | null;
  country: string | null;
  language: string | null;
  lastPostAt: string | null;
  description: string | null;
  isActive: boolean;
  dataOrigin: string;
  highPerforming: boolean | null;
  createdAt: string;
  updatedAt: string;
  branchSlugs: string[];
  branches: TrendBranch[];
  isAd: boolean;
};

export type TrendGroupCount = { active: number; cap: number | null };

export type TrendAccountsPayload = {
  schemaState: string;
  accounts: TrendAccount[] | null;
  groups: Record<string, TrendGroupCount> | null;
  cap: number | null;
  groupsError?: boolean;
  truncated?: boolean;
};

export type TrendVideoCard = {
  id: string;
  title: string | null;
  url: string;
  thumbnailUrl: string | null;
  publishedAt: string | null;
  contentType: string | null;
  platform: string | null;
  accountId: string | null;
  accountName: string | null;
  followers: number | null;
  isAd: boolean;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  trendScore: number | null;
  reliability: number | null;
  isViral: boolean;
  reaches100k: boolean;
  isFavorite: boolean;
  dataOrigin: string | null;
};

export type TrendAccountSummary = {
  id: string;
  name: string;
  platform: string | null;
  followers: number | null;
  followerGroup: string | null;
  branchSlugs: string[];
  isAd: boolean;
  createdAt: string;
  profileUrl: string;
  subcategory: string | null;
};

export type TrendIdea = {
  id: string;
  title: string;
  body: string | null;
  postId: string | null;
  branchSlug: string | null;
  createdAt: string;
};

export type TrendAnalysis = {
  id?: string;
  postId?: string | null;
  createdAt?: string;
  facts: string[];
  assumptions: string[];
  topic: string | null;
  audience: string | null;
  branch: string | null;
  format: string | null;
  openingHook: string | null;
  narrativeStyle: string | null;
  educationalValue: string | null;
  viewerBenefit: string | null;
  whatCanWork: string[];
  similarIdeas: string[];
  ideas: string[];
  openingLines: string[];
  script: string | null;
  reelsTitle: string | null;
  caption: string | null;
  studentQuestion: string | null;
};

export type TrendContentConnection = {
  status: 'pending' | 'configured' | string;
  label: string;
  configured: boolean;
  stored: false;
};

export type TrendDashboard = {
  schemaState: string;
  reason: string | null;
  branch?: string;
  branches: TrendBranch[] | null;
  analyses?: TrendAnalysis[] | null;
  cards?: TrendVideoCard[];
  sections: {
    followedAccounts: TrendAccountSummary[];
    newAccounts: TrendAccountSummary[];
    views100k: TrendVideoCard[];
    rising: TrendVideoCard[];
    mostViewed: TrendVideoCard[];
    weekly: TrendVideoCard[];
    favorites: TrendVideoCard[];
    ideas: TrendIdea[];
  } | null;
};

export const AD_BRANCH_SLUG = 'reklam-basarili-reklam-videolari';

export function fetchTrendRadarStatus() {
  return apiFetch('/api/trend-radar?op=status');
}

export function fetchTrendBranches() {
  return apiFetch('/api/trend-radar?op=branches');
}

export function fetchTrendAccounts() {
  return apiFetch('/api/trend-radar?op=accounts');
}

export function fetchTrendTeachers() {
  return apiFetch('/api/trend-radar?op=teachers');
}

export function fetchTrendAiStatus() {
  return apiFetch('/api/trend-radar?op=ai-status');
}

export function analyzeTrendVideo(postId: string) {
  return apiFetch('/api/trend-radar?op=analyze', {
    method: 'POST',
    body: JSON.stringify({ postId })
  });
}

export function fetchTrendDashboard(branch: string) {
  const query = branch && branch !== 'all' ? `&branch=${encodeURIComponent(branch)}` : '';
  return apiFetch(`/api/trend-radar?op=dashboard${query}`);
}

export function submitManualAccount(body: Record<string, unknown>) {
  return apiFetch('/api/trend-radar?op=manual-account', {
    method: 'POST',
    body: JSON.stringify(body)
  });
}

export function patchTrendAccount(body: Record<string, unknown>) {
  return apiFetch('/api/trend-radar?op=account', {
    method: 'PATCH',
    body: JSON.stringify(body)
  });
}

export function submitManualPost(body: Record<string, unknown>) {
  return apiFetch('/api/trend-radar?op=manual-post', {
    method: 'POST',
    body: JSON.stringify(body)
  });
}

export function toggleTrendFavorite(postId: string) {
  return apiFetch('/api/trend-radar?op=favorite', {
    method: 'POST',
    body: JSON.stringify({ postId })
  });
}

export function submitTrendIdea(body: Record<string, unknown>) {
  return apiFetch('/api/trend-radar?op=idea', {
    method: 'POST',
    body: JSON.stringify(body)
  });
}

export function assignTeacherBranches(body: { userId: string; branchSlugs: string[] }) {
  return apiFetch('/api/trend-radar?op=teacher-branches', {
    method: 'POST',
    body: JSON.stringify(body)
  });
}

export type TrendNotification = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  readAt: string | null;
  createdAt: string;
};

export type TrendPreference = {
  kind: string;
  inApp: boolean;
  webPush: boolean;
};

export function fetchTrendNotifications() {
  return apiFetch('/api/trend-radar?op=notifications');
}

export function fetchTrendPreferences() {
  return apiFetch('/api/trend-radar?op=notification-prefs');
}

export function saveTrendPreferences(preferences: TrendPreference[]) {
  return apiFetch('/api/trend-radar?op=notification-prefs', {
    method: 'POST',
    body: JSON.stringify({ preferences })
  });
}

export function fetchAdminSummary() {
  return apiFetch('/api/trend-radar?op=admin-summary');
}

export async function downloadWeeklyReport(): Promise<{ ok: boolean; message?: string }> {
  const res = await apiFetch('/api/trend-radar?op=weekly-report&format=csv');
  const type = res.headers.get('content-type') || '';
  if (!res.ok || !type.includes('text/csv')) {
    const json = await res.json().catch(() => null);
    return { ok: false, message: json?.message || 'Dosya üretilmedi.' };
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'trend-radar-haftalik.csv';
  link.click();
  URL.revokeObjectURL(url);
  return { ok: true };
}

export async function readJson<T>(res: Response): Promise<T | null> {
  return res.json().catch(() => null);
}
