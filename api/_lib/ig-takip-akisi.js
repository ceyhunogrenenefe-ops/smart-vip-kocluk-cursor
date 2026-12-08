/**
 * Takip kapısı — buton yanıtı geldiğinde çalışan akış.
 *
 * Kullanıcı "Takip Ettim" / "Tekrar Kontrol Et" butonuna bastığında:
 *   1) beyan kaydedilir ('user_claimed') — DOĞRULAMA DEĞİLDİR
 *   2) Meta'dan takip durumu okunur
 *   3) sonuca göre PDF veya hatırlatma gönderilir
 *
 * PDF bağlantısı yalnız 2. adım 'verified' dönerse gönderilir.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { errorMessage } from './error-msg.js';
import {
  butonYukunuCoz,
  dogrulamaSonrasiPlan,
  takipMetniniDoldur,
  tekrarEngeli
} from './ig-takip-kapisi.js';
import { takipDurumunuOku } from './ig-takip-dogrula.js';
import {
  ADIMLAR,
  gonderimHakkiAl,
  gonderimIncelemeyeAl,
  gonderimSonucu,
  islemAnahtari
} from './ig-gonderim-kilidi.js';

const LOG_TABLE = 'crm_comment_automation_logs';
const AUTO_TABLE = 'crm_comment_automations';

/**
 * Gönderilen otomatik mesajı gelen kutusuna da yaz (temsilci ve AI asistan
 * PDF'in gittiğini görsün). Hata verirse gönderim akışını etkilemez.
 */
async function gelenKutusunaYaz(inbox, { igUserId, username, text, institutionId }) {
  if (!igUserId || !String(text || '').trim() || typeof inbox?.upsertCrmMessage !== 'function') return;
  try {
    await inbox.upsertCrmMessage({
      channel: 'instagram',
      contactIdentifier: igUserId,
      contactName: username || null,
      body: text,
      direction: 'outbound',
      senderType: 'bot',
      institutionId: institutionId || null
    });
  } catch (e) {
    console.warn('[ig-takip] gelen kutusu kaydı:', errorMessage(e));
  }
}

/**
 * @returns {{handled: boolean, state?: string, reason?: string}}
 */
