import { runAsManualSend } from '../api/_lib/messaging-send-context.js';
/**
 * CRM Unified Inbox API — /api/crm-inbox?op=...
 */
import { requireAuthenticatedActor, signAuthToken } from '../api/_lib/auth.js';
import { loadMetaWhatsAppSecretsFromDb } from '../api/_lib/meta-whatsapp.js';
import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { parseOriginFilter } from '../api/_lib/crm-origin.js';
import { canSeeExclusive, scopeExclusive } from '../api/_lib/crm-exclusive.js';
import { actorRoleSet, actorIsAdminLike } from '../api/_lib/actor-roles.js';
import {
  getCrmInboundInstitutionId,
  sendCrmInstagramDm,
  sendCrmSocialMedia,
  sendCrmWhatsAppMedia,
  sendCrmWhatsAppTemplate,
  sendCrmWhatsAppText,
  upsertCrmMessage,
  isFacebookFallbackContact,
  stripFacebookFallbackContact
} from '../api/_lib/crm-inbox.js';
import {
  fillCrmTemplateBody,
  invalidateCrmTemplateCache,
  listApprovedCrmWhatsAppTemplates,
  mapDbTemplateToCrm
} from '../api/_lib/meta-templates-sync.js';
import {
  buildMetaTemplateCreatePayload,
  createOrReuseMetaMessageTemplate
} from '../api/_lib/meta-template-create.js';
import { diagnoseCrmInbox, ensureCrmInboxSchema, probeFacebookChannelSupport, FACEBOOK_CHANNEL_REPAIR_SQL } from '../api/_lib/crm-inbox-schema.js';
import { prepareCrmOutboundMedia } from '../api/_lib/crm-outbound-media.js';
import { uploadCrmOutboundFile } from '../api/_lib/meta-document-storage.js';
import { listRecentMetaWebhookLogs } from '../api/_lib/meta-webhook-logs.js';
import {
  markConversationMessagesDeleted,
  markSingleMessageDeleted
} from '../api/_lib/crm-message-purge.js';
import { analyzeInstagramDmDelivery } from '../api/_lib/meta-webhook-ingress-diag.js';
import { PAGE_WEBHOOK_FIELDS, INSTAGRAM_APP_WEBHOOK_FIELDS } from '../api/_lib/meta-social-inbound.js';
import { PLATFORM_PRIMARY_INSTITUTION_ID as PLATFORM_FALLBACK_INSTITUTION_ID } from '../api/_lib/quota-enforce.js';
import { ensureMetaInboundDelivery, publicInboundStatus } from '../api/_lib/meta-inbound-ensure.js';
import {
  bindMetaSocialFromPageToken,
  bindMetaSocialFromUserToken,
  describeSocialTokenEnv,
  ensureMetaSocialInbound,
  publicSocialStatus,
  saveMetaPageSecretsToDb
} from '../api/_lib/meta-social-inbound.js';
import {
  DEFAULT_META_CONFIGURATION_ID,
  describeFacebookLoginWidget
} from '../api/_lib/meta-facebook-login.js';

function userHasRole(user, role) {
  const want = String(role || '').toLowerCase();
  if (!want) return false;
  if (String(user?.role || '').toLowerCase() === want) return true;
  const roles = user?.roles;
  if (Array.isArray(roles)) return roles.some((r) => String(r || '').toLowerCase() === want);
  return false;
}

function parseBody(req) {
  const b = req.body;
  if (b && typeof b === 'object') return b;
  if (typeof b === 'string') {
    try {
      return JSON.parse(b || '{}');
    } catch {
      return {};
    }
  }
  return {};
}

function isCrmAgent(roleSet) {
  return roleSet.has('crm_agent');
}

function canUseCrm(roleSet) {
  return actorIsAdminLike(null, roleSet) || isCrmAgent(roleSet) || roleSet.has('coach');
}

async function resolveInstitutionId(actor, roleSet, queryInst) {
  const q = String(queryInst || '').trim();
  // super_admin: istediği kurumu seçer; seçmezse kurum filtresi yok (tüm CRM konuşmaları)
  if (roleSet.has('super_admin')) return q || null;
  // Diğer herkes (kurum yöneticisi dahil) yalnız kendi kurumu. Kurumsuz kullanıcı
  // artık ana hesap sayılmaz; ana hesap personeli platform kurumunda kayıtlıdır.
  const { actorOwnInstitutionId } = await import('../api/_lib/crm-scope.js');
  return actorOwnInstitutionId(actor);
}

/** Ana hesabın genel Meta/WhatsApp ayarlarına dokunabilir mi? */
function isPlatformActor(roleSet, institutionId) {
  if (roleSet.has('super_admin')) return true;
  return String(institutionId || '') === PLATFORM_INSTITUTION_FOR_CRM;
}

const PLATFORM_INSTITUTION_FOR_CRM = '73323d75-eea1-4552-8bba-d50555423589';

async function fetchConversation(conversationId) {
  const { data } = await supabaseAdmin
    .from('crm_conversations')
    .select('id, institution_id')
    .eq('id', conversationId)
    .maybeSingle();
  return data || null;
}

/**
 * Hazır yanıtlar: ana hesap kendi + eski kurumsuz kayıtları görür; diğer
 * kurumlar yalnız kendi kayıtlarını görür ve düzenler. super_admin (kurum
 * seçmemişse) hepsini görür.
 */
export function scopeCanned(q, institutionId) {
  const id = String(institutionId || '').trim();
  if (!id) return q;
  if (id === PLATFORM_INSTITUTION_FOR_CRM) return q.or(`institution_id.eq.${id},institution_id.is.null`);
  return q.eq('institution_id', id);
}

/**
 * Gelen kutusu paylaşılan bir kutudur: temsilci de koç da kurumdaki bütün
 * sohbetleri görür. Önce yalnız "bana atanmış + atanmamış" gösteriliyordu;
 * sohbetler o an vardiyada olan temsilciye dağıtıldığı için liste kişinin
 * vardiya saatinde kesiliyor, gece ve sabah gelen mesajlar hiç görünmüyordu.
 * Kartta kime kayıtlı olduğu yazdığı ve "Benimkiler / Atanmamış" süzgeçleri
 * durduğu için daraltmak isteyen yine daraltabilir.
 *
 * Tek istisna: reklam kuralıyla bir öğretmene verilen aday (is_exclusive).
 * Onu yalnız o öğretmen ve yöneticiler görür; aynı veliyi iki kişi aramasın.
 */
function applyAgentScope(query, actor, roleSet) {
  return scopeExclusive(query, { userId: actor.sub, isAdmin: actorIsAdminLike(actor, roleSet) });
}

async function assertConversationAccess(conversation, actor, roleSet, institutionId) {
  if (!conversation) return false;
  if (roleSet.has('super_admin')) return true;
  // Tek sınır kurumdur: başka kurumun sohbeti id ile açılamaz (yönetici dahil)
  if (!institutionId) return false;
  if (String(conversation.institution_id || '') !== String(institutionId)) return false;
  if (actorIsAdminLike(actor, roleSet)) return true;
  let row = conversation;
  if (row.is_exclusive === undefined || row.assigned_user_id === undefined) {
    const { data } = await supabaseAdmin
      .from('crm_conversations')
      .select('is_exclusive, assigned_user_id')
      .eq('id', conversation.id)
      .maybeSingle();
    if (!data) return false;
    row = data;
  }
  return canSeeExclusive(row, { userId: actor.sub });
}

