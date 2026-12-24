/**
 * Hatırlatmaları WhatsApp hattına göre sıralara ayırır ve sıraları aynı anda yürütür.
 *
 * Aynı hattan mesajlar yine tek tek ve aralıklı gider. Bir numara takılırsa
 * (WhatsApp yanıt vermezse) yalnız o hattın sırası bekler, diğer koçlar etkilenmez.
 */

/**
 * @template T
 * @param {T[]} items
 * @param {(item: T) => string} laneKey
 * @param {(item: T) => boolean} [goesLast] bugün denenip gönderilemeyenler sıranın sonuna alınır
 * @returns {T[][]}
 */
export function buildLanes(items, laneKey, goesLast = () => false) {
  const lanes = new Map();
  for (const item of items || []) {
    const key = laneKey(item);
    if (!lanes.has(key)) lanes.set(key, { first: [], last: [] });
    lanes.get(key)[goesLast(item) ? 'last' : 'first'].push(item);
  }
  return [...lanes.values()].map((l) => [...l.first, ...l.last]);
}

/**
 * @template T
 * @param {T[][]} lanes
 * @param {(item: T, canStart: () => boolean) => Promise<void>} worker
 * @param {{ stopStartingAfterMs: number, returnAfterMs: number, now?: () => number, startedAt?: number, onError?: (item: T, e: unknown) => void }} opts
 * @returns {Promise<{ finished: boolean, notStarted: number }>}
 *   finished=false: süre doldu; kalanlar bir sonraki çalışmada gönderilir.
 */
export async function runLanes(lanes, worker, opts) {
  const now = opts.now || Date.now;
  const startedAt = opts.startedAt ?? now();
  const canStart = () => now() - startedAt < opts.stopStartingAfterMs;
  let waiting = lanes.reduce((sum, lane) => sum + lane.length, 0);

  const all = Promise.all(
    lanes.map(async (lane) => {
      for (const item of lane) {
        if (!canStart()) return;
        waiting -= 1;
        try {
          await worker(item, canStart);
        } catch (e) {
          // Bir öğrencideki hata diğerlerini durdurmasın
          opts.onError?.(item, e);
        }
      }
    })
  ).then(() => 'done');

  let timer;
  const limit = new Promise((resolve) => {
    timer = setTimeout(() => resolve('limit'), Math.max(0, opts.returnAfterMs - (now() - startedAt)));
  });
  try {
    const outcome = await Promise.race([all, limit]);
    return { finished: outcome === 'done' && waiting === 0 && canStart(), notStarted: waiting };
  } finally {
    clearTimeout(timer);
  }
}
