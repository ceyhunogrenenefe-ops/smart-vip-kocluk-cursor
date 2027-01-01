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
import { loadOptOutIndex } from './crm-opt-out.js';
import { mesajdakiBagi, renderAutomationText } from './crm-comment-automation-core.js';
import { gonderimHakkiAl, gonderimIncelemeyeAl, gonderimSonucu } from './ig-gonderim-kilidi.js';

const LOG_TABLE = 'crm_comment_automation_logs';
const AUTO_TABLE = 'crm_comment_automations';
export const GUNCEL_PDF_ADIM = 'pdf_update';
const PENCERE_MS = 23 * 60 * 60 * 1000;

const KITAP_KOKU = 'https://onlinevipdershane.com/assets/kitap/2026-2027';

/** Yazılıya Hazırlık Kitapları: yalnız site adresi almış kişilere 7 kitabın bağlantısı. */
const YAZILI_KITAP_MESAJI = [
  'Merhaba! 👋 Yazılıya Hazırlık Kitaplarımızı artık doğrudan PDF olarak da gönderiyoruz, tamamı ücretsiz. Sınıfınızın kitabına dokunun:',
  '',
  ...[5, 6, 7, 8, 9, 10, 11].map((s) => `${s}. sınıf: ${KITAP_KOKU}/${s}-sinif-yaziliya-hazirlik-kitabi.pdf`),
  '',
  'Yazılılarda başarılar!'
].join('\n');

/** Fizik yazılısı (4 Ocak 2027): eski soru PDF'i gidenlere 5 senaryo, 35 soruluk kitapçık. */
const FIZIK_GIRIS = 'Merhaba! 👋 Fizik yazılısı için 35 soruluk yeni kitapçığın hazır, hepsi çözümlü:';
const FIZIK_SINIF_MESAJI = `${FIZIK_GIRIS}\n{{pdf}}`;
const FIZIK_UC_SINIF_MESAJI = [
  FIZIK_GIRIS,
  ...[9, 10, 11].map((s) => `${s}. sınıf: ${KITAP_KOKU}/${s}-sinif-fizik-5-senaryo-35-soru.pdf`)
].join('\n');

/**
 * Ek kampanya alanları (isteğe bağlı; yoksa davranış eskisi gibi):
 *  - yalnizPdfAlanlar: takip kapısında bekleyenler (invite_sent) alıcı değildir.
 *  - kapaliOtomasyon: yerine yenisi kurulduğu için kapatılmış otomasyon da işlenir.
 *  - degisiklikAni: otomasyon mesajı bu anda yenilendi; sonra butona basan
 *    yeni bağlantıyı zaten aldı (kayıttaki sent_link yorum anından kalır).
 *  - yeniBagParcasi: bu bağlantıyı başka bir otomasyondan almış kişiye tekrar gitmez.
 */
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
  },
  ...[
    ['4a3d8d52-3225-47cb-a7c0-de84a157e567', '2026-12-28T16:07:22Z'], // Yazılı PDF (Doğan Hoca)
    ['eb237a8d-a783-4570-b091-16dc772c96b7', '2026-12-28T16:12:55Z'] // Yazılı PDF veli (pencereli)
  ].map(([automationId, degisiklikAni]) => ({
    automationId,
    degisiklikAni,
    eskiBagParcasi: 'onlinevipdershane.com/yazili-sorulari',
    yeniBagParcasi: '/assets/kitap/2026-2027/',
    yalnizPdfAlanlar: true,
    kapaliOtomasyon: true,
    bitis: '2026-12-29T17:00:00Z',
    mesaj: YAZILI_KITAP_MESAJI
  })),
  ...[
    ['a99cd258-a97f-4488-abdb-e3aa4c698704', FIZIK_SINIF_MESAJI], // 9. sınıf
    ['f5e8c6c5-8ce4-44a5-a5e3-5f252467063b', FIZIK_SINIF_MESAJI], // 10. sınıf
    ['9ad8631e-05f7-4b61-b35a-88ac6f276773', FIZIK_SINIF_MESAJI], // 11. sınıf
    ['a13fede9-08ea-464b-8077-73b6efc16c13', FIZIK_UC_SINIF_MESAJI] // yalnız "PDF" yazanlar
  ].map(([automationId, mesaj]) => ({
    automationId,
    degisiklikAni: '2027-01-01T13:37:10Z',
    eskiBagParcasi: '1-donem-2-yazili',
    yeniBagParcasi: '-sinif-fizik-5-senaryo-35-soru.pdf',
    yalnizPdfAlanlar: true,
    bitis: '2027-01-02T12:00:00Z',
    mesaj
  }))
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
  if (kampanya.yalnizPdfAlanlar && log.follow_state !== 'pdf_sent') return false;
  const eski = String(log.sent_link || '');
  if (!eski || !eski.includes(kampanya.eskiBagParcasi)) return false;
  if (yeniBag && eski === yeniBag) return false;
  const son = Math.max(
    Date.parse(log.follow_checked_at || '') || 0,
    Date.parse(log.created_at || '') || 0
  );
  if (kampanya.degisiklikAni && son >= Date.parse(kampanya.degisiklikAni)) return false;
  return son > 0 && simdi - son < PENCERE_MS;
}

