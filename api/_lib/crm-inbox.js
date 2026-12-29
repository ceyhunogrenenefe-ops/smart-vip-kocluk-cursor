/**
 * CRM Unified Inbox — conversations / messages / Meta send / ad-source extract
 * Şirket hattı (0850 303 40 14) WA Cloud + Instagram DM + Facebook Messenger.
 */
import { isFollowGateMessage, isHumanDm } from './crm-human-dm.js';
import { supabaseAdmin } from './supabase-admin.js';
import { instagramAttachmentSummary, whatsappInboundBody } from './crm-inbound-labels.js';
import {
  ensureCrmInboxSchema,
  resolveCrmMessageIdColumn,
  probeFacebookChannelSupport,
  clearFacebookChannelSupportCache,
  FACEBOOK_CHANNEL_REPAIR_SQL
} from './crm-inbox-schema.js';

/** DB CHECK facebook kabul etmiyorsa: instagram + fb: öneki (veri kaybı olmasın). */
export const FB_CONTACT_PREFIX = 'fb:';

export function isFacebookFallbackContact(contactIdentifier) {
  return String(contactIdentifier || '').startsWith(FB_CONTACT_PREFIX);
}

export function stripFacebookFallbackContact(contactIdentifier) {
  const s = String(contactIdentifier || '');
  return isFacebookFallbackContact(s) ? s.slice(FB_CONTACT_PREFIX.length) : s;
}

function isFacebookChannelRejectedError(error) {
  const msg = String(error?.message || error || '');
  return (
    /crm_conversations_channel_check|channel_check|check constraint/i.test(msg) &&
    /facebook|channel/i.test(msg)
  ) || /invalid input value for enum|channel.*facebook/i.test(msg);
}
import {
  loadMetaWhatsAppSecretsFromDb,
  metaWhatsAppConfigured,
  normalizePhoneToE164,
  sendMetaMediaMessage,
  sendMetaTemplateMessage,
  sendMetaTextMessage
} from './meta-whatsapp.js';
import { lookupSocialProfileName } from './meta-social-inbound.js';
import { isWhatsAppBsuid } from './phone-whatsapp.js';
import {
  getMessagingReferral,
  isAdsReferral,
  normalizeInstagramMessagingEvent,
  classifySocialInteractionSource
} from './instagram-messaging-normalize.js';
import { normalizeInstagramCommentChange } from './instagram-comments-normalize.js';
import { normalizeFacebookFeedCommentChange } from './facebook-comments-normalize.js';

export function normalizeCrmChannel(channel) {
  const c = String(channel || '').toLowerCase();
  if (c === 'instagram' || c === 'ig') return 'instagram';
  if (c === 'facebook' || c === 'messenger' || c === 'page' || c === 'fb') return 'facebook';
  return 'whatsapp';
}

/**
 * Meta WhatsApp `from` / Graph `to` için rakam kimliği (örn. 90555…).
 * 05… / +90… / 90… hepsini Cloud API formatına çevirir.
 */
export function toMetaWaContactId(phoneOrWaId) {
  // BSUID (numarası gizli kişi) rakamlarına ayrılmaz; yoksa başka birinin numarasına benzer.
  if (isWhatsAppBsuid(phoneOrWaId)) return String(phoneOrWaId).trim();
  const e164 = normalizePhoneToE164(phoneOrWaId);
  if (e164) return e164.replace(/\D/g, '');
  const d = String(phoneOrWaId || '')
    .replace(/^whatsapp:/i, '')
    .replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('90') && d.length >= 12) return d;
  if (d.startsWith('0') && d.length === 11) return `90${d.slice(1)}`;
  if (d.length === 10 && d.startsWith('5')) return `90${d}`;
  return d;
}

