/**
 * Bağlantı kopukken WhatsApp sunucusunda biriken mesaj ve bildirimleri sonuna kadar ister.
 *
 * Baileys 6.7.21, `offline_preview` gelince yalnızca BİR kez 100'lük paket ister. Birikme 100'den
 * fazlaysa sunucu kalanını göndermeden devamının istenmesini bekler; `offline` (bitti) düğümü hiç
 * gelmez. O hatta alıcıdan gelen «mesajı açamadım, tekrar gönder» istekleri de kuyrukta kaldığı için
 * alıcı «Mesaj bekleniyor» görür. Burada paketler bitene kadar sırayla istenir.
 *
 * Ayrıca tekrar gönderme isteklerini günlüğe yazar (metin, numara yazılmaz).
 */
const BATCH = 100;

export function attachOfflineBacklog(
  sock,
  { coachId = '', logger = null, idleMs = 2_500, maxEmpty = 3, maxBatches = 500 } = {}
) {
  const ws = sock?.ws;
  if (typeof ws?.on !== 'function' || typeof sock?.sendNode !== 'function') return null;

  const st = { preview: null, received: 0, batches: 0, empty: 0, done: false, startedAt: 0 };
  let sinceRequest = 0;
  let timer = null;

  const stop = () => {
    clearTimeout(timer);
    timer = null;
  };
  const summary = () => ({
    coachId,
    waiting: st.preview,
    received: st.received,
    extra_batches: st.batches,
    seconds: st.startedAt ? Math.round((Date.now() - st.startedAt) / 1000) : null,
  });
  const arm = () => {
    stop();
    if (st.done || !st.startedAt) return;
    timer = setTimeout(() => void requestMore(), idleMs);
    timer.unref?.();
  };

  /** Paket akışı durdu ama «bitti» gelmedi → sıradaki paketi iste. */
  async function requestMore() {
    if (st.done) return;
    st.empty = sinceRequest === 0 ? st.empty + 1 : 0;
    if (st.empty >= maxEmpty || st.batches >= maxBatches) {
      st.done = true;
      logger?.warn?.(summary(), 'offline backlog stopped — server sent no more');
      return;
    }
    sinceRequest = 0;
    st.batches += 1;
    if (st.batches === 1 || st.batches % 10 === 0) logger?.info?.(summary(), 'offline backlog — next batch');
    try {
      await sock.sendNode({
        tag: 'ib',
        attrs: {},
        content: [{ tag: 'offline_batch', attrs: { count: String(BATCH) } }],
      });
      arm();
    } catch (err) {
      stop();
      logger?.warn?.({ coachId, err: err?.message || err }, 'offline backlog request failed');
    }
  }

  ws.on('CB:ib,,offline_preview', (node) => {
    const child = Array.isArray(node?.content) ? node.content.find((c) => c?.tag === 'offline_preview') : null;
    st.preview = Number(child?.attrs?.count) || 0;
    st.startedAt = Date.now();
    logger?.info?.({ coachId, ...(child?.attrs || {}) }, 'offline backlog');
    arm();
  });

  for (const tag of ['message', 'receipt', 'notification', 'call']) {
    ws.on(`CB:${tag}`, (node) => {
      if (tag === 'receipt' && node?.attrs?.type === 'retry') logRetry(node);
      if (!node?.attrs?.offline || st.done) return;
      st.received += 1;
      sinceRequest += 1;
      arm();
    });
  }

  ws.on('CB:ib,,offline', () => {
    if (st.done && !st.startedAt) return;
    st.done = true;
    stop();
    logger?.info?.(summary(), 'offline backlog finished');
  });
  ws.on('close', () => {
    st.done = true;
    stop();
  });

  function logRetry(node) {
    const retry = Array.isArray(node.content) ? node.content.find((c) => c?.tag === 'retry') : null;
    const from = String(node.attrs.participant || node.attrs.from || '');
    logger?.info?.(
      {
        coachId,
        message_id: node.attrs.id,
        count: retry?.attrs?.count || null,
        error: retry?.attrs?.error || null,
        device: from.split('@')[0].split(':')[1] || '0',
        addressing: from.split('@')[1] || null,
        offline: Boolean(node.attrs.offline),
      },
      'resend requested'
    );
  }

  return st;
}
