/**
 * Instagram yorum otomasyonu — yürütme katmanı.
 *
 * Seçilen gönderiye anahtar kelime yazan kişiye otomatik özel mesaj (ör. PDF
 * linki) gider, istenirse yorumun altına da herkese açık kısa bir yanıt yazılır.
 *
 * GÜVENLİK / SINIRLAR
 * - Otomasyonlar VARSAYILAN KAPALI; yönetici açmadan tek mesaj gitmez.
 * - Meta'nın resmî "private reply" ucu kullanılır: bir yoruma yalnız BİR kez ve
 *   7 gün içinde. Gönderim comment_id bazında tekilleştirilir.
 * - once_per_user açıkken PDF'i almış kişiye bir daha gönderilmez; yalnız takip
 *   daveti almış kişi yeni bir yorum yazarsa davet yinelenir.
 * - Kendi hesabımızın yorumlarına yanıt verilmez (bot kendine yazmasın).
 * - Hata hâlinde sessizce geçilir; mevcut yorum → CRM akışı hiçbir şekilde
 *   bozulmaz.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { PLATFORM_PRIMARY_INSTITUTION_ID } from './quota-enforce.js';
import { yorumIcinPlan } from './ig-takip-kapisi.js';
import { takipDurumunuOku } from './ig-takip-dogrula.js';
import {
  ADIMLAR,
  gonderimHakkiAl,
  gonderimIncelemeyeAl,
  gonderimSonucu,
  islemAnahtari
} from './ig-gonderim-kilidi.js';
import { errorMessage } from './error-msg.js';
import {
  automationsForAccount,
  mesajdakiBagi,
  pickAutomation,
  renderAutomationText,
  tekrarGonderilmesin
} from './crm-comment-automation-core.js';

const TABLE = 'crm_comment_automations';
const LOG_TABLE = 'crm_comment_automation_logs';

function tableMissing(error) {
  const msg = String(error?.message || '');
  return /does not exist|schema cache|PGRST205/i.test(msg);
}

/** account_ig_user_id kolonu henüz eklenmemiş mi? (SQL uygulanmadan önce) */
function accountColumnMissing(error) {
  return /account_ig_user_id/i.test(String(error?.message || ''));
}

/** Kurumun açık otomasyonları. */
export async function loadActiveCommentAutomations(institutionId) {
  try {
    let q = supabaseAdmin.from(TABLE).select('*').eq('platform', 'instagram').eq('is_active', true);
    const inst = String(institutionId || '').trim();
    // Platform kurumu = kurumsuz (null) kayıtlar; panel ile aynı kural.
    // Kurum belirtilmediyse (ana hesaba gelen yorum) yalnız platform kayıtları —
    // başka kurumların otomasyonları ana hesapta tetiklenmez.
    if (!inst || inst === PLATFORM_PRIMARY_INSTITUTION_ID) {
      q = q.or(`institution_id.is.null,institution_id.eq.${PLATFORM_PRIMARY_INSTITUTION_ID}`);
    } else if (inst) {
      q = q.eq('institution_id', inst);
    }
    const { data, error } = await q;
    if (error) {
      if (tableMissing(error)) return [];
      throw error;
    }
    return data || [];
  } catch (e) {
    console.warn('[comment-automation] liste:', errorMessage(e));
    return [];
  }
}