async function handlerInner(req, res) {
  let actor;
  try {
    actor = requireAuthenticatedActor(req);
  } catch {
    return res.status(401).json({ error: 'unauthorized' });
  }

  const roleSet = await actorRoleSet(actor);
  if (!canUseCrm(roleSet)) {
    return res.status(403).json({ error: 'forbidden', hint: 'CRM erişimi yok' });
  }

  const isAdmin = actorIsAdminLike(actor, roleSet);
  const agentOnly = isCrmAgent(roleSet) && !isAdmin;
  const body = req.method === 'GET' ? {} : parseBody(req);
  const op = String(req.query?.op || body.op || 'list_conversations').trim();
  const institutionId = await resolveInstitutionId(
    actor,
    roleSet,
    req.query?.institution_id || body.institution_id
  );
  if (!institutionId && !roleSet.has('super_admin')) {
    return res.status(403).json({ error: 'institution_required', hint: 'Hesabınız bir kuruma bağlı değil.' });
  }
  const platformActor = isPlatformActor(roleSet, institutionId);
  const platformOnly = () =>
    res.status(403).json({ error: 'platform_only', hint: 'Bu ayar yalnız ana hesaba aittir; kurum kendi hesabını Widgetler ekranından bağlar.' });
  {
    const { assertCrmModule } = await import('../api/_lib/crm-module.js');
    if (!(await assertCrmModule(res, { institutionId, isSuperAdmin: roleSet.has('super_admin') }))) return;
  }

  try {
    if (op === 'list_conversations') {
      const status = String(req.query?.status || body.status || '').trim();
      const channel = String(req.query?.channel || body.channel || '').trim();
      const q = String(req.query?.q || body.q || '').trim();
      const limit = Math.min(100, Math.max(1, Number(req.query?.limit || body.limit || 50) || 50));

      let query = supabaseAdmin
        .from('crm_conversations')
        .select(
          'id, institution_id, contact_identifier, channel, contact_name, assigned_user_id, status, lead_id, ad_source_data, last_message_at, last_message_preview, unread_count, metadata, created_at, updated_at, is_internal, internal_reason, contact_username, contact_avatar_url, origin, is_exclusive, human_dm_at'
        )
        .order('last_message_at', { ascending: false, nullsFirst: false })
        .limit(limit);

      if (institutionId) query = query.eq('institution_id', institutionId);
      // Sekme: adaylar (varsayılan) | kurum içi | hepsi
      const internal = String(req.query?.internal || body.internal || 'exclude').trim();
      // FAZ 2: Benimkiler / Atanmamış
      const assignedFilter = String(req.query?.assigned || body.assigned || '').trim();
      if (assignedFilter === 'mine') query = query.eq('assigned_user_id', actor.sub);
      else if (assignedFilter === 'unassigned') query = query.is('assigned_user_id', null);
      if (internal === 'only') query = query.eq('is_internal', true);
      else if (internal !== 'all') query = query.eq('is_internal', false);
      if (status) query = query.eq('status', status);
      // Kaynak: comment (PDF / yorum otomasyonu) | ad (reklam) | organic (normal mesaj)
      const origin = parseOriginFilter(req.query?.origin || body.origin);
      if (origin) query = query.eq('origin', origin);
      if (channel === 'whatsapp' || channel === 'instagram') {
        query = query.eq('channel', channel);
        if (channel === 'instagram') {
          // fb: fallback satırlarını Instagram filtresinden çıkar (Facebook olarak gösterilir)
          query = query.not('contact_identifier', 'like', 'fb:%');
        }
      } else if (channel === 'facebook') {
        // Native facebook + CHECK yokken yazılan fb: önekli fallback
        query = query.or('channel.eq.facebook,and(channel.eq.instagram,contact_identifier.like.fb:%)');
      }
      if (q) {
        query = query.or(
          `contact_name.ilike.%${q}%,contact_identifier.ilike.%${q}%,last_message_preview.ilike.%${q}%`
        );
      }
      query = applyAgentScope(query, actor, roleSet);

      const { data, error } = await query;
      if (error) {
        if (/crm_conversations|does not exist|schema cache/i.test(error.message || '')) {
          return res.status(503).json({
            error: 'table_missing',
            message: 'CRM tabloları yok — sql/2026-09-12-crm-inbox-rbac.sql çalıştırın',
            sql_file: 'student-coaching-system/sql/2026-09-12-crm-inbox-rbac.sql'
          });
        }
        throw error;
      }
      const rows = (data || []).map((row) => {
        if (
          isFacebookFallbackContact(row?.contact_identifier) ||
          row?.ad_source_data?.source_platform === 'facebook' ||
          row?.ad_source_data?.original_channel === 'facebook'
        ) {
          return {
            ...row,
            channel: 'facebook',
            contact_identifier: stripFacebookFallbackContact(row.contact_identifier),
            metadata: {
              ...(row.metadata && typeof row.metadata === 'object' ? row.metadata : {}),
              facebook_channel_fallback: true,
              stored_contact_identifier: row.contact_identifier
            }
          };
        }
        return row;
      });
      return res.status(200).json({ data: rows, institution_id: institutionId });
    }

    if (op === 'inbound_status') {
      const { isPlatformInstitutionId, describeMetaConnection } = await import(
        '../api/_lib/crm-meta-connection.js'
      );
      // Platform dışı kurum: yalnız KENDİ bağlantısını görür, platformun hattı sızmaz
      if (!isPlatformInstitutionId(institutionId)) {
        const conn = await describeMetaConnection(institutionId);
        return res.status(200).json({
          data: {
            ok: Boolean(conn.whatsapp.connected),
            bound_to_production: Boolean(conn.whatsapp.connected),
            institution_scoped: true,
            company_line: conn.whatsapp.display_phone || '',
            company_digits: String(conn.whatsapp.display_phone || '').replace(/\D/g, ''),
            display_phone: conn.whatsapp.display_phone,
            verified_name: null,
            hint: conn.whatsapp.connected
              ? null
              : 'Kurumun WhatsApp hattı bağlı değil — CRM → Widgetler ekranından bağlayın.',
            social: {
              ok: Boolean(conn.instagram.connected),
              token_present: Boolean(conn.instagram.token_masked),
              page_name: conn.instagram.username || null,
              hint: conn.instagram.connected
                ? null
                : 'Kurumun Instagram hesabı bağlı değil — CRM → Widgetler ekranından bağlayın.'
            },
            website_form: { ok: true, endpoint: '/api/site-leads' },
            real_inbound: null,
            real_inbound_seen: false,
            last_webhook_at: null
          }
        });
      }
      const [diag, inbound, social] = await Promise.all([
        diagnoseCrmInbox().catch(() => null),
        ensureMetaInboundDelivery({ apply: false }).catch(() => null),
        ensureMetaSocialInbound({ apply: false }).catch(() => null)
      ]);
      return res.status(200).json({
        data: {
          ...publicInboundStatus(inbound),
          social: { ...publicSocialStatus(social), env: describeSocialTokenEnv() },
          website_form: { ok: true, endpoint: '/api/site-leads' },
          real_inbound: diag?.real_inbound || null,
          real_inbound_seen: Boolean(diag?.e2e_ready?.real_inbound_seen),
          last_webhook_at: (diag?.recent_webhook_hits || [])[0]?.received_at || null
        }
      });
    }


    if (op === 'meta_diagnostics') {
      if (!isAdmin) {
        return res.status(403).json({ error: 'forbidden', hint: 'Meta tanılama yalnızca yönetici.' });
      }
      {
        const { isPlatformInstitutionId } = await import('../api/_lib/crm-meta-connection.js');
        if (!isPlatformInstitutionId(institutionId)) {
          return res.status(400).json({
            error: 'platform_only',
            hint: 'Meta tanılama platform hesabına aittir; kurum bağlantısını Widgetler ekranından doğrulayın.'
          });
        }
      }
      const [diag, social, recentLogs, fbChannel] = await Promise.all([
        diagnoseCrmInbox().catch((e) => ({ error: e instanceof Error ? e.message : String(e) })),
        ensureMetaSocialInbound({ apply: false }).catch((e) => ({ ok: false, error: e instanceof Error ? e.message : String(e) })),
        listRecentMetaWebhookLogs(20).catch(() => []),
        probeFacebookChannelSupport({ force: true }).catch((e) => ({
          ok: false,
          error: e instanceof Error ? e.message : String(e),
          repair_sql: FACEBOOK_CHANNEL_REPAIR_SQL
        }))
      ]);
      const convs = Array.isArray(diag?.recent_crm_conversations) ? diag.recent_crm_conversations : [];
      const lastByChannel = (ch) => {
        if (ch === 'facebook') {
          const hit = convs.find(
            (c) =>
              String(c.channel || '') === 'facebook' ||
              isFacebookFallbackContact(c.contact_identifier) ||
              c?.ad_source_data?.source_platform === 'facebook'
          );
          return hit?.last_message_at || null;
        }
        const hit = convs.find((c) => String(c.channel || '') === ch && !isFacebookFallbackContact(c.contact_identifier));
        return hit?.last_message_at || null;
      };
      const logs = Array.isArray(recentLogs) ? recentLogs : [];
      const lastComment = logs.find((l) => /comment/i.test(String(l.event_type || l.field || '')));
      const pub = publicSocialStatus(social);
      const igFields =
        (Array.isArray(pub?.app_instagram_fields) && pub.app_instagram_fields.length
          ? pub.app_instagram_fields
          : null) ||
        (Array.isArray(social?.app_subscriptions?.instagram?.fields)
          ? social.app_subscriptions.instagram.fields
          : null);
      const igSubscribed = Boolean(
        pub?.app_instagram_subscribed ||
          social?.app_subscriptions?.instagram?.subscribed ||
          (igFields && igFields.includes('messages'))
      );

      const nowMs = Date.now();
      const dayAgo = nowMs - 24 * 60 * 60 * 1000;
      const recentIgHits = logs.filter((l) => {
        const plat = String(l.platform || l.object_type || '').toLowerCase();
        const at = l.received_at ? new Date(l.received_at).getTime() : 0;
        return at >= dayAgo && (plat.includes('instagram') || plat === 'instagram');
      }).length;
      const recentWaHits = logs.filter((l) => {
        const plat = String(l.platform || l.object_type || '').toLowerCase();
        const at = l.received_at ? new Date(l.received_at).getTime() : 0;
        return at >= dayAgo && plat.includes('whatsapp');
      }).length;
      const lastIgAt = lastByChannel('instagram');
      const lastIgMs = lastIgAt ? new Date(lastIgAt).getTime() : 0;
      // Webhook abone + WA geliyor ama IG hit/mesaj yok → Meta IG’yi başka partnere (Kommo) veriyor
      const igAdsPartnerBlock = Boolean(
        igSubscribed && recentWaHits > 0 && recentIgHits === 0 && (!lastIgMs || nowMs - lastIgMs > 6 * 60 * 60 * 1000)
      );

      const igDmDelivery = analyzeInstagramDmDelivery(logs, { nowMs });
      // Yorumlar geliyor ama gerçek DM POST’u yok → partner/routing boşluğu (kod drop değil)
      const igDmNotDelivered = Boolean(igDmDelivery?.meta_did_not_deliver);

      // Graph Conversations code=3 → uygulama Advanced Access almamış.
      // Bu durumda Meta yalnız uygulamada rolü olan hesapların DM’ini teslim eder;
      // reklam ve yeni kullanıcı DM’leri hiç gelmez. Kommo/routing suçlamadan önce
      // kanıtı buna göre gösteriyoruz.
      const igCapability = pub?.ig_dm_capability || social?.ig_dm_capability || null;
      const advancedAccessMissing =
        igCapability?.likely_cause === 'missing_advanced_access_or_permission' ||
        igCapability?.likely_cause === 'token_missing_instagram_manage_messages';

      const advancedAccessSteps = [
        'KANIT: Graph Conversations API “(#3) Application does not have the capability” döndürüyor — uygulama Instagram DM okuyamıyor.',
        'Meta App Dashboard → App Review → Permissions and Features → instagram_manage_messages için ADVANCED ACCESS isteyin (Standard Access yetmez).',
        'Aynı ekranda pages_messaging ve pages_manage_metadata için de Advanced Access isteyin.',
        'Uygulamayı Development değil LIVE moda alın.',
        'Onay geldikten sonra CRM → Widgetler → Hattı bağla ile sayfayı yeniden yetkilendirin (token yeni izinleri alsın).',
        'Doğrulama: /api/cron/crm-instagram-sync artık ok:true dönmeli, sonra reklamdan test DM atın.',
        'Not: Bu izin verilene kadar yalnız uygulamada rolü olan (admin/test) hesapların DM’i gelir; yorumlar etkilenmez.'
      ];


      return res.status(200).json({
        data: {
          facebook_connected: Boolean(pub?.ok || social?.page_id),
          instagram_connected: Boolean(pub?.instagram_business_id_suffix || social?.instagram_business_id),
          page_id: social?.page_id || null,
          page_id_suffix: pub?.page_id_suffix || null,
          instagram_business_id: social?.instagram_business_id || null,
          instagram_business_id_suffix: pub?.instagram_business_id_suffix || null,
          token_present: Boolean(pub?.token_present ?? social?.token_present),
          token_valid: Boolean(social?.ok || pub?.ok),
          token_source: pub?.token_source || social?.token_source || null,
          page_webhook_subscribed: Boolean(
            Array.isArray(social?.subscribed_fields)
              ? social.subscribed_fields.includes('messages')
              : pub?.ok
          ),
          page_subscribed_fields: social?.subscribed_fields || PAGE_WEBHOOK_FIELDS,
          instagram_webhook_subscribed: igSubscribed,
          instagram_subscribed_fields: igFields || INSTAGRAM_APP_WEBHOOK_FIELDS,
          expected_page_fields: PAGE_WEBHOOK_FIELDS,
          expected_instagram_fields: INSTAGRAM_APP_WEBHOOK_FIELDS,
          app_subscriptions_existing: social?.app_subscriptions?.existing || null,
          facebook_channel_db_ok: Boolean(fbChannel?.ok),
          facebook_channel_db_error: fbChannel?.ok ? null : fbChannel?.error || null,
          facebook_channel_repair_sql: fbChannel?.ok ? null : FACEBOOK_CHANNEL_REPAIR_SQL,
          last_webhook_at: logs[0]?.received_at || diag?.recent_webhook_hits?.[0]?.received_at || null,
          last_facebook_message_at: lastByChannel('facebook'),
          last_instagram_message_at: lastIgAt,
          last_comment_webhook_at: lastComment?.received_at || null,
          recent_whatsapp_webhook_hits_24h: recentWaHits,
          recent_instagram_webhook_hits_24h: recentIgHits,
          instagram_ads_partner_block: igAdsPartnerBlock || igDmNotDelivered,
          instagram_dm_delivery: igDmDelivery,
          instagram_dm_not_delivered: igDmNotDelivered,
          last_instagram_webhook_event: igDmDelivery?.last_instagram_event || null,
          ig_dm_capability: igCapability,
          instagram_advanced_access_missing: advancedAccessMissing,
          instagram_dm_blocker: advancedAccessMissing ? 'META_ADVANCED_ACCESS_REQUIRED' : null,
          dm_routing_hint: pub?.dm_routing_hint || social?.dm_routing_hint || pub?.ig_dm_capability?.hint || null,
          instagram_ads_direct_steps: advancedAccessMissing ? advancedAccessSteps : [
            igDmNotDelivered
              ? 'KANIT: Reels/yorum webhook’ları SmartKocluk’a geliyor; gerçek IG DM POST’u gelmiyor (META_DID_NOT_DELIVER). Kommo hâlâ Instagram DM birincil alıcısı.'
              : 'Instagram DM webhook’ları SmartKocluk endpoint’ine düşmeli (object=instagram + entry.messaging/standby).',

            'Kommo → Ayarlar → Entegrasyonlar → Instagram → Bağlantıyı kaldır (köprü kurmayacağız; Kommo’yu kapatacaksınız).',
            'Meta Business Suite → Ayarlar → Instagram hesapları / Bağlı iş ortakları: Instagram mesaj ortağı olarak yalnız SmartKocluk kalsın.',
            'Instagram uygulaması (profesyonel) → Ayarlar → Mesajlar → “İstekleri ve mesajları yönet” / üçüncü taraf erişiminde Kommo olmasın.',
            'CRM → Widgetler → Hattı bağla (ensure_inbound) — IG object=instagram messages + messaging_referral yenilenir.',
            'Instagram reklamından (Click to Message) yeni bir test DM gönderin → CRM Inbox’ta channel=instagram görünmeli.',
            'Not: WhatsApp reklamları WABA webhook ile zaten geliyor; IG için Meta teslimatı Kommo’dan sökülmeli.'
          ],
          last_error:
            pub?.app_instagram_error ||
            social?.error ||
            social?.app_subscriptions?.error ||
            (!fbChannel?.ok ? fbChannel?.error : null) ||
            diag?.error ||
            null,
          recent_webhook_events: logs,
          permissions_hint: {
            login_for_business_config_scopes: [
              'pages_show_list',
              'pages_messaging',
              'pages_manage_metadata',
              'instagram_basic',
              'instagram_manage_messages',
              'instagram_manage_comments'
            ],
            note: 'pages_messaging / pages_manage_metadata Login for Business config izin listesinde olmalı; OAuth URL scope satırına konmaz.'
          },
          social: pub,
          env: describeSocialTokenEnv()
        }
      });
    }

    if (op === 'ensure_inbound') {
      if (!isAdmin) {
        return res.status(403).json({ error: 'forbidden', hint: 'Meta hattını yalnızca yönetici bağlar.' });
      }
      {
        // Bu işlem platformun hattını bağlar; kurum kendi hattını Widgetler'den bağlar
        const { isPlatformInstitutionId } = await import('../api/_lib/crm-meta-connection.js');
        if (institutionId && !isPlatformInstitutionId(institutionId)) {
          return res.status(400).json({
            error: 'platform_only',
            hint: 'Kurumun hattı CRM → Widgetler ekranından bağlanır.'
          });
        }
      }
      await ensureCrmInboxSchema({ force: true }).catch(() => null);
      const inbound = await ensureMetaInboundDelivery({ apply: true });
      const social = await ensureMetaSocialInbound({ apply: true });
      let igSync = null;
      try {
        const { syncInstagramConversationsFromGraph } = await import('../api/_lib/instagram-conversations-sync.js');
        igSync = await syncInstagramConversationsFromGraph({ apply: true, limit: 20 });
      } catch (e) {
        igSync = { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      return res.status(200).json({
        ok: Boolean(inbound?.ok),
        data: {
          ...publicInboundStatus(inbound),
          social: { ...publicSocialStatus(social), env: describeSocialTokenEnv() },
          instagram_conversation_sync: igSync
        },
        steps: inbound?.steps || [],
        social_steps: social?.steps || [],
        error: inbound?.error || social?.error || igSync?.error || null
      });
    }

    if (op === 'sync_instagram_conversations') {
      if (!platformActor) return platformOnly();
      if (!isAdmin) {
        return res.status(403).json({ error: 'forbidden', hint: 'IG sync yalnızca yönetici.' });
      }
      const { syncInstagramConversationsFromGraph } = await import('../api/_lib/instagram-conversations-sync.js');
      const apply = String(req.query?.apply || body.apply || '1') !== '0';
      const limit = Number(req.query?.limit || body.limit || 20);
      const result = await syncInstagramConversationsFromGraph({ apply, limit });
      return res.status(result.ok ? 200 : 502).json({ ok: result.ok, data: result });
    }

    if (op === 'facebook_login_start') {
      if (!platformActor) return platformOnly();
      if (!isAdmin) {
        return res.status(403).json({ error: 'forbidden', hint: 'Widget bağlama yalnızca yönetici.' });
      }
      await loadMetaWhatsAppSecretsFromDb();
      const state = signAuthToken({ oauth_purpose: 'facebook_login_widget' });
      return res.status(200).json({ data: describeFacebookLoginWidget(undefined, { state }) });
    }

    /** Kurumun kendi Meta bağlantısı (platform dışı kurumlar kendi hesabını bağlar) */
    /** Öğretmen başvuru şablonunun hazır metni (link yerleştirilmiş) */
    if (op === 'teacher_flow_template') {
      const { getAutoGreetingSettings } = await import('../api/_lib/crm-auto-greeting.js');
      const { buildTeacherApplicationMessage, DEFAULT_TEACHER_MESSAGE, TEACHER_APPLICATION_STATUSES } =
        await import('../api/_lib/crm-teacher-application.js');
      const instId = institutionId || PLATFORM_FALLBACK_INSTITUTION_ID;
      const settings = await getAutoGreetingSettings(instId);
      const text = buildTeacherApplicationMessage({
        template: settings?.teacher_message || DEFAULT_TEACHER_MESSAGE,
        applicationUrl: settings?.teacher_application_url
      });
      return res.status(200).json({
        data: {
          text,
          has_url: Boolean(String(settings?.teacher_application_url || '').trim()),
          statuses: TEACHER_APPLICATION_STATUSES
        }
      });
    }

    /** Temsilci öğretmen başvuru şablonunu elle gönderir (düzenlenmiş de olabilir) */
    if (op === 'send_teacher_template' && req.method === 'POST') {
      const conversationId = String(body.conversation_id || '').trim();
      if (!conversationId) return res.status(400).json({ error: 'conversation_id_required' });
      const { data: conv } = await supabaseAdmin
        .from('crm_conversations')
        .select('*')
        .eq('id', conversationId)
        .maybeSingle();
      if (!conv) return res.status(404).json({ error: 'conversation_not_found' });
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }

      const { getAutoGreetingSettings, markTeacherTemplateSentManually } = await import(
        '../api/_lib/crm-auto-greeting.js'
      );
      const { buildTeacherApplicationMessage, DEFAULT_TEACHER_MESSAGE } = await import(
        '../api/_lib/crm-teacher-application.js'
      );
      const instId = conv.institution_id || institutionId || PLATFORM_FALLBACK_INSTITUTION_ID;
      const settings = await getAutoGreetingSettings(instId);
      const custom = String(body.text || '').trim();
      const text =
        custom ||
        buildTeacherApplicationMessage({
          template: settings?.teacher_message || DEFAULT_TEACHER_MESSAGE,
          applicationUrl: settings?.teacher_application_url
        });
      if (!text) return res.status(400).json({ error: 'empty_text' });

      const channel = String(conv.channel || '').toLowerCase();
      try {
        if (channel === 'whatsapp') {
          await sendCrmWhatsAppText({ phone: conv.contact_identifier, text, institutionId: instId });
        } else {
          await sendCrmInstagramDm({ igScopedId: conv.contact_identifier, text });
        }
      } catch (e) {
        return res.status(502).json({
          error: 'send_failed',
          message: e instanceof Error ? e.message : String(e)
        });
      }

      await upsertCrmMessage({
        channel: conv.channel,
        contactIdentifier: conv.contact_identifier,
        body: text,
        direction: 'outbound',
        senderType: 'agent',
        senderId: actor.sub,
        institutionId: instId,
        leadId: conv.lead_id || null
      });
      await markTeacherTemplateSentManually({ conversation: conv, institutionId: instId });
      return res.status(200).json({ ok: true, data: { text } });
    }

    /** Otomatik Karşılama — kurum ayarları */
    if (op === 'auto_greeting_settings' && req.method !== 'POST') {
      const { getAutoGreetingSettings } = await import('../api/_lib/crm-auto-greeting.js');
      const {
        GRADE_OPTIONS,
        DEFAULT_CALL_SLOTS,
        DEFAULT_GREETING_TEXT,
        DEFAULT_GRADE_TEXT,
        DEFAULT_CONSULTANT_TEXT,
        DEFAULT_CALL_TIME_TEXT,
        DEFAULT_CLOSING_TEXT
      } = await import('../api/_lib/crm-auto-greeting-core.js');
      const { DEFAULT_TEACHER_MESSAGE } = await import('../api/_lib/crm-teacher-application.js');
      const instId = institutionId || PLATFORM_FALLBACK_INSTITUTION_ID;
      const data = await getAutoGreetingSettings(instId);
      return res.status(200).json({
        data,
        defaults: {
          grade_options: GRADE_OPTIONS,
          call_slots: DEFAULT_CALL_SLOTS,
          messages: {
            greeting_text: DEFAULT_GREETING_TEXT,
            grade_text: DEFAULT_GRADE_TEXT,
            consultant_text: DEFAULT_CONSULTANT_TEXT,
            call_time_text: DEFAULT_CALL_TIME_TEXT,
            closing_text: DEFAULT_CLOSING_TEXT,
            teacher_message: DEFAULT_TEACHER_MESSAGE
          }
        },
        institution_id: instId
      });
    }

    if (op === 'save_auto_greeting_settings' && req.method === 'POST') {
      if (!isAdmin) {
        return res.status(403).json({ error: 'forbidden', hint: 'Bu ayarı yalnızca yönetici değiştirir.' });
      }
      const { saveAutoGreetingSettings } = await import('../api/_lib/crm-auto-greeting.js');
      const instId = institutionId || PLATFORM_FALLBACK_INSTITUTION_ID;
      try {
        const data = await saveAutoGreetingSettings(instId, body, actor.sub);
        return res.status(200).json({ ok: true, data });
      } catch (e) {
        return res.status(400).json({ error: 'save_failed', message: e instanceof Error ? e.message : String(e) });
      }
    }

    /** Otomatik Karşılama — işlem kayıtları (yalnız yönetici) */
    if (op === 'auto_greeting_logs') {
      if (!isAdmin) return res.status(403).json({ error: 'forbidden' });
      const limit = Math.min(200, Math.max(1, Number(req.query?.limit || 50) || 50));
      const instId = institutionId || PLATFORM_FALLBACK_INSTITUTION_ID;
      const { data, error } = await supabaseAdmin
        .from('crm_auto_greeting_logs')
        .select('id, conversation_id, lead_id, event, detail, created_at')
        .eq('institution_id', instId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) {
        if (/does not exist|schema cache/i.test(error.message || '')) {
          return res.status(200).json({ data: [] });
        }
        throw error;
      }
      return res.status(200).json({ data: data || [] });
    }

    /** Konuşmada otomatik akışı yeniden başlat */
    if (op === 'resume_auto_flow' && req.method === 'POST') {
      const conversationId = String(body.conversation_id || '').trim();
      if (!conversationId) return res.status(400).json({ error: 'conversation_id_required' });
      const { data: conv } = await supabaseAdmin
        .from('crm_conversations')
        .select('*')
        .eq('id', conversationId)
        .maybeSingle();
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const { resumeAutoFlow } = await import('../api/_lib/crm-auto-greeting.js');
      const r = await resumeAutoFlow(conversationId);
      return res.status(r.ok ? 200 : 400).json(r);
    }

    /** Konuşmanın otomatik akış durumu (bot / temsilci) */
    if (op === 'auto_flow_state') {
      const conversationId = String(req.query?.conversation_id || body.conversation_id || '').trim();
      if (!conversationId) return res.status(400).json({ error: 'conversation_id_required' });
      {
        const conv = await fetchConversation(conversationId);
        if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
          return res.status(403).json({ error: 'forbidden' });
        }
      }
      const { data, error } = await supabaseAdmin
        .from('crm_auto_greeting_sessions')
        .select('step, grade_program, call_slot, call_date, human_takeover_at, completed_at')
        .eq('conversation_id', conversationId)
        .maybeSingle();
      if (error && !/does not exist|schema cache/i.test(error.message || '')) throw error;
      return res.status(200).json({ data: data || null });
    }

    /** Öğretmen başvurusu yanıtı için seçilen Meta onaylı şablon (kurum başına). */
    if (op === 'teacher_template' && req.method !== 'POST') {
      const { data } = await supabaseAdmin
        .from('crm_settings')
        .select('teacher_application_template, teacher_application_template_lang')
        .eq('institution_id', institutionId || PLATFORM_FALLBACK_INSTITUTION_ID)
        .maybeSingle();
      return res.status(200).json({
        data: {
          template_name: data?.teacher_application_template || null,
          language: data?.teacher_application_template_lang || 'tr'
        }
      });
    }

    if (op === 'save_teacher_template' && req.method === 'POST') {
      if (!isAdmin) {
        return res.status(403).json({ error: 'forbidden', hint: 'Şablonu yalnızca yönetici seçer.' });
      }
      const templateName = String(body.template_name || '').trim();
      const language = String(body.language || 'tr').trim() || 'tr';
      const instId = institutionId || PLATFORM_FALLBACK_INSTITUTION_ID;
      const { error } = await supabaseAdmin.from('crm_settings').upsert(
        {
          institution_id: instId,
          teacher_application_template: templateName || null,
          teacher_application_template_lang: templateName ? language : null,
          updated_by: actor.sub,
          updated_at: new Date().toISOString()
        },
        { onConflict: 'institution_id' }
      );
      if (error) throw error;
      return res
        .status(200)
        .json({ ok: true, data: { template_name: templateName || null, language } });
    }

    if (op === 'meta_connection') {
      const { describeMetaConnection } = await import('../api/_lib/crm-meta-connection.js');
      const data = await describeMetaConnection(institutionId);
      return res.status(200).json({ data });
    }

    /** Kurum Instagram'ı: Facebook ile girişte birden fazla sayfa çıktıysa seçim */
    if (op === 'meta_ig_pending') {
      if (!isAdmin) return res.status(403).json({ error: 'forbidden' });
      const lib = await import('../api/_lib/crm-institution-meta-connect.js');
      try {
        const items = await lib.readInstagramPending(institutionId);
        return res.status(200).json({
          ok: true,
          items: items.map((c) => ({ page_id: c.page_id, page_name: c.page_name, ig_username: c.ig_username }))
        });
      } catch (e) {
        return res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
      }
    }

    if (op === 'meta_ig_pick' && req.method === 'POST') {
      if (!isAdmin) return res.status(403).json({ error: 'forbidden' });
      const lib = await import('../api/_lib/crm-institution-meta-connect.js');
      try {
        const items = await lib.readInstagramPending(institutionId);
        const pageId = String(body.page_id || '').trim();
        const cand = items.find((c) => c.page_id === pageId);
        if (!cand) {
          return res.status(410).json({ error: 'expired', message: 'Seçim süresi doldu, Facebook ile yeniden bağlayın.' });
        }
        const saved = await lib.saveInstitutionInstagram({ institutionId, candidate: cand, actorId: actor.sub });
        if (!saved.ok) return res.status(400).json(saved);
        await lib.clearInstagramPending(institutionId);
        const { describeMetaConnection } = await import('../api/_lib/crm-meta-connection.js');
        return res.status(200).json({ ...saved, data: await describeMetaConnection(institutionId) });
      } catch (e) {
        return res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
      }
    }

    if (op === 'save_meta_connection' && req.method === 'POST') {
      if (!isAdmin) {
        return res.status(403).json({ error: 'forbidden', hint: 'Meta bağlantısını yalnızca yönetici kaydeder.' });
      }
      const { saveInstitutionMetaConnection, isPlatformInstitutionId } = await import(
        '../api/_lib/crm-meta-connection.js'
      );
      if (isPlatformInstitutionId(institutionId)) {
        return res.status(400).json({
          error: 'platform_uses_global_settings',
          hint: 'Platform kurumu genel Meta ayarlarını kullanır; bu ekran diğer kurumlar içindir.'
        });
      }
      try {
        const data = await saveInstitutionMetaConnection(institutionId, body, actor.sub);
        return res.status(200).json({ ok: true, data });
      } catch (e) {
        return res.status(400).json({ error: 'save_failed', message: e instanceof Error ? e.message : String(e) });
      }
    }

    /** Kurum Instagram'ı: Meta tarafında izin / abonelik / mesaj erişimi (anahtar dönmez) */
    if (op === 'institution_ig_diagnose') {
      if (!isAdmin) return res.status(403).json({ error: 'forbidden' });
      const { diagnoseInstitutionInstagram } = await import('../api/_lib/crm-institution-ig-diagnose.js');
      const data = await diagnoseInstitutionInstagram(institutionId);
      return res.status(200).json({ ok: true, data });
    }

    if (op === 'verify_meta_connection' && req.method === 'POST') {
      if (!isAdmin) return res.status(403).json({ error: 'forbidden' });
      const { verifyInstitutionMetaConnection, describeMetaConnection } = await import(
        '../api/_lib/crm-meta-connection.js'
      );
      const result = await verifyInstitutionMetaConnection(institutionId);
      const data = await describeMetaConnection(institutionId);
      return res.status(200).json({ ok: result.ok, result, data });
    }

    if (op === 'save_meta_app_secret' && req.method === 'POST') {
      if (!platformActor) return platformOnly();
      if (!isAdmin) {
        return res.status(403).json({ error: 'forbidden', hint: 'App secret yalnızca yönetici kaydeder.' });
      }
      const secret = String(body.app_secret || body.meta_app_secret || '').trim();
      if (secret.length < 16) {
        return res.status(400).json({
          error: 'app_secret_invalid',
          hint: 'SmartKocluk Facebook App Secret (Instagram Login secret değil).'
        });
      }
      await saveMetaPageSecretsToDb({ app_secret: secret });
      process.env.META_APP_SECRET = secret;
      return res.status(200).json({ ok: true, data: { saved: true, suffix: secret.slice(-4) } });
    }

    if (op === 'save_meta_configuration_id' && req.method === 'POST') {
      if (!platformActor) return platformOnly();
      if (!isAdmin) {
        return res.status(403).json({ error: 'forbidden', hint: 'Yapılandırma ID yalnızca yönetici kaydeder.' });
      }
      const configId = String(body.configuration_id || body.config_id || '').trim();
      if (!/^\d{10,22}$/.test(configId)) {
        return res.status(400).json({
          error: 'configuration_id_invalid',
          hint: 'Yeni Login for Business yapılandırma ID’si (yalnızca rakam). Eski 1784538625891317 değil — o iki varlık hâlâ 1349246 verir.'
        });
      }
      if (configId === DEFAULT_META_CONFIGURATION_ID) {
        return res.status(400).json({
          error: 'configuration_id_still_default',
          hint: 'Bu eski yapılandırma hâlâ 52570416778031 ve 23850842047630381 istiyor. Meta’da o iki varlığı silin veya yalnızca Online VIP içeren yeni config oluşturun.'
        });
      }
      await saveMetaPageSecretsToDb({ configuration_id: configId });
      process.env.META_CONFIGURATION_ID = configId;
      return res.status(200).json({
        ok: true,
        data: {
          saved: true,
          configuration_id: configId,
          uses_slim_config: configId !== DEFAULT_META_CONFIGURATION_ID
        }
      });
    }

    if (op === 'save_page_token' && req.method === 'POST') {
      if (!platformActor) return platformOnly();
      if (!isAdmin) {
        return res.status(403).json({ error: 'forbidden', hint: 'Sayfa token’ını yalnızca yönetici kaydeder.' });
      }
      const pageTok = String(body.page_access_token || body.token || '').trim();
      const userTok = String(body.user_access_token || '').trim();
      const pageId = String(body.page_id || '').trim();
      const bound = userTok
        ? await bindMetaSocialFromUserToken(userTok)
        : await bindMetaSocialFromPageToken(pageTok, pageId);
      return res.status(bound.ok ? 200 : 400).json({
        ok: Boolean(bound.ok),
        data: {
          social: publicSocialStatus(bound.social || bound),
          env: describeSocialTokenEnv()
        },
        error: bound.error || null,
        hint: bound.hint || null
      });
    }

    if (op === 'list_notes') {
      const conversationId = String(req.query?.conversation_id || body.conversation_id || '').trim();
      if (!conversationId) return res.status(400).json({ error: 'conversation_id_required' });
      const { data: conv } = await supabaseAdmin.from('crm_conversations').select('*').eq('id', conversationId).maybeSingle();
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const { data, error } = await supabaseAdmin
        .from('crm_conversation_notes')
        .select('id, conversation_id, author_user_id, body, created_at')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: false })
        .limit(80);
      const notlar =
        error && /crm_conversation_notes|does not exist/i.test(error.message || '')
          ? []
          : error
            ? (() => {
                throw error;
              })()
            : data || [];

      /**
       * Pipeline'daki görüşme kayıtları da burada görünür.
       *
       * Aynı kişi için iki ayrı not listesi tutulmasın: gelen kutusunda
       * alınan not `crm_conversation_notes`'ta, pipeline'da alınan görüşme
       * kaydı `registration_interactions`'ta duruyor. Veri taşımadan iki
       * taraf da birleşik listeyi okur; böylece not nerede alınırsa alınsın
       * diğer ekranda da görünür.
       */
      let pipelineNotlari = [];
      if (conv?.lead_id) {
        const { data: ints } = await supabaseAdmin
          .from('registration_interactions')
          .select('id, lead_id, interaction_type, title, description, result, interaction_at, created_by, created_at')
          .eq('lead_id', conv.lead_id)
          .order('interaction_at', { ascending: false })
          .limit(80);
        pipelineNotlari = (ints || [])
          .map((i) => ({
            id: `lead:${i.id}`,
            conversation_id: conversationId,
            author_user_id: i.created_by || null,
            body: [i.title, i.description, i.result].filter(Boolean).join(' — '),
            created_at: i.interaction_at || i.created_at,
            source: 'pipeline',
            interaction_type: i.interaction_type || null
          }))
          .filter((i) => String(i.body || '').trim());
      }

      const birlesik = [...notlar.map((n) => ({ ...n, source: 'inbox' })), ...pipelineNotlari].sort(
        (a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))
      );
      return res.status(200).json({ data: birlesik.slice(0, 120) });
    }

    if (op === 'add_note' && req.method === 'POST') {
      const conversationId = String(body.conversation_id || '').trim();
      const noteBody = String(body.body || body.note || '').trim();
      if (!conversationId || !noteBody) return res.status(400).json({ error: 'conversation_id_and_body_required' });
      const { data: conv } = await supabaseAdmin.from('crm_conversations').select('*').eq('id', conversationId).maybeSingle();
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const { data, error } = await supabaseAdmin
        .from('crm_conversation_notes')
        .insert({
          conversation_id: conversationId,
          author_user_id: actor.sub,
          body: noteBody.slice(0, 4000)
        })
        .select('*')
        .maybeSingle();
      if (error) throw error;
      return res.status(200).json({ data });
    }

    if (op === 'list_canned') {
      const includeInactive = isAdmin && String(req.query?.all || body.all || '') === '1';
      let cq = supabaseAdmin
        .from('crm_canned_replies')
        .select('id, category, title, body, channel, sort_order, is_active, updated_at')
        .order('sort_order', { ascending: true })
        .order('title', { ascending: true })
        .limit(300);
      cq = scopeCanned(cq, institutionId);
      if (!includeInactive) cq = cq.eq('is_active', true);
      const { data, error } = await cq;
      if (error && /crm_canned_replies|does not exist/i.test(error.message || '')) {
        return res.status(200).json({ data: [] });
      }
      if (error) throw error;
      return res.status(200).json({ data: data || [] });
    }

    // FAZ 5 — hazır mesaj yönetimi (yalnız yönetici). Mesajlar asla otomatik gönderilmez.
    if (op === 'save_canned' && req.method === 'POST') {
      if (!isAdmin) return res.status(403).json({ error: 'admin_only' });
      const title = String(body.title || '').trim().slice(0, 120);
      const text = String(body.body || '').trim().slice(0, 4000);
      const category = String(body.category || 'Genel').trim().slice(0, 60) || 'Genel';
      if (!title || !text) return res.status(400).json({ error: 'title_body_required', message: 'Başlık ve mesaj zorunlu' });
      const channelRaw = String(body.channel || '').trim();
      const row = {
        title,
        body: text,
        category,
        channel: ['whatsapp', 'instagram', 'facebook'].includes(channelRaw) ? channelRaw : null,
        sort_order: Number.isFinite(Number(body.sort_order)) ? Math.round(Number(body.sort_order)) : 100,
        is_active: body.is_active === undefined ? true : Boolean(body.is_active),
        updated_by: actor.sub,
        updated_at: new Date().toISOString()
      };
      const id = String(body.id || '').trim();
      if (id) {
        let uq = supabaseAdmin.from('crm_canned_replies').update(row).eq('id', id);
        uq = scopeCanned(uq, institutionId);
        const { data, error } = await uq.select('*').maybeSingle();
        if (error) throw error;
        if (!data) return res.status(404).json({ error: 'not_found' });
        return res.status(200).json({ data });
      }
      const { data, error } = await supabaseAdmin
        .from('crm_canned_replies')
        .insert({ ...row, institution_id: institutionId || null, created_by: actor.sub })
        .select('*')
        .single();
      if (error) throw error;
      return res.status(200).json({ data });
    }

    if (op === 'delete_canned' && req.method === 'POST') {
      if (!isAdmin) return res.status(403).json({ error: 'admin_only' });
      const id = String(body.id || '').trim();
      if (!id) return res.status(400).json({ error: 'id_required' });
      let dq = supabaseAdmin.from('crm_canned_replies').delete().eq('id', id);
      dq = scopeCanned(dq, institutionId);
      const { error } = await dq;
      if (error) throw error;
      return res.status(200).json({ ok: true });
    }

    if (op === 'list_meta_templates') {
      {
        // Platform dışı kurum: yalnız kendi WABA şablonları; platformun şablonları sızmaz
        const { isPlatformInstitutionId } = await import('../api/_lib/crm-meta-connection.js');
        if (institutionId && !isPlatformInstitutionId(institutionId)) {
          const { listInstitutionWhatsAppTemplates } = await import('../api/_lib/meta-templates-sync.js');
          const own = await listInstitutionWhatsAppTemplates(institutionId).catch((e) => ({
            templates: [],
            pending: [],
            source: 'institution_error',
            hint: e instanceof Error ? e.message : String(e)
          }));
          return res.status(200).json({
            data: own.templates || [],
            pending: own.pending || [],
            source: own.source,
            hint: own.hint || null
          });
        }
      }
      await loadMetaWhatsAppSecretsFromDb();
      const force =
        String(req.query?.refresh || body.refresh || '').trim() === '1' ||
        String(req.query?.force || body.force || '').trim() === '1';
      const live = await listApprovedCrmWhatsAppTemplates({ force });
      if (live.templates?.length || live.pending?.length) {
        return res.status(200).json({
          data: live.templates || [],
          pending: live.pending || [],
          source: live.source,
          hint: live.hint || null
        });
      }

      const { data: rows, error } = await supabaseAdmin
        .from('message_templates')
        .select(
          'id, name, type, content, variables, meta_template_name, meta_template_language, whatsapp_template_status'
        )
        .not('meta_template_name', 'is', null)
        .limit(80);
      if (error && /message_templates|does not exist/i.test(error.message || '')) {
        return res.status(200).json({
          data: [],
          pending: [],
          source: live.source || 'none',
          hint: live.hint || 'Onaylı Meta şablonu bulunamadı.',
          error: live.error || null
        });
      }
      if (error) throw error;
      const fallback = (rows || [])
        .map(mapDbTemplateToCrm)
        .filter((t) => t.name)
        .filter((t) => {
          const s = String(t.status || '').toUpperCase();
          return !s || /APPROV|ACTIVE|ENABLED/.test(s);
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
      return res.status(200).json({
        data: fallback,
        pending: [],
        source: fallback.length ? 'db' : live.source || 'none',
        hint: fallback.length
          ? 'Graph listesi boş — kayıtlı onaylı şablonlar gösteriliyor.'
          : live.hint || 'Onaylı Meta şablonu bulunamadı.',
        error: live.error || null
      });
    }

    if (op === 'create_meta_template' && req.method === 'POST') {
      if (!platformActor) return platformOnly();
      await loadMetaWhatsAppSecretsFromDb();
      const displayName = String(body.name || body.title || '').trim();
      const bodyText = String(body.body || body.content || '').trim();
      const category = String(body.category || 'UTILITY').trim().toUpperCase() || 'UTILITY';
      const language = String(body.language || 'tr').trim() || 'tr';
      const examples =
        body.examples && typeof body.examples === 'object' && !Array.isArray(body.examples) ? body.examples : {};
      if (!displayName) return res.status(400).json({ error: 'name_required', message: 'Şablon adı gerekli.' });
      if (!bodyText) return res.status(400).json({ error: 'body_required', message: 'Şablon metni gerekli.' });
      if (!['UTILITY', 'MARKETING', 'AUTHENTICATION'].includes(category)) {
        return res.status(400).json({ error: 'invalid_category', message: 'Kategori UTILITY, MARKETING veya AUTHENTICATION olmalı.' });
      }
      let payload;
      try {
        payload = buildMetaTemplateCreatePayload({
          name: displayName,
          language,
          category,
          bodyText,
          examples
        });
      } catch (e) {
        return res.status(400).json({
          error: 'payload_invalid',
          message: e instanceof Error ? e.message : String(e)
        });
      }
      const submitted = await createOrReuseMetaMessageTemplate(payload);
      invalidateCrmTemplateCache();
      if (submitted.ok) {
        try {
          await supabaseAdmin.from('message_templates').insert({
            name: displayName.slice(0, 120),
            type: `crm_${payload.name}`.slice(0, 80),
            content: bodyText.slice(0, 8000),
            meta_template_name: submitted.name,
            meta_template_language: submitted.language || language,
            whatsapp_template_status: submitted.status,
            meta_named_body_parameters: payload.parameter_format === 'NAMED',
            updated_at: new Date().toISOString()
          });
        } catch {
          /* tablo yok / unique — Graph gönderimi asıl kaynak */
        }
      }
      return res.status(submitted.ok ? 200 : 400).json({
        ok: submitted.ok,
        data: submitted,
        error: submitted.ok ? null : submitted.error,
        message: submitted.ok
          ? submitted.reused
            ? `Şablon zaten var: ${submitted.status}`
            : `Onaya gönderildi: ${submitted.status}`
          : submitted.error || 'Şablon oluşturulamadı'
      });
    }

    if (op === 'get_conversation') {
      const id = String(req.query?.id || body.id || '').trim();
      if (!id) return res.status(400).json({ error: 'id_required' });
      const { data: conv, error } = await supabaseAdmin.from('crm_conversations').select('*').eq('id', id).maybeSingle();
      if (error) throw error;
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      return res.status(200).json({ data: conv });
    }

    if (op === 'list_messages') {
      const conversationId = String(req.query?.conversation_id || body.conversation_id || '').trim();
      if (!conversationId) return res.status(400).json({ error: 'conversation_id_required' });
      const { data: conv } = await supabaseAdmin
        .from('crm_conversations')
        .select('*')
        .eq('id', conversationId)
        .maybeSingle();
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const since = String(req.query?.since || body.since || '').trim();
      let mq = supabaseAdmin.from('crm_messages').select('*').eq('conversation_id', conversationId);
      if (since) {
        // Canlı yoklama: o andan sonra eklenenler sırayla
        mq = mq.gt('created_at', since).order('created_at', { ascending: true }).limit(500);
      } else {
        // 500'ü aşan sohbette eskiler değil EN YENİ mesajlar gelmeli
        mq = mq.order('created_at', { ascending: false }).limit(500);
      }
      const { data, error } = await mq;
      if (error) throw error;
      const rows = since ? data || [] : [...(data || [])].reverse();
      return res.status(200).json({ data: rows, conversation: conv });
    }

    // WhatsApp'tan gelen dosya: yetki denetiminden sonra kısa ömürlü bağlantı
    if (op === 'media_link') {
      const messageId = String(req.query?.message_id || body.message_id || '').trim();
      if (!messageId) return res.status(400).json({ error: 'message_id_required' });
      const { data: msg, error: mErr } = await supabaseAdmin
        .from('crm_messages')
        .select('id, conversation_id, institution_id, message_type, media_url, payload, created_at')
        .eq('id', messageId)
        .maybeSingle();
      if (mErr) throw mErr;
      if (!msg) return res.status(404).json({ error: 'message_not_found' });
      const { data: conv } = await supabaseAdmin
        .from('crm_conversations')
        .select('id, institution_id')
        .eq('id', msg.conversation_id)
        .maybeSingle();
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const { createMediaLink } = await import('../api/_lib/crm-inbound-media.js');
      res.setHeader('Cache-Control', 'no-store');
      try {
        const link = await createMediaLink(msg, { download: String(req.query?.download || '') === '1' });
        if (!link) return res.status(404).json({ error: 'no_media', message: 'Bu mesajda dosya yok.' });
        return res.status(200).json({ data: link });
      } catch (e) {
        console.warn('[crm-inbox] media_link:', msg.id, e?.code || '', e instanceof Error ? e.message : e);
        if (e?.code === 'expired') {
          return res.status(410).json({
            error: 'media_expired',
            message: 'WhatsApp bu dosyayı artık vermiyor (7 gün tutuyor). Kişiden yeniden göndermesini isteyin.'
          });
        }
        if (e?.code === 'too_large') {
          return res.status(413).json({
            error: 'media_too_large',
            message: 'Dosya depo sınırından büyük olduğu için saklanamadı. Kişiden daha küçük göndermesini isteyin.'
          });
        }
        return res.status(502).json({ error: 'media_unavailable', message: 'Dosya şu an alınamadı, biraz sonra yeniden deneyin.' });
      }
    }

    // Öğretmenin gönderdiği tanıtım videosu: önce kime ait olduğu gösterilir (GET), onayla yayımlanır (POST)
    if (op === 'teacher_video') {
      if (!isAdmin) return res.status(403).json({ error: 'forbidden' });
      const messageId = String(req.query?.message_id || body.message_id || '').trim();
      if (!messageId) return res.status(400).json({ error: 'message_id_required' });
      const { data: msg, error: mErr } = await supabaseAdmin
        .from('crm_messages')
        .select('id, conversation_id, institution_id, sender_type, message_type, media_url, payload, created_at')
        .eq('id', messageId)
        .maybeSingle();
      if (mErr) throw mErr;
      if (!msg) return res.status(404).json({ error: 'message_not_found' });
      const { data: conv } = await supabaseAdmin
        .from('crm_conversations')
        .select('id, institution_id, channel, contact_identifier')
        .eq('id', msg.conversation_id)
        .maybeSingle();
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const { teacherVideoTarget, publishTeacherVideo } = await import('../api/_lib/crm-teacher-video.js');
      try {
        if (req.method === 'POST') {
          const data = await publishTeacherVideo({ msg, conv, profileId: body.profile_id, actorId: actor.sub });
          return res.status(200).json({ data });
        }
        const p = await teacherVideoTarget(msg, conv);
        return res.status(200).json({ data: { profile_id: p.id, name: p.display_name, slug: p.slug } });
      } catch (e) {
        if (!e?.status) console.warn('[crm-inbox] teacher_video:', msg.id, e instanceof Error ? e.message : e);
        return res.status(e?.status || 502).json({
          error: e?.code || 'teacher_video_failed',
          message: e?.status ? e.message : 'Video profile konamadı, biraz sonra yeniden deneyin.'
        });
      }
    }

    if (op === 'mark_read' && req.method === 'POST') {
      const conversationId = String(body.conversation_id || '').trim();
      if (!conversationId) return res.status(400).json({ error: 'conversation_id_required' });
      const { data: conv } = await supabaseAdmin
        .from('crm_conversations')
        .select('*')
        .eq('id', conversationId)
        .maybeSingle();
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      await supabaseAdmin
        .from('crm_conversations')
        .update({ unread_count: 0, updated_at: new Date().toISOString() })
        .eq('id', conversationId);
      // Zildeki bu sohbete ait bildirim kartları da kapansın
      const { markConversationNotificationsRead } = await import('../api/_lib/crm-notify.js');
      await markConversationNotificationsRead(conversationId);
      return res.status(200).json({ ok: true });
    }

    if (op === 'send_message' && req.method === 'POST') {
      const conversationId = String(body.conversation_id || '').trim();
      const text = String(body.body || body.text || '').trim();
      const templateName = String(body.template_name || body.templateName || '').trim();
      const templateLanguage = String(body.template_language || body.language || 'tr').trim() || 'tr';
      const templateParams = Array.isArray(body.template_params)
        ? body.template_params.map((x) => String(x ?? ''))
        : [];
      const templateParamNames = Array.isArray(body.template_param_names)
        ? body.template_param_names.map((x) => String(x ?? '').trim()).filter(Boolean)
        : null;
      const templateBodyPreview = String(body.template_body || '').trim();
      // Şablonun başlık medyası ve dinamik buton değerleri (varsa)
      const templateHeaderType = String(body.template_header_type || 'NONE').trim().toUpperCase();
      const templateHeaderText = String(body.template_header_text || '').trim();
      const templateHeaderMediaUrl = String(body.template_header_media_url || '').trim();
      const templateButtonParams = Array.isArray(body.template_button_params) ? body.template_button_params : [];
      const mediaB64 = String(body.media_base64 || '').trim();
      if (!conversationId) return res.status(400).json({ error: 'conversation_id_required' });
      if (!templateName && !text && !mediaB64) return res.status(400).json({ error: 'body_required' });
      if (templateName && mediaB64) {
        return res.status(400).json({
          error: 'template_and_media',
          message: 'Şablon ile dosya birlikte gönderilemez.'
        });
      }
      let prepared = null;
      if (mediaB64) {
        try {
          prepared = prepareCrmOutboundMedia({
            dataBase64: mediaB64,
            mimeType: body.media_mime,
            filename: body.media_filename
          });
        } catch (e) {
          return res.status(400).json({
            error: 'invalid_media',
            message: e instanceof Error ? e.message : 'Dosya kabul edilmedi.'
          });
        }
      }

      const { data: conv } = await supabaseAdmin
        .from('crm_conversations')
        .select('*')
        .eq('id', conversationId)
        .maybeSingle();
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }

      if (!conv.assigned_user_id && agentOnly) {
        await supabaseAdmin
          .from('crm_conversations')
          .update({ assigned_user_id: actor.sub, updated_at: new Date().toISOString() })
          .eq('id', conversationId);
        conv.assigned_user_id = actor.sub;
      }

      let sendResult = { ok: false, messageId: null, error: null };
      let outboundBody = text;
      let hosted = null;
      if (prepared && !text) outboundBody = prepared.kind === 'image' ? 'Fotoğraf' : prepared.filename;
      if (prepared) {
        hosted = await uploadCrmOutboundFile({
          buffer: prepared.buffer,
          filename: prepared.filename,
          mimeType: prepared.mime
        });
        if (prepared.kind === 'document' && !hosted?.signedUrl) {
          outboundBody = text ? `${text}\n${prepared.filename}` : prepared.filename;
        }
      }
      try {
        if (templateName) {
          outboundBody =
            fillCrmTemplateBody(templateBodyPreview, templateParams, templateParamNames) ||
            templateBodyPreview ||
            `[şablon] ${templateName}`;
          if (conv.channel === 'whatsapp') {
            try {
              const r = await sendCrmWhatsAppTemplate({
                phone: conv.contact_identifier,
                templateName,
                languageCode: templateLanguage,
                bodyParameterTexts: templateParams,
                bodyParameterNames: templateParamNames,
                headerType: templateHeaderType,
                headerText: templateHeaderText,
                headerMediaUrl: templateHeaderMediaUrl,
                buttonParameters: templateButtonParams
              });
              sendResult = {
                ok: true,
                messageId: r.messageId,
                error: null,
                languageUsed: r.languageUsed,
                mode: 'whatsapp_template'
              };
            } catch (tplErr) {
              const r = await sendCrmWhatsAppText({
                phone: conv.contact_identifier,
                text: outboundBody,
                institutionId: conv.institution_id || institutionId
              });
              sendResult = {
                ok: true,
                messageId: r.messageId,
                error: null,
                mode: 'whatsapp_text_fallback',
                templateError: tplErr instanceof Error ? tplErr.message : String(tplErr)
              };
            }
          } else {
            const r = await sendCrmInstagramDm({
              igScopedId: conv.contact_identifier,
              text: outboundBody
            });
            sendResult = {
              ok: true,
              messageId: r.messageId,
              error: null,
              mode: 'social_text'
            };
          }
        } else if (prepared && conv.channel === 'whatsapp') {
          const r = await sendCrmWhatsAppMedia({
            phone: conv.contact_identifier,
            buffer: prepared.buffer,
            mimeType: prepared.mime,
            filename: prepared.filename,
            caption: text,
            kind: prepared.kind,
            institutionId: conv.institution_id || institutionId
          });
          sendResult = { ok: true, messageId: r.messageId, error: null, mode: 'whatsapp_media' };
        } else if (prepared) {
          const r = await sendCrmSocialMedia({
            igScopedId: conv.contact_identifier,
            buffer: prepared.buffer,
            mimeType: prepared.mime,
            filename: prepared.filename,
            caption: text,
            kind: prepared.kind
          });
          sendResult = { ok: true, messageId: r.messageId, error: null, mode: 'social_media' };
        } else if (conv.channel === 'whatsapp') {
          const r = await sendCrmWhatsAppText({
            phone: conv.contact_identifier,
            text,
            institutionId: conv.institution_id || institutionId
          });
          sendResult = { ok: true, messageId: r.messageId, error: null };
        } else {
          const r = await sendCrmInstagramDm({ igScopedId: conv.contact_identifier, text });
          sendResult = { ok: true, messageId: r.messageId, error: null };
        }
      } catch (e) {
        sendResult = {
          ok: false,
          messageId: null,
          error: e instanceof Error ? e.message : String(e)
        };
        if (templateName && !outboundBody) {
          outboundBody = templateBodyPreview || `[şablon] ${templateName}`;
        }
      }

      const saved = await upsertCrmMessage({
        channel: conv.channel,
        contactIdentifier: conv.contact_identifier,
        contactName: conv.contact_name,
        body: outboundBody,
        mediaUrl: hosted?.signedUrl || null,
        messageType: templateName ? 'template' : prepared ? prepared.kind : 'text',
        messageId: sendResult.messageId,
        timestamp: Date.now(),
        direction: 'outbound',
        senderType: 'agent',
        senderId: actor.sub,
        institutionId: conv.institution_id,
        leadId: conv.lead_id,
        payload: {
          send: sendResult,
          media: prepared
            ? {
                filename: prepared.filename,
                mime: prepared.mime,
                kind: prepared.kind,
                bytes: prepared.size,
                storage_path: hosted?.path || null
              }
            : null,
          template: templateName
            ? {
                name: templateName,
                language: templateLanguage,
                params: templateParams
              }
            : null
        },
        deliveryStatus: sendResult.ok ? 'sent' : 'failed'
      });

      if (!sendResult.ok) {
        return res.status(502).json({
          error: 'send_failed',
          message: sendResult.error,
          data: saved?.message || null,
          conversation_id: conversationId
        });
      }
      if (conv.lead_id) {
        const { markLeadContacted } = await import('../api/_lib/registration-lead-contact.js');
        await markLeadContacted(conv.lead_id);
      }
      return res.status(200).json({ ok: true, data: saved?.message || null, send: sendResult });
    }

    if (op === 'take_conversation' && req.method === 'POST') {
      const conversationId = String(body.conversation_id || '').trim();
      if (!conversationId) return res.status(400).json({ error: 'conversation_id_required' });
      const { data: conv } = await supabaseAdmin
        .from('crm_conversations')
        .select('*')
        .eq('id', conversationId)
        .maybeSingle();
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const { data, error } = await supabaseAdmin
        .from('crm_conversations')
        .update({
          assigned_user_id: actor.sub,
          status: conv.status === 'closed' ? 'open' : conv.status,
          updated_at: new Date().toISOString()
        })
        .eq('id', conversationId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      // FAZ 2: aday da aynı temsilciye geçer
      const { syncConversationLeadAssignee } = await import('../api/_lib/crm-assignment.js');
      await syncConversationLeadAssignee(conversationId, actor.sub).catch(() => null);
      return res.status(200).json({ data });
    }

    if (op === 'set_tags' && req.method === 'POST') {
      const conversationId = String(body.conversation_id || '').trim();
      const tags = Array.isArray(body.tags)
        ? body.tags.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 12)
        : String(body.tags || '')
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
            .slice(0, 12);
      if (!conversationId) return res.status(400).json({ error: 'conversation_id_required' });
      const { data: conv } = await supabaseAdmin
        .from('crm_conversations')
        .select('*')
        .eq('id', conversationId)
        .maybeSingle();
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const prevMeta = conv.metadata && typeof conv.metadata === 'object' ? conv.metadata : {};
      const { data, error } = await supabaseAdmin
        .from('crm_conversations')
        .update({
          metadata: { ...prevMeta, tags },
          updated_at: new Date().toISOString()
        })
        .eq('id', conversationId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      return res.status(200).json({ data });
    }

    if (op === 'assign_conversation' && req.method === 'POST') {
      if (!isAdmin) return res.status(403).json({ error: 'admin_only' });
      const conversationId = String(body.conversation_id || '').trim();
      const assignedUserId =
        body.assigned_user_id === null || body.assigned_user_id === ''
          ? null
          : String(body.assigned_user_id || '').trim();
      if (!conversationId) return res.status(400).json({ error: 'conversation_id_required' });
      {
        const conv = await fetchConversation(conversationId);
        if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
          return res.status(403).json({ error: 'forbidden' });
        }
      }
      const patch = {
        assigned_user_id: assignedUserId,
        updated_at: new Date().toISOString()
      };
      if (body.status) patch.status = String(body.status);
      const { data, error } = await supabaseAdmin
        .from('crm_conversations')
        .update(patch)
        .eq('id', conversationId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (Object.prototype.hasOwnProperty.call(patch, 'assigned_user_id')) {
        const { syncConversationLeadAssignee } = await import('../api/_lib/crm-assignment.js');
        await syncConversationLeadAssignee(conversationId, patch.assigned_user_id).catch(() => null);
      }
      return res.status(200).json({ data });
    }

    // FAZ 6 — Bugünkü İşlerim (temsilci: yalnız kendisi) + satış paneli (yönetici: tüm ekip / seçili temsilci)
    if (op === 'today_board') {
      const { buildSalesBoard } = await import('../api/_lib/crm-sales-board.js');
      const q = { ...(req.query || {}), ...body };
      const agentParam = String(q.agent || '').trim();
      const channelParam = String(q.channel || '').trim();
      const adParam = String(q.ad || '').trim();
      const data = await buildSalesBoard({
        institutionId,
        userId: isAdmin ? agentParam || null : actor.sub,
        channel: ['whatsapp', 'instagram', 'facebook'].includes(channelParam) ? channelParam : '',
        ad: ['ad', 'organic'].includes(adParam) ? adParam : ''
      });
      return res.status(200).json({ data: { ...data, scope: isAdmin && !agentParam ? 'team' : 'self', is_admin: isAdmin } });
    }

    // FAZ 4 — bildirim zili ve Web Push
    if (op === 'notifications') {
      const { listCrmNotifications } = await import('../api/_lib/crm-notify.js');
      const data = await listCrmNotifications(actor.sub, { limit: req.query?.limit || body.limit });
      return res.status(200).json({ data });
    }
    if (op === 'notifications_read' && req.method === 'POST') {
      const { markCrmNotificationsRead } = await import('../api/_lib/crm-notify.js');
      const n = await markCrmNotificationsRead(actor.sub, body.all ? [] : body.ids);
      return res.status(200).json({ ok: true, data: { marked: n } });
    }
    if (op === 'push_key') {
      const { getVapidPublicKey } = await import('../api/_lib/crm-notify.js');
      return res.status(200).json({ data: { public_key: await getVapidPublicKey() } });
    }
    if (op === 'push_subscribe' && req.method === 'POST') {
      const { saveSubscription } = await import('../api/_lib/crm-notify.js');
      await saveSubscription(actor.sub, body.subscription, req.headers?.['user-agent'] || null);
      return res.status(200).json({ ok: true });
    }
    if (op === 'push_unsubscribe' && req.method === 'POST') {
      const { removeSubscription } = await import('../api/_lib/crm-notify.js');
      await removeSubscription(actor.sub, body.endpoint);
      return res.status(200).json({ ok: true });
    }
    if (op === 'push_test' && req.method === 'POST') {
      const { sendPushToUser } = await import('../api/_lib/crm-notify.js');
      const { crmSenderName } = await import('../api/_lib/crm-brand.js');
      const r = await sendPushToUser(actor.sub, {
        title: await crmSenderName(actor.institution_id).catch(() => 'CRM'),
        body: 'Bildirimler açık — yeni müşteri mesajları bu cihaza gelecek.',
        url: '/crm/inbox',
        tag: 'crm-push-test'
      });
      return res.status(200).json({ ok: true, data: r });
    }

    if (op === 'set_internal' && req.method === 'POST') {
      const conversationId = String(body.conversation_id || '').trim();
      if (!conversationId) return res.status(400).json({ error: 'conversation_id_required' });
      const { data: conv } = await supabaseAdmin
        .from('crm_conversations')
        .select('*')
        .eq('id', conversationId)
        .maybeSingle();
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const { setConversationInternal } = await import('../api/_lib/crm-internal-contacts.js');
      const data = await setConversationInternal(conv, body.internal === true, actor.sub);
      return res.status(200).json({ data });
    }

    if (op === 'update_status' && req.method === 'POST') {
      const conversationId = String(body.conversation_id || '').trim();
      const status = String(body.status || '').trim();
      if (!conversationId) return res.status(400).json({ error: 'conversation_id_required' });
      if (!['open', 'pending', 'closed'].includes(status)) {
        return res.status(400).json({ error: 'invalid_status' });
      }
      const { data: conv } = await supabaseAdmin
        .from('crm_conversations')
        .select('*')
        .eq('id', conversationId)
        .maybeSingle();
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const { data, error } = await supabaseAdmin
        .from('crm_conversations')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', conversationId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      return res.status(200).json({ data });
    }

    if (op === 'list_agents') {
      let agents = [];
      try {
        const { data, error } = await supabaseAdmin
          .from('crm_user_assignments')
          .select(
            'id, user_id, institution_id, can_access_unassigned_pool, is_active, users:user_id(id, name, email, role, roles)'
          )
          .eq('is_active', true)
          .limit(300);
        if (error) throw error;
        agents = (data || []).filter((a) => {
          if (!institutionId) return true;
          const aInst = String(a.institution_id || '').trim();
          // Kurumsuz kayıt yalnız ana hesapta görünür
          if (!aInst) return String(institutionId) === PLATFORM_INSTITUTION_FOR_CRM;
          return aInst === String(institutionId);
        });
      } catch (e) {
        if (!/crm_user_assignments|does not exist/i.test(e?.message || '')) throw e;
      }

      const { data: staffRows } = await supabaseAdmin
        .from('users')
        .select('id, name, email, role, roles, institution_id, is_active')
        .in('role', ['crm_agent', 'coach', 'admin', 'super_admin', 'teacher'])
        .limit(500);

      const roleUsersMap = new Map();
      for (const u of staffRows || []) {
        if (u.is_active === false) continue;
        if (!userHasRole(u, 'crm_agent')) continue;
        if (institutionId) {
          const uInst = String(u.institution_id || '').trim();
          if (uInst ? uInst !== String(institutionId) : String(institutionId) !== PLATFORM_INSTITUTION_FOR_CRM) continue;
        }
        roleUsersMap.set(u.id, u);
      }
      for (const a of agents) {
        const u = a.users;
        if (u?.id && !roleUsersMap.has(u.id)) {
          roleUsersMap.set(u.id, {
            id: u.id,
            name: u.name,
            email: u.email,
            role: u.role,
            roles: u.roles,
            institution_id: a.institution_id
          });
        }
      }

      return res.status(200).json({
        data: { assignments: agents, role_users: [...roleUsersMap.values()] }
      });
    }

    if (op === 'delete_conversation' && req.method === 'POST') {
      // Kalıcı silme: mesajlar FK ON DELETE CASCADE ile gider; aday kartı ve raporlar kalır
      const conversationId = String(body.conversation_id || '').trim();
      if (!conversationId) return res.status(400).json({ error: 'conversation_id_required' });
      const { data: conv } = await supabaseAdmin
        .from('crm_conversations')
        .select('*')
        .eq('id', conversationId)
        .maybeSingle();
      if (!conv) return res.status(404).json({ error: 'conversation_not_found' });
      /**
       * Temsilci de silebilir — ama yalnız ERİŞEBİLDİĞİ sohbeti (kendine atanmış
       * veya havuzdaki). Mesaj silmede zaten aynı kural vardı; sohbet silme
       * yöneticide kalıyordu ve temsilci yanlış düşen konuşmayı temizleyemiyordu.
       */
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden', hint: 'Bu sohbete erişiminiz yok.' });
      }
      if (institutionId && conv.institution_id && String(conv.institution_id) !== String(institutionId)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      // Rapor kayıtları ayrı tabloda; sohbet silinmeden önce işaretlenir
      const purged = await markConversationMessagesDeleted(conversationId);
      const { listConversationStoredMedia, removeStoredMedia } = await import('../api/_lib/crm-inbound-media.js');
      const storedMedia = await listConversationStoredMedia(conversationId);
      const { error: delErr } = await supabaseAdmin.from('crm_conversations').delete().eq('id', conversationId);
      if (delErr) throw delErr;
      await removeStoredMedia(storedMedia);
      return res
        .status(200)
        .json({ ok: true, data: { deleted_id: conversationId, report_rows_removed: purged.marked } });
    }

    if (op === 'delete_message' && req.method === 'POST') {
      const messageId = String(body.message_id || body.id || '').trim();
      if (!messageId) return res.status(400).json({ error: 'message_id_required' });
      const { data: msg, error: mErr } = await supabaseAdmin
        .from('crm_messages')
        .select('id, conversation_id, body, created_at, message_id, media_url')
        .eq('id', messageId)
        .maybeSingle();
      if (mErr) throw mErr;
      if (!msg) return res.status(404).json({ error: 'message_not_found' });
      const { data: conv } = await supabaseAdmin
        .from('crm_conversations')
        .select('*')
        .eq('id', msg.conversation_id)
        .maybeSingle();
      if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
        return res.status(403).json({ error: 'forbidden' });
      }
      // Silinen mesaj günlük rapora da girmesin
      await markSingleMessageDeleted(msg);
      const { error: delErr } = await supabaseAdmin.from('crm_messages').delete().eq('id', messageId);
      if (delErr) throw delErr;
      const { removeStoredMedia } = await import('../api/_lib/crm-inbound-media.js');
      await removeStoredMedia([msg]);

      const { data: last } = await supabaseAdmin
        .from('crm_messages')
        .select('body, created_at')
        .eq('conversation_id', msg.conversation_id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      const preview = last?.body
        ? String(last.body).replace(/\s+/g, ' ').trim().slice(0, 140)
        : '';
      const { data: updated } = await supabaseAdmin
        .from('crm_conversations')
        .update({
          last_message_at: last?.created_at || conv.last_message_at,
          last_message_preview: preview,
          updated_at: new Date().toISOString()
        })
        .eq('id', msg.conversation_id)
        .select('*')
        .maybeSingle();
      return res.status(200).json({ ok: true, data: { deleted_id: messageId, conversation: updated || conv } });
    }

    if (op === 'poll') {
      const since = String(req.query?.since || body.since || '').trim();
      const conversationId = String(req.query?.conversation_id || body.conversation_id || '').trim();
      if (!since) return res.status(400).json({ error: 'since_required' });

      if (conversationId) {
        const { data: conv } = await supabaseAdmin
          .from('crm_conversations')
          .select('*')
          .eq('id', conversationId)
          .maybeSingle();
        if (!(await assertConversationAccess(conv, actor, roleSet, institutionId))) {
          return res.status(403).json({ error: 'forbidden' });
        }
        const { data: messages } = await supabaseAdmin
          .from('crm_messages')
          .select('*')
          .eq('conversation_id', conversationId)
          .gt('created_at', since)
          .order('created_at', { ascending: true })
          .limit(100);
        return res.status(200).json({
          data: { messages: messages || [], server_time: new Date().toISOString() }
        });
      }

      let cq = supabaseAdmin
        .from('crm_conversations')
        .select(
          'id, last_message_at, last_message_preview, unread_count, assigned_user_id, status, channel, contact_name, contact_identifier, updated_at, is_internal, contact_username, contact_avatar_url, origin, is_exclusive, human_dm_at'
        )
        .gt('updated_at', since)
        .order('updated_at', { ascending: false })
        .limit(50);
      if (institutionId) cq = cq.eq('institution_id', institutionId);
      cq = applyAgentScope(cq, actor, roleSet);
      const { data: conversations } = await cq;
      return res.status(200).json({
        data: { conversations: conversations || [], server_time: new Date().toISOString() }
      });
    }

    if (op === 'heartbeat') {
      const { upsertCrmAgentPresence } = await import('../api/_lib/crm-live-ops.js');
      const pagePath = String(body.page_path || req.query?.page_path || '').trim() || null;
      const result = await upsertCrmAgentPresence({
        userId: actor.sub || actor.id,
        institutionId: institutionId || null,
        pagePath,
        userAgent: String(req.headers['user-agent'] || '').slice(0, 240) || null
      });
      if (!result.ok && result.error === 'presence_table_missing') {
        await ensureCrmInboxSchema({ force: true }).catch(() => null);
        const retry = await upsertCrmAgentPresence({
          userId: actor.sub || actor.id,
          institutionId: institutionId || null,
          pagePath,
          userAgent: String(req.headers['user-agent'] || '').slice(0, 240) || null
        });
        return res.status(200).json({ ok: retry.ok, data: retry });
      }
      return res.status(200).json({ ok: result.ok, data: result });
    }

    if (op === 'list_presence') {
      if (!isAdmin) return res.status(403).json({ error: 'forbidden' });
      const { listCrmAgentPresence } = await import('../api/_lib/crm-live-ops.js');
      const onlineOnly = String(req.query?.online_only || body.online_only || '') === '1';
      const result = await listCrmAgentPresence({
        institutionId: institutionId || null,
        onlineOnly
      });
      return res.status(200).json({ data: result });
    }

    return res.status(400).json({ error: 'unknown_op', op });
  } catch (e) {
    console.error('[crm-inbox]', e);
    return res.status(500).json({ error: e instanceof Error ? e.message : 'server_error' });
  }
}


/** Elle gönderim: arşiv/pasif susturması elle yazılan mesajları engellemez. */
export default function handler(req, res) {
  return runAsManualSend(() => handlerInner(req, res));
}
