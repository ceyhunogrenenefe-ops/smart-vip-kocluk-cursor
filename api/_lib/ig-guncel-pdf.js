/**
 * Instagram yorum otomasyonu — GÜNCELLENEN PDF'i eski alıcılara bir kez gönder.
 *
 * NEDEN (Aralık 2026): "YKS ANALİZ" otomasyonunun PDF'ine WhatsApp numarası ve
 * QR kod eklendi, otomasyonun mesajı yeni PDF bağlantısıyla değiştirildi.
 * Değişiklikten önce ESKİ PDF'i almış kişiler yenisini otomatik almıyordu.
 *
 * Kurallar:
 *  - Yalnız aşağıdaki listede açıkça tanımlı otomasyonlar işlenir (bağlantı
 *    değişince herkese kendiliğinden mesaj gitmesin diye genel kural yok).
 *  - Kişi başına ÖMÜRLÜK bir kez (crm_ig_send_locks, adım 'pdf_update').
 *  - Meta yalnız kişinin son mesajından sonraki 24 saatte mesaja izin verir:
 *    yalnız son 23 saatte PDF'i alan / butona basanlar denenir, en eskiden
 *    başlanır. Pencere kapalıysa HUMAN_AGENT etiketi KULLANILMAZ (bu bir
 *    temsilci yanıtı değil).
 *  - Her çalışmada en fazla `limit` kişi (cron 2 dakikada bir).
 */
import { supabaseAdmin } from './supabase-admin.js';
import { errorMessage } from './error-msg.js';
import { mesajdakiBagi, renderAutomationText } from './crm-comment-automation-core.js';
import { gonderimHakkiAl, gonderimIncelemeyeAl, gonderimSonucu } from './ig-gonderim-kilidi.js';

const LOG_TABLE = 'crm_comment_automation_logs';
const AUTO_TABLE = 'crm_comment_automations';
export const GUNCEL_PDF_ADIM = 'pdf_update';
const PENCERE_MS = 23 * 60 * 60 * 1000;

/** Tek seferlik güncelleme kampanyaları. `bitis` sonrası hiçbir şey yapılmaz. */
export const GUNCEL_PDF_KAMPANYALARI = [
  {
    automationId: 'bb5793bf-e09a-4781-90b4-cb67cc97c9bf', // YKS ANALİZ
    eskiBagParcasi: '148qArtevR28MijuYVm6s3JzPtxfOrskF',
    bitis: '2026-12-16T15:00:00Z',
    /**
     * {{username}} ve {{pdf}} (otomasyonun güncel PDF bağlantısı) doldurulur.
     * Amaç kişiyi WhatsApp'a taşımak: deneme sonuçları oradan alınır,
     * koç analiz çıkarıp 15 dakikalık ücretsiz görüşme yapar.
     */
    mesaj: [
      'Merhaba {{username}} 👋 PDF\'i inceleme fırsatın oldu mu?',
      '',
      '🎁 Sana özel ÜCRETSİZ analiz: Son 3 denemenin sonuç sayfalarını (fotoğraf ya da PDF) WhatsApp\'tan bize gönder. Koçumuz yanlışlarını inceleyip sana özel analizini çıkarsın, ardından seninle 15 dakikalık ücretsiz analiz görüşmesi yapsın.',
      '',
      '📲 WhatsApp / Telefon: 0506 187 74 94',
      '👉 Tek dokunuşla yaz: https://wa.me/905061877494?text=' +
        encodeURIComponent('Merhaba, son 3 denememi göndermek ve ücretsiz 15 dakikalık analiz görüşmesi almak istiyorum.'),
      '',
      'İstersen WhatsApp numaranı buraya yaz, koçumuz sana WhatsApp\'tan ulaşsın 🙌',
      '',
      '📄 Güncellenmiş PDF\'in: {{pdf}}'
    ].join('\n')
  }
];

