/**
 * WhatsApp sunucusunun gönderim onayını izler.
 *
 * Baileys'te sendMessage dönüşündeki status = 1 (PENDING) yalnızca «sokete yazıldı» demektir;
 * SERVER_ACK 2'dir. Eskiden 1 onay sayıldığı için reddedilen / askıda kalan metinler panelde
 * «gönderildi» görünüyordu. Gerçek onay `CB:ack,class:message` düğümüyle gelir:
 *   error yok → sunucu kabul etti, error var → reddetti (ör. 463).
 */
const DEFAULT_TTL_MS = 10 * 60_000;
const DEFAULT_MAX = 2_000;

export function createSendAckTracker({ ttlMs = DEFAULT_TTL_MS, max = DEFAULT_MAX, logger = null } = {}) {
  /** id → { state: 'accepted'|'rejected', code: string|null, at: number } */
  const acks = new Map();
  /** id → Set<(ack) => void> */
  const waiters = new Map();
  /** Gateway'den çıkan mesajlar: id → { coachId, phoneSuffix, at } (teslim günlüğü için) */
  const sent = new Map();

  function prune(map) {
    const now = Date.now();
    for (const [k, v] of map) {
      if (now - v.at <= ttlMs && map.size <= max) break;
      map.delete(k);
    }
  }

  function record(id, errorCode) {
    const mid = String(id || '').trim();
    if (!mid) return;
    const code = errorCode === undefined || errorCode === null || errorCode === '' ? null : String(errorCode);
    const ack = { state: code ? 'rejected' : 'accepted', code, at: Date.now() };
    acks.delete(mid);
    acks.set(mid, ack);
    prune(acks);
    const set = waiters.get(mid);
    if (set) {
      waiters.delete(mid);
      for (const fn of set) fn(ack);
    }
  }

  /** Her yeni sokete bir kez bağlanır. */
  function attach(sock, coachId) {
    sock?.ws?.on?.('CB:ack,class:message', (node) => {
      record(node?.attrs?.id, node?.attrs?.error);
    });
    sock?.ev?.on?.('messages.update', (updates) => {
      for (const u of Array.isArray(updates) ? updates : []) {
        const info = sent.get(String(u?.key?.id || ''));
        // 3 = DELIVERY_ACK, 4 = READ: alıcının telefonuna ulaştı
        if (!info || info.delivered || Number(u?.update?.status) < 3) continue;
        if (!Number.isFinite(Number(u?.update?.status))) continue;
        info.delivered = true;
        logger?.info?.(
          { coachId, message_id: u.key.id, phone_suffix: info.phoneSuffix, seconds: Math.round((Date.now() - info.at) / 1000) },
          'message delivered'
        );
      }
    });
  }

  function trackSent(id, { coachId, phoneSuffix } = {}) {
    const mid = String(id || '').trim();
    if (!mid) return;
    sent.set(mid, { coachId, phoneSuffix, at: Date.now(), delivered: false });
    prune(sent);
  }

  /** @returns {Promise<{ state: 'accepted'|'rejected'|'timeout', code: string|null }>} */
  function wait(id, timeoutMs = 12_000) {
    const mid = String(id || '').trim();
    const known = acks.get(mid);
    if (known) return Promise.resolve({ state: known.state, code: known.code });
    return new Promise((resolve) => {
      const done = (ack) => {
        clearTimeout(timer);
        resolve({ state: ack.state, code: ack.code });
      };
      const timer = setTimeout(() => {
        const set = waiters.get(mid);
        set?.delete(done);
        if (set && !set.size) waiters.delete(mid);
        resolve({ state: 'timeout', code: null });
      }, timeoutMs);
      if (!waiters.has(mid)) waiters.set(mid, new Set());
      waiters.get(mid).add(done);
    });
  }

  return { attach, record, wait, trackSent };
}

/** Reddedilen gönderim için hata. 422: proxy ve istemciler 409/502/504'te tekrar dener, bunda denemez. */
export function rejectedSendError(code) {
  const err = new Error('send_rejected_by_whatsapp');
  err.httpStatus = 422;
  err.ackCode = code || null;
  err.hint = `WhatsApp bu mesajı kabul etmedi${code ? ` (kod ${code})` : ''}. Mesaj veliye ulaşmadı.`;
  return err;
}
