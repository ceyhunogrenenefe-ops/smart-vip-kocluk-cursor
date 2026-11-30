/**
 * Yönetim özeti ve haftalık rapor.
 * Satır yoksa veya şema yoksa sayı 0 üretilmez.
 * 100 bin görüntüleme viral kararı değildir.
 */

export const VIEW_THRESHOLDS = [
  { id: '50k', min: 50_000 },
  { id: '100k', min: 100_000 },
  { id: '250k', min: 250_000 },
  { id: '500k', min: 500_000 },
  { id: '1m', min: 1_000_000 }
];

export const TIME_WINDOWS = [
  { id: '24h', ms: 24 * 60 * 60 * 1000 },
  { id: '7d', ms: 7 * 24 * 60 * 60 * 1000 },
  { id: '30d', ms: 30 * 24 * 60 * 60 * 1000 },
  { id: '90d', ms: 90 * 24 * 60 * 60 * 1000 }
];

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function time(value) {
  if (value == null || value === '') return null;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function liveAccounts(accounts) {
  return (accounts || []).filter((account) => account?.dataOrigin !== 'demo');
}

function liveCards(cards) {
  return (cards || []).filter((card) => card?.dataOrigin !== 'demo');
}

export function filterContent(cards, { thresholdId = null, windowId = null, now = Date.now() } = {}) {
  const threshold = VIEW_THRESHOLDS.find((item) => item.id === thresholdId) || null;
  const window = TIME_WINDOWS.find((item) => item.id === windowId) || null;
  return liveCards(cards).filter((card) => {
    if (threshold) {
      if (card.views == null || card.views < threshold.min) return false;
    }
    if (window) {
      const published = time(card.publishedAt);
      if (published == null || published < now - window.ms) return false;
    }
    return true;
  });
}

function measuredCount(cards, min) {
  const measured = liveCards(cards).filter((card) => card.views != null);
  if (!measured.length) return null;
  return measured.filter((card) => card.views >= min).length;
}

function namedMix(rows, key) {
  if (!rows?.length) return null;
  const counts = new Map();
  for (const row of rows) {
    const name = row?.[key];
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  if (!counts.size) return null;
  return [...counts.entries()].map(([name, count]) => ({ name, count }));
}

function branchMix(accounts) {
  const rows = liveAccounts(accounts);
  if (!rows.length) return null;
  const counts = new Map();
  for (const account of rows) {
    for (const slug of account.branchSlugs || []) {
      if (!slug) continue;
      counts.set(slug, (counts.get(slug) || 0) + 1);
    }
  }
  if (!counts.size) return null;
  return [...counts.entries()].map(([slug, count]) => ({ slug, count }));
}

function followerPool(accounts) {
  const pool = liveAccounts(accounts).filter(
    (account) => account.isActive !== false && (account.followerGroup === 'A' || account.followerGroup === 'B' || account.followerGroup === 'C')
  );
  if (!pool.length) return null;
  return {
    A: pool.filter((account) => account.followerGroup === 'A').length,
    B: pool.filter((account) => account.followerGroup === 'B').length,
    C: pool.filter((account) => account.followerGroup === 'C').length
  };
}

function fastestAccounts(cards) {
  const best = new Map();
  for (const card of liveCards(cards)) {
    if (!card.accountId || card.velocityPerHour == null || card.velocityPerHour <= 0) continue;
    const current = best.get(card.accountId);
    if (!current || card.velocityPerHour > current.velocityPerHour) {
      best.set(card.accountId, {
        accountId: card.accountId,
        name: card.accountName || null,
        platform: card.platform || null,
        velocityPerHour: card.velocityPerHour
      });
    }
  }
  return [...best.values()].sort((a, b) => b.velocityPerHour - a.velocityPerHour).slice(0, 10);
}

function bestBranches(cards) {
  const sums = new Map();
  for (const card of liveCards(cards)) {
    if (card.views == null) continue;
    for (const slug of card.branchSlugs || []) {
      const current = sums.get(slug) || { slug, views: 0, videos: 0 };
      current.views += card.views;
      current.videos += 1;
      sums.set(slug, current);
    }
  }
  return [...sums.values()].sort((a, b) => b.views - a.views).slice(0, 10);
}

function latestAccounts(accounts) {
  return liveAccounts(accounts)
    .filter((account) => time(account.createdAt) != null)
    .sort((a, b) => time(b.createdAt) - time(a.createdAt))
    .slice(0, 10)
    .map((account) => ({
      id: account.id,
      name: account.name || null,
      platform: account.platform || null,
      createdAt: account.createdAt,
      followers: account.followers ?? null
    }));
}

function emptySummary(connections) {
  return {
    available: false,
    platformMix: null,
    branchMix: null,
    followerPool: null,
    videoCount: null,
    views100k: null,
    views500k: null,
    fastestAccounts: null,
    bestBranches: null,
    latestAccounts: null,
    connections: connections || null,
    collectionErrors: null
  };
}

export function shapeAdminSummary(input) {
  if (!input || input.available !== true) return emptySummary(input?.connections);
  const accounts = liveAccounts(input.accounts);
  const cards = liveCards(input.cards);
  const errors = Array.isArray(input.logs)
    ? input.logs
        .filter((log) => log?.status === 'error')
        .map((log) => ({
          jobKind: log.jobKind || log.job_kind || null,
          platform: log.platform || null,
          error: log.error || null,
          finishedAt: log.finishedAt || log.finished_at || null
        }))
    : null;
  return {
    available: true,
    platformMix: namedMix(accounts, 'platform'),
    branchMix: branchMix(accounts),
    followerPool: followerPool(accounts),
    videoCount: cards.length ? cards.length : null,
    views100k: measuredCount(cards, 100_000),
    views500k: measuredCount(cards, 500_000),
    fastestAccounts: fastestAccounts(cards),
    bestBranches: bestBranches(cards),
    latestAccounts: latestAccounts(accounts),
    connections: input.connections || null,
    collectionErrors: errors
  };
}

function topByViews(cards, limit) {
  return liveCards(cards)
    .filter((card) => card.views != null)
    .sort((a, b) => b.views - a.views)
    .slice(0, limit)
    .map(contentRow);
}

function topRising(cards, limit) {
  return liveCards(cards)
    .filter((card) => card.velocityPerHour != null && card.velocityPerHour > 0)
    .sort((a, b) => b.velocityPerHour - a.velocityPerHour)
    .slice(0, limit)
    .map(contentRow);
}

function contentRow(card) {
  return {
    id: card.id,
    title: card.title || null,
    accountName: card.accountName || null,
    platform: card.platform || null,
    views: card.views ?? null,
    velocityPerHour: card.velocityPerHour ?? null,
    isViral: card.isViral === true,
    url: card.url || null
  };
}

function topAccounts(cards, accounts) {
  const sums = new Map();
  for (const card of liveCards(cards)) {
    if (!card.accountId || card.views == null) continue;
    const current = sums.get(card.accountId) || { accountId: card.accountId, views: 0, videos: 0 };
    current.views += card.views;
    current.videos += 1;
    sums.set(card.accountId, current);
  }
  const byId = new Map(liveAccounts(accounts).map((account) => [account.id, account]));
  return [...sums.values()]
    .sort((a, b) => b.views - a.views)
    .slice(0, 10)
    .map((row) => {
      const account = byId.get(row.accountId);
      return {
        id: row.accountId,
        name: account?.name || null,
        platform: account?.platform || null,
        views: row.views,
        videos: row.videos,
        followers: account?.followers ?? null
      };
    });
}

function rollup(cards, key) {
  const sums = new Map();
  for (const card of liveCards(cards)) {
    const names = key === 'branch' ? card.branchSlugs || [] : [card.platform].filter(Boolean);
    for (const name of names) {
      const current = sums.get(name) || { name, videos: 0, views: null };
      current.videos += 1;
      if (card.views != null) current.views = (current.views || 0) + card.views;
      sums.set(name, current);
    }
  }
  return [...sums.values()].sort((a, b) => (b.views || 0) - (a.views || 0));
}

function newlyFound(accounts, now) {
  const start = now - WEEK_MS;
  return liveAccounts(accounts)
    .filter((account) => {
      const created = time(account.createdAt);
      return created != null && created >= start;
    })
    .map((account) => ({
      id: account.id,
      name: account.name || null,
      platform: account.platform || null,
      createdAt: account.createdAt,
      followers: account.followers ?? null
    }));
}

function mostSaved(favorites, cards) {
  if (!Array.isArray(favorites)) return null;
  const counts = new Map();
  for (const row of favorites) {
    if (!row?.postId || !row?.profileId) continue;
    const current = counts.get(row.postId) || { postId: row.postId, profiles: new Set() };
    current.profiles.add(row.profileId);
    counts.set(row.postId, current);
  }
  const byId = new Map(liveCards(cards).map((card) => [card.id, card]));
  return [...counts.values()]
    .map((row) => ({
      postId: row.postId,
      saves: row.profiles.size,
      title: byId.get(row.postId)?.title || null,
      platform: byId.get(row.postId)?.platform || null
    }))
    .filter((row) => row.saves > 0)
    .sort((a, b) => b.saves - a.saves)
    .slice(0, 20);
}

function topicSuggestions(analyses, ideas) {
  const seen = new Set();
  const topics = [];
  const push = (value) => {
    const text = String(value || '').trim();
    if (!text) return;
    const key = text.toLocaleLowerCase('tr-TR');
    if (seen.has(key)) return;
    seen.add(key);
    topics.push(text);
  };
  for (const analysis of analyses || []) {
    push(analysis?.topic);
    for (const idea of analysis?.ideas || []) push(idea);
  }
  for (const idea of ideas || []) push(idea?.title || idea);
  return topics.slice(0, 20);
}

export function shapeWeeklyReport(input) {
  if (!input || input.available !== true) return null;
  const now = input.now ?? Date.now();
  const cards = input.cards || [];
  const accounts = input.accounts || [];
  return {
    invented: false,
    topContent: topByViews(cards, 20),
    rising: topRising(cards, 20),
    topAccounts: topAccounts(cards, accounts),
    byBranch: rollup(cards, 'branch'),
    byPlatform: rollup(cards, 'platform'),
    newlyFound: newlyFound(accounts, now),
    mostSaved: mostSaved(input.favorites, cards),
    topics: topicSuggestions(input.analyses, input.ideas)
  };
}

function cell(value) {
  if (value == null) return '';
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function table(title, headers, rows) {
  const lines = [title, headers.map((header) => header.label).join(',')];
  if (!rows?.length) lines.push('kayıt yok');
  else {
    for (const row of rows) lines.push(headers.map((header) => cell(row[header.key])).join(','));
  }
  lines.push('');
  return lines;
}

export function weeklyReportCsv(report) {
  if (!report) return null;
  const contentHeaders = [
    { key: 'title', label: 'Başlık' },
    { key: 'accountName', label: 'Hesap' },
    { key: 'platform', label: 'Platform' },
    { key: 'views', label: 'Görüntüleme' },
    { key: 'velocityPerHour', label: 'Saatlik hız' },
    { key: 'isViral', label: 'Viral' },
    { key: 'url', label: 'URL' }
  ];
  const lines = [
    ...table('İlk 20 içerik', contentHeaders, report.topContent),
    ...table('İlk 20 yükselen', contentHeaders, report.rising),
    ...table('İlk 10 hesap', [
      { key: 'name', label: 'Hesap' },
      { key: 'platform', label: 'Platform' },
      { key: 'views', label: 'Görüntüleme' },
      { key: 'videos', label: 'Video' },
      { key: 'followers', label: 'Takipçi' }
    ], report.topAccounts),
    ...table('Branşa göre', [
      { key: 'name', label: 'Branş' },
      { key: 'videos', label: 'Video' },
      { key: 'views', label: 'Görüntüleme' }
    ], report.byBranch),
    ...table('Platforma göre', [
      { key: 'name', label: 'Platform' },
      { key: 'videos', label: 'Video' },
      { key: 'views', label: 'Görüntüleme' }
    ], report.byPlatform),
    ...table('Yeni hesaplar', [
      { key: 'name', label: 'Hesap' },
      { key: 'platform', label: 'Platform' },
      { key: 'createdAt', label: 'Eklenme' },
      { key: 'followers', label: 'Takipçi' }
    ], report.newlyFound),
    ...table('En çok kaydedilenler', [
      { key: 'title', label: 'Başlık' },
      { key: 'platform', label: 'Platform' },
      { key: 'saves', label: 'Kayıt' }
    ], report.mostSaved || []),
    ...table('AI konu önerileri', [{ key: 'topic', label: 'Konu' }], (report.topics || []).map((topic) => ({ topic })))
  ];
  return lines.join('\n');
}
