export const VIEW_FILTERS = [
  { id: '50k', min: 50000, label: '50 bin' },
  { id: '100k', min: 100000, label: '100 bin' },
  { id: '250k', min: 250000, label: '250 bin' },
  { id: '500k', min: 500000, label: '500 bin' },
  { id: '1m', min: 1000000, label: '1 milyon' }
] as const;

export const WINDOW_FILTERS = [
  { id: '24h', ms: 24 * 60 * 60 * 1000, label: '24 saat' },
  { id: '7d', ms: 7 * 24 * 60 * 60 * 1000, label: '7 gün' },
  { id: '30d', ms: 30 * 24 * 60 * 60 * 1000, label: '30 gün' },
  { id: '90d', ms: 90 * 24 * 60 * 60 * 1000, label: '90 gün' }
] as const;

type FilterCard = {
  views: number | null;
  publishedAt: string | null;
  isViral?: boolean;
};

export function filterContentCards<T extends FilterCard>(
  cards: T[],
  thresholdId: string | null,
  windowId: string | null,
  now = Date.now()
) {
  const threshold = VIEW_FILTERS.find((item) => item.id === thresholdId);
  const window = WINDOW_FILTERS.find((item) => item.id === windowId);
  return cards.filter((card) => {
    if (threshold && (card.views == null || card.views < threshold.min)) return false;
    if (window) {
      if (!card.publishedAt) return false;
      const published = new Date(card.publishedAt).getTime();
      if (!Number.isFinite(published) || published < now - window.ms) return false;
    }
    return card.isViral === true || card.isViral === false || card.isViral == null;
  });
}