async function alreadyHandled({ commentId, automationId, igUserId, oncePerUser, sentLink, davetDeSayilir }) {
  try {
    const { data: byComment } = await supabaseAdmin
      .from(LOG_TABLE)
      .select('id')
      .eq('comment_id', String(commentId))
      .maybeSingle();
    if (byComment?.id) return 'comment_already_handled';

    if (oncePerUser && igUserId) {
      const { data: byUser } = await supabaseAdmin
        .from(LOG_TABLE)
        .select('follow_state, created_at')
        .eq('automation_id', automationId)
        .eq('ig_user_id', String(igUserId))
        .eq('dm_status', 'sent')
        .limit(100);
      if (tekrarGonderilmesin(byUser, { davetDeSayilir })) return 'user_already_received';

      /**
       * AYNI BAĞLANTI BAŞKA BIR OTOMASYONDAN GITTIYSE TEKRAR GONDERME.
       * Uretimde goruldu: ayni kisi iki ayri gonderiye "LGS" yazdi, iki
       * otomasyon ayni Drive bagini gonderdi. once_per_user yalniz kendi
       * otomasyonu icinde koruyordu.
       */
      if (sentLink) {
        const { data: byLink } = await supabaseAdmin
          .from(LOG_TABLE)
          .select('follow_state, created_at')
          .eq('ig_user_id', String(igUserId))
          .eq('sent_link', sentLink)
          .eq('dm_status', 'sent')
          .limit(100);
        if (tekrarGonderilmesin(byLink, { davetDeSayilir })) return 'link_already_sent';
      }
    }
  } catch (e) {
    if (!tableMissing(e)) console.warn('[comment-automation] tekillik:', errorMessage(e));
  }
  return null;
}

/**
 * Bir Instagram yorumu için otomasyonu çalıştırır.
 *
 * @param {object} args
 * @param {object} args.comment normalizeInstagramCommentChange çıktısı
 * @param {string} [args.institutionId]
 * @param {object|null} [args.account] resolveInstagramAccount çıktısı (yorumu
 *   alan IG hesabı). Verilmezse birincil hesap varsayılır (eski davranış);
 *   null ise ek hesap pasif/eksik demektir ve otomasyon çalışmaz.
 * @param {boolean} [args.yalnizGonderiyeOzel] yalnız gönderiye bağlı otomasyonlar (telafi)
 * @returns {Promise<{ ran: boolean, reason?: string, automationId?: string }>}
 */