export async function takipButonunuIsle({ payload, igUserId, institutionId, eventId }) {
  const coz = butonYukunuCoz(payload);
  if (!coz) return { handled: false };

  const kullanici = String(igUserId || '').trim();
  if (!kullanici) return { handled: true, reason: 'ig_user_missing' };

  try {
    const { data: automation } = await supabaseAdmin
      .from(AUTO_TABLE)
      .select('*')
      .eq('id', coz.automationId)
      .maybeSingle();
    if (!automation) return { handled: true, reason: 'automation_not_found' };
    if (automation.follow_gate_enabled !== true) {
      return { handled: true, reason: 'follow_gate_disabled' };
    }

    // Bu kullanıcının bu otomasyondaki son kaydı
    const { data: loglar } = await supabaseAdmin
      .from(LOG_TABLE)
      .select('*')
      .eq('automation_id', automation.id)
      .eq('ig_user_id', kullanici)
      .order('created_at', { ascending: false })
      .limit(1);
    const log = loglar?.[0] || null;
    if (!log) return { handled: true, reason: 'log_not_found' };

    const engel = tekrarEngeli(log, coz.adim);
    if (engel.engelle) return { handled: true, reason: engel.neden, state: log.follow_state };

    /**
     * Otomasyon bir ek Instagram hesabına aitse takip kontrolü ve tüm
     * gönderimler o hesabın sayfa anahtarıyla yapılır. ig_user_id boşsa
     * (eski otomasyonlar) birincil hesap — davranış aynen.
     */
    let override;
    const hesapIgId = String(automation.ig_user_id || '').trim();
    if (hesapIgId) {
      const { resolveInstagramAccount, sendOverrideFor } = await import('./crm-instagram-accounts.js');
      const hesap = await resolveInstagramAccount({ igUserId: hesapIgId });
      if (hesap === null) return { handled: true, reason: 'account_inactive', state: log.follow_state };
      override = sendOverrideFor(hesap);
    }

    // 1) Beyan: doğrulama DEĞİL
    await supabaseAdmin
      .from(LOG_TABLE)
      .update({ follow_state: 'user_claimed' })
      .eq('id', log.id);

    // 2) Meta'dan oku
    const sonuc = await takipDurumunuOku({
      institutionId: institutionId || automation.institution_id || null,
      igsid: kullanici,
      token: override?.token
    });

    const plan = dogrulamaSonrasiPlan(sonuc, automation);
    // {{username}} vb. yer tutucular kullaniciya ham gitmesin
    plan.text = takipMetniniDoldur(plan.text, log);
    const yama = {
      follow_state: plan.durum,
      follow_checked_at: new Date().toISOString(),
      follow_check_error: sonuc?.hata ? String(sonuc.hata).slice(0, 500) : null
    };

    const inbox = await import('./crm-inbox.js');

    if (plan.aksiyon === 'send_pdf' && String(plan.text || '').trim()) {
      /**
       * PDF anahtari otomasyon+kullanici basina OMURLUKTUR: tekrar
       * kontrolde veya webhook tekrarinda ikinci kez gonderilmez.
       */
      const pdfKey = islemAnahtari({
        step: ADIMLAR.PDF,
        automationId: automation.id,
        igUserId: kullanici
      });
      const hak = await gonderimHakkiAl({
        dedupKey: pdfKey,
        automationId: automation.id,
        igUserId: kullanici,
        step: ADIMLAR.PDF
      });
      if (!hak.alindi) {
        await supabaseAdmin
          .from(LOG_TABLE)
          .update({ ...yama, follow_state: 'pdf_sent' })
          .eq('id', log.id);
        return { handled: true, state: 'pdf_sent', reason: 'pdf_zaten_gonderildi' };
      }
      try {
        await inbox.sendCrmInstagramDm({ igScopedId: kullanici, text: plan.text, override });
        await gonderimSonucu({ dedupKey: pdfKey, status: 'sent' });
        await gelenKutusunaYaz(inbox, {
          igUserId: kullanici,
          username: log.username,
          text: plan.text,
          institutionId: institutionId || automation.institution_id || log.institution_id
        });
        yama.follow_state = 'pdf_sent';
        yama.dm_status = 'sent';

        /**
         * Yorum yanıtı ancak PDF GERÇEKTEN gittikten sonra verilir
         * (spec 3: yanıltıcı "PDF gönderdik" yanıtı yasak).
         */
        const replyText = takipMetniniDoldur(automation.reply_comment_text, log);
        if (replyText && log.comment_id) {
          try {
            await inbox.replyToInstagramComment({ commentId: log.comment_id, text: replyText, override });
            yama.reply_status = 'sent';
          } catch (e) {
            yama.reply_status = 'failed';
            yama.reply_error = errorMessage(e).slice(0, 500);
          }
        }
      } catch (e) {
        /**
         * Sonuc belirsiz olabilir (zaman asimi): mesaj Meta'ya ulasmis
         * olabilir. Korlemesine tekrar gondermek yerine anahtar KORUNUR
         * ve 'review' isaretlenir.
         */
        await gonderimIncelemeyeAl({ dedupKey: pdfKey, error: errorMessage(e) });
        yama.follow_state = 'failed';
        yama.dm_status = 'failed';
        yama.dm_error = errorMessage(e).slice(0, 500);
      }
    } else if (plan.aksiyon === 'send_retry') {
      // Her buton basisi en fazla BIR yanit uretir (spec 5)
      const retryKey = islemAnahtari({
        step: ADIMLAR.VERIFY_RESULT,
        automationId: automation.id,
        igUserId: kullanici,
        eventId
      });
      const hakR = await gonderimHakkiAl({
        dedupKey: retryKey,
        automationId: automation.id,
        igUserId: kullanici,
        step: ADIMLAR.VERIFY_RESULT
      });
      if (!hakR.alindi) {
        await supabaseAdmin.from(LOG_TABLE).update(yama).eq('id', log.id);
        return { handled: true, state: yama.follow_state, reason: 'uyari_zaten_gonderildi' };
      }
      try {
        await inbox.sendCrmInstagramQuickReplies({
          igScopedId: kullanici,
          text: plan.text,
          quickReplies: [{ title: plan.buttonText, payload: plan.payload }],
          override
        });
        await gonderimSonucu({ dedupKey: retryKey, status: 'sent' });
        await gelenKutusunaYaz(inbox, {
          igUserId: kullanici,
          username: log.username,
          text: plan.text,
          institutionId: institutionId || automation.institution_id || log.institution_id
        });
      } catch (e) {
        await gonderimIncelemeyeAl({ dedupKey: retryKey, error: errorMessage(e) });
        yama.follow_check_error = errorMessage(e).slice(0, 500);
      }
    }
    // plan.aksiyon === 'none' -> hiçbir mesaj gönderilmez (unsupported)

    await supabaseAdmin.from(LOG_TABLE).update(yama).eq('id', log.id);
    return { handled: true, state: yama.follow_state };
  } catch (e) {
    return { handled: true, reason: errorMessage(e) };
  }
}

/**
 * TELAFİ: Meta istek sınırı yüzünden "Takip Ettim"e basıp PDF alamayanlar.
 *
 * Eskiden sınır hatası "takip etmiyor" sayılıyordu (follow_state =
 * 'unverified', follow_check_error = "request limit"). Bu kişilere PDF bir
 * kez gönderilir. Meta yalnız kişinin son mesajından sonraki 24 saat içinde
 * mesaja izin verdiği için yalnız son ~23 saatteki kayıtlar denenir.
 * Ömürlük PDF kilidi (ig-gonderim-kilidi) çift gönderimi engeller.
 */
