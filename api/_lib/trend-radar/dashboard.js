import { computeTrendScore } from './score.js';

export const VIEWS_100K = 100_000;
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
export const AD_BRANCH_SLUG = 'reklam-basarili-reklam-videolari';

export function isAdBranch(branch) {
  return branch?.kind === 'ad_creative' || branch?.slug === AD_BRANCH_SLUG;
}

export function isAdAccount(branches) {
  return (branches || []).some(isAdBranch);
}

function asNumber(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value;
}

function time(value) {
  if (value == null || value === '') return null;
  const t = new Date(value).getTime();
  return Number.isFinite(t) ? t : null;
}

export function latestTwoMetrics(metrics) {
  const sorted = (metrics || [])
    .filter((row) => time(row?.measuredAt ?? row?.measured_at) != null)
    .sort((a, b) => time(b.measuredAt ?? b.measured_at) - time(a.measuredAt ?? a.measured_at));
  const map = (row) =>
    row
      ? {
          measuredAt: new Date(row.measuredAt ?? row.measured_at).toISOString(),
          views: asNumber(row.views),
          likes: asNumber(row.likes),
          comments: asNumber(row.comments),
          shares: asNumber(row.shares)
        }
      : null;
  return { latest: map(sorted[0]), previous: map(sorted[1]) };
}

/**
 * Kart metrikleri ölçümden gelir. Eksik alan null kalır.
 * 100 bin görüntüleme bir filtredir; viral bayrağı skordan gelir.
 */
export function buildPostCard(post, account, metrics, options = {}) {
  const now = options.now ?? Date.now();
  const favoriteIds = options.favoriteIds || new Set();
  const { latest, previous } = latestTwoMetrics(metrics);
  const views = latest ? latest.views : null;
  const likes = latest ? latest.likes : null;
  const comments = latest ? latest.comments : null;
  const shares = latest ? latest.shares : null;
  const viewsPrev = previous ? previous.views : null;
  let hoursBetween = null;
  if (latest?.measuredAt && previous?.measuredAt) {
    const hours = (time(latest.measuredAt) - time(previous.measuredAt)) / 36e5;
    hoursBetween = hours > 0 ? hours : null;
  }
  const score = computeTrendScore({
    views,
    followers: account?.followers ?? null,
    likes,
    comments,
    shares,
    viewsPrev,
    hoursBetween,
    publishedAt: post?.publishedAt ?? null,
    branchFit: post?.branchFit ?? null,
    now
  });
  const velocityPerHour =
    views != null && viewsPrev != null && hoursBetween != null ? (views - viewsPrev) / hoursBetween : null;
  return {
    id: post.id,
    title: post.title || null,
    description: post.description || null,
    url: post.url,
    thumbnailUrl: post.thumbnailUrl || null,
    publishedAt: post.publishedAt || null,
    contentType: post.contentType || null,
    platform: account?.platform || null,
    accountId: account?.id || null,
    accountName: account?.name || null,
    followers: account?.followers ?? null,
    branchSlugs: account?.branchSlugs || [],
    isAd: account?.isAd === true,
    views,
    likes,
    comments,
    shares,
    velocityPerHour,
    trendScore: score.score,
    reliability: score.reliability,
    isViral: score.isViral,
    reaches100k: views != null && views >= VIEWS_100K,
    isFavorite: favoriteIds.has(post.id),
    dataOrigin: post.dataOrigin || null
  };
}

function inBranch(slugs, branchSlug) {
  if (!branchSlug || branchSlug === 'all') return true;
  return (slugs || []).includes(branchSlug);
}