function snippet(text, max = 140) {
  const s = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function isoFromTs(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return new Date().toISOString();
  const ms = n > 1e12 ? n : n * 1000;
  return new Date(ms).toISOString();
}

/** Click-to-WhatsApp / IG-FB ad referral + organik kaynak sınıflandırması */
export function extractAdSourceData({ channel, message, messagingEvent, isComment = false } = {}) {
  const out = {};
  try {
    const ch = channel === 'facebook' ? 'facebook' : channel === 'whatsapp' ? 'whatsapp' : 'instagram';
    if (ch === 'whatsapp' && message && typeof message === 'object') {
      const ref = message.referral || null;
      if (ref && typeof ref === 'object') {
        Object.assign(out, classifySocialInteractionSource({ channel: 'whatsapp', isAd: true }));
        out.source_type = 'ad_dm';
        out.source = ref.source_type || ref.source || 'whatsapp_ad';
        if (ref.source_id) out.ad_id = out.source_id = String(ref.source_id);
        if (ref.source_url) out.source_url = String(ref.source_url);
        if (ref.headline) out.headline = String(ref.headline);
        if (ref.body) out.body = String(ref.body);
        if (ref.media_type) out.media_type = String(ref.media_type);
        if (ref.image_url) out.image_url = String(ref.image_url);
        if (ref.ctwa_clid) out.ctwa_clid = String(ref.ctwa_clid);
        if (ref.ref) out.referral = String(ref.ref);
      } else {
        Object.assign(out, classifySocialInteractionSource({ channel: 'whatsapp', isAd: false }));
      }
    }
    if ((ch === 'instagram' || ch === 'facebook') && messagingEvent && typeof messagingEvent === 'object') {
      const ref = getMessagingReferral(messagingEvent);
      const ad = Boolean(ref && isAdsReferral(ref));
      Object.assign(out, classifySocialInteractionSource({ channel: ch, isAd: ad, isComment }));
      if (ad && ref) {
        out.source = ch === 'facebook' ? 'facebook_ad' : 'instagram_ad';
        if (ref.ad_id) out.ad_id = String(ref.ad_id);
        if (ref.ads_context_data) out.ads_context_data = ref.ads_context_data;
        if (ref.source_url) out.source_url = String(ref.source_url);
        if (ref.ref) out.referral = String(ref.ref);
        const title = ref.ads_context_data?.ad_title || ref.headline;
        if (title) out.headline = String(title);
        const campaign = ref.ads_context_data?.campaign_id || ref.campaign_id;
        const adset = ref.ads_context_data?.adset_id || ref.adset_id;
        if (campaign) out.campaign_id = String(campaign);
        if (adset) out.adset_id = String(adset);
      }
    }
  } catch {
    /* ignore */
  }
  return Object.keys(out).length ? out : null;
}

/** Panel / kayıt takibi ile aynı ana kurum (Online Vip Dershane) */
const PRIMARY_CRM_INSTITUTION_ID = '73323d75-eea1-4552-8bba-d50555423589';

async function resolveDefaultInstitutionId() {
  const envId = String(
    process.env.CRM_INBOUND_INSTITUTION_ID ||
      process.env.REGISTRATION_INBOUND_INSTITUTION_ID ||
      process.env.META_WHATSAPP_DEFAULT_INSTITUTION_ID ||
      process.env.DEFAULT_INSTITUTION_ID ||
      ''
  ).trim();
  if (envId) return envId;

  // Env yoksa: kayıt takibi ile aynı PRIMARY kurum — aksi halde mesajlar yanlış
  // institution_id altına düşüp CRM listesinde görünmez.
  try {
    const { data: primary } = await supabaseAdmin
      .from('institutions')
      .select('id')
      .eq('id', PRIMARY_CRM_INSTITUTION_ID)
      .maybeSingle();
    if (primary?.id) return primary.id;
  } catch {
    /* fallback */
  }

  try {
    const { data: byName } = await supabaseAdmin
      .from('institutions')
      .select('id, name')
      .ilike('name', '%Online Vip%')
      .limit(5);
    const preferred =
      (byName || []).find((r) => /dershane/i.test(String(r.name || ''))) || byName?.[0];
    if (preferred?.id) return preferred.id;
  } catch {
    /* fallback */
  }

  try {
    const { data } = await supabaseAdmin.from('institutions').select('id').limit(1);
    return data?.[0]?.id || null;
  } catch {
    return null;
  }
}

export async function getCrmInboundInstitutionId() {
  return resolveDefaultInstitutionId();
}

/**
 * Upsert conversation + append message (inbound or outbound).
 * Idempotent on Meta message_id.
 */
export async function upsertCrmMessage({
  channel,
  contactIdentifier,
  contactName = null,
  body = null,
  mediaUrl = null,
  messageType = 'text',
  messageId = null,
  timestamp = null,
  direction = 'inbound',
  senderType = null,
  senderId = null,
  institutionId = null,
  leadId = null,
  adSourceData = null,
  payload = null,
  deliveryStatus = null,
  _schemaRetried = false
} = {}) {
  const ch = normalizeCrmChannel(channel);
  const rawContact = String(contactIdentifier || '').trim();
  const contact = ch === 'whatsapp' ? toMetaWaContactId(rawContact) || rawContact : rawContact;
  if (!contact) return { skipped: true, reason: 'missing_contact' };

  const instId = institutionId || (await resolveDefaultInstitutionId());
  const occurredAt = isoFromTs(timestamp);
  const extId = messageId ? String(messageId) : null;

  if (extId) {
    try {
      const idCol = await resolveCrmMessageIdColumn();
      const { data: dup } = await supabaseAdmin
        .from('crm_messages')
        .select('id, conversation_id')
        .eq(idCol, extId)
        .maybeSingle();
      if (dup?.id) return { skipped: true, reason: 'duplicate', conversation_id: dup.conversation_id };

      /**
       * Temsilcinin SİLDİĞİ mesaj geri gelmesin.
       * Üretimde görüldü: sohbet silindi, Instagram senkronu (graph
       * conversations) aynı eski mesajı Meta'dan yeniden çekti, sohbet ve
       * kart geri geldi, yapay zekâ saatler önceki mesaja yeniden yanıt verdi.
       * Silme sırasında mesajlar registration_channel_messages'ta deleted_at
       * ile işaretleniyor; o işaret varsa mesaj yeniden alınmaz. Yeni
       * mesajların kimliği farklı olduğu için gerçek yeni yazışma etkilenmez.
       */
      const { data: silinmis } = await supabaseAdmin
        .from('registration_channel_messages')
        .select('id')
        .eq('external_message_id', extId)
        .not('deleted_at', 'is', null)
        .limit(1);
      if (Array.isArray(silinmis) && silinmis.length) {
        return { skipped: true, reason: 'deleted_by_user' };
      }
    } catch (e) {
      if (/crm_messages|does not exist|schema cache/i.test(e?.message || '')) {
        if (_schemaRetried) return { skipped: true, reason: 'table_missing' };
        const ensured = await ensureCrmInboxSchema();
        if (!ensured.ok) return { skipped: true, reason: 'table_missing', ensure: ensured };
        return upsertCrmMessage({
          channel,
          contactIdentifier,
          contactName,
          body,
          mediaUrl,
          messageType,
          messageId,
          timestamp,
          direction,
          senderType,
          senderId,
          institutionId,
          leadId,
          adSourceData,
          payload,
          deliveryStatus,
          _schemaRetried: true
        });
      }
    }
  }

  let conversation = null;
  try {
    let q = supabaseAdmin
      .from('crm_conversations')
      .select('*')
      .eq('channel', ch)
      .eq('contact_identifier', contact)
      .limit(1);
    if (instId) q = q.eq('institution_id', instId);
    const { data, error } = await q;
    if (error && !/crm_conversations|does not exist|schema cache/i.test(error.message || '')) throw error;
    conversation = Array.isArray(data) ? data[0] || null : data || null;

    // Facebook CHECK yoksa önceki mesajlar fb: önekiyle instagram’a yazılmış olabilir — birleştir
    if (!conversation && ch === 'facebook') {
      let fq = supabaseAdmin
        .from('crm_conversations')
        .select('*')
        .eq('channel', 'instagram')
        .eq('contact_identifier', `${FB_CONTACT_PREFIX}${contact}`)
        .limit(1);
      if (instId) fq = fq.eq('institution_id', instId);
      const { data: fbFallback } = await fq;
      conversation = Array.isArray(fbFallback) ? fbFallback[0] || null : fbFallback || null;
    }
  } catch (e) {
    if (/crm_conversations|does not exist|schema cache/i.test(e?.message || '')) {
      if (_schemaRetried) return { skipped: true, reason: 'table_missing' };
      const ensured = await ensureCrmInboxSchema();
      if (!ensured.ok) return { skipped: true, reason: 'table_missing', ensure: ensured };
      return upsertCrmMessage({
        channel,
        contactIdentifier,
        contactName,
        body,
        mediaUrl,
        messageType,
        messageId,
        timestamp,
        direction,
        senderType,
        senderId,
        institutionId,
        leadId,
        adSourceData,
        payload,
        deliveryStatus,
        _schemaRetried: true
      });
    }
    throw e;
  }

  const now = new Date().toISOString();
  const preview = snippet(body);
  const isNewConversation = !conversation;

  if (!conversation) {
    const row = {
      institution_id: instId,
      contact_identifier: contact,
      channel: ch,
      contact_name: contactName || null,
      status: 'open',
      lead_id: leadId || null,
      ad_source_data: adSourceData || {},
      last_message_at: occurredAt,
      last_message_preview: preview,
      unread_count: direction === 'inbound' ? 1 : 0,
      updated_at: now
    };
    const { data, error } = await supabaseAdmin.from('crm_conversations').insert(row).select('*').maybeSingle();
    if (error) {
      if (/duplicate|unique/i.test(error.message || '')) {
        const { data: again } = await supabaseAdmin
          .from('crm_conversations')
          .select('*')
          .eq('channel', ch)
          .eq('contact_identifier', contact)
          .eq('institution_id', instId)
          .maybeSingle();
        conversation = again;
      } else if (ch === 'facebook' && isFacebookChannelRejectedError(error) && !_schemaRetried) {
        // Önce DDL ile facebook CHECK’i düzeltmeyi dene
        clearFacebookChannelSupportCache();
        const ensured = await ensureCrmInboxSchema({ force: true }).catch(() => null);
        const fbProbe = await probeFacebookChannelSupport({ force: true }).catch(() => null);
        if (fbProbe?.ok) {
          return upsertCrmMessage({
            channel,
            contactIdentifier,
            contactName,
            body,
            mediaUrl,
            messageType,
            messageId,
            timestamp,
            direction,
            senderType,
            senderId,
            institutionId,
            leadId,
            adSourceData,
            payload,
            deliveryStatus,
            _schemaRetried: true
          });
        }
        // DDL yok / CHECK hâlâ reddediyor → fb: önekli instagram fallback (UI Facebook gösterir)
        console.warn(
          '[crm-inbox] facebook channel rejected by DB CHECK — using fb: fallback. Run SQL:',
          FACEBOOK_CHANNEL_REPAIR_SQL,
          ensured?.message || error.message
        );
        return upsertCrmMessage({
          channel: 'instagram',
          contactIdentifier: `${FB_CONTACT_PREFIX}${contact}`,
          contactName,
          body,
          mediaUrl,
          messageType,
          messageId,
          timestamp,
          direction,
          senderType,
          senderId,
          institutionId,
          leadId,
          adSourceData: {
            ...(adSourceData && typeof adSourceData === 'object' ? adSourceData : {}),
            source_platform: 'facebook',
            channel_fallback: 'instagram_fb_prefix',
            original_channel: 'facebook',
            repair_sql_hint: true
          },
          payload,
          deliveryStatus,
          _schemaRetried: true
        });
      } else {
        throw error;
      }
    } else {
      conversation = data;
    }
  } else {
    const patch = {
      last_message_at: occurredAt,
      last_message_preview: preview,
      updated_at: now
    };
    if (conversation.status === 'closed' && direction === 'inbound') patch.status = 'open';
    if (contactName && !conversation.contact_name) patch.contact_name = contactName;
    if (leadId && !conversation.lead_id) patch.lead_id = leadId;
    if (adSourceData && Object.keys(adSourceData).length) {
      patch.ad_source_data = { ...(conversation.ad_source_data || {}), ...adSourceData };
    }
    if (direction === 'inbound') {
      patch.unread_count = Number(conversation.unread_count || 0) + 1;
    }
    const { data } = await supabaseAdmin
      .from('crm_conversations')
      .update(patch)
      .eq('id', conversation.id)
      .select('*')
      .maybeSingle();
    if (data) conversation = data;
  }

  if (!conversation?.id) return { skipped: true, reason: 'conversation_failed' };

  if (direction === 'inbound' && !conversation.is_internal) {
    const { autoMarkConversationInternal } = await import('./crm-internal-contacts.js');
    if (await autoMarkConversationInternal(conversation)) conversation = { ...conversation, is_internal: true };
  }

  const hasAdReferral =
    adSourceData && typeof adSourceData === 'object' && ('ad_id' in adSourceData || 'source_id' in adSourceData);
  // Reklam kuralı sıra dağıtımından ve bildirimden ÖNCE: aday baştan öğretmenin olur, başka temsilciye haber gitmez
  if (direction === 'inbound' && !conversation.is_internal && (isNewConversation || hasAdReferral)) {
    try {
      const { claimAdConversation } = await import('./crm-ad-teacher-routes.js');
      const owner = await claimAdConversation(conversation, {
        adClickAt: hasAdReferral && !isNewConversation ? now : null
      });
      if (owner) conversation = { ...conversation, assigned_user_id: owner, is_exclusive: true };
    } catch (e) {
      console.warn('[crm-inbox] reklam → öğretmen ataması:', e instanceof Error ? e.message : e);
    }
  }

  // Yorumdan gelen kişi kendisi yazdı → sohbet "PDF · Yorum"dan "Mesaj"a geçer (origin tetikleyicide)
  const humanDm = isHumanDm({ body, messageType, quickReplyPayload: payload?.message?.quick_reply?.payload ?? payload?.postback?.payload });
  if (direction === 'inbound' && humanDm && ['instagram', 'facebook'].includes(conversation.channel)) {
    const { data, error } = await supabaseAdmin
      .from('crm_conversations')
      .update({ human_dm_at: now })
      .eq('id', conversation.id)
      .select('human_dm_at, origin')
      .maybeSingle();
    if (error) console.warn('[crm-inbox] human_dm_at:', error.message);
    else if (data) conversation = { ...conversation, ...data };
  }

  // Öğretmen başvurusu: konuşma işaretlenir, mesaj GÖNDERİLMEZ — karar temsilcide
  if (direction === 'inbound' && !conversation.is_internal && body) {
    try {
      const { detectTeacherApplication, withTeacherApplicationTag } = await import(
        './crm-teacher-application.js'
      );
      const hit = detectTeacherApplication(body);
      if (hit.match && !conversation.metadata?.teacher_application) {
        const metadata = withTeacherApplicationTag(conversation.metadata);
        metadata.teacher_application_confidence = hit.confidence;
        const { data } = await supabaseAdmin
          .from('crm_conversations')
          .update({ metadata, updated_at: now })
          .eq('id', conversation.id)
          .select('*')
          .maybeSingle();
        if (data) conversation = data;
      }
    } catch (e) {
      console.warn('[crm-inbox] öğretmen başvurusu tespiti:', e instanceof Error ? e.message : e);
    }
  }

  // "İPTAL": konuşma etiketlenir, kişi bir daha toplu mesaj almaz
  let iptalYazdi = false;
  if (direction === 'inbound' && !conversation.is_internal && body && messageType !== 'comment') {
    try {
      const { hasOptOutTag, isOptOutText, withOptOutTag } = await import('./crm-opt-out.js');
      iptalYazdi = isOptOutText(body);
      if (iptalYazdi && !hasOptOutTag(conversation.metadata)) {
        const { data, error } = await supabaseAdmin
          .from('crm_conversations')
          .update({ metadata: withOptOutTag(conversation.metadata, now), updated_at: now })
          .eq('id', conversation.id)
          .select('*')
          .maybeSingle();
        if (error) throw error;
        if (data) conversation = data;
      }
    } catch (e) {
      console.warn('[crm-inbox] mesaj istemiyor etiketi:', e instanceof Error ? e.message : e);
    }
  }

  /**
   * Otomatik Karşılama: kurum ayarı açıksa yeni adayı karşılar, sınıf ve
   * arama saatini sorar. Modül varsayılan kapalı; kapalıyken hiçbir şey yapmaz.
   */
  /**
   * AI Satış Asistanı: açık ve çalışma saatindeyse yanıtı arka planda üretir.
   * Konuşma asistanın sorumluluğundaysa Otomatik Karşılama çalışmaz (tek bot konuşur).
   */
  let aiOwnsConversation = false;
  /**
   * Botlar şu mesajlara yanıt VERMEZ:
   * - Takip kapısı butonu ("Takip Ettim" / "Tekrar Kontrol Et"): bunu yorum
   *   otomasyonu işliyor (takip kontrolü + PDF). Üretimde AI asistan da
   *   ayrıca karşılama + "kaynağın ulaşması gerekiyordu" yazıyordu.
   * - Eski mesaj (30 dk'dan eski): senkronun sonradan çektiği mesaja saatler
   *   sonra cevap gitmesin.
   */
  const qrPayload = String(payload?.message?.quick_reply?.payload ?? payload?.postback?.payload ?? '');
  const takipButonu = isFollowGateMessage(body, qrPayload);
  const mesajZamani = Date.parse(occurredAt || '');
  const eskiMesaj = Number.isFinite(mesajZamani) && Date.now() - mesajZamani > 30 * 60 * 1000;
  const botSussun = takipButonu || eskiMesaj;
  if (direction === 'inbound' && !conversation.is_internal && body && !botSussun) {
    try {
      const { onInboundMessage } = await import('./crm-ai-assistant.js');
      const ai = await onInboundMessage({
        conversation,
        body,
        messageType,
        quickReplyPayload: payload?.message?.quick_reply?.payload ?? null
      });
      aiOwnsConversation = ai.owns === true;
    } catch (e) {
      console.warn('[crm-inbox] ai asistan:', e instanceof Error ? e.message : e);
    }
  }

  if (direction === 'inbound' && !conversation.is_internal && body && !aiOwnsConversation && !botSussun && !iptalYazdi) {
    try {
      const { runAutoGreetingFlow } = await import('./crm-auto-greeting.js');
      await runAutoGreetingFlow({ conversation, body });
    } catch (e) {
      console.warn('[crm-inbox] otomatik karşılama:', e instanceof Error ? e.message : e);
    }
  }

  /** Temsilci elle yazdıysa otomatik akış susar (bot müşteriyi rahatsız etmesin). */
  if (direction === 'outbound' && (senderType === 'agent' || senderType === null)) {
    try {
      const { markHumanTakeover } = await import('./crm-auto-greeting.js');
      if (senderType === 'agent') await markHumanTakeover(conversation.id);
    } catch (e) {
      console.warn('[crm-inbox] temsilci devri:', e instanceof Error ? e.message : e);
    }
    try {
      const { markAgentReplied } = await import('./crm-ai-assistant.js');
      if (senderType === 'agent') await markAgentReplied(conversation.id, senderId || null);
      // Temsilci yanıtladı: sohbet okunmuş sayılır, bildirim kartları kapanır
      if (senderType === 'agent') {
        await supabaseAdmin.from('crm_conversations').update({ unread_count: 0 }).eq('id', conversation.id);
        const { markConversationNotificationsRead } = await import('./crm-notify.js');
        await markConversationNotificationsRead(conversation.id);
      }
    } catch (e) {
      console.warn('[crm-inbox] ai temsilci devri:', e instanceof Error ? e.message : e);
    }
  }

  if (direction === 'inbound' && !conversation.is_internal && !conversation.assigned_user_id) {
    try {
      const { assignConversationIfUnassigned } = await import('./crm-assignment.js');
      const uid = await assignConversationIfUnassigned(conversation);
      if (uid) conversation = { ...conversation, assigned_user_id: uid };
    } catch (e) {
      console.warn('[crm-inbox] auto assign:', e instanceof Error ? e.message : e);
    }
  }

  // FAZ 4: sorumlu temsilciye (atanmamışsa yöneticilere) CRM içi + push bildirimi
  // Yorum otomasyonu (yorum, takip butonu, PDF sonrası teşekkür) sessizdir
  const sessiz = messageType === 'comment' || takipButonu || (conversation.origin === 'comment' && !humanDm);
  if (direction === 'inbound' && !sessiz) {
    try {
      const { notifyInboundMessage } = await import('./crm-notify.js');
      await notifyInboundMessage({ conversation, isNewConversation, snippet: body });
    } catch (e) {
      console.warn('[crm-inbox] notify:', e instanceof Error ? e.message : e);
    }
  }

  // Reklam → öğretmen: kural tanımlı reklamdan gelen yeni aday öğretmene WhatsApp ile bildirilir
  if (direction === 'inbound' && !conversation.is_internal && (isNewConversation || hasAdReferral)) {
    try {
      const { routeAdConversation } = await import('./crm-ad-teacher-routes.js');
      await routeAdConversation(conversation, {
        snippet: body,
        adClickAt: hasAdReferral && !isNewConversation ? now : null
      });
    } catch (e) {
      console.warn('[crm-inbox] reklam → öğretmen:', e instanceof Error ? e.message : e);
    }
  }

  const resolvedSenderType = senderType || (direction === 'outbound' ? 'agent' : 'lead');

  const idCol = await resolveCrmMessageIdColumn();
  const msgRow = {
    conversation_id: conversation.id,
    institution_id: conversation.institution_id || instId,
    sender_type: resolvedSenderType,
    sender_id: senderId || null,
    body: body != null ? String(body) : null,
    media_url: mediaUrl || null,
    message_type: String(messageType || 'text').slice(0, 40),
    delivery_status: deliveryStatus || (direction === 'outbound' ? 'sent' : 'received'),
    payload: payload || null,
    created_at: occurredAt
  };
  if (extId) msgRow[idCol] = extId;

  const { data: saved, error: msgErr } = await supabaseAdmin
    .from('crm_messages')
    .insert(msgRow)
    .select('*')
    .maybeSingle();
  if (msgErr) {
    if (/duplicate|unique/i.test(msgErr.message || '')) {
      return { skipped: true, reason: 'duplicate', conversation_id: conversation.id };
    }
    if (/column|does not exist|schema cache/i.test(msgErr.message || '')) {
      if (_schemaRetried) {
        return { skipped: true, reason: 'column_mismatch', error: msgErr.message };
      }
      const ensured = await ensureCrmInboxSchema({ force: true });
      if (ensured.ok) {
        return upsertCrmMessage({
          channel,
          contactIdentifier,
          contactName,
          body,
          mediaUrl,
          messageType,
          messageId,
          timestamp,
          direction,
          senderType,
          senderId,
          institutionId,
          leadId,
          adSourceData,
          payload,
          deliveryStatus,
          _schemaRetried: true
        });
      }
      return { skipped: true, reason: 'column_mismatch', error: msgErr.message, ensure: ensured };
    }
    throw msgErr;
  }

  // Meta gelen dosyayı 7 gün tutar: kopyası kapalı depoya alınır (mesaj kaydını bekletmez)
  if (channel === 'whatsapp' && saved?.id) {
    try {
      const { archiveInBackground } = await import('./crm-inbound-media.js');
      await archiveInBackground(saved);
    } catch (e) {
      console.warn('[crm-inbox] medya arşivi:', e instanceof Error ? e.message : e);
    }
  }

  return { ok: true, conversation_id: conversation.id, message: saved, conversation };
}

/** Bridge from Meta WA Cloud value.messages */
export async function syncWhatsAppValueToCrm(value, { institutionId } = {}) {
  const messages = Array.isArray(value?.messages) ? value.messages : [];
  if (!messages.length) return { processed: 0, skipped: 0, issues: [] };

  await ensureCrmInboxSchema().catch(() => null);

  const contacts = Array.isArray(value?.contacts) ? value.contacts : [];
  const nameByWa = new Map();
  for (const c of contacts) {
    // Numarasını gizleyen kişide wa_id yok; kimlik user_id (BSUID), ad yoksa @kullanıcıadı.
    const waId = String(c?.wa_id || c?.user_id || '').trim();
    const username = c?.profile?.username ? String(c.profile.username).trim() : '';
    const name = c?.profile?.name
      ? String(c.profile.name).trim()
      : username
        ? `@${username.replace(/^@/, '')}`
        : '';
    if (waId && name) nameByWa.set(waId, name);
  }
  let processed = 0;
  let skipped = 0;
  const issues = [];
  for (const m of messages) {
    // Meta, numarası gizli kişide `from`u göndermez; kimlik `from_user_id` (BSUID) olur.
    const from = String(m?.from || m?.from_user_id || '').trim();
    if (!from) {
      skipped += 1;
      if (!issues.includes('missing_sender')) issues.push('missing_sender');
      continue;
    }
    const type = String(m?.type || 'text').toLowerCase();
    // Etiketler tek yerde: "[unsupported]" yerine ne olduğu ve ne yapılacağı yazar
    const { body: textBody, mediaUrl } = whatsappInboundBody(m);
    const payload = {
      channel: 'whatsapp',
      contactIdentifier: from,
      contactName: nameByWa.get(from) || null,
      body: textBody,
      mediaUrl,
      messageType: type,
      messageId: m?.id ? String(m.id) : null,
      timestamp: m?.timestamp,
      direction: 'inbound',
      senderType: 'lead',
      institutionId,
      adSourceData: extractAdSourceData({ channel: 'whatsapp', message: m }),
      payload: m
    };
    const r = await upsertCrmMessage(payload);
    if (r?.ok) {
      processed += 1;
    } else {
      skipped += 1;
      const reason = String(r?.reason || 'unknown');
      if (!issues.includes(reason)) issues.push(reason);
    }
  }
  return { processed, skipped, issues };
}

/**
 * WhatsApp Business uygulamasından (telefondan) gönderilen mesajlar.
 * Coexistence hatlarında Meta bunları `smb_message_echoes` alanıyla yollar:
 * value.message_echoes[] = { from: işletme, to: müşteri, id, timestamp, type, text }.
 * CRM'e giden (outbound) temsilci mesajı olarak yazılır.
 */
export async function syncWhatsAppEchoesToCrm(value, { institutionId } = {}) {
  const echoes = Array.isArray(value?.message_echoes) ? value.message_echoes : [];
  if (!echoes.length) return { processed: 0, skipped: 0, issues: [] };

  await ensureCrmInboxSchema().catch(() => null);

  let processed = 0;
  let skipped = 0;
  const issues = [];
  for (const m of echoes) {
    const to = String(m?.to || '').trim();
    if (!to) continue;
    const { body: textBody, mediaUrl } = whatsappInboundBody(m);
    const r = await upsertCrmMessage({
      channel: 'whatsapp',
      contactIdentifier: to,
      contactName: null,
      body: textBody,
      mediaUrl,
      messageType: String(m?.type || 'text').toLowerCase(),
      messageId: m?.id ? String(m.id) : null,
      timestamp: m?.timestamp,
      direction: 'outbound',
      senderType: 'agent',
      institutionId,
      payload: { ...m, source: 'whatsapp_business_app_echo' },
      deliveryStatus: 'sent'
    });
    if (r?.ok) {
      processed += 1;
    } else {
      skipped += 1;
      const reason = String(r?.reason || 'unknown');
      if (!issues.includes(reason)) issues.push(reason);
    }
  }
  return { processed, skipped, issues };
}

export async function syncInstagramMessagingToCrm(
  events,
  { institutionId, channel = 'instagram', accountIgUserId = null, profileToken = null } = {}
) {
  const ch = normalizeCrmChannel(channel) === 'whatsapp' ? 'instagram' : normalizeCrmChannel(channel);
  const list = Array.isArray(events) ? events : [];
  let processed = 0;
  let skipped = 0;
  const issues = [];
  const baseInstitutionId = institutionId;
  // Webhook kurumun Instagram'ından geldiyse profil sorgusu kurumun kendi anahtarıyla yapılır
  if (!profileToken && baseInstitutionId) {
    try {
      const { isPlatformInstitutionId, resolveMetaConnection } = await import('./crm-meta-connection.js');
      if (!isPlatformInstitutionId(baseInstitutionId)) {
        const conn = await resolveMetaConnection(baseInstitutionId);
        profileToken = String(conn?.instagram?.token || '').trim() || null;
      }
    } catch (e) {
      console.warn('[crm-inbox] kurum ig anahtarı:', e?.message || e);
    }
  }
  for (const ev of list) {
    const norm = normalizeInstagramMessagingEvent(ev);
    if (norm.isEcho) continue;
    if (!norm.senderId || !norm.hasInboundContent) continue;

    /**
     * Ek Instagram hesabı: mesajı alan hesap (recipient.id ya da webhook
     * entry.id) crm_instagram_accounts'ta kayıtlıysa konuşmaya hesap notu
     * düşülür; profil sorgusu ve sonraki yanıtlar o hesabın anahtarıyla yapılır.
     * Ana hesapta davranış aynen korunur.
     */
    let accountMeta = {};
    // Kurumun kendi Instagram'ı: profil sorgusu kurumun sayfa anahtarıyla yapılır
    let accountToken = profileToken ? String(profileToken).trim() || undefined : undefined;
    institutionId = baseInstitutionId;
    const recipientIg = String(accountIgUserId || ev?.recipient?.id || '').trim();
    if (recipientIg) {
      try {
        const { extraInstagramIgUserIds, resolveInstagramAccountCached } = await import('./crm-instagram-accounts.js');
        const extraIds = await extraInstagramIgUserIds();
        if (extraIds.has(recipientIg)) {
          const account = await resolveInstagramAccountCached(recipientIg);
          if (account && account.isPrimary === false) {
            accountMeta = {
              ig_account_id: recipientIg,
              ...(account.username ? { ig_account_username: account.username } : {})
            };
            accountToken = account.token;
            if (account.institutionId && !institutionId) institutionId = account.institutionId;
          }
        }
      } catch (e) {
        console.warn('[crm-inbox] ig hesap (dm) çözümü:', e?.message || e);
      }
    }

    // FAZ 1: ad + kullanıcı adı + fotoğraf; isim yoksa @kullanıcıadı
    const { lookupSocialProfile, applyConversationProfile } = await import('./social-profile.js');
    const profile = await lookupSocialProfile(norm.senderId, {
      channel: ch,
      ...(accountToken ? { token: accountToken } : {})
    }).catch(() => null);
    const contactName =
      profile?.name || (profile?.username ? `@${profile.username}` : null) ||
      (accountToken ? null : await lookupSocialProfileName(norm.senderId).catch(() => null));
    const attach = instagramAttachmentSummary(ev?.message);
    let body = norm.text || attach.body || '[Medya / ek]';
    if (norm.isAd && ch === 'facebook' && body.startsWith('[Instagram reklamından')) {
      body = body.replace('[Instagram reklamından sohbet]', '[Facebook reklamından sohbet]');
    }
    const r = await upsertCrmMessage({
      channel: ch,
      contactIdentifier: norm.senderId,
      contactName,
      body,
      mediaUrl: attach.mediaUrl,
      messageType: norm.messageType,
      messageId: norm.messageId,
      timestamp: ev?.timestamp,
      direction: 'inbound',
      senderType: 'lead',
      institutionId,
      adSourceData: { ...(extractAdSourceData({ channel: ch, messagingEvent: ev }) || {}), ...accountMeta },
      payload: accountMeta.ig_account_id ? { ...ev, ...accountMeta } : ev
    });
    if (r?.conversation_id && profile) {
      await applyConversationProfile(r.conversation_id, profile).catch(() => null);
    }

    /**
     * Pipeline kaydı.
     *
     * WhatsApp'ta gelen mesaj için kayıt adayı açılıyordu ama Instagram ve
     * Facebook'ta açılmıyordu: konuşma gelen kutusuna düşüyor, pipeline'da hiç
     * görünmüyordu. Kurum dışı gelen her mesaj için aday açılır ve konuşma o
     * kayda bağlanır.
     *
     * Hata olursa mesaj yine de gelen kutusuna düşer; webhook asla düşmez.
     */
    if (r?.conversation_id && !r?.skipped) {
      try {
        const { ingestRegistrationChannelMessage } = await import('./registration-channel-ingest.js');
        const ing = await ingestRegistrationChannelMessage({
          channel: ch,
          direction: 'inbound',
          body,
          externalMessageId: norm.messageId || null,
          externalContactId: norm.senderId,
          contactName,
          timestamp: ev?.timestamp,
          institutionId
        });
        const leadId = ing?.lead_id || ing?.lead?.id || null;
        if (leadId) {
          await supabaseAdmin
            .from('crm_conversations')
            .update({ lead_id: leadId })
            .eq('id', r.conversation_id)
            .is('lead_id', null);
        }
      } catch (e) {
        console.warn('[crm-inbox] ig/fb lead olusturulamadi:', e instanceof Error ? e.message : e);
      }
    }
    if (r?.skipped) {
      skipped += 1;
      const reason = String(r.reason || 'skipped');
      if (!issues.includes(reason)) issues.push(reason);
    } else {
      processed += 1;
    }
  }
  return { processed, skipped, issues };
}

/** Instagram gönderi / canlı yayın yorumları (field=comments|live_comments) → CRM inbox */
export async function syncInstagramCommentsToCrm(changes, { institutionId, accountIgUserId } = {}) {
  const list = Array.isArray(changes) ? changes : [];
  let processed = 0;
  let skipped = 0;

  /**
   * Yorumu alan IG hesabı (webhook entry.id). Ek hesapsa (crm_instagram_accounts)
   * otomasyon o hesabın anahtarıyla çalışır ve konuşmaya hangi hesaba geldiği
   * not edilir. Hesap bilgisi yoksa / birincil hesapsa eski davranış aynen.
   */
  let account;
  const accountId = String(accountIgUserId || '').trim();
  if (accountId) {
    try {
      const { resolveInstagramAccount } = await import('./crm-instagram-accounts.js');
      account = await resolveInstagramAccount({ igUserId: accountId });
    } catch (e) {
      console.warn('[crm-inbox] ig hesap çözümü:', e?.message || e);
      account = { isPrimary: true, igUserId: accountId };
    }
  }
  const isExtraAccount = account === null || (account && account.isPrimary === false);
  if (isExtraAccount && account?.institutionId && !institutionId) {
    institutionId = account.institutionId;
  }
  const accountMeta = isExtraAccount
    ? { ig_account_id: accountId, ...(account?.username ? { ig_account_username: account.username } : {}) }
    : {};

  for (const change of list) {
    const norm = normalizeInstagramCommentChange(change);
    if (!norm?.hasInboundContent || !norm.fromId) continue;
    const r = await upsertCrmMessage({
      channel: 'instagram',
      contactIdentifier: norm.fromId,
      contactName: norm.fromUsername || null,
      body: norm.text,
      messageType: 'comment',
      messageId: norm.commentId ? `ig_comment:${norm.commentId}` : null,
      timestamp: change?.value?.timestamp || null,
      direction: 'inbound',
      senderType: 'lead',
      institutionId,
      adSourceData: {
        ...classifySocialInteractionSource({ channel: 'instagram', isComment: true }),
        source: norm.isLive ? 'instagram_live_comment' : 'instagram_comment',
        media_id: norm.mediaId,
        post_id: norm.mediaId,
        comment_id: norm.commentId,
        media_product_type: norm.mediaProductType,
        parent_id: norm.parentId,
        username: norm.fromUsername,
        ...accountMeta
      },
      payload: isExtraAccount ? { ...change, ...accountMeta } : change
    });
    if (r?.conversation_id && norm.fromUsername) {
      const { applyConversationProfile } = await import('./social-profile.js');
      await applyConversationProfile(r.conversation_id, null, { usernameHint: norm.fromUsername }).catch(() => null);
    }
    /**
     * Yorum otomasyonu: seçili gönderiye anahtar kelime yazana otomatik DM.
     * Hata verirse yorumun CRM'e düşmesini etkilemez.
     */
    try {
      const { runCommentAutomationForComment } = await import('./crm-comment-automation.js');
      await runCommentAutomationForComment(
        account === undefined ? { comment: norm, institutionId } : { comment: norm, institutionId, account }
      );
    } catch (e) {
      console.warn('[crm-inbox] yorum otomasyonu:', e?.message || e);
    }
    if (r?.skipped) skipped += 1;
    else processed += 1;
  }
  return { processed, skipped };
}


/** Facebook Page feed yorumları → CRM (PSID = Messenger ile aynı contact) */
export async function syncFacebookCommentsToCrm(changes, { institutionId } = {}) {
  const list = Array.isArray(changes) ? changes : [];
  let processed = 0;
  let skipped = 0;
  for (const change of list) {
    const norm = normalizeFacebookFeedCommentChange(change);
    if (!norm?.hasInboundContent || !norm.fromId) continue;
    const classif = classifySocialInteractionSource({ channel: 'facebook', isComment: true });
    const r = await upsertCrmMessage({
      channel: 'facebook',
      contactIdentifier: norm.fromId,
      contactName: norm.fromName || null,
      body: norm.text,
      messageType: 'comment',
      messageId: norm.commentId ? `fb_comment:${norm.commentId}` : null,
      timestamp: change?.value?.created_time || null,
      direction: 'inbound',
      senderType: 'lead',
      institutionId,
      adSourceData: {
        ...classif,
        source: 'facebook_comment',
        post_id: norm.postId,
        comment_id: norm.commentId,
        parent_id: norm.parentId
      },
      payload: change
    });
    // Yorum otomasyonu (PDF); hata verirse yorumun CRM'e düşmesini etkilemez
    try {
      const { fbYorumOtomasyonu } = await import('./fb-yorum-otomasyonu.js');
      await fbYorumOtomasyonu(change);
    } catch (e) {
      console.warn('[crm-inbox] fb yorum otomasyonu:', e?.message || e);
    }
    if (r?.skipped) skipped += 1;
    else processed += 1;
  }
  return { processed, skipped };
}

export async function sendCrmWhatsAppText({ phone, text, institutionId = null }) {
  // Kurumun kendi Meta hesabı varsa onunla gönderilir; yoksa platform ayarı
  let ownConnection = null;
  try {
    const { resolveMetaConnection } = await import('./crm-meta-connection.js');
    const conn = await resolveMetaConnection(institutionId);
    ownConnection = conn.source === 'institution' ? conn : null;
  } catch {
    ownConnection = null;
  }
  // Panel / commerce_settings üzerinden token + phone_number_id (0850 hattı) yükle
  await loadMetaWhatsAppSecretsFromDb();
  if (!ownConnection && !metaWhatsAppConfigured()) {
    const err = new Error(
      'whatsapp_not_configured — META_WHATSAPP_TOKEN + META_PHONE_NUMBER_ID (0850 hattı) veya panel commerce_settings.meta.whatsapp gerekli'
    );
    err.code = 'ENV';
    throw err;
  }
  // Numarası gizli kişi (BSUID, ör. TR.123…) olduğu gibi gönderilir; telefona çevrilmez.
  const e164 = isWhatsAppBsuid(phone)
    ? String(phone).trim()
    : normalizePhoneToE164(phone) || (toMetaWaContactId(phone) ? `+${toMetaWaContactId(phone)}` : null);
  if (!e164) {
    const err = new Error('invalid_phone');
    err.code = 'PHONE';
    throw err;
  }
  const result = await sendMetaTextMessage({ toE164: e164, text, institutionId });
  return {
    messageId: result?.messages?.[0]?.id || result?.messageId || result?.id || null,
    raw: result
  };
}

/** WhatsApp fotoğraf (PNG/JPG) veya belge. Açıklama caption olur. */
export async function sendCrmWhatsAppMedia({
  phone,
  buffer,
  mimeType,
  filename,
  caption = '',
  kind = 'document',
  institutionId = null
}) {
  await loadMetaWhatsAppSecretsFromDb();
  if (!metaWhatsAppConfigured()) {
    const err = new Error(
      'whatsapp_not_configured — META_WHATSAPP_TOKEN + META_PHONE_NUMBER_ID (0850 hattı) veya panel commerce_settings.meta.whatsapp gerekli'
    );
    err.code = 'ENV';
    throw err;
  }
  // Numarası gizli kişi (BSUID, ör. TR.123…) olduğu gibi gönderilir; telefona çevrilmez.
  const e164 = isWhatsAppBsuid(phone)
    ? String(phone).trim()
    : normalizePhoneToE164(phone) || (toMetaWaContactId(phone) ? `+${toMetaWaContactId(phone)}` : null);
  if (!e164) {
    const err = new Error('invalid_phone');
    err.code = 'PHONE';
    throw err;
  }
  const result = await sendMetaMediaMessage({
    toE164: e164,
    buffer,
    mimeType,
    filename,
    caption,
    kind,
    institutionId
  });
  return { messageId: result?.messageId || null, raw: result };
}

/**
 * WhatsApp seçmeli mesaj (interactive button / list).
 * Numaralı liste yerine gerçek seçim bileşeni gönderir.
 */
export async function sendCrmWhatsAppInteractive({ phone, interactive, institutionId = null }) {
  await loadMetaWhatsAppSecretsFromDb();
  // Numarası gizli kişi (BSUID, ör. TR.123…) olduğu gibi gönderilir; telefona çevrilmez.
  const e164 = isWhatsAppBsuid(phone)
    ? String(phone).trim()
    : normalizePhoneToE164(phone) || (toMetaWaContactId(phone) ? `+${toMetaWaContactId(phone)}` : null);
  if (!e164) {
    const err = new Error('invalid_phone');
    err.code = 'PHONE';
    throw err;
  }
  const { sendMetaInteractiveMessage } = await import('./meta-whatsapp.js');
  const result = await sendMetaInteractiveMessage({ toE164: e164, interactive, institutionId });
  return { messageId: result?.messageId || null, raw: result?.raw || null };
}

/** Instagram / Facebook DM quick reply (≤13 seçenek). */
/**
 * Yoruma özel mesaj (Meta "private reply").
 *
 * Resmî uç: recipient.comment_id. Bir yoruma yalnızca BİR kez ve yorumdan
 * sonraki 7 gün içinde gönderilebilir; tekrar denenirse Meta hata döner.
 * Bu yüzden çağıran taraf comment_id bazında tekilleştirir.
 */
/**
 * @param {object} p
 * @param {{title: string, payload: string}} [p.quickReply] Tek butonlu hizli yanit.
 *   Takip kapisinda "Takip Ettim" / "Tekrar Kontrol Et" icin kullanilir.
 *   Butona basmak Instagram'da bir MESAJ sayilir; Meta'nin takip alanini
 *   okuyabilmesi icin gereken kullanici onayi boylece olusur.
 */
/**
 * Ek Instagram hesabı için gönderim kimlik bilgisi.
 * override verilmezse (veya boşsa) eski platform/env çözümü aynen kullanılır.
 * @param {{ token?: string, pageId?: string, igUserId?: string }|undefined} override
 */
export async function resolveInstagramSendCreds(override, igScopedId) {
  await loadMetaWhatsAppSecretsFromDb();
  const { resolveSocialToken, resolvePageId, igBusinessIdEnv } = await import('./meta-social-inbound.js');
  /**
   * Override verilmediyse kişinin konuşmasından hesabı bul: ek Instagram
   * hesabına gelen bir DM'e yanıt o hesabın anahtarıyla gitmeli (IGSID hesaba
   * özgüdür; ana hesabın anahtarıyla gönderim reddedilir).
   */
  if (!String(override?.token || '').trim() && igScopedId) {
    try {
      const { sendOverrideForContact } = await import('./crm-instagram-accounts.js');
      override = (await sendOverrideForContact(igScopedId)) || override;
    } catch (e) {
      console.warn('[crm-inbox] ig hesap (kişi) çözümü:', e?.message || e);
    }
  }
  // { institutionId } verildiyse kurumun kendi bağlantısı çözülür
  if (!String(override?.token || '').trim() && override?.institutionId && !override?.institutionScoped) {
    try {
      const { institutionInstagramOverride } = await import('./crm-instagram-accounts.js');
      override = (await institutionInstagramOverride(override.institutionId)) || override;
    } catch (e) {
      console.warn('[crm-inbox] kurum ig çözümü:', e?.message || e);
    }
  }
  const overrideToken = String(override?.token || '').trim();
  if (overrideToken || override?.institutionScoped) {
    return {
      token: overrideToken,
      source: override?.institutionScoped ? 'crm_meta_connections' : 'crm_instagram_accounts',
      pageId: String(override?.pageId || '').trim(),
      igUserId: String(override?.igUserId || '').trim()
    };
  }
  const { token, source } = resolveSocialToken();
  return { token, source, pageId: resolvePageId(), igUserId: igBusinessIdEnv() };
}

/**
 * @param {{ token?: string, pageId?: string, igUserId?: string }} [p.override]
 *   Ek Instagram hesabı: verilirse bu hesabın sayfa anahtarı / sayfa kimliği kullanılır.
 */
export async function sendInstagramPrivateReply({ commentId, text, quickReply, override }) {
  const { token, pageId } = await resolveInstagramSendCreds(override);
  if (!token || !pageId) {
    const err = new Error('instagram_not_configured');
    err.code = 'ENV';
    throw err;
  }
  const graphVer = String(process.env.META_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0';
  const url = `https://graph.facebook.com/${graphVer}/${encodeURIComponent(pageId)}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: { comment_id: String(commentId) },
      message: {
        text: String(text || '').slice(0, 1000),
        ...(quickReply?.title && quickReply?.payload
          ? {
              quick_replies: [
                {
                  content_type: 'text',
                  // Instagram hizli yanit basligi 20 karakterle sinirli
                  title: String(quickReply.title).slice(0, 20),
                  payload: String(quickReply.payload).slice(0, 1000)
                }
              ]
            }
          : {})
      }
    })
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json?.error?.message || `instagram_private_reply_http_${res.status}`);
    err.code = 'META';
    err.meta = json;
    throw err;
  }
  return { messageId: json?.message_id || null, raw: json };
}

/** Yorumun altına herkese açık yanıt (POST /{comment-id}/replies). */
export async function replyToInstagramComment({ commentId, text, override }) {
  const { token } = await resolveInstagramSendCreds(override);
  if (!token) {
    const err = new Error('instagram_not_configured');
    err.code = 'ENV';
    throw err;
  }
  const graphVer = String(process.env.META_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0';
  const url = `https://graph.facebook.com/${graphVer}/${encodeURIComponent(commentId)}/replies`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: String(text || '').slice(0, 2200) })
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json?.error?.message || `instagram_comment_reply_http_${res.status}`);
    err.code = 'META';
    err.meta = json;
    throw err;
  }
  return { commentId: json?.id || null, raw: json };
}

