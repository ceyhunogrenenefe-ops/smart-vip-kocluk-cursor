import { followerGroup } from './groups.js';

const HOSTS = {
  instagram: ['instagram.com', 'www.instagram.com'],
  tiktok: ['tiktok.com', 'www.tiktok.com', 'vm.tiktok.com'],
  youtube: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']
};

export function profileHostMatches(platform, profileUrl) {
  const hosts = HOSTS[String(platform || '').toLowerCase()];
  if (!hosts) return false;
  try {
    const url = new URL(String(profileUrl || ''));
    return url.protocol === 'https:' && hosts.includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function cleanText(value, max) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  return text.slice(0, max);
}

/**
 * Kısmi güncelleme. Gönderilmeyen alan değişmez.
 * Takipçi açıkça null ise grup da null olur.
 */
export function parseAccountPatch(input = {}) {
  const errors = [];
  const id = String(input.id || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(id)) errors.push('id');
  const value = { id };
  let touched = false;

  if ('name' in input) {
    touched = true;
    const name = String(input.name || '').trim();
    if (!name || name.length > 160) errors.push('name');
    else value.name = name;
  }
  if ('platform' in input) {
    touched = true;
    const platform = String(input.platform || '').trim().toLowerCase();
    if (!HOSTS[platform]) errors.push('platform');
    else value.platform = platform;
  }
  if ('profileUrl' in input || 'profile_url' in input) {
    touched = true;
    const profileUrl = String(input.profileUrl || input.profile_url || '').trim();
    const platform = value.platform || String(input.platform || '').trim().toLowerCase();
    try {
      const url = new URL(profileUrl);
      if (url.protocol !== 'https:') errors.push('profileUrl_https');
      else if (platform && HOSTS[platform] && !HOSTS[platform].includes(url.hostname.toLowerCase())) {
        errors.push('profileUrl_host');
      } else value.profileUrl = profileUrl;
    } catch {
      errors.push('profileUrl');
    }
  }
  if ('username' in input) {
    touched = true;
    const username = String(input.username || '').trim().replace(/^@/, '') || null;
    if (username && !/^[A-Za-z0-9._]{1,80}$/.test(username)) errors.push('username');
    else value.username = username;
  }
  if ('followers' in input) {
    touched = true;
    if (input.followers == null || input.followers === '') {
      value.followers = null;
      value.followerGroup = null;
    } else {
      const n = typeof input.followers === 'number' ? input.followers : Number(input.followers);
      if (!Number.isInteger(n) || n < 0) errors.push('followers');
      else {
        value.followers = n;
        value.followerGroup = followerGroup(n);
      }
    }
  }
  if ('branches' in input) {
    touched = true;
    const branches = Array.isArray(input.branches)
      ? [...new Set(input.branches.map((b) => String(b || '').trim()).filter(Boolean))]
      : null;
    if (!branches || branches.some((slug) => !/^[a-z0-9-]{1,80}$/.test(slug))) errors.push('branches');
    else value.branches = branches;
  }
  if ('subcategory' in input) {
    touched = true;
    value.subcategory = cleanText(input.subcategory, 120);
  }
  if ('country' in input) {
    touched = true;
    value.country = cleanText(input.country, 80);
  }
  if ('language' in input) {
    touched = true;
    value.language = cleanText(input.language, 16);
  }
  if ('description' in input) {
    touched = true;
    value.description = cleanText(input.description, 2000);
  }
  if ('isActive' in input) {
    touched = true;
    if (typeof input.isActive !== 'boolean') errors.push('isActive');
    else value.isActive = input.isActive;
  }
  if ('highPerforming' in input) {
    touched = true;
    if (input.highPerforming == null) value.highPerforming = null;
    else if (input.highPerforming === true || input.highPerforming === false) value.highPerforming = input.highPerforming;
    else errors.push('highPerforming');
  }
  if ('lastPostAt' in input) {
    touched = true;
    if (input.lastPostAt == null || input.lastPostAt === '') value.lastPostAt = null;
    else {
      const t = new Date(input.lastPostAt).getTime();
      if (!Number.isFinite(t)) errors.push('lastPostAt');
      else value.lastPostAt = new Date(t).toISOString();
    }
  }
  if (!touched) errors.push('empty');
  if (errors.length) return { ok: false, errors };
  return { ok: true, value };
}