export async function limitYuzundenKalanPdfleriGonder({ limit = 10 } = {}) {
  const sonuc = { scanned: 0, sent: 0, skipped: 0, failed: 0 };
  const sinir = new Date(Date.now() - 23 * 60 * 60 * 1000).toISOString();
  const { data: loglar, error } = await supabaseAdmin
    .from(LOG_TABLE)
    .select('*')
    .eq('follow_state', 'unverified')
    .ilike('follow_check_error', '%request limit%')
    .gte('follow_checked_at', sinir)
    .order('follow_checked_at', { ascending: true })
    .limit(limit);
  if (error) return { ...sonuc, error: error.message };

  const inbox = await import('./crm-inbox.js');
  for (const log of loglar || []) {
    sonuc.scanned += 1;
    const kullanici = String(log.ig_user_id || '').trim();
    try {
      const { data: automation } = await supabaseAdmin
        .from(AUTO_TABLE)
        .select('*')
        .eq('id', log.automation_id)
        .maybeSingle();
      const pdfMetni = takipMetniniDoldur(automation?.dm_text, log);
      if (!automation || !kullanici || !String(pdfMetni || '').trim()) {
        sonuc.skipped += 1;
        continue;
      }
      let override;
      const hesapIgId = String(automation.ig_user_id || '').trim();
      if (hesapIgId) {
        const { resolveInstagramAccount, sendOverrideFor } = await import('./crm-instagram-accounts.js');
        const hesap = await resolveInstagramAccount({ igUserId: hesapIgId });
        if (hesap === null) {
          sonuc.skipped += 1;
          continue;
        }
        override = sendOverrideFor(hesap);
      }
      const pdfKey = islemAnahtari({ step: ADIMLAR.PDF, automationId: automation.id, igUserId: kullanici });
      const hak = await gonderimHakkiAl({
        dedupKey: pdfKey,
        automationId: automation.id,
        igUserId: kullanici,
        step: ADIMLAR.PDF
      });
      if (!hak.alindi) {
        if (hak.mevcutDurum === 'sent') {
          await supabaseAdmin.from(LOG_TABLE).update({ follow_state: 'pdf_sent' }).eq('id', log.id);
        }
        sonuc.skipped += 1;
        continue;
      }
      const yama = { follow_state: 'pdf_sent', dm_status: 'sent' };
      try {
        await inbox.sendCrmInstagramDm({ igScopedId: kullanici, text: pdfMetni, override });
        await gonderimSonucu({ dedupKey: pdfKey, status: 'sent' });
        await gelenKutusunaYaz(inbox, {
          igUserId: kullanici,
          username: log.username,
          text: pdfMetni,
          institutionId: automation.institution_id || log.institution_id
        });
        const replyText = takipMetniniDoldur(automation.reply_comment_text, log);
        if (replyText && log.comment_id) {
          try {
            await inbox.replyToInstagramComment({ commentId: log.comment_id, text: replyText, override });
            yama.reply_status = 'sent';
          } catch (e) {
            yama.reply_status = 'failed';
            yama.reply_error = errorMessage(e).slice(0, 500);
          }
        }
        sonuc.sent += 1;
      } catch (e) {
        await gonderimIncelemeyeAl({ dedupKey: pdfKey, error: errorMessage(e) });
        yama.follow_state = 'failed';
        yama.dm_status = 'failed';
        yama.dm_error = errorMessage(e).slice(0, 500);
        sonuc.failed += 1;
      }
      await supabaseAdmin.from(LOG_TABLE).update(yama).eq('id', log.id);
    } catch (e) {
      sonuc.failed += 1;
      console.warn('[ig-takip] telafi:', errorMessage(e));
    }
  }
  return sonuc;
}

/**
 * Bu Instagram kullanıcısının takip ettiği daha önce Meta'dan DOĞRULANDI mı?
 *
 * Meta takip durumunu her zaman veremez (istek sınırı, ilk kez yazan kişi).
 * Daha önce doğrulanmış bir takipçiye yeniden "takip et" demek yerine bu
 * kayda güvenilir. Yalnız gerçek doğrulamalar sayılır: takip kontrolü
 * yapılmış (follow_checked_at dolu), hata almamış ve PDF'e ulaşmış kayıtlar.
 * Sınır yüzünden doğrulamasız giden PDF'ler (hata dolu) SAYILMAZ.
 * IG kullanıcı kimliği işletme hesabına özgü olduğundan hesaplar karışmaz.
 */
export async function dahaOnceDogrulandiMi(igUserId) {
  const id = String(igUserId || '').trim();
  if (!id) return false;
  try {
    const { data, error } = await supabaseAdmin
      .from(LOG_TABLE)
      .select('id')
      .eq('ig_user_id', id)
      .in('follow_state', ['pdf_sent', 'verified'])
      .not('follow_checked_at', 'is', null)
      .is('follow_check_error', null)
      .limit(1);
    if (error) return false;
    return Array.isArray(data) && data.length > 0;
  } catch {
    return false;
  }
}
