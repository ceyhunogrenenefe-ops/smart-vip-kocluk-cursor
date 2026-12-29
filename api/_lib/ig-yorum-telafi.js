/**
 * Instagram yorum otomasyonu — YANITSIZ KALAN yorumlara telafi.
 *
 * NEDEN (Aralık 2026): reklam olarak yayınlanan gönderilere yazılan "Paragraf"
 * yorumları reklam kopyasının kimliğiyle geldiği için otomasyon çalışmıyordu;
 * bazı yorumlar da otomasyon kurulmadan önce yazılmıştı.
 *
 * Kurallar:
 *  - Meta bir yoruma yalnız BİR kez ve 7 gün içinde özel yanıta izin verir;
 *    son 6,5 gün taranır. Son 10 dakikadakiler webhook'un kendi işine bırakılır.
 *  - Yalnız hiç otomasyon kaydı olmayan yorumlar; tekillik ve gönderim
 *    runCommentAutomationForComment'taki kilitlerle aynıdır.
 *  - Yalnız gönderiye bağlı otomasyonlar; yoruma verilen yanıtlar işlenmez.
 *  - "Mesaj istemiyor" etiketli kişiye gönderilmez.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { errorMessage } from './error-msg.js';
import { loadOptOutIndex } from './crm-opt-out.js';
import { collectInstagramCommentChanges, normalizeInstagramCommentChange } from './instagram-comments-normalize.js';

const PENCERE_MS = 6.5 * 24 * 60 * 60 * 1000;
const TAZE_MS = 10 * 60 * 1000;
const SAYFA = 500;

/** Cron 2 dakikada bir çalışır; tarama saatin ilk 4 dakikasında yapılır. */
export function telafiZamaniMi(simdi = Date.now()) {
  return new Date(simdi).getUTCMinutes() < 4;
}

/** Webhook kayıtlarından işlenecek yorumlar (yorum başına bir). Saf fonksiyon. */
export function webhookYorumlari(satirlar) {
  const out = new Map();
  for (const s of satirlar || []) {
    if (s?.payload_json?.object !== 'instagram') continue;
    for (const entry of s.payload_json.entry || []) {
      const hesap = String(entry?.id || '').trim();
      for (const change of collectInstagramCommentChanges(entry)) {
        const c = normalizeInstagramCommentChange(change);
        if (!c?.commentId || !c.rawText || !c.fromId || c.isLive || c.parentId) continue;
        if (hesap && c.fromId === hesap) continue;
        if (!out.has(c.commentId)) out.set(c.commentId, { hesap, comment: c });
      }
    }
  }
  return [...out.values()];
}

export async function yanitsizYorumlariIsle({ limit = 15, simdi = Date.now() } = {}) {
  const sonuc = { scanned: 0, sent: 0, skipped: 0, failed: 0 };
  let istemeyenler;
  try {
    istemeyenler = await loadOptOutIndex(supabaseAdmin);
  } catch (e) {
    return { ...sonuc, error: errorMessage(e) };
  }

  const satirlar = [];
  for (let i = 0; i < 20; i += 1) {
    const { data, error } = await supabaseAdmin
      .from('meta_webhook_logs')
      .select('id, payload_json')
      .not('comment_id', 'is', null)
      .gte('received_at', new Date(simdi - PENCERE_MS).toISOString())
      .lte('received_at', new Date(simdi - TAZE_MS).toISOString())
      .order('received_at', { ascending: true })
      .order('id', { ascending: true })
      .range(i * SAYFA, (i + 1) * SAYFA - 1);
    if (error) return { ...sonuc, error: error.message };
    satirlar.push(...(data || []));
    if ((data || []).length < SAYFA) break;
  }
  const yorumlar = webhookYorumlari(satirlar);

  const islenmis = new Set();
  for (let i = 0; i < yorumlar.length; i += 100) {
    const { data, error } = await supabaseAdmin
      .from('crm_comment_automation_logs')
      .select('comment_id')
      .in('comment_id', yorumlar.slice(i, i + 100).map((y) => y.comment.commentId));
    // Kayıtlar okunamadıysa gönderme: çift mesaj riski
    if (error) return { ...sonuc, error: error.message };
    for (const l of data || []) islenmis.add(String(l.comment_id));
  }

  const { runCommentAutomationForComment } = await import('./crm-comment-automation.js');
  const { resolveInstagramAccountCached } = await import('./crm-instagram-accounts.js');
  for (const { hesap, comment } of yorumlar) {
    if (sonuc.sent + sonuc.failed >= limit) break;
    if (islenmis.has(comment.commentId)) continue;
    sonuc.scanned += 1;
    if (istemeyenler.igUserIds.has(comment.fromId)) {
      sonuc.skipped += 1;
      continue;
    }
    const account = await resolveInstagramAccountCached(hesap);
    const r = await runCommentAutomationForComment({
      comment,
      institutionId: account?.isPrimary === false ? account.institutionId || undefined : undefined,
      account,
      yalnizGonderiyeOzel: true
    });
    if (r?.ran) sonuc.sent += 1;
    else if (r?.reason === 'failed' || r?.reason === 'error') sonuc.failed += 1;
    else sonuc.skipped += 1;
  }
  return sonuc;
}
