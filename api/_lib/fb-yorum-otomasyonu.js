/**
 * Facebook sayfası yorum otomasyonu — yoruma özel mesajla PDF.
 *
 * NEDEN (Aralık 2026): Instagram'daki "PDF yaz" videoları Facebook'ta da
 * yayınlanıyor; oraya yazan yüzlerce kişiye hiç PDF gitmiyordu.
 *
 * Instagram'dan farkları:
 *  - Takip kapısı YOK: Meta, Facebook'ta kişinin sayfayı takip edip etmediğini
 *    söylemez. PDF doğrudan gider.
 *  - Meta bir yoruma tek özel mesaja izin verir; sonrası için kişinin yazması
 *    gerekir. Bu yüzden kamp daveti PDF ile AYNI mesajdadır.
 *  - dm_text'teki {{kitaplar}} yorumda geçen sınıfların bağlantılarıyla dolar
 *    ("PDF 6 ve 9. sınıf" → iki kitap); sınıf yoksa 5–11'in tamamı.
 *
 * Kayıtlar crm_comment_automations'ta platform='facebook', media_id = gönderi
 * kimliği (sayfa_gönderi). Instagram akışı platform='instagram' süzdüğü için
 * bu kayıtları hiç görmez.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { errorMessage } from './error-msg.js';
import { loadOptOutIndex } from './crm-opt-out.js';
import { mesajdakiBagi, pickAutomation } from './crm-comment-automation-core.js';
import { collectFacebookFeedCommentChanges, normalizeFacebookFeedCommentChange } from './facebook-comments-normalize.js';

const TABLE = 'crm_comment_automations';
const LOG_TABLE = 'crm_comment_automation_logs';
const KITAP_KOKU = 'https://onlinevipdershane.com/assets/kitap/2026-2027';
const SINIFLAR = [5, 6, 7, 8, 9, 10, 11];
const KITAPLAR = /\{\{\s*kitaplar\s*\}\}/i;
const PENCERE_MS = 6.5 * 24 * 60 * 60 * 1000;
const TAZE_MS = 10 * 60 * 1000;
const EN_UZUN = 2000;
/** Telafi mesajının başına eklenir: kişi bizim yüzümüzden bekledi */
const GECIKME_OZRU =
  'Yorumunuza geç dönebildiğimiz için özür dileriz. 🙏 Facebook yorumlarına PDF gönderimimiz çalışmıyordu, şimdi düzelttik.\n\n';

/** Yorumda geçen sınıflar: "Pdf7 ve 9 .sınıf" → [7, 9] */
export function yorumdakiSiniflar(text) {
  const bulunan = new Set();
  for (const m of String(text || '').matchAll(/\d+/g)) {
    const n = Number(m[0]);
    if (SINIFLAR.includes(n)) bulunan.add(n);
  }
  return [...bulunan].sort((a, b) => a - b);
}

/** İşlenecek yorum mu? Sayfanın kendi yorumu, yanıtlar, düzenlemeler hariç. */
export function islenecekFbYorumu(change) {
  const c = normalizeFacebookFeedCommentChange(change);
  if (!c?.commentId || !c.rawText || !c.postId) return null;
  if (String(change?.value?.verb || 'add').toLowerCase() !== 'add') return null;
  if (c.parentId && c.parentId !== c.postId) return null;
  const pageId = c.postId.split('_')[0];
  if (c.fromId === pageId) return null;
  return { ...c, pageId };
}

/** Yoruma uyan otomasyon. Kitap otomasyonunda yalnız sınıf yazmak da yeterlidir. */
export function fbOtomasyonuBul(otomasyonlar, yorum) {
  const buGonderi = (otomasyonlar || []).filter((a) => a.media_id && String(a.media_id) === yorum.postId);
  const hit = pickAutomation(buGonderi, { mediaId: yorum.postId, text: yorum.rawText });
  if (hit) return hit.automation;
  if (/^[\s\d.,ve\-/]+$/i.test(yorum.rawText) && yorumdakiSiniflar(yorum.rawText).length) {
    return buGonderi.find((a) => a.is_active !== false && KITAPLAR.test(a.dm_text || '')) || null;
  }
  return null;
}

/** Gönderilecek metin; 2000 karakteri aşarsa boş (kesik bağlantı gitmesin). */
export function fbMetni(automation, siniflar, { gecikti = false } = {}) {
  const liste = (siniflar?.length ? siniflar : SINIFLAR)
    .map((s) => `${s}. sınıf: ${KITAP_KOKU}/${s}-sinif-yaziliya-hazirlik-kitabi.pdf`)
    .join('\n');
  const govde = String(automation?.dm_text || '').replace(KITAPLAR, liste).trim();
  // Özür selamdan sonra gelir
  const selam = govde.match(/^Merhaba!?( 👋)?\s*/)?.[0] || '';
  const metin = gecikti && govde ? `Merhaba! 👋 ${GECIKME_OZRU}${govde.slice(selam.length)}` : govde;
  return metin.length <= EN_UZUN ? metin : '';
}

