/**
 * Trend Radar skorları.
 * Eksik metrik sıfır sayılmaz; bileşen düşer, ağırlık kalanların üstüne yeniden dağılır.
 * 100.000 görüntüleme tek başına viral yapmaz.
 */

export const WEIGHTS = {
  viewPerFollower: 30,
  viewVelocity: 25,
  engagement: 20,
  recency: 15,
  branchFit: 10
};

export const WEIGHT_TOTAL = 100;
export const VIRAL_MIN_SCORE = 75;
export const VIRAL_MIN_RELIABILITY = 0.7;
export const VIEW_FOLLOWER_SCALE = 0.5;
export const VELOCITY_PER_HOUR_SCALE = 2000;
export const ENGAGEMENT_RATE_TARGET = 0.08;
export const RECENCY_HOURS = 168;

const COMPONENT_KEYS = [
  ['view_per_follower', WEIGHTS.viewPerFollower],
  ['view_velocity', WEIGHTS.viewVelocity],
  ['engagement', WEIGHTS.engagement],
  ['recency', WEIGHTS.recency],
  ['branch_fit', WEIGHTS.branchFit]
];

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function roundTo(value, digits) {
  const p = 10 ** digits;
  return Math.round(value * p) / p;
}

function clampScore(value) {
  return Math.min(100, Math.max(0, value));
}

function component(key, weight, score) {
  if (score == null) return { key, weight, score: null, used: false };
  return { key, weight, score: roundTo(clampScore(score), 2), used: true };
}

function viewPerFollower(input) {
  const weight = WEIGHTS.viewPerFollower;
  if (!isFiniteNumber(input.views) || input.views < 0) return component('view_per_follower', weight, null);
  if (!isFiniteNumber(input.followers) || input.followers <= 0) return component('view_per_follower', weight, null);
  const ratio = input.views / input.followers;
  return component('view_per_follower', weight, 100 * (1 - Math.exp(-ratio / VIEW_FOLLOWER_SCALE)));
}

function viewVelocity(input) {
  const weight = WEIGHTS.viewVelocity;
  if (!isFiniteNumber(input.views) || input.views < 0) return component('view_velocity', weight, null);
  if (!isFiniteNumber(input.viewsPrev) || input.viewsPrev < 0) return component('view_velocity', weight, null);
  if (!isFiniteNumber(input.hoursBetween) || input.hoursBetween <= 0) return component('view_velocity', weight, null);
  const perHour = (input.views - input.viewsPrev) / input.hoursBetween;
  if (perHour <= 0) return component('view_velocity', weight, 0);
  return component('view_velocity', weight, 100 * (1 - Math.exp(-perHour / VELOCITY_PER_HOUR_SCALE)));
}

function engagement(input) {
  const weight = WEIGHTS.engagement;
  if (!isFiniteNumber(input.views) || input.views <= 0) return component('engagement', weight, null);
  const parts = [input.likes, input.comments, input.shares].filter((n) => isFiniteNumber(n) && n >= 0);
  if (!parts.length) return component('engagement', weight, null);
  const rate = parts.reduce((sum, n) => sum + n, 0) / input.views;
  return component('engagement', weight, 100 * Math.min(1, rate / ENGAGEMENT_RATE_TARGET));
}

function recency(input) {
  const weight = WEIGHTS.recency;
  if (input.publishedAt == null || input.publishedAt === '') return component('recency', weight, null);
  const published = new Date(input.publishedAt).getTime();
  if (!Number.isFinite(published)) return component('recency', weight, null);
  const now = input.now == null ? Date.now() : new Date(input.now).getTime();
  if (!Number.isFinite(now)) return component('recency', weight, null);
  const ageHours = Math.max(0, (now - published) / 36e5);
  return component('recency', weight, 100 * Math.exp(-ageHours / RECENCY_HOURS));
}

function branchFit(input) {
  const weight = WEIGHTS.branchFit;
  if (input.branchFit === true) return component('branch_fit', weight, 100);
  if (input.branchFit === false) return component('branch_fit', weight, 0);
  return component('branch_fit', weight, null);
}

/**
 * @param {object} input
 * @param {number|null} [input.views]
 * @param {number|null} [input.followers]
 * @param {number|null} [input.likes]
 * @param {number|null} [input.comments]
 * @param {number|null} [input.shares]
 * @param {number|null} [input.viewsPrev]
 * @param {number|null} [input.hoursBetween]
 * @param {string|number|Date|null} [input.publishedAt]
 * @param {boolean|null} [input.branchFit] true uyum, false bilinen uyumsuzluk, null bilinmiyor
 * @param {string|number|Date} [input.now]
 */
export function computeTrendScore(input = {}) {
  const components = [
    viewPerFollower(input),
    viewVelocity(input),
    engagement(input),
    recency(input),
    branchFit(input)
  ];
  const used = components.filter((c) => c.used);
  const usedWeight = used.reduce((sum, c) => sum + c.weight, 0);
  if (!usedWeight) {
    return {
      score: null,
      reliability: 0,
      isViral: false,
      viewsAloneAreNotViral: true,
      components
    };
  }
  const raw = used.reduce((sum, c) => sum + c.score * c.weight, 0) / usedWeight;
  const score = roundTo(clampScore(raw), 2);
  const reliability = roundTo(usedWeight / WEIGHT_TOTAL, 4);
  const viewsPresent = isFiniteNumber(input.views);
  const isViral = score >= VIRAL_MIN_SCORE && reliability >= VIRAL_MIN_RELIABILITY && viewsPresent;
  return {
    score,
    reliability,
    isViral,
    viewsAloneAreNotViral: true,
    components
  };
}

export const COMPONENT_ORDER = COMPONENT_KEYS.map(([key]) => key);