export async function guncelPdfleriGonder({ limit = 15, simdi = Date.now() } = {}) {
  const sonuc = { scanned: 0, sent: 0, skipped: 0, failed: 0, expired: 0 };
  const aktif = GUNCEL_PDF_KAMPANYALARI.filter((k) => Date.parse(k.bitis) > simdi);
  if (!aktif.length) return { ...sonuc, inactive: true };

  // "Mesaj istemiyor" etiketliler; liste okunamazsa toplu gönderim yapılmaz
  let istemeyenler;
  try {
    istemeyenler = await loadOptOutIndex(supabaseAdmin);
  } catch (e) {
    return { ...sonuc, error: errorMessage(e) };
  }

  const inbox = await import('./crm-inbox.js');
  for (const kampanya of aktif) {
    if (sonuc.sent + sonuc.failed >= limit) break;
    const { data: automation } = await supabaseAdmin
      .from(AUTO_TABLE)
      .select('*')
      .eq('id', kampanya.automationId)
      .maybeSingle();
    if (!automation || (automation.is_active === false && !kampanya.kapaliOtomasyon)) continue;
    const yeniBag = mesajdakiBagi(automation.dm_text);
    // Mesaj hâlâ eski PDF'i gösteriyorsa gönderilecek yeni bir şey yok
    if (!yeniBag || yeniBag.includes(kampanya.eskiBagParcasi)) continue;

    const { automationSendOverride } = await import('./crm-instagram-accounts.js');
    const override = await automationSendOverride(automation);
    if (override === null) continue;

    const sinir = new Date(simdi - PENCERE_MS).toISOString();
    const { data: loglar, error } = await supabaseAdmin
      .from(LOG_TABLE)
      .select('id, automation_id, ig_user_id, username, matched_keyword, dm_status, sent_link, follow_state, created_at, follow_checked_at, institution_id')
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
    // Yeni bağlantıyı bu arada başka bir otomasyondan almış olanlar
    const yenisiniAlan = new Set();
    if (kampanya.yeniBagParcasi && adaylar.length) {
      const { data: alanlar, error: aErr } = await supabaseAdmin
        .from(LOG_TABLE)
        .select('ig_user_id')
        .eq('follow_state', 'pdf_sent')
        .ilike('sent_link', `%${kampanya.yeniBagParcasi}%`)
        .in('ig_user_id', [...new Set(adaylar.map((l) => String(l.ig_user_id)))].slice(0, 200));
      if (aErr) return { ...sonuc, error: aErr.message };
      for (const a of alanlar || []) yenisiniAlan.add(String(a.ig_user_id));
    }
    const gorulen = new Set();
    for (const log of adaylar) {
      if (sonuc.sent + sonuc.failed >= limit) break;
      const kullanici = String(log.ig_user_id).trim();
      const anahtar = guncellemeAnahtari(kampanya.automationId, kullanici, yeniBag);
      if (islenmis.has(anahtar) || gorulen.has(anahtar)) continue;
      gorulen.add(anahtar);
      sonuc.scanned += 1;
      if (istemeyenler.igUserIds.has(kullanici) || yenisiniAlan.has(kullanici)) {
        sonuc.skipped += 1;
        continue;
      }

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
