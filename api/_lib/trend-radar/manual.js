import { followerGroup } from './groups.js';

const HOSTS = {
  instagram: ['instagram.com', 'www.instagram.com'],
  tiktok: ['tiktok.com', 'www.tiktok.com', 'vm.tiktok.com'],
  youtube: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']
};

function cleanText(value, max) {
  const text = String(value || '').trim();
  if (!text) return null;
  return text.slice(0, max);
}

/**
 * Elle hesap girişi. Resmi API kaydı bu yoldan yazılamaz. Takipçi boşsa grup null.
 * @param {object} input
 */
export function parseManualAccount(input = {}) {
  const errors = [];
  const platform = String(input.platform || '').trim().toLowerCase();
  if (!HOSTS[platform]) errors.push('platform');

  const name = String(input.name || '').trim();
  if (!name || name.length > 160) errors.push('name');

  const profileUrl = String(input.profileUrl || input.profile_url || '').trim();
  try {
    const url = new URL(profileUrl);
    if (url.protocol !== 'https:') errors.push('profileUrl_https');
    else if (HOSTS[platform] && !HOSTS[platform].includes(url.hostname.toLowerCase())) {
      errors.push('profileUrl_host');
    }
  } catch {
    errors.push('profileUrl');
  }

  let followers = null;
  if (input.followers != null && input.followers !== '') {
    const n = typeof input.followers === 'number' ? input.followers : Number(input.followers);
    if (!Number.isInteger(n) || n < 0) errors.push('followers');
    else followers = n;
  }

  const usernameRaw = String(input.username || '').trim().replace(/^@/, '');
  const username = usernameRaw || null;
  if (username && !/^[A-Za-z0-9._]{1,80}$/.test(username)) errors.push('username');

  const branches = Array.isArray(input.branches)
    ? [...new Set(input.branches.map((b) => String(b || '').trim()).filter(Boolean))]
    : [];
  if (branches.some((slug) => !/^[a-z0-9-]{1,80}$/.test(slug))) errors.push('branches');

  if (input.dataOrigin != null && input.dataOrigin !== 'manual') errors.push('dataOrigin');
  if (input.data_origin != null && input.data_origin !== 'manual') errors.push('dataOrigin');

  let highPerforming = null;
  if (input.highPerforming === true || input.highPerforming === false) highPerforming = input.highPerforming;
  else if (input.highPerforming != null) errors.push('highPerforming');

  let lastPostAt = null;
  if (input.lastPostAt != null && input.lastPostAt !== '') {
    const t = new Date(input.lastPostAt).getTime();
    if (!Number.isFinite(t)) errors.push('lastPostAt');
    else lastPostAt = new Date(t).toISOString();
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      platform,
      profileUrl,
      username,
      followers,
      followerGroup: followerGroup(followers),
      branches,
      subcategory: cleanText(input.subcategory, 120),
      country: cleanText(input.country, 80),
      language: cleanText(input.language, 16),
      description: cleanText(input.description, 2000),
      isActive: input.isActive !== false,
      dataOrigin: 'manual',
      highPerforming,
      lastPostAt
    }
  };
}