/**
 * Daha önce gönderilenlere göre şimdi ne gitmeli?
 * @param {string[]} oncekiler gönderilmiş kayıtların matched_keyword değerleri
 * @returns {number[]|null} sınıflar ([] = hepsi); null = gönderme
 */
export function gonderilecekSiniflar(istenen, oncekiler, kitapMi) {
  if (!oncekiler.length) return istenen;
  if (!kitapMi || !istenen.length || oncekiler.includes('hepsi')) return null;
  const alinan = new Set(oncekiler.flatMap((k) => String(k || '').split(',').map(Number)));
  const yeni = istenen.filter((s) => !alinan.has(s));
  return yeni.length ? yeni : null;
}

/** İzin ya da istek sınırı hatası: kişiye özgü değil, tüm gönderim durmalı. */
export function gonderimDurmali(e) {
  const k = Number(e?.metaCode);
  return [4, 10, 17, 32, 190, 368, 613].includes(k) || (k >= 200 && k < 300) || e?.code === 'ENV';
}

async function graphPost(path, token, body) {
  const ver = String(process.env.META_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0';
  const res = await fetch(`https://graph.facebook.com/${ver}/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000)
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json?.error) {
    const err = new Error(json?.error?.message || `facebook_http_${res.status}`);
    err.metaCode = json?.error?.code ?? null;
    throw err;
  }
  return json;
}

async function aktifOtomasyonlar() {
  const { data, error } = await supabaseAdmin.from(TABLE).select('*').eq('platform', 'facebook').eq('is_active', true);
  if (error) throw error;
  return data || [];
}

/**
 * Aynı kişinin aynı otomasyona yazdığı yorum(lar)a TEK mesaj.
 * @returns {Promise<'sent'|'skipped'|'failed'>} izin/sınır hatasında fırlatır
 */
async function kisiyeGonder({ automation, yorumlar, creds, gecikti = false }) {
  const son = yorumlar[yorumlar.length - 1];
  const kitapMi = KITAPLAR.test(automation.dm_text || '');
  const istenen = kitapMi ? yorumdakiSiniflar(yorumlar.map((y) => y.rawText).join(' ')) : [];

  const { data: onceki, error: oErr } = await supabaseAdmin
    .from(LOG_TABLE)
    .select('matched_keyword')
    .eq('automation_id', automation.id)
    .eq('ig_user_id', son.fromId)
    .in('dm_status', ['sent', 'pending']);
  if (oErr) throw oErr;
  const siniflar = gonderilecekSiniflar(istenen, (onceki || []).map((l) => String(l.matched_keyword || '')), kitapMi);
  if (siniflar === null) return 'skipped';
  const metin = fbMetni(automation, siniflar, { gecikti });
  if (!metin) return 'skipped';

  const ortak = {
    automation_id: automation.id,
    institution_id: automation.institution_id || null,
    media_id: son.postId,
    ig_user_id: son.fromId,
    username: son.fromName || null
  };
  // Kayıt göndermeden ÖNCE: comment_id tekil, aynı yorum iki kez işlenmez
  const { error: kErr } = await supabaseAdmin.from(LOG_TABLE).insert({
    ...ortak,
    comment_id: son.commentId,
    matched_keyword: kitapMi ? siniflar.join(',') || 'hepsi' : String(automation.keywords?.[0] || ''),
    sent_link: mesajdakiBagi(metin),
    dm_status: 'pending'
  });
  if (kErr) {
    if (/duplicate|unique/i.test(kErr.message || '')) return 'skipped';
    throw kErr;
  }

  const yama = { dm_status: 'sent', dm_error: null };
  try {
    await graphPost(`${encodeURIComponent(creds.pageId)}/messages`, creds.token, {
      recipient: { comment_id: son.commentId },
      message: { text: metin }
    });
  } catch (e) {
    if (gonderimDurmali(e)) {
      // Mesaj kesin gitmedi ve sorun kişiye özgü değil: hakkı yanmasın
      await supabaseAdmin.from(LOG_TABLE).delete().eq('comment_id', son.commentId).eq('dm_status', 'pending');
      e.durdur = true;
      throw e;
    }
    await supabaseAdmin
      .from(LOG_TABLE)
      .update({ dm_status: 'failed', dm_error: errorMessage(e).slice(0, 500) })
      .eq('comment_id', son.commentId);
    return 'failed';
  }

  // Açık yanıt yalnız PDF gerçekten gittikten sonra
  const yanit = String(automation.reply_comment_text || '').trim();
  if (yanit) {
    try {
      await graphPost(`${encodeURIComponent(son.commentId)}/comments`, creds.token, { message: yanit });
      yama.reply_status = 'sent';
    } catch (e) {
      yama.reply_status = 'failed';
      yama.reply_error = errorMessage(e).slice(0, 500);
    }
  }
  await supabaseAdmin.from(LOG_TABLE).update(yama).eq('comment_id', son.commentId);

  const digerleri = yorumlar.slice(0, -1);
  if (digerleri.length) {
    await supabaseAdmin.from(LOG_TABLE).upsert(
      digerleri.map((y) => ({ ...ortak, comment_id: y.commentId, dm_status: 'skipped', dm_error: 'tek_mesajda_birlestirildi' })),
      { onConflict: 'comment_id', ignoreDuplicates: true }
    );
  }
  const { count } = await supabaseAdmin
    .from(LOG_TABLE)
    .select('id', { count: 'exact', head: true })
    .eq('automation_id', automation.id)
    .eq('dm_status', 'sent');
  await supabaseAdmin
    .from(TABLE)
    .update({ sent_count: count || 0, last_sent_at: new Date().toISOString() })
    .eq('id', automation.id);

  try {
    const { upsertCrmMessage } = await import('./crm-inbox.js');
    await upsertCrmMessage({
      channel: 'facebook',
      contactIdentifier: son.fromId,
      contactName: son.fromName || null,
      body: metin,
      direction: 'outbound',
      senderType: 'bot',
      institutionId: automation.institution_id || null
    });
  } catch (e) {
    console.warn('[fb-yorum] gelen kutusu:', errorMessage(e));
  }
  return 'sent';
}

/** Yeni gelen Facebook yorumu (webhook). Hata CRM kaydını etkilemez. */
export async function fbYorumOtomasyonu(change) {
  try {
    const yorum = islenecekFbYorumu(change);
    if (!yorum) return { ran: false };
    const automation = fbOtomasyonuBul(await aktifOtomasyonlar(), yorum);
    if (!automation) return { ran: false };
    const { resolveInstagramSendCreds } = await import('./crm-inbox.js');
    const creds = await resolveInstagramSendCreds();
    if (!creds.token || creds.pageId !== yorum.pageId) return { ran: false, reason: 'page_mismatch' };
    const r = await kisiyeGonder({ automation, yorumlar: [yorum], creds });
    return { ran: r === 'sent', reason: r };
  } catch (e) {
    console.warn('[fb-yorum] otomasyon:', errorMessage(e));
    return { ran: false, reason: 'error' };
  }
}

/** Telafi: yanıtsız Facebook yorumları (son 6,5 gün), kişi başı tek mesaj. */
export async function yanitsizFbYorumlariIsle({ limit = 10, simdi = Date.now() } = {}) {
  const sonuc = { scanned: 0, sent: 0, skipped: 0, failed: 0 };
  const otomasyonlar = await aktifOtomasyonlar();
  if (!otomasyonlar.length) return { ...sonuc, inactive: true };
  const { resolveInstagramSendCreds } = await import('./crm-inbox.js');
  const creds = await resolveInstagramSendCreds();
  if (!creds.token || !creds.pageId) return { ...sonuc, error: 'facebook_not_configured' };
  const istemeyenler = await loadOptOutIndex(supabaseAdmin);

  const yorumlar = new Map();
  for (let i = 0; i < 10; i += 1) {
    const { data, error } = await supabaseAdmin
      .from('meta_webhook_logs')
      .select('id, payload_json')
      .eq('payload_json->>object', 'page')
      .not('comment_id', 'is', null)
      .gte('received_at', new Date(simdi - PENCERE_MS).toISOString())
      .lte('received_at', new Date(simdi - TAZE_MS).toISOString())
      .order('received_at', { ascending: true })
      .order('id', { ascending: true })
      .range(i * 500, i * 500 + 499);
    if (error) return { ...sonuc, error: error.message };
    for (const s of data || []) {
      for (const entry of s.payload_json?.entry || []) {
        for (const ch of collectFacebookFeedCommentChanges(entry)) {
          const y = islenecekFbYorumu(ch);
          if (y && y.pageId === creds.pageId) yorumlar.set(y.commentId, y);
        }
      }
    }
    if ((data || []).length < 500) break;
  }

  const kimlikler = [...yorumlar.keys()];
  for (let i = 0; i < kimlikler.length; i += 100) {
    const { data, error } = await supabaseAdmin
      .from(LOG_TABLE)
      .select('comment_id')
      .in('comment_id', kimlikler.slice(i, i + 100));
    if (error) return { ...sonuc, error: error.message };
    for (const l of data || []) yorumlar.delete(String(l.comment_id));
  }

  const kisiler = new Map();
  for (const y of yorumlar.values()) {
    const automation = fbOtomasyonuBul(otomasyonlar, y);
    if (!automation) continue;
    const k = `${automation.id}:${y.fromId}`;
    if (!kisiler.has(k)) kisiler.set(k, { automation, yorumlar: [] });
    kisiler.get(k).yorumlar.push(y);
  }

  for (const kisi of kisiler.values()) {
    if (sonuc.sent + sonuc.failed >= limit) break;
    sonuc.scanned += 1;
    if (istemeyenler.igUserIds.has(kisi.yorumlar[0].fromId)) {
      sonuc.skipped += 1;
      continue;
    }
    try {
      sonuc[await kisiyeGonder({ ...kisi, creds, gecikti: true })] += 1;
    } catch (e) {
      return { ...sonuc, stopped: true, error: errorMessage(e).slice(0, 300), code: e?.metaCode ?? null };
    }
  }
  return sonuc;
}