/** Instagram hesabının son gönderileri — otomasyon kurarken seçim listesi. */
export async function listInstagramMedia({ limit = 25, override } = {}) {
  const { token, igUserId } = await resolveInstagramSendCreds(override);
  if (!token || !igUserId) {
    const err = new Error('instagram_business_account_missing');
    err.code = 'ENV';
    throw err;
  }
  const graphVer = String(process.env.META_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0';
  const fields = 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp';
  const url =
    `https://graph.facebook.com/${graphVer}/${encodeURIComponent(igUserId)}/media` +
    `?fields=${encodeURIComponent(fields)}&limit=${Math.min(50, Math.max(1, Number(limit) || 25))}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json?.error?.message || `instagram_media_http_${res.status}`);
    err.code = 'META';
    err.meta = json;
    throw err;
  }
  return Array.isArray(json?.data) ? json.data : [];
}

/**
 * Instagram hizli yanitlarini Meta'nin bekledigi bicime getirir.
 *
 * Meta her ogede content_type ISTER; eksikse mesaj HIC gitmez ve
 * "(#100) The parameter message[quick_replies][0][content_type] is required"
 * doner. Bu hata uretimde takip kapisinin "takip etmiyorsunuz" uyarisini
 * sessizce dusurdu: kullanici butona basti, karsiliginda hicbir sey almadi.
 * Cagiranlarin hatirlamasina birakmak yerine burada tamamlaniyor.
 *
 * Meta sinirlari: en fazla 13 hizli yanit, baslik 20 karakter.
 */
export function normalizeQuickReplies(quickReplies) {
  return (Array.isArray(quickReplies) ? quickReplies : [])
    .filter((q) => q && q.title)
    .slice(0, 13)
    .map((q) => ({
      content_type: q.content_type || 'text',
      title: String(q.title).slice(0, 20),
      payload: String(q.payload ?? q.title).slice(0, 1000)
    }));
}

export async function sendCrmInstagramQuickReplies({ igScopedId, text, quickReplies, override }) {
  const { token, pageId } = await resolveInstagramSendCreds(override, igScopedId);
  if (!token || !pageId) {
    const err = new Error('instagram_not_configured');
    err.code = 'ENV';
    throw err;
  }
  const graphVer = String(process.env.META_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0';
  const url = `https://graph.facebook.com/${graphVer}/${encodeURIComponent(pageId)}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: { id: String(igScopedId) },
      messaging_type: 'RESPONSE',
      message: {
        text: String(text || '').slice(0, 1000),
        /**
         * Meta her hizli yanitta content_type ISTER; eksikse
         * "(#100) The parameter message[quick_replies][0][content_type]
         * is required" hatasi doner ve mesaj HIC gitmez. Cagiranlarin
         * hatirlamasina birakmak yerine burada tamamliyoruz.
         * Baslik siniri 20 karakter.
         */
        quick_replies: normalizeQuickReplies(quickReplies)
      }
    })
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json?.error?.message || `instagram_send_http_${res.status}`);
    err.code = 'META';
    err.meta = json;
    throw err;
  }
  return { messageId: json?.message_id || null, raw: json };
}