export async function runCommentAutomationForComment({ comment, institutionId, account, yalnizGonderiyeOzel = false }) {
  try {
    const commentId = String(comment?.commentId || '').trim();
    const text = String(comment?.rawText || '').trim();
    const mediaId = String(comment?.mediaId || '').trim();
    const igUserId = String(comment?.fromId || '').trim();
    if (!commentId || !text) return { ran: false, reason: 'no_comment_text' };
    if (comment?.isLive) return { ran: false, reason: 'live_comment_skipped' };

    // Ek hesap kayıtlı ama pasif / anahtarı eksik → hiçbir şey gönderme
    if (account === null) return { ran: false, reason: 'account_inactive' };
    const hesap = account || { isPrimary: true, igUserId: '' };
    const hesapIgId = String(hesap.igUserId || '').trim();
    // Hesabın kendi yorumu (ör. bizim yazdığımız açık yanıt) otomasyonu tetiklemesin
    if (hesapIgId && igUserId && hesapIgId === igUserId) {
      return { ran: false, reason: 'own_account_comment' };
    }
    let override = hesap.isPrimary
      ? undefined
      : { token: hesap.token, pageId: hesap.pageId, igUserId: hesapIgId };
    if (hesap.isPrimary) {
      // Kurumun (platform dışı) ana hesabı = kendi bağlı Instagram'ı
      const { institutionInstagramOverride } = await import('./crm-instagram-accounts.js');
      override = await institutionInstagramOverride(institutionId);
      if (override?.institutionScoped && !override.token) return { ran: false, reason: 'institution_instagram_missing' };
      if (override?.igUserId && igUserId && override.igUserId === igUserId) {
        return { ran: false, reason: 'own_account_comment' };
      }
    }

    const automations = automationsForAccount(await loadActiveCommentAutomations(institutionId), {
      accountIgUserId: hesapIgId,
      isPrimary: hesap.isPrimary !== false
    });
    if (!automations.length) return { ran: false, reason: 'no_active_automation' };

    const hit = pickAutomation(
      // Telafi: "tüm gönderiler" kuralı eski yorumlara uygulanmaz
      yalnizGonderiyeOzel ? automations.filter((a) => String(a.media_id || '').trim()) : automations,
      { mediaId, originalMediaId: comment?.originalMediaId, text }
    );
    if (!hit) return { ran: false, reason: 'no_keyword_match' };
    const { automation, keyword } = hit;

    const dup = await alreadyHandled({
      commentId,
      automationId: automation.id,
      igUserId,
      oncePerUser: automation.once_per_user !== false,
      sentLink: mesajdakiBagi(automation.dm_text),
      davetDeSayilir: yalnizGonderiyeOzel
    });
    if (dup) return { ran: false, reason: dup, automationId: automation.id };

    // Kaydı önce at: aynı yorum iki webhook'ta gelirse ikinci gönderim olmasın
    const logRow = {
      automation_id: automation.id,
      institution_id: institutionId || automation.institution_id || null,
      comment_id: commentId,
      media_id: mediaId || null,
      ig_user_id: igUserId || null,
      username: comment?.fromUsername || null,
      matched_keyword: keyword,
      // Otomasyonlar arasi tekillestirme anahtari
      sent_link: mesajdakiBagi(automation.dm_text),
      dm_status: 'pending'
    };
    // Hangi hesapta tetiklendi (kolon yoksa eski kayıt biçimine düşülür)
    if (hesapIgId) logRow.account_ig_user_id = hesapIgId;
    let { error: logErr } = await supabaseAdmin.from(LOG_TABLE).insert(logRow);
    if (logErr && logRow.account_ig_user_id && accountColumnMissing(logErr)) {
      delete logRow.account_ig_user_id;
      ({ error: logErr } = await supabaseAdmin.from(LOG_TABLE).insert(logRow));
    }
    if (logErr) {
      if (/duplicate|unique/i.test(logErr.message || '')) {
        return { ran: false, reason: 'comment_already_handled', automationId: automation.id };
      }
      if (tableMissing(logErr)) return { ran: false, reason: 'log_table_missing' };
      throw logErr;
    }

    const inbox = await import('./crm-inbox.js');
    const vars = { username: comment?.fromUsername || '', keyword };
    const patch = { dm_status: 'sent', dm_error: null };

    /**
     * TAKIP KAPISI
     * Kapali (varsayilan): plan.aksiyon='send_pdf' -> mevcut davranis aynen.
     * Acik: PDF yerine DAVET mesaji gider; PDF bagi burada GECMEZ ve
     * yorum altina "PDF gonderdik" yaniti verilmez.
     */
    /**
     * Kapı açıksa önce takip durumuna bak: zaten takip eden (daha önce
     * mesajlaşmış, Meta'nın doğruladığı) kişiye "takip et" sorulmaz, PDF
     * doğrudan gider. Okunamazsa / takip etmiyorsa davet akışı aynen.
     */
    let takipEdiyor = null;
    if (automation.follow_gate_enabled === true && igUserId) {
      const sonuc = await takipDurumunuOku({
        institutionId: institutionId || automation.institution_id || null,
        igsid: igUserId,
        token: override?.token
      }).catch(() => null);
      takipEdiyor = sonuc?.takipEdiyor ?? null;
      patch.follow_checked_at = new Date().toISOString();
      if (sonuc?.hata) patch.follow_check_error = String(sonuc.hata).slice(0, 500);
      /**
       * Meta şu an cevap veremediyse (istek sınırı / onay yok) ama bu kişinin
       * takip ettiği daha önce doğrulandıysa, ona yeniden "takip et" denmez.
       * Meta açıkça "takip etmiyor" (false) dediyse bu hafıza KULLANILMAZ.
       */
      if (takipEdiyor === null) {
        const { dahaOnceDogrulandiMi } = await import('./ig-takip-akisi.js');
        if (await dahaOnceDogrulandiMi(igUserId)) {
          takipEdiyor = true;
          patch.follow_check_error = `onceki_dogrulama_kullanildi | ${String(sonuc?.hata || '').slice(0, 400)}`;
        }
      }
    }
    const plan = yorumIcinPlan(automation, { takipEdiyor });
    const takipKapisi = plan.aksiyon === 'send_invite';
    const dogrudanPdf = plan.dogrulandi === true;
    if (takipKapisi) patch.follow_state = 'invite_sent';
    if (dogrudanPdf) patch.follow_state = 'pdf_sent';

    const dmText = takipKapisi
      ? renderAutomationText(plan.text, vars)
      : renderAutomationText(automation.dm_text, vars);
    if (!dmText) {
      patch.dm_status = 'skipped';
      patch.dm_error = takipKapisi ? 'follow_invite_text_empty' : 'dm_text_empty';
    } else {
      /**
       * Yorum basina TEK gonderim. comment_id benzersiz indeksi ayni
       * yorumu zaten engelliyor; bu kilit webhook'un iki ornekte ayni anda
       * islenmesine (oku-sonra-yaz yarisi) karsi ikinci savunma.
       */
      // Doğrudan PDF: buton akışıyla aynı ömürlük PDF anahtarı (ikinci kez gitmesin)
      const adim = dogrudanPdf ? ADIMLAR.PDF : ADIMLAR.INVITE;
      const davetKey = islemAnahtari({
        step: adim,
        automationId: automation.id,
        igUserId,
        commentId
      });
      const hak = await gonderimHakkiAl({
        dedupKey: davetKey,
        automationId: automation.id,
        igUserId: igUserId || null,
        step: adim
      });
      if (!hak.alindi) {
        patch.dm_status = 'skipped';
        patch.dm_error = 'already_sent';
      } else {
      try {
        await inbox.sendInstagramPrivateReply({
          commentId,
          text: dmText,
          quickReply: takipKapisi ? { title: plan.buttonText, payload: plan.payload } : undefined,
          override
        });
        await gonderimSonucu({ dedupKey: davetKey, status: 'sent' });
        // Temsilci gelen kutusunda görsün
        if (igUserId) {
          await inbox
            .upsertCrmMessage({
              channel: 'instagram',
              contactIdentifier: igUserId,
              contactName: comment?.fromUsername || null,
              body: dmText,
              direction: 'outbound',
              senderType: 'bot',
              institutionId: institutionId || automation.institution_id || null
            })
            .catch(() => null);
        }
      } catch (e) {
        // Sonuc belirsiz olabilir: anahtar korunur, korlemesine tekrar yok
        await gonderimIncelemeyeAl({ dedupKey: davetKey, error: errorMessage(e) });
        patch.dm_status = 'failed';
        patch.dm_error = errorMessage(e).slice(0, 500);
      }
      }
    }

    /**
     * Spec: "PDF henuz gonderilmemisse 'PDF gonderdik' yaniti verilmesin."
     * Takip kapisi acikken yorum yaniti, PDF dogrulama sonrasi
     * gonderildiginde verilir (bkz. ig-takip-kapisi akisi).
     */
    const replyText = takipKapisi ? '' : renderAutomationText(automation.reply_comment_text, vars);
    if (replyText) {
      try {
        await inbox.replyToInstagramComment({ commentId, text: replyText, override });
        patch.reply_status = 'sent';
      } catch (e) {
        patch.reply_status = 'failed';
        patch.reply_error = errorMessage(e).slice(0, 500);
      }
    }

    await supabaseAdmin.from(LOG_TABLE).update(patch).eq('comment_id', commentId);

    if (patch.dm_status === 'sent') {
      await supabaseAdmin
        .from(TABLE)
        .update({
          sent_count: (Number(automation.sent_count) || 0) + 1,
          last_sent_at: new Date().toISOString()
        })
        .eq('id', automation.id);
    }

    return {
      ran: patch.dm_status === 'sent',
      reason: patch.dm_status,
      automationId: automation.id,
      keyword
    };
  } catch (e) {
    console.warn('[comment-automation] akış:', errorMessage(e));
    return { ran: false, reason: 'error', error: errorMessage(e) };
  }
}