export function guncellemeAnahtari(automationId, igUserId, yeniBag) {
  const bag = String(yeniBag || '');
  const dosya = (bag.match(/\/d\/([^/?#]+)/) || [])[1] || bag.slice(-40);
  return `${GUNCEL_PDF_ADIM}:${String(automationId || '').trim()}:${String(igUserId || '').trim()}:${dosya}`;
}

/** Gönderilecek metin: kampanyanın kendi mesajı, PDF yeri güncel bağlantıyla. */
export function guncellemeMetni(kampanya, dmText, log) {
  const pdf = mesajdakiBagi(dmText);
  const sablon = String(kampanya?.mesaj || '');
  if (!pdf || !sablon.trim()) return '';
  const metin = renderAutomationText(sablon.replace(/\{\{\s*pdf\s*\}\}/gi, pdf), {
    username: log?.username || '',
    keyword: log?.matched_keyword || ''
  });
  // Instagram 1000 karakter: kesilirse bağlantı bozulur, hiç gönderme
  return metin.length <= 1000 ? metin : '';
}

/** Kişi bu kampanyada güncel PDF'i almalı mı? (saf fonksiyon) */
export function adayMi(log, kampanya, yeniBag, simdi = Date.now()) {
  if (!log || !kampanya) return false;
  if (String(log.automation_id) !== String(kampanya.automationId)) return false;
  if (log.dm_status !== 'sent') return false;
  if (!String(log.ig_user_id || '').trim()) return false;
  const eski = String(log.sent_link || '');
  if (!eski || !eski.includes(kampanya.eskiBagParcasi)) return false;
  if (yeniBag && eski === yeniBag) return false;
  const son = Math.max(
    Date.parse(log.follow_checked_at || '') || 0,
    Date.parse(log.created_at || '') || 0
  );
  return son > 0 && simdi - son < PENCERE_MS;
}

export async function guncelPdfleriGonder({ limit = 15, simdi = Date.now() } = {}) {
  const sonuc = { scanned: 0, sent: 0, skipped: 0, failed: 0, expired: 0 };
  const aktif = GUNCEL_PDF_KAMPANYALARI.filter((k) => Date.parse(k.bitis) > simdi);
  if (!aktif.length) return { ...sonuc, inactive: true };

  const inbox = await import('./crm-inbox.js');
  for (const kampanya of aktif) {
    if (sonuc.sent + sonuc.failed >= limit) break;
    const { data: automation } = await supabaseAdmin
      .from(AUTO_TABLE)
      .select('*')
      .eq('id', kampanya.automationId)
      .maybeSingle();
    if (!automation || automation.is_active === false) continue;
    const yeniBag = mesajdakiBagi(automation.dm_text);
    // Mesaj hâlâ eski PDF'i gösteriyorsa gönderilecek yeni bir şey yok
    if (!yeniBag || yeniBag.includes(kampanya.eskiBagParcasi)) continue;

    let override;
    const hesapIgId = String(automation.ig_user_id || '').trim();
    if (hesapIgId) {
      const { resolveInstagramAccount, sendOverrideFor } = await import('./crm-instagram-accounts.js');
      const hesap = await resolveInstagramAccount({ igUserId: hesapIgId });
      if (hesap === null) continue;
      override = sendOverrideFor(hesap);
    }

    const sinir = new Date(simdi - PENCERE_MS).toISOString();
    const { data: loglar, error } = await supabaseAdmin
      .from(LOG_TABLE)
      .select('id, automation_id, ig_user_id, username, matched_keyword, dm_status, sent_link, created_at, follow_checked_at, institution_id')
      .eq('automation_id', kampanya.automationId)
      .eq('dm_status', 'sent')
      .ilike('sent_link', `%${kampanya.eskiBagParcasi}%`)
      .or(`created_at.gte.${sinir},follow_checked_at.gte.${sinir}`)
      .order('created_at', { ascending: true })
      .limit(1000);
    if (error) return { ...sonuc, error: error.message };

    const adaylar = (loglar || []).filter((l) => adayMi(l, kampanya, yeniBag, simdi));
    // Zaten işlenmiş olanları tek sorguda ele
    const anahtarlar = adaylar.map((l) => guncellemeAnahtari(kampanya.automationId, l.ig_user_id, yeniBag));
    const islenmis = new Set();
    for (let i = 0; i < anahtarlar.length; i += 200) {
      const { data: kilitler } = await supabaseAdmin
        .from('crm_ig_send_locks')
        .select('dedup_key')
        .in('dedup_key', anahtarlar.slice(i, i + 200));
      for (const k of kilitler || []) islenmis.add(k.dedup_key);
    }
    const gorulen = new Set();
    for (const log of adaylar) {
      if (sonuc.sent + sonuc.failed >= limit) break;
      const kullanici = String(log.ig_user_id).trim();
      const anahtar = guncellemeAnahtari(kampanya.automationId, kullanici, yeniBag);
      if (islenmis.has(anahtar) || gorulen.has(anahtar)) continue;
      gorulen.add(anahtar);
      sonuc.scanned += 1;

      const metin = guncellemeMetni(kampanya, automation.dm_text, log);
      if (!metin) {
        sonuc.skipped += 1;
        continue;
      }
      const hak = await gonderimHakkiAl({
        dedupKey: anahtar,
        automationId: kampanya.automationId,
        igUserId: kullanici,
        step: GUNCEL_PDF_ADIM
      });
      if (!hak.alindi || hak.kilitYok) {
        // Kilit tablosu yoksa toplu gönderim yapılmaz: çift mesaj riski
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
            .catch((e) => console.warn('[ig-guncel-pdf] gelen kutusu:', errorMessage(e)));
        }
      } catch (e) {
        const msg = errorMessage(e);
        const pencereKapali =
          (typeof inbox.instagramWindowClosedError === 'function' && inbox.instagramWindowClosedError(e?.raw, 400)) ||
          /outside.*window|messaging window/i.test(msg);
        if (pencereKapali) {
          // Pencere kapanmış: kesin gitmedi, bir daha denenmez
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