export async function sendCrmWhatsAppTemplate({
  phone,
  templateName,
  languageCode = 'tr',
  bodyParameterTexts = [],
  bodyParameterNames = null,
  headerType = 'NONE',
  headerText = '',
  headerMediaUrl = '',
  documentFilename = '',
  buttonParameters = []
}) {
  await loadMetaWhatsAppSecretsFromDb();
  if (!metaWhatsAppConfigured()) {
    const err = new Error(
      'whatsapp_not_configured — META_WHATSAPP_TOKEN + META_PHONE_NUMBER_ID (0850 hattı) veya panel commerce_settings.meta.whatsapp gerekli'
    );
    err.code = 'ENV';
    throw err;
  }
  // Numarası gizli kişi (BSUID, ör. TR.123…) olduğu gibi gönderilir; telefona çevrilmez.
  const e164 = isWhatsAppBsuid(phone)
    ? String(phone).trim()
    : normalizePhoneToE164(phone) || (toMetaWaContactId(phone) ? `+${toMetaWaContactId(phone)}` : null);
  if (!e164) {
    const err = new Error('invalid_phone');
    err.code = 'PHONE';
    throw err;
  }
  const result = await sendMetaTemplateMessage({
    toE164: e164,
    templateName,
    languageCode: languageCode || 'tr',
    bodyParameterTexts: Array.isArray(bodyParameterTexts) ? bodyParameterTexts : [],
    bodyParameterNames: Array.isArray(bodyParameterNames) ? bodyParameterNames : null,
    headerType,
    headerText,
    headerMediaUrl,
    documentFilename,
    buttonParameters: Array.isArray(buttonParameters) ? buttonParameters : []
  });
  return {
    messageId: result?.messageId || result?.messages?.[0]?.id || result?.id || null,
    languageUsed: result?.languageUsed || languageCode || 'tr',
    raw: result
  };
}