export function buildDashboardSections({ cards = [], accounts = [], ideas = [], now = Date.now(), branchSlug = 'all' } = {}) {
  const weekAgo = time(now) - WEEK_MS;
  const visibleAccounts = accounts.filter(
    (account) => account.isActive !== false && inBranch(account.branchSlugs, branchSlug)
  );
  const visibleCards = cards.filter((card) => inBranch(card.branchSlugs, branchSlug));
  const byVelocity = visibleCards
    .filter((card) => card.velocityPerHour != null && card.velocityPerHour > 0)
    .sort((a, b) => b.velocityPerHour - a.velocityPerHour);
  const byViews = visibleCards
    .filter((card) => card.views != null)
    .sort((a, b) => b.views - a.views);
  return {
    followedAccounts: visibleAccounts,
    newAccounts: visibleAccounts.filter((account) => {
      const created = time(account.createdAt);
      return created != null && created >= weekAgo;
    }),
    views100k: visibleCards.filter((card) => card.reaches100k),
    rising: byVelocity,
    mostViewed: byViews,
    weekly: visibleCards
      .filter((card) => {
        const published = time(card.publishedAt);
        return published != null && published >= weekAgo;
      })
      .sort((a, b) => time(b.publishedAt) - time(a.publishedAt)),
    favorites: visibleCards.filter((card) => card.isFavorite),
    ideas: (ideas || []).filter((idea) => {
      if (!branchSlug || branchSlug === 'all') return true;
      if (!idea.branchSlug) return true;
      return idea.branchSlug === branchSlug;
    })
  };
}

export function poolSlotChange({ fromGroup = null, fromActive = false, toGroup = null, toActive = false } = {}) {
  const leaving = fromActive && fromGroup ? fromGroup : null;
  const entering = toActive && toGroup ? toGroup : null;
  return {
    needsSlot: Boolean(entering) && entering !== leaving,
    group: entering,
    frees: leaving && leaving !== entering ? leaving : null
  };
}

export function parseContentIdea(input = {}) {
  const title = String(input.title || '').trim();
  if (!title || title.length > 180) return { ok: false, errors: ['title'] };
  const body = String(input.body || '').trim().slice(0, 4000) || null;
  let postId = null;
  if (input.postId != null && input.postId !== '') {
    postId = String(input.postId).trim();
    if (!/^[0-9a-f-]{36}$/i.test(postId)) return { ok: false, errors: ['postId'] };
  }
  let branchSlug = null;
  if (input.branchSlug != null && input.branchSlug !== '') {
    branchSlug = String(input.branchSlug).trim();
    if (!/^[a-z0-9-]{1,80}$/.test(branchSlug)) return { ok: false, errors: ['branchSlug'] };
  }
  return { ok: true, value: { title, body, postId, branchSlug } };
}

function optionalCount(value, key, errors) {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(n) || n < 0) {
    errors.push(key);
    return null;
  }
  return n;
}

export function parseManualPost(input = {}) {
  const errors = [];
  const accountId = String(input.accountId || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(accountId)) errors.push('accountId');
  const url = String(input.url || '').trim();
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') errors.push('url_https');
  } catch {
    errors.push('url');
  }
  const title = String(input.title || '').trim().slice(0, 200) || null;
  const description = String(input.description || '').trim().slice(0, 4000) || null;
  let publishedAt = null;
  if (input.publishedAt != null && input.publishedAt !== '') {
    const t = time(input.publishedAt);
    if (t == null) errors.push('publishedAt');
    else publishedAt = new Date(t).toISOString();
  }
  let thumbnailUrl = null;
  if (input.thumbnailUrl != null && input.thumbnailUrl !== '') {
    try {
      const parsed = new URL(String(input.thumbnailUrl).trim());
      if (parsed.protocol !== 'https:') errors.push('thumbnailUrl');
      else thumbnailUrl = parsed.toString();
    } catch {
      errors.push('thumbnailUrl');
    }
  }
  const allowed = new Set(['reel', 'short', 'video', 'image', 'ad', 'live', 'unknown']);
  const contentType = String(input.contentType || 'video');
  if (!allowed.has(contentType)) errors.push('contentType');
  const views = optionalCount(input.views, 'views', errors);
  const likes = optionalCount(input.likes, 'likes', errors);
  const comments = optionalCount(input.comments, 'comments', errors);
  const shares = optionalCount(input.shares, 'shares', errors);
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      accountId,
      url,
      title,
      description,
      publishedAt,
      thumbnailUrl,
      contentType,
      views,
      likes,
      comments,
      shares,
      dataOrigin: 'manual'
    }
  };
}
