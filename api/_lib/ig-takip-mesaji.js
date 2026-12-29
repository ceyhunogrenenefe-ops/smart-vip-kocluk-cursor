/**
 * Instagram yorum otomasyonu — PDF'ten sonra TEK takip mesajı.
 *
 * NEDEN (Aralık 2026): PDF'i alan kişilerin çoğu bir daha yazmıyordu ve
 * telefon numarası hiç alınamıyordu. Otomasyonda "takip mesajı" açıksa, PDF
 * gittikten `followup_delay_minutes` dakika sonra, kişi o arada bize
 * yazmadıysa, `followup_text` bir kez gönderilir (ör. "son 3 denemeni
 * WhatsApp'tan gönder, 15 dk ücretsiz analiz görüşmesi").
 *
 * Kurallar:
 *  - Otomasyon başına kapalı gelir (followup_enabled=false); açan admin.
 *  - Kişi başına ÖMÜRLÜK bir kez (crm_ig_send_locks, adım 'followup').
 *  - Meta 24 saat penceresi: yalnız son 23 saatte PDF'i alan / butona
 *    basanlar. HUMAN_AGENT etiketi kullanılmaz (bu temsilci yanıtı değil).
 *  - PDF'ten sonra bize yazmış kişiye gönderilmez (konuşma zaten başladı).
 *  - Aynı otomasyonun tek seferlik güncel PDF davetini (pdf_update) almış
 *    kişiye ikinci davet gitmez.
 *  - "Mesaj istemiyor" etiketli kişiye (İPTAL yazmış) gönderilmez.
 *  - Her çalışmada en fazla `limit` gönderim (cron 2 dakikada bir).
 */
import { supabaseAdmin } from './supabase-admin.js';
import { errorMessage } from './error-msg.js';
import { loadOptOutIndex } from './crm-opt-out.js';
import { mesajdakiBagi, renderAutomationText } from './crm-comment-automation-core.js';
import { gonderimHakkiAl, gonderimIncelemeyeAl, gonderimSonucu } from './ig-gonderim-kilidi.js';

const LOG_TABLE = 'crm_comment_automation_logs';
const AUTO_TABLE = 'crm_comment_automations';
const LOCK_TABLE = 'crm_ig_send_locks';
export const TAKIP_MESAJI_ADIM = 'followup';
const PENCERE_MS = 23 * 60 * 60 * 1000;
/** "Takip Ettim" basışı da gelen mesajdır; PDF'ten hemen önceki/sonraki basış cevap sayılmaz */
const CEVAP_PAYI_MS = 2 * 60 * 1000;
export const VARSAYILAN_GECIKME_DK = 180;

export function takipMesajiAnahtari(automationId, igUserId) {
  return `${TAKIP_MESAJI_ADIM}:${String(automationId || '').trim()}:${String(igUserId || '').trim()}`;
}

/** PDF'in kişiye ulaştığı an: takip kapısında buton basışı, değilse yorum kaydı. */
export function pdfZamani(log) {
  return Date.parse(log?.follow_checked_at || '') || Date.parse(log?.created_at || '') || 0;
}

export function gecikmeDakika(automation) {
  const n = Number(automation?.followup_delay_minutes);
  if (!Number.isFinite(n)) return VARSAYILAN_GECIKME_DK;
  return Math.min(1200, Math.max(15, Math.round(n)));
}

/** Kişiye takip mesajı gitme zamanı geldi mi? (saf fonksiyon) */
export function zamaniGeldiMi(log, automation, simdi = Date.now()) {
  if (!log || !automation) return false;
  if (automation.followup_enabled !== true) return false;
  if (String(log.automation_id) !== String(automation.id)) return false;
  if (log.dm_status !== 'sent') return false;
  /**
   * dm_status='sent' takip kapısında yalnız DAVETİN gittiğini de gösterir.
   * PDF'i henüz almamış kişi bize yazmadığı için Meta mesajı reddeder (#10)
   * ve ömürlük kilit boşa yanar; kişi sonra PDF'i alsa da mesaj gitmezdi.
   */
  if (log.follow_state && log.follow_state !== 'pdf_sent') return false;
  if (!String(log.ig_user_id || '').trim()) return false;
  const t = pdfZamani(log);
  if (!t) return false;
  const gecen = simdi - t;
  return gecen >= gecikmeDakika(automation) * 60 * 1000 && gecen < PENCERE_MS;
}

/** PDF'ten sonra kişi bize yazdı mı? */
export function cevapVerdiMi(log, sonGelenMesaj) {
  const g = Date.parse(sonGelenMesaj || '') || 0;
  return g > pdfZamani(log) + CEVAP_PAYI_MS;
}

/** Gönderilecek metin; {{pdf}} otomasyonun PDF bağlantısıyla dolar. Boşsa gönderilmez. */
export function takipMesajiMetni(automation, log) {
  const sablon = String(automation?.followup_text || '').trim();
  if (!sablon) return '';
  const pdf = mesajdakiBagi(automation?.dm_text) || '';
  if (/\{\{\s*pdf\s*\}\}/i.test(sablon) && !pdf) return '';
  const metin = renderAutomationText(sablon.replace(/\{\{\s*pdf\s*\}\}/gi, pdf), {
    username: log?.username || '',
    keyword: log?.matched_keyword || ''
  });
  return metin.length <= 1000 ? metin : '';
}

function kolonYok(error) {
  return /followup_|does not exist|schema cache|PGRST204|PGRST205/i.test(errorMessage(error));
}