/**
 * Meta'nın 24 saat kuralına takılan hata mı?
 *
 * Instagram/Messenger'da kullanıcının son mesajından 24 saat sonra normal
 * (RESPONSE) mesaj gönderilemez. Meta bunu farklı kodlarla bildiriyor:
 * #10 (izin/pencere), #551 (kullanıcı ulaşılamaz), 2018278 ve
 * "outside of allowed window" metni.
 */
export function instagramWindowClosedError(json, status) {
  const e = json?.error || {};
  const code = Number(e.code);
  const sub = Number(e.error_subcode);
  const msg = String(e.message || '');
  if (code === 10 || code === 551 || sub === 2018278) return true;
  return status === 400 && /outside.*(allowed|24).*window|24 ?hour|messaging window/i.test(msg);
}

const PRIVATE_REPLY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Kişinin son 7 gündeki yorumları (en yeni önce). Yorum DM penceresi açmaz;
 * bu yorumlara yalnız özel yanıt gönderilebilir.
 * @returns {Promise<Array<{ commentId: string, createdAt: string }>>}
 */
export async function recentCommentsForContact(igScopedId, { now = Date.now(), limit = 5 } = {}) {
  const contact = String(igScopedId || '').trim();
  if (!contact) return [];
  const { data: convs } = await supabaseAdmin
    .from('crm_conversations')
    .select('id')
    .eq('contact_identifier', contact)
    .in('channel', ['instagram', 'facebook'])
    .limit(5);
  const ids = (convs || []).map((c) => c.id).filter(Boolean);
  if (!ids.length) return [];
  const { data: rows } = await supabaseAdmin
    .from('crm_messages')
    .select('payload, created_at')
    .in('conversation_id', ids)
    .eq('message_type', 'comment')
    .eq('sender_type', 'lead')
    .gte('created_at', new Date(now - PRIVATE_REPLY_MAX_AGE_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(limit);
  return commentIdsFromMessageRows(rows);
}

/** crm_messages yorum satırlarından benzersiz comment_id listesi (sıra korunur). */
export function commentIdsFromMessageRows(rows) {
  const out = [];
  const seen = new Set();
  for (const r of rows || []) {
    const p = r?.payload && typeof r.payload === 'object' ? r.payload : {};
    const id = String(p?.value?.id || p?.value?.comment_id || p?.comment_id || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ commentId: id, createdAt: r?.created_at || null });
  }
  return out;
}

/**
 * Normal DM reddedildiğinde: kişinin son yorumlarına sırayla özel yanıt dener.
 * Meta aynı yoruma ikinci özel yanıtı kendisi reddeder; bu yüzden ayrıca kilit
 * gerekmez, reddedilen yorum atlanıp bir öncekine geçilir.
 */
async function sendViaRecentCommentPrivateReply({ igScopedId, text, override }) {
  let comments = [];
  try {
    comments = await recentCommentsForContact(igScopedId);
  } catch (e) {
    return { ok: false, reason: 'comment_lookup_failed', error: e instanceof Error ? e.message : String(e) };
  }
  if (!comments.length) return { ok: false, reason: 'no_recent_comment' };
  let lastError = null;
  for (const c of comments) {
    try {
      const r = await sendInstagramPrivateReply({ commentId: c.commentId, text, override });
      return { ok: true, messageId: r.messageId, raw: r.raw, commentId: c.commentId };
    } catch (e) {
      lastError = e?.meta?.error?.message || (e instanceof Error ? e.message : String(e));
    }
  }
  return { ok: false, reason: 'private_reply_rejected', error: lastError, tried: comments.length };
}

/** Temsilcinin göreceği, gerçek nedene göre kısa hata metni. */
export function instagramSendBlockedMessage(json, viaComment) {
  const sub = Number(json?.error?.error_subcode);
  if (sub === 2018300) {
    return 'Instagram: bu konuşmayı şu an başka bir uygulama yönetiyor (ör. Kommo / Instagram gelen kutusu).';
  }
  if (viaComment?.reason === 'private_reply_rejected') {
    return 'Instagram: bu kişi yalnızca yorum yaptı ve yoruma tek özel yanıt hakkı kullanıldı. Kişi DM ile cevap verince yazabilirsiniz.';
  }
  return 'Instagram 24 saatlik yanıt penceresi kapalı.';
}

/**
 * Instagram / Facebook DM.
 *
 * ÖNEMLİ — WhatsApp şablonları Instagram'da YOKTUR. Meta'da onaylanan şablonlar
 * yalnız WhatsApp Business Platform içindir. Instagram'a "şablon göndermek",
 * şablonun metnini normal DM olarak yollamak demektir; bu fonksiyon onu yapar.
 *
 * 24 saatlik pencere kapandıysa RESPONSE reddedilir. Bu durumda Meta'nın resmî
 * HUMAN_AGENT etiketiyle bir kez daha denenir (temsilcinin elle yanıtı için 7
 * güne kadar izin verir). O da olmazsa neyin olduğunu anlatan bir hata döner —
 * eskiden ham Meta metni geliyordu ve temsilci ne yapacağını bilmiyordu.
 */
export async function sendCrmInstagramDm({ igScopedId, text, allowHumanAgentTag = true, override }) {
  const { token, source: tokenSource, pageId } = await resolveInstagramSendCreds(override, igScopedId);
  if (!token || !pageId) {
    const err = new Error(
      'instagram_not_configured — META_BOUND_PAGE_TOKEN (veya META_PAGE_ACCESS_TOKEN) + META_PAGE_ID gerekli'
    );
    err.code = 'ENV';
    err.meta = { tokenPresent: Boolean(token), tokenSource, pageIdPresent: Boolean(pageId) };
    throw err;
  }
  const graphVer = String(process.env.META_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0';
  const url = `https://graph.facebook.com/${graphVer}/${encodeURIComponent(pageId)}/messages`;
  const body = String(text || '').slice(0, 1000);

  const post = (payload) =>
    fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

  let res = await post({
    recipient: { id: String(igScopedId) },
    messaging_type: 'RESPONSE',
    message: { text: body }
  });
  let json = await res.json().catch(() => ({}));

  if (!res.ok && allowHumanAgentTag && instagramWindowClosedError(json, res.status)) {
    const firstError = json?.error?.message || '';
    res = await post({
      recipient: { id: String(igScopedId) },
      messaging_type: 'MESSAGE_TAG',
      tag: 'HUMAN_AGENT',
      message: { text: body }
    });
    json = await res.json().catch(() => ({}));
    if (!res.ok) {
      /**
       * Kişi DM atmadı, yalnızca gönderi / Reels / reklam altına YORUM yaptıysa
       * Meta normal DM'i (#10) reddeder: yorum DM penceresi açmaz. Bu kişiye
       * yalnızca yoruma "özel yanıt" (recipient.comment_id) gidebilir — yorum
       * başına tek mesaj, yorumdan sonra 7 gün içinde. Kişi o mesaja cevap
       * verince normal 24 saatlik pencere açılır.
       */
      const viaComment = await sendViaRecentCommentPrivateReply({
        igScopedId,
        text: body,
        override: { token, pageId }
      });
      if (viaComment.ok) {
        return {
          messageId: viaComment.messageId,
          raw: viaComment.raw,
          tokenSource,
          mode: 'private_reply',
          commentId: viaComment.commentId
        };
      }
      console.warn('[instagram] DM reddedildi (HUMAN_AGENT dahil), yorum özel yanıtı da yok:', {
        first: firstError || null,
        tagged: json?.error?.message || null,
        code: json?.error?.code ?? null,
        subcode: json?.error?.error_subcode ?? null,
        comment_fallback: viaComment.reason
      });
      const err = new Error(instagramSendBlockedMessage(json, viaComment));
      err.code = 'IG_WINDOW';
      err.raw = json;
      throw err;
    }
  }

  if (!res.ok) {
    const err = new Error(json?.error?.message || `instagram_send_http_${res.status}`);
    err.code = 'META';
    err.raw = json;
    throw err;
  }
  return { messageId: json?.message_id || json?.id || null, raw: json, tokenSource };
}

/**
 * Instagram / Messenger fotoğraf veya dosya.
 * Açıklama ayrı metin olarak gider; görselin kendisinde caption alanı yok.
 */
export async function sendCrmSocialMedia({
  igScopedId,
  buffer,
  mimeType,
  filename,
  kind = 'document',
  caption = '',
  allowHumanAgentTag = true
}) {
  await loadMetaWhatsAppSecretsFromDb();
  const { token, source: tokenSource, pageId } = await resolveInstagramSendCreds(undefined, igScopedId);
  if (!token || !pageId) {
    const err = new Error(
      'instagram_not_configured — META_BOUND_PAGE_TOKEN (veya META_PAGE_ACCESS_TOKEN) + META_PAGE_ID gerekli'
    );
    err.code = 'ENV';
    throw err;
  }
  const graphVer = String(process.env.META_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0';
  const url = `https://graph.facebook.com/${graphVer}/${encodeURIComponent(pageId)}/messages`;
  const attachmentType = kind === 'image' ? 'image' : 'file';
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  const name = String(filename || 'dosya').slice(0, 120);
  const mime = String(mimeType || 'application/octet-stream');

  const buildForm = (tagged) => {
    const form = new FormData();
    form.append('recipient', JSON.stringify({ id: String(igScopedId) }));
    if (tagged) {
      form.append('messaging_type', 'MESSAGE_TAG');
      form.append('tag', 'HUMAN_AGENT');
    } else {
      form.append('messaging_type', 'RESPONSE');
    }
    form.append(
      'message',
      JSON.stringify({
        attachment: { type: attachmentType, payload: { is_reusable: true } }
      })
    );
    form.append('filedata', new Blob([buf], { type: mime }), name);
    return form;
  };

  const post = (tagged) =>
    fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: buildForm(tagged)
    });

  let res = await post(false);
  let json = await res.json().catch(() => ({}));
  if (!res.ok && allowHumanAgentTag && instagramWindowClosedError(json, res.status)) {
    res = await post(true);
    json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error('Instagram 24 saatlik yanıt penceresi kapalı.');
      err.code = 'IG_WINDOW';
      err.raw = json;
      throw err;
    }
  }
  if (!res.ok) {
    const err = new Error(json?.error?.message || `instagram_media_http_${res.status}`);
    err.code = 'META';
    err.raw = json;
    throw err;
  }

  const cap = String(caption || '').trim();
  if (cap) {
    try {
      await sendCrmInstagramDm({ igScopedId, text: cap, allowHumanAgentTag });
    } catch (e) {
      console.warn('[crm-inbox] ek açıklaması gitmedi:', e instanceof Error ? e.message : e);
    }
  }
  return { messageId: json?.message_id || json?.id || null, raw: json, tokenSource };
}

export async function getCrmAgentAssignment(userId, institutionId) {
  if (!userId) return null;
  try {
    let q = supabaseAdmin
      .from('crm_user_assignments')
      .select('*')
      .eq('user_id', String(userId))
      .eq('is_active', true)
      .limit(1);
    if (institutionId) q = q.eq('institution_id', institutionId);
    const { data, error } = await q.maybeSingle();
    if (error && /crm_user_assignments|does not exist/i.test(error.message || '')) return null;
    if (error) throw error;
    return data || null;
  } catch {
    return null;
  }
}
