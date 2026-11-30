/** Takipçi grupları ve başlangıç havuz tavanı. Eksik takipçi grubu null bırakır. */

export const DEFAULT_POOL_CAP = 7;

export const GROUP_BOUNDS = {
  A: 500_000,
  B: 50_000
};

/**
 * @param {number|null|undefined} followers
 * @returns {'A'|'B'|'C'|null}
 */
export function followerGroup(followers) {
  if (followers == null) return null;
  if (typeof followers !== 'number' || !Number.isFinite(followers) || followers < 0) return null;
  if (followers >= GROUP_BOUNDS.A) return 'A';
  if (followers >= GROUP_BOUNDS.B) return 'B';
  return 'C';
}

/**
 * Yüksek performans takipçi sayısından türetilmez. C grubu yalnız sayı aralığıdır.
 * @param {{ activeCount: number|null|undefined, cap?: number, followerGroup?: string|null, listCode?: string|null }} input
 */
export function canAdmitToFollowerPool(input) {
  const group = input?.followerGroup ?? null;
  const listCode = input?.listCode ?? null;
  if (group == null) return { ok: false, reason: 'followers_unknown', cap: null };
  if (listCode && group !== listCode) return { ok: false, reason: 'group_mismatch', cap: null };
  const activeCount = input?.activeCount;
  if (activeCount == null || !Number.isInteger(activeCount) || activeCount < 0) {
    return { ok: false, reason: 'count_unknown', cap: null };
  }
  const requested = input?.cap;
  const cap = Number.isInteger(requested) && requested > 0 ? requested : DEFAULT_POOL_CAP;
  if (activeCount >= cap) return { ok: false, reason: 'cap_reached', cap };
  return { ok: true, reason: null, cap };
}