export async function takipMesajlariniGonder({ limit = 15, simdi = Date.now() } = {}) {
  const sonuc = { scanned: 0, sent: 0, skipped: 0, replied: 0, failed: 0, expired: 0 };
  const { data: otomasyonlar, error: oErr } = await supabaseAdmin
    .from(AUTO_TABLE)
    .select('*')
    .eq('followup_enabled', true)
    .eq('is_active', true);
  if (oErr) return kolonYok(oErr) ? { ...sonuc, inactive: true } : { ...sonuc, error: oErr.message };
  if (!otomasyonlar?.length) return { ...sonuc, inactive: true };

  let istemeyenler;
  try {
    istemeyenler = await loadOptOutIndex(supabaseAdmin);
  } catch (e) {
    return { ...sonuc, error: errorMessage(e) };
  }

  const inbox = await import('./crm-inbox.js');
  const sinir = new Date(simdi - PENCERE_MS).toISOString();

  for (const automation of otomasyonlar) {
    if (sonuc.sent + sonuc.failed >= limit) break;
    if (!String(automation.followup_text || '').trim()) continue;

    const { automationSendOverride } = await import('./crm-instagram-accounts.js');
    const override = await automationSendOverride(automation);
    if (override === null) continue;

    const { data: loglar, error } = await supabaseAdmin
      .from(LOG_TABLE)
      .select('id, automation_id, ig_user_id, username, matched_keyword, dm_status, follow_state, created_at, follow_checked_at, institution_id')
      .eq('automation_id', automation.id)
      .eq('dm_status', 'sent')
      .or(`created_at.gte.${sinir},follow_checked_at.gte.${sinir}`)
      .order('created_at', { ascending: true })
      .limit(1000);
    if (error) {
      sonuc.error = error.message;
      continue;
    }
    // Kişi başına en yeni kayıt
    const kisiBasi = new Map();
    for (const l of loglar || []) {
      if (!zamaniGeldiMi(l, automation, simdi)) continue;
      const u = String(l.ig_user_id).trim();
      const once = kisiBasi.get(u);
      if (!once || pdfZamani(l) > pdfZamani(once)) kisiBasi.set(u, l);
    }
    const kullanicilar = [...kisiBasi.keys()];
    if (!kullanicilar.length) continue;

    // Zaten takip mesajı ya da güncel PDF daveti almış olanlar
    const islenmis = new Set();
    const sonGelen = new Map();
    for (let i = 0; i < kullanicilar.length; i += 200) {
      const parca = kullanicilar.slice(i, i + 200);
      const { data: kilitler } = await supabaseAdmin
        .from(LOCK_TABLE)
        .select('ig_user_id, step')
        .eq('automation_id', automation.id)
        .in('step', [TAKIP_MESAJI_ADIM, 'pdf_update'])
        .in('ig_user_id', parca);
      for (const k of kilitler || []) islenmis.add(String(k.ig_user_id));
      const { data: adaylar } = await supabaseAdmin
        .from('registration_leads')
        .select('id, instagram_scoped_id, last_inbound_at')
        .in('instagram_scoped_id', parca)
        .is('deleted_at', null);
      for (const a of adaylar || []) {
        const k = String(a.instagram_scoped_id);
        if (istemeyenler.leadIds.has(String(a.id))) istemeyenler.igUserIds.add(k);
        const t = Date.parse(a.last_inbound_at || '') || 0;
        if (t > (Date.parse(sonGelen.get(k) || '') || 0)) sonGelen.set(k, a.last_inbound_at);
      }
    }

    for (const [kullanici, log] of kisiBasi) {
      if (sonuc.sent + sonuc.failed >= limit) break;
      if (islenmis.has(kullanici)) continue;
      sonuc.scanned += 1;
      if (istemeyenler.igUserIds.has(kullanici)) {
        sonuc.skipped += 1;
        continue;
      }
      if (cevapVerdiMi(log, sonGelen.get(kullanici))) {
        sonuc.replied += 1;
        continue;
      }
      const metin = takipMesajiMetni(automation, log);
      if (!metin) {
        sonuc.skipped += 1;
        continue;
      }
      const anahtar = takipMesajiAnahtari(automation.id, kullanici);
      const hak = await gonderimHakkiAl({
        dedupKey: anahtar,
        automationId: automation.id,
        igUserId: kullanici,
        step: TAKIP_MESAJI_ADIM
      });
      if (!hak.alindi || hak.kilitYok) {
        sonuc.skipped += 1;
        continue;
      }
      try {
        const gitti = await inbox.sendCrmInstagramDm({
          igScopedId: kullanici,
          text: metin,
          allowHumanAgentTag: false,
          override
        });
        await gonderimSonucu({ dedupKey: anahtar, status: 'sent', messageId: gitti?.messageId });
        sonuc.sent += 1;
        if (typeof inbox.upsertCrmMessage === 'function') {
          await inbox
            .upsertCrmMessage({
              channel: 'instagram',
              contactIdentifier: kullanici,
              contactName: log.username || null,
              body: metin,
              direction: 'outbound',
              senderType: 'bot',
              institutionId: automation.institution_id || log.institution_id || null
            })
            .catch((e) => console.warn('[ig-takip-mesaji] gelen kutusu:', errorMessage(e)));
        }
      } catch (e) {
        const msg = errorMessage(e);
        const pencereKapali =
          (typeof inbox.instagramWindowClosedError === 'function' && inbox.instagramWindowClosedError(e?.raw, 400)) ||
          /outside.*window|messaging window/i.test(msg);
        if (pencereKapali) {
          await gonderimSonucu({ dedupKey: anahtar, status: 'failed', error: msg });
          sonuc.expired += 1;
        } else {
          await gonderimIncelemeyeAl({ dedupKey: anahtar, error: msg });
          sonuc.failed += 1;
        }
      }
    }
  }
  return sonuc;
}
