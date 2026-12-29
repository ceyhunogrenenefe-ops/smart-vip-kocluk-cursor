/**
 * AI Satış Asistanı — yürütme katmanı.
 *
 * Akış: Meta webhook → upsertCrmMessage → onInboundMessage (hızlı kontrol,
 * kuyruğa al) → waitUntil içinde birkaç saniye bekle (art arda gelen mesajlar
 * toplansın) → processConversation → Claude (site bilgi tabanı + ton rehberi +
 * araçlar) → yanıt aynı kanaldan → crm_messages (bot) + lead kartı + görev.
 *
 * GÜVENLİK KURALLARI
 * - Modül kurum başına ve VARSAYILAN KAPALI.
 * - Yalnız panelde seçilen gün/saatlerde çalışır; dışında susar, ekip yanıtlar.
 * - Temsilci sohbete yazdığında ya da "İnsana devret"e basıldığında bot o sohbette susar.
 * - İlk yanıtta bot olduğunu ve KVKK aydınlatma metnini bildirir.
 * - 24 saat penceresi kapalıysa serbest metin göndermez.
 * - API anahtarı yalnız ortam değişkeninden okunur (ANTHROPIC_API_KEY).
 * - Hata olursa sessizce geçer; mevcut webhook / inbox akışını asla bozmaz.
 */
import { isWhatsAppBsuid } from './phone-whatsapp.js';
import { supabaseAdmin } from './supabase-admin.js';
import { errorMessage } from './error-msg.js';
import { PLATFORM_PRIMARY_INSTITUTION_ID } from './quota-enforce.js';
import {
  ALLOWED_EFFORTS,
  ALLOWED_MODELS,
  applyReplyBudget,
  ASSISTANT_MAX_ITERATIONS,
  ASSISTANT_TOOLS,
  BOT_AUTHOR_ID,
  DEFAULT_KVKK_URL,
  DEFAULT_MODEL,
  DEFAULT_SCHEDULE,
  DEFAULT_SITE_URLS,
  HISTORY_MAX_MESSAGES,
  kbQueryFromMessages,
  REPLY_MAX_TOKENS,
  selectKbPages,
  SIDE_TASK_MAX_TOKENS,
  TONE_SOURCE_MAX_CHARS,
  HANDOVER_REPLY,
  buildDynamicContext,
  buildAdContextLine,
  buildKvkkNotice,
  buildStaticSystemPrompt,
  buildToneExcerpt,
  CHEAP_MODEL,
  computeFreeSlots,
  SLOT_LATEST_START_MINUTE,
  SLOT_PARTS,
  isNoiseInbound,
  isWithinAnyShift,
  matchQuickAnswer,
  pickReplyModel,
  systemBlocksForCache,
  trailingCustomerMessages,
  classifyAiServiceError,
  decideRun,
  formatForChannel,
  nonChatInboundReason,
  displayTrPhone,
  gradeProgramCode,
  historyToMessages,
  htmlToText,
  mergeCollected,
  normalizeSchedule,
  normalizeTrPhone,
  parseChatExport,
  pickConsultant,
  runAssistantLoop,
  sanitizeSiteUrls,
  slotLabel,
  validateBooking
} from './crm-ai-assistant-core.js';

export const SETTINGS_TABLE = 'crm_ai_assistant_settings';
export const SESSION_TABLE = 'crm_ai_sessions';
export const LOG_TABLE = 'crm_ai_logs';
export const KB_TABLE = 'crm_ai_kb_pages';
export const TONE_TABLE = 'crm_ai_tone_sources';
export const QUICK_TABLE = 'crm_ai_quick_answers';

const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export function tableMissing(error) {
  if (!error) return false;
  if (['42P01', 'PGRST205'].includes(String(error.code || ''))) return true;
  return /does not exist|schema cache|PGRST205/i.test(String(error.message || ''));
}

export function instKey(institutionId) {
  return String(institutionId || '').trim() || PLATFORM_PRIMARY_INSTITUTION_ID;
}

export function isPlatformInst(institutionId) {
  return instKey(institutionId) === PLATFORM_PRIMARY_INSTITUTION_ID;
}

/**
 * Asistanın konuştuğu kurum kimliği. Platform kurumu (Online VIP) için
 * eski metinler aynen kullanılır; diğer kurumlarda ad institutions tablosundan,
 * site ise asistan ayarındaki ilk adresten gelir.
 */
export async function loadAssistantBrand(institutionId, settings = null) {
  const inst = instKey(institutionId);
  if (inst === PLATFORM_PRIMARY_INSTITUTION_ID) return { isPlatform: true };
  let name = '';
  try {
    const { data } = await supabaseAdmin.from('institutions').select('name').eq('id', inst).maybeSingle();
    name = String(data?.name || '').trim();
  } catch (e) {
    console.warn('[ai-assistant] kurum adı:', errorMessage(e));
  }
  let siteUrl = '';
  try {
    const first = (settings?.site_urls || [])[0];
    if (first) siteUrl = new URL(first).origin;
  } catch {
    /* geçersiz adres */
  }
  return { isPlatform: false, name, siteUrl };
}

export function isClaudeConfigured() {
  return Boolean(String(process.env.ANTHROPIC_API_KEY || '').trim());
}

let clientPromise = null;
async function claudeClient() {
  if (!isClaudeConfigured()) throw new Error('anthropic_api_key_missing — Vercel ortamına ANTHROPIC_API_KEY ekleyin');
  if (!clientPromise) {
    clientPromise = import('@anthropic-ai/sdk').then(({ default: Anthropic }) => new Anthropic({ maxRetries: 0, timeout: 90_000 }));
  }
  return clientPromise;
}

/** Claude çağrısı: reddedilirse sunucu tarafı yedek modele düşer (fallbacks: "default"). */
async function claudeCreate(params) {
  const client = await claudeClient();
  return client.beta.messages.create({ ...params, betas: [FALLBACK_BETA], fallbacks: 'default' });
}

/* ------------------------------------------------------------------ */
/* Ayarlar                                                             */
/* ------------------------------------------------------------------ */

export function defaultSettings(institutionId) {
  // Online VIP'in sitesi / KVKK bağlantısı yalnız platform kurumuna varsayılır
  const platform = isPlatformInst(institutionId);
  return {
    institution_id: instKey(institutionId),
    is_active: false,
    channel_whatsapp: true,
    channel_instagram: true,
    primary_ig_only: true,
    pause_during_shifts: true,
    schedule: normalizeSchedule(DEFAULT_SCHEDULE),
    model: DEFAULT_MODEL,
    effort: 'low',
    kvkk_url: platform ? DEFAULT_KVKK_URL : '',
    site_urls: platform ? DEFAULT_SITE_URLS : [],
    consultant_user_ids: [],
    slot_minutes: 30,
    days_ahead: 3,
    min_lead_minutes: 60,
    max_bot_replies: 15,
    debounce_seconds: 8,
    extra_instructions: '',
    tone_guide: '',
    tone_guide_updated_at: null
  };
}

export async function getSettings(institutionId) {
  const inst = instKey(institutionId);
  const base = defaultSettings(inst);
  const { data, error } = await supabaseAdmin.from(SETTINGS_TABLE).select('*').eq('institution_id', inst).maybeSingle();
  if (error) {
    if (tableMissing(error)) return { ...base, table_missing: true };
    throw error;
  }
  if (!data) return base;
  const merged = { ...base, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v != null)) };
  merged.schedule = normalizeSchedule(data.schedule);
  merged.site_urls = Array.isArray(data.site_urls) && data.site_urls.length ? data.site_urls : base.site_urls;
  merged.kvkk_url = data.kvkk_url || base.kvkk_url;
  return applyReplyBudget(merged);
}

function clampInt(v, min, max, dflt) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

/** Panelden gelen ayarları doğrular. Hatalıysa Error fırlatır. */
export function sanitizeSettingsPatch(patch = {}, { platform = true } = {}) {
  const row = {};
  for (const k of ['is_active', 'channel_whatsapp', 'channel_instagram', 'primary_ig_only', 'pause_during_shifts']) {
    if (k in patch) row[k] = patch[k] === true;
  }
  if ('schedule' in patch) row.schedule = normalizeSchedule(patch.schedule);
  if ('model' in patch) {
    if (!ALLOWED_MODELS.includes(String(patch.model))) throw new Error('Geçersiz model');
    row.model = String(patch.model);
  }
  if ('effort' in patch) {
    if (!ALLOWED_EFFORTS.includes(String(patch.effort))) throw new Error('Geçersiz düşünme seviyesi');
    row.effort = String(patch.effort);
  }
  if ('kvkk_url' in patch) {
    const u = String(patch.kvkk_url || '').trim();
    if (u && !/^https:\/\/\S+$/i.test(u)) throw new Error('KVKK bağlantısı https:// ile başlamalı');
    row.kvkk_url = u || null;
  }
  if ('site_urls' in patch) {
    const list = Array.isArray(patch.site_urls)
      ? patch.site_urls
      : String(patch.site_urls || '').split(/\s+/);
    // Platform: yalnız onlinevipdershane.com; diğer kurumlar: kendi sitesi (ilk adresin alan adı)
    row.site_urls = sanitizeSiteUrls(list, platform ? undefined : null);
  }
  if ('consultant_user_ids' in patch) {
    row.consultant_user_ids = (Array.isArray(patch.consultant_user_ids) ? patch.consultant_user_ids : [])
      .map((x) => String(x || '').trim())
      .filter(Boolean)
      .slice(0, 50);
  }
  if ('slot_minutes' in patch) row.slot_minutes = clampInt(patch.slot_minutes, 15, 120, 30);
  if ('days_ahead' in patch) row.days_ahead = clampInt(patch.days_ahead, 1, 14, 3);
  if ('min_lead_minutes' in patch) row.min_lead_minutes = clampInt(patch.min_lead_minutes, 0, 24 * 60, 60);
  if ('max_bot_replies' in patch) row.max_bot_replies = clampInt(patch.max_bot_replies, 3, 50, 15);
  if ('debounce_seconds' in patch) row.debounce_seconds = clampInt(patch.debounce_seconds, 0, 30, 8);
  if ('extra_instructions' in patch) row.extra_instructions = String(patch.extra_instructions || '').slice(0, 4000);
  if ('tone_guide' in patch) {
    row.tone_guide = String(patch.tone_guide || '').slice(0, 8000);
    row.tone_guide_updated_at = new Date().toISOString();
  }
  return row;
}

export async function saveSettings(institutionId, patch = {}, actorId = null) {
  const inst = instKey(institutionId);
  const platform = inst === PLATFORM_PRIMARY_INSTITUTION_ID;
  const row = { ...sanitizeSettingsPatch(patch, { platform }), institution_id: inst, updated_by: actorId, updated_at: new Date().toISOString() };
  if (!platform && row.is_active === true) {
    // Diğer kurumlarda asistan, kurumun kendi sitesi ve KVKK metni olmadan açılmaz
    const current = await getSettings(inst);
    const kvkk = 'kvkk_url' in row ? row.kvkk_url : current.kvkk_url;
    const sites = 'site_urls' in row ? row.site_urls : current.site_urls;
    if (!kvkk) throw new Error('Asistanı açmak için kurumunuzun KVKK aydınlatma metni bağlantısını girin');
    if (!sites?.length) throw new Error('Asistanı açmak için kurumunuzun site adreslerini girin (bilgi tabanı bunlardan oluşur)');
  }
  let { error } = await supabaseAdmin.from(SETTINGS_TABLE).upsert(row, { onConflict: 'institution_id' });
  if (error && 'pause_during_shifts' in row && /pause_during_shifts/i.test(String(error.message || ''))) {
    // Sütun henüz yok (sql/2026-12-05-crm-ai-pause-during-shifts.sql): varsayılan "vardiyada sus" geçerli kalır
    const { pause_during_shifts: _omit, ...rest } = row;
    ({ error } = await supabaseAdmin.from(SETTINGS_TABLE).upsert(rest, { onConflict: 'institution_id' }));
  }
  if (error) {
    if (tableMissing(error)) throw new Error('Tablolar yok — sql/2026-11-19-crm-ai-sales-assistant.sql dosyasını çalıştırın');
    throw error;
  }
  await logEvent({ institutionId: inst, event: 'settings_saved', detail: { by: actorId, keys: Object.keys(row) } });
  return getSettings(inst);
}

/* ------------------------------------------------------------------ */
/* Oturum / log                                                        */
/* ------------------------------------------------------------------ */

export async function logEvent({ institutionId = null, conversationId = null, leadId = null, event, detail = null, usage = null }) {
  try {
    await supabaseAdmin.from(LOG_TABLE).insert({
      institution_id: institutionId,
      conversation_id: conversationId,
      lead_id: leadId,
      event,
      detail: usage
        ? {
            ...(detail || {}),
            usage: {
              input: Number(usage.input_tokens || 0),
              cache_read: Number(usage.cache_read_input_tokens || 0),
              cache_write: Number(usage.cache_creation_input_tokens || 0),
              output: Number(usage.output_tokens || 0)
            }
          }
        : detail,
      // Toplam okunan metin (tam ücretli + önbellekten + önbelleğe yazılan); kırılım detail.usage'da
      input_tokens: usage
        ? Number(usage.input_tokens || 0) + Number(usage.cache_read_input_tokens || 0) + Number(usage.cache_creation_input_tokens || 0)
        : null,
      output_tokens: usage ? Number(usage.output_tokens || 0) : null
    });
  } catch (e) {
    console.warn('[ai-assistant] log:', errorMessage(e));
  }
}

export async function getSession(conversationId) {
  const { data, error } = await supabaseAdmin
    .from(SESSION_TABLE)
    .select('*')
    .eq('conversation_id', conversationId)
    .maybeSingle();
  if (error) {
    if (tableMissing(error)) return null;
    throw error;
  }
  return data || null;
}

async function patchSession(conversationId, patch) {
  const { data, error } = await supabaseAdmin
    .from(SESSION_TABLE)
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('conversation_id', conversationId)
    .select('*')
    .maybeSingle();
  if (error) throw error;
  return data;
}

/* ------------------------------------------------------------------ */
/* Gelen mesaj → kuyruk                                                */
/* ------------------------------------------------------------------ */

async function runInBackground(task) {
  const p = Promise.resolve()
    .then(task)
    .catch((e) => console.warn('[ai-assistant] arka plan:', errorMessage(e)));
  try {
    const { waitUntil } = await import('@vercel/functions');
    waitUntil(p);
  } catch {
    /* Vercel dışı ortam: söz yine çalışır */
  }
  return p;
}

/**
 * Gelen müşteri mesajından hemen sonra çağrılır (webhook içinde, hızlı).
 * @returns {Promise<{queued:boolean, owns:boolean, reason:string}>}
 *   owns: bu konuşma AI asistanın sorumluluğunda — Otomatik Karşılama çalışmasın.
 */
export async function onInboundMessage({ conversation, body, messageType = null, quickReplyPayload = null }) {
  try {
    if (!conversation?.id || !String(body || '').trim()) return { queued: false, owns: false, reason: 'empty' };
    const settings = await getSettings(conversation.institution_id);
    if (settings.table_missing || settings.is_active !== true) return { queued: false, owns: false, reason: 'module_disabled' };
    const session = await getSession(conversation.id);
    const now = Date.now();
    const onShift = await agentsOnShift(settings, now);
    const decision = decideRun({ settings, conversation, session, now, lastInboundAt: new Date(now).toISOString(), onShift });
    /**
     * Yorum / takip butonu: cevabı yorum otomasyonu verir. Asistan yazmaz;
     * ama asistan bu sohbetin sahibiyse Otomatik Karşılama da araya girmesin.
     */
    const nonChat = nonChatInboundReason({ messageType, quickReplyPayload });
    if (nonChat) return { queued: false, owns: decision.run || Boolean(session), reason: nonChat };
    if (!decision.run) {
      if (session && !['outside_schedule', 'agents_on_shift'].includes(decision.reason)) {
        await logEvent({ institutionId: settings.institution_id, conversationId: conversation.id, leadId: conversation.lead_id, event: 'skipped', detail: { reason: decision.reason } });
      }
      return { queued: false, owns: Boolean(session), reason: decision.reason };
    }
    if (!isClaudeConfigured()) {
      await logEvent({ institutionId: settings.institution_id, conversationId: conversation.id, event: 'config_error', detail: { error: 'anthropic_api_key_missing' } });
      return { queued: false, owns: false, reason: 'api_key_missing' };
    }

    const pendingAt = new Date(now).toISOString();
    if (session) {
      await patchSession(conversation.id, { pending_at: pendingAt, lead_id: session.lead_id || conversation.lead_id || null });
    } else {
      const { error } = await supabaseAdmin.from(SESSION_TABLE).upsert(
        {
          conversation_id: conversation.id,
          institution_id: settings.institution_id,
          lead_id: conversation.lead_id || null,
          channel: String(conversation.channel || ''),
          state: 'active',
          pending_at: pendingAt
        },
        { onConflict: 'conversation_id' }
      );
      if (error) throw error;
      await logEvent({ institutionId: settings.institution_id, conversationId: conversation.id, leadId: conversation.lead_id, event: 'session_started' });
    }

    runInBackground(() => processConversation(conversation.id, { expectedPendingAt: pendingAt, waitSeconds: settings.debounce_seconds }));
    return { queued: true, owns: true, reason: 'queued' };
  } catch (e) {
    console.warn('[ai-assistant] gelen mesaj:', errorMessage(e));
    return { queued: false, owns: false, reason: 'error' };
  }
}

/** Temsilci sohbete elle yazdı → bot bu sohbette susar. */
export async function markAgentReplied(conversationId, actorId = null) {
  try {
    const session = await getSession(conversationId);
    if (!session || session.state === 'handover') return;
    await patchSession(conversationId, {
      state: 'handover',
      handover_at: new Date().toISOString(),
      handover_reason: 'agent_reply',
      handover_by: actorId,
      pending_at: null
    });
    await logEvent({ institutionId: session.institution_id, conversationId, leadId: session.lead_id, event: 'handover', detail: { reason: 'agent_reply' } });
  } catch (e) {
    console.warn('[ai-assistant] temsilci devri:', errorMessage(e));
  }
}

/* ------------------------------------------------------------------ */
/* İşleme                                                              */
/* ------------------------------------------------------------------ */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STALE_PROCESSING_MS = 3 * 60 * 1000;

/** İşlem hakkını alır: yalnız en son mesajın sahibi ve kilitsizse. */
async function claimSession(conversationId, expectedPendingAt) {
  const staleIso = new Date(Date.now() - STALE_PROCESSING_MS).toISOString();
  let q = supabaseAdmin
    .from(SESSION_TABLE)
    .update({ processing_at: new Date().toISOString(), pending_at: null, updated_at: new Date().toISOString() })
    .eq('conversation_id', conversationId)
    .or(`processing_at.is.null,processing_at.lt.${staleIso}`);
  q = expectedPendingAt ? q.eq('pending_at', expectedPendingAt) : q.not('pending_at', 'is', null);
  const { data, error } = await q.select('*').maybeSingle();
  if (error) throw error;
  return data || null;
}

async function loadMessages(conversationId, limit = 40) {
  const { data, error } = await supabaseAdmin
    .from('crm_messages')
    .select('id, sender_type, body, message_type, created_at, payload')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data || []).filter((m) => !m?.payload?.deleted_at).reverse();
}

/** Son işlenen müşteri mesajından sonra yeni müşteri mesajı geldi mi? */
async function hasNewerInbound(conversationId, afterIso) {
  if (!conversationId || !afterIso) return false;
  try {
    const { count } = await supabaseAdmin
      .from('crm_messages')
      .select('id', { count: 'exact', head: true })
      .eq('conversation_id', conversationId)
      .eq('sender_type', 'lead')
      .gt('created_at', afterIso);
    return Number(count || 0) > 0;
  } catch {
    return false;
  }
}

/** Bilgi tabanı bu süreden eskiyse kuyruk işi siteyi yeniden okur (kampanya / fiyat değişiklikleri). */
export const KB_REFRESH_HOURS = 6;

/**
 * Bilgi tabanı eskimiş kurumları yeniler (her çağrıda en fazla bir kurum).
 * Kuyruk işinden (her dakika) çağrılır; taze ise yalnız tek bir sorgu yapar.
 */
export async function refreshStaleKnowledgeBases({ now = Date.now(), maxAgeHours = KB_REFRESH_HOURS } = {}) {
  const { data: active, error } = await supabaseAdmin.from(SETTINGS_TABLE).select('institution_id').eq('is_active', true);
  if (error || !active?.length) return { refreshed: null };
  const cutoff = now - maxAgeHours * 3600000;
  for (const row of active) {
    const inst = row.institution_id;
    const { data: latest } = await supabaseAdmin
      .from(KB_TABLE)
      .select('fetched_at')
      .eq('institution_id', inst)
      .order('fetched_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const at = latest?.fetched_at ? Date.parse(latest.fetched_at) : 0;
    if (at && at > cutoff) continue;
    const result = await refreshKnowledgeBase(inst);
    return { refreshed: inst, ok: result.ok, failed: result.failed };
  }
  return { refreshed: null };
}

async function loadKnowledge(inst) {
  const [{ data: pages }, { data: tones }] = await Promise.all([
    supabaseAdmin.from(KB_TABLE).select('url, title, content').eq('institution_id', inst).eq('status', 'ok').order('url'),
    supabaseAdmin.from(TONE_TABLE).select('excerpt').eq('institution_id', inst).order('created_at', { ascending: false }).limit(6)
  ]);
  return { kbPages: pages || [], toneExcerpts: (tones || []).map((t) => t.excerpt) };
}

async function loadLead(leadId) {
  if (!leadId) return null;
  const { data } = await supabaseAdmin.from('registration_leads').select('*').eq('id', leadId).maybeSingle();
  return data || null;
}

/** Kanala göre düz metin gönderir. */
async function sendText(conversation, text) {
  const inbox = await import('./crm-inbox.js');
  const channel = String(conversation.channel || '').toLowerCase();
  if (channel === 'whatsapp') {
    await inbox.sendCrmWhatsAppText({ phone: conversation.contact_identifier, text, institutionId: conversation.institution_id });
  } else if (channel === 'instagram') {
    await inbox.sendCrmInstagramDm({ igScopedId: conversation.contact_identifier, text: text.slice(0, 1000), allowHumanAgentTag: false });
  } else {
    throw new Error(`unsupported_channel:${channel}`);
  }
  await inbox.upsertCrmMessage({
    channel: conversation.channel,
    contactIdentifier: conversation.contact_identifier,
    body: text,
    direction: 'outbound',
    senderType: 'bot',
    institutionId: conversation.institution_id,
    leadId: conversation.lead_id || null
  });
}

/** Instagram 1000 karakter sınırı: uzun yanıtı paragraf sınırından böler. */
export function splitForChannel(text, channel) {
  const limit = String(channel) === 'instagram' ? 950 : 3500;
  const out = [];
  let rest = String(text || '').trim();
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit);
    if (cut < limit * 0.5) cut = rest.lastIndexOf('. ', limit);
    if (cut < limit * 0.5) cut = limit;
    out.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * Konuşmayı işler: Claude yanıtını üretir, gönderir, kaydeder.
 * @param {string} conversationId
 * @param {{expectedPendingAt?:string, waitSeconds?:number}} opts
 */
export async function processConversation(conversationId, { expectedPendingAt = null, waitSeconds = 0 } = {}) {
  if (waitSeconds > 0) await sleep(waitSeconds * 1000);
  const claimed = await claimSession(conversationId, expectedPendingAt);
  if (!claimed) return { ran: false, reason: 'superseded_or_locked' };

  let session = claimed;
  let ctx = null;
  const release = async (patch = {}) => {
    try {
      session = await patchSession(conversationId, { processing_at: null, ...patch });
    } catch (e) {
      console.warn('[ai-assistant] kilit bırakma:', errorMessage(e));
    }
  };

  try {
    const { data: conversation } = await supabaseAdmin.from('crm_conversations').select('*').eq('id', conversationId).maybeSingle();
    if (!conversation) {
      await release();
      return { ran: false, reason: 'conversation_missing' };
    }
    const settings = await getSettings(conversation.institution_id);
    const inst = settings.institution_id;
    const messages = await loadMessages(conversationId, HISTORY_MAX_MESSAGES + 4);
    const last = messages[messages.length - 1];
    if (!last || last.sender_type !== 'lead') {
      await release();
      return { ran: false, reason: 'no_pending_customer_message' };
    }
    const runNow = Date.now();
    const decision = decideRun({
      settings,
      conversation,
      session,
      now: runNow,
      lastInboundAt: last.created_at,
      onShift: await agentsOnShift(settings, runNow)
    });
    if (!decision.run) {
      await release();
      await logEvent({ institutionId: inst, conversationId, leadId: conversation.lead_id, event: 'skipped', detail: { reason: decision.reason } });
      return { ran: false, reason: decision.reason };
    }

    // Model çağırmadan: cevap gerektirmeyen satırlar ve hazır cevaplar
    const pending = trailingCustomerMessages(messages);
    const pendingTexts = pending.map((m) => String(m.body || '')).filter((t) => !isNoiseInbound(t));
    if (pending.length && !pendingTexts.length) {
      await release();
      await logEvent({ institutionId: inst, conversationId, leadId: conversation.lead_id, event: 'skipped', detail: { reason: 'noise' } });
      return { ran: false, reason: 'noise' };
    }
    const hasPriorReply = Number(session.bot_reply_count || 0) > 0 || messages.some((m) => m.sender_type === 'bot' || m.sender_type === 'agent');
    let quick = matchQuickAnswer(await loadQuickAnswers(inst), { pendingTexts, hasPriorReply });
    if (quick && (await hasNewerInbound(conversationId, last.created_at))) {
      // Bu arada yeni mesaj geldi (ör. "5. sınıf"): hazır cevap o bilgiyi tekrar sorabilir, modele bırak
      quick = null;
    }
    if (quick) {
      if (!session.kvkk_notice_sent_at) {
        await sendText(conversation, buildKvkkNotice(settings.kvkk_url, await loadAssistantBrand(settings.institution_id, settings)));
        session = await patchSession(conversationId, { kvkk_notice_sent_at: new Date().toISOString() });
      }
      const qText = formatForChannel(String(quick.answer).trim(), conversation.channel);
      for (const part of splitForChannel(qText, conversation.channel)) await sendText(conversation, part);
      await release({
        bot_reply_count: Number(session.bot_reply_count || 0) + 1,
        last_processed_at: new Date().toISOString(),
        lead_id: conversation.lead_id || session.lead_id || null
      });
      await bumpQuickAnswer(quick.id);
      await logEvent({ institutionId: inst, conversationId, leadId: conversation.lead_id, event: 'quick_answer', detail: { quick_answer_id: quick.id } });
      if (session?.pending_at && session.state !== 'handover') return processConversation(conversationId, {});
      return { ran: true, reason: 'quick_answer' };
    }

    const lead = await loadLead(conversation.lead_id || session.lead_id);
    ctx = {
      conversation,
      settings,
      session,
      lead,
      collected: { ...(session.collected || {}) },
      allowedSlots: [],
      handedOver: false,
      booked: null
    };

    // Önce yanıt üretilir: Claude çalışmazsa müşteriye yarım (yalnız KVKK) mesaj gitmesin
    const result = await generateReply({ ctx, messages, execute: (name, input) => executeTool(ctx, name, input) });

    // İlk yanıt: bot olduğunu ve KVKK aydınlatmasını bildir (sabit metin, modele bırakılmaz)
    if (!session.kvkk_notice_sent_at) {
      await sendText(conversation, buildKvkkNotice(settings.kvkk_url, await loadAssistantBrand(settings.institution_id, settings)));
      session = await patchSession(conversationId, { kvkk_notice_sent_at: new Date().toISOString() });
      ctx.session = session;
    }

    let text = result.text;
    if (!text || result.stopReason === 'refusal') {
      text = HANDOVER_REPLY;
      if (!ctx.handedOver) await doHandover(ctx, result.stopReason === 'refusal' ? 'model_refusal' : 'empty_reply');
    }
    text = formatForChannel(text, conversation.channel);
    for (const part of splitForChannel(text, conversation.channel)) await sendText(conversation, part);

    await release({
      bot_reply_count: Number(session.bot_reply_count || 0) + 1,
      last_processed_at: new Date().toISOString(),
      collected: ctx.collected,
      lead_id: conversation.lead_id || session.lead_id || null
    });
    await logEvent({
      institutionId: inst,
      conversationId,
      leadId: conversation.lead_id,
      event: 'replied',
      detail: { stop_reason: result.stopReason, tools: result.toolCalls.map((t) => t.name), model: result.model || settings.model },
      usage: result.usage
    });

    if (ctx.booked || ctx.handedOver) {
      await writeSummary(ctx).catch((e) => console.warn('[ai-assistant] özet:', errorMessage(e)));
    }

    // İşlem sürerken yeni mesaj geldiyse hemen bir tur daha
    if (session?.pending_at && session.state !== 'handover') {
      return processConversation(conversationId, {});
    }
    return { ran: true, reason: 'replied' };
  } catch (e) {
    await release();
    await logEvent({ institutionId: session?.institution_id, conversationId, leadId: session?.lead_id, event: 'error', detail: { error: errorMessage(e) } });
    console.warn('[ai-assistant] işleme:', errorMessage(e));
    /**
     * Claude servisi hatası (kredi bitti, anahtar, yoğunluk): müşteriye "danışman
     * arayacak" yazıp konuşmayı kalıcı devretmek yerine eski Otomatik Karşılama
     * cevap verir, yöneticiler uyarılır; servis düzelince asistan kaldığı yerden sürer.
     */
    const serviceError = classifyAiServiceError(e);
    if (ctx && !ctx.handedOver && serviceError) {
      await handleServiceOutage(ctx, serviceError, e).catch((e2) => console.warn('[ai-assistant] servis kesintisi:', errorMessage(e2)));
      return { ran: false, reason: 'service_unavailable', error: errorMessage(e) };
    }
    // Müşteri cevapsız kalmasın: kibar devir mesajı + ekibe bildirim (bir kez)
    if (ctx && !ctx.handedOver) {
      try {
        await sendText(ctx.conversation, HANDOVER_REPLY);
        await doHandover(ctx, 'ai_error');
      } catch (e2) {
        console.warn('[ai-assistant] hata sonrası devir:', errorMessage(e2));
      }
    }
    return { ran: false, reason: 'error', error: errorMessage(e) };
  }
}

/** Claude'a giden istek (test sohbeti de bunu kullanır). */
export async function generateReply({ ctx, messages, execute, create = claudeCreate }) {
  const { settings, conversation, session, lead } = ctx;
  const { kbPages, toneExcerpts } = await loadKnowledge(settings.institution_id);
  const brand = await loadAssistantBrand(settings.institution_id, settings);
  const system = buildStaticSystemPrompt({
    brand,
    kbPages: selectKbPages(kbPages, kbQueryFromMessages(messages, ctx.collected)),
    toneGuide: settings.tone_guide,
    toneExcerpts,
    extraInstructions: settings.extra_instructions
  });
  const history = historyToMessages(messages, { maxMessages: HISTORY_MAX_MESSAGES });
  if (!history.length) return { text: '', stopReason: 'empty_history', usage: {}, toolCalls: [] };
  const contactPhone =
    String(conversation.channel) === 'whatsapp' && !isWhatsAppBsuid(conversation.contact_identifier)
      ? displayTrPhone(conversation.contact_identifier)
      : '';
  const dynamic = buildDynamicContext({
    channel: conversation.channel,
    contactName: conversation.contact_name || lead?.full_name || '',
    contactPhone,
    phoneHidden:
      String(conversation.channel) === 'whatsapp' && isWhatsAppBsuid(conversation.contact_identifier),
    // Reklamdan geldiyse reklam notu; değilse boş (eski davranış)
    adContext: buildAdContextLine(conversation.ad_source_data),
    collected: ctx.collected,
    appointmentLabel: session?.appointment_at ? slotLabel(session.appointment_at) : '',
    botReplyCount: Number(session?.bot_reply_count || 0),
    maxBotReplies: Number(settings.max_bot_replies || 15)
  });
  const lastCustomer = [...messages].reverse().find((m) => m?.sender_type === 'lead');
  const model = pickReplyModel({
    settingsModel: settings.model || DEFAULT_MODEL,
    collected: ctx.collected,
    session,
    lastCustomerText: lastCustomer?.body || '',
    cheapModel: process.env.CRM_AI_CHEAP_MODEL ?? CHEAP_MODEL
  });
  const isCheap = model !== (settings.model || DEFAULT_MODEL);
  const result = await runAssistantLoop({
    create,
    executeTool: execute,
    maxIterations: ASSISTANT_MAX_ITERATIONS,
    params: {
      model,
      max_tokens: REPLY_MAX_TOKENS,
      // Haiku'da effort ayarı yok; yalnız ana modele gönderilir
      ...(isCheap ? {} : { output_config: { effort: settings.effort || 'low' } }),
      system: systemBlocksForCache(system),
      tools: ASSISTANT_TOOLS,
      messages: [...history, { role: 'system', content: dynamic }]
    }
  });
  return { ...result, model };
}

/* ------------------------------------------------------------------ */
/* Hazır cevaplar (model çağrılmaz)                                    */
/* ------------------------------------------------------------------ */

export async function loadQuickAnswers(inst) {
  try {
    const { data, error } = await supabaseAdmin
      .from(QUICK_TABLE)
      .select('id, patterns, answer, first_message_only, is_active')
      .eq('institution_id', inst)
      .eq('is_active', true);
    if (error) {
      if (!tableMissing(error)) console.warn('[ai-assistant] hazır cevap:', errorMessage(error));
      return [];
    }
    return data || [];
  } catch (e) {
    console.warn('[ai-assistant] hazır cevap:', errorMessage(e));
    return [];
  }
}

async function bumpQuickAnswer(id) {
  try {
    const { data } = await supabaseAdmin.from(QUICK_TABLE).select('hit_count').eq('id', id).maybeSingle();
    await supabaseAdmin
      .from(QUICK_TABLE)
      .update({ hit_count: Number(data?.hit_count || 0) + 1, last_hit_at: new Date().toISOString() })
      .eq('id', id);
  } catch (e) {
    console.warn('[ai-assistant] hazır cevap sayaç:', errorMessage(e));
  }
}

export function sanitizeQuickAnswer(input = {}) {
  const patterns = (Array.isArray(input.patterns) ? input.patterns : String(input.patterns || '').split('\n'))
    .map((p) => String(p || '').trim())
    .filter(Boolean)
    .slice(0, 30)
    .map((p) => p.slice(0, 300));
  const answer = String(input.answer || '').trim().slice(0, 3000);
  if (!patterns.length) throw new Error('En az bir müşteri mesajı yazın');
  if (!answer) throw new Error('Cevap metni boş olamaz');
  return {
    patterns,
    answer,
    first_message_only: input.first_message_only !== false,
    is_active: input.is_active !== false
  };
}

/* ------------------------------------------------------------------ */
/* Araçlar                                                             */
/* ------------------------------------------------------------------ */

/**
 * Şu an temsilci vardiyası var mı? (crm_agent_shifts — Vardiya ekranı)
 * Ayar kapalıysa sorgu yapılmaz. Okunamazsa false: asistanın eski davranışı korunur.
 */
const shiftCache = new Map();
export async function agentsOnShift(settings, now = Date.now()) {
  if (settings?.pause_during_shifts === false) return false;
  const inst = settings?.institution_id;
  try {
    let hit = shiftCache.get(inst);
    if (!hit || now - hit.at > 60_000) {
      const { data, error } = await supabaseAdmin
        .from('crm_agent_shifts')
        .select('user_id, day_of_week, start_time, end_time, is_active')
        .or(`institution_id.eq.${inst},institution_id.is.null`)
        .eq('is_active', true);
      if (error) throw error;
      hit = { at: now, shifts: data || [] };
      shiftCache.set(inst, hit);
    }
    return isWithinAnyShift(hit.shifts, now);
  } catch (e) {
    console.warn('[ai-assistant] vardiya okunamadı:', errorMessage(e));
    return false;
  }
}

async function loadSlotInputs(settings) {
  const inst = settings.institution_id;
  const from = new Date().toISOString();
  const to = new Date(Date.now() + (Number(settings.days_ahead || 3) + 2) * 86400000).toISOString();
  const [{ data: shifts }, { data: tasks }] = await Promise.all([
    supabaseAdmin
      .from('crm_agent_shifts')
      .select('user_id, day_of_week, start_time, end_time, is_active')
      .or(`institution_id.eq.${inst},institution_id.is.null`)
      .eq('is_active', true),
    supabaseAdmin
      .from('registration_tasks')
      .select('assigned_to, due_at, status')
      .eq('status', 'pending')
      .eq('task_type', 'call_parent')
      .gte('due_at', from)
      .lte('due_at', to)
  ]);
  return { shifts: shifts || [], busyTasks: tasks || [] };
}

export async function freeSlotsFor(settings, now = Date.now(), { part = '' } = {}) {
  const { shifts, busyTasks } = await loadSlotInputs(settings);
  return {
    busyTasks,
    slots: computeFreeSlots({
      shifts,
      busyTasks,
      consultantIds: settings.consultant_user_ids,
      now,
      slotMinutes: settings.slot_minutes,
      daysAhead: settings.days_ahead,
      minLeadMinutes: settings.min_lead_minutes,
      latestStartMinute: SLOT_LATEST_START_MINUTE,
      part
    })
  };
}

async function executeTool(ctx, name, input) {
  if (name === 'save_lead_info') {
    ctx.collected = mergeCollected(ctx.collected, input);
    await updateLeadFields(ctx, ctx.collected);
    await patchSession(ctx.conversation.id, { collected: ctx.collected });
    return 'Kaydedildi.';
  }
  if (name === 'get_available_slots') {
    const part = String(input?.zaman_dilimi || '');
    let { slots } = await freeSlotsFor(ctx.settings, Date.now(), { part });
    if (!slots.length && part) {
      const all = (await freeSlotsFor(ctx.settings)).slots;
      ctx.allowedSlots = all;
      if (all.length) {
        return `İstenen zaman diliminde boş saat yok. Kişiye bunu söyle ve şu saatleri öner: ${JSON.stringify(all.map((s) => ({ start_iso: s.start_iso, label: s.label })))}`;
      }
    }
    // Önceki listedeki saatler de geçerli kalır (kişi önceki seçeneklerden birini seçebilir)
    const prev = Array.isArray(ctx.allowedSlots) ? ctx.allowedSlots : [];
    ctx.allowedSlots = [...slots, ...prev.filter((p) => !slots.some((s) => s.start_iso === p.start_iso))];
    if (!slots.length) {
      return 'Önümüzdeki günlerde boş saat bulunamadı. Müşteriye danışmanın en kısa sürede arayacağını söyle ve book_callback çağırma; bilgileri save_lead_info ile kaydet ve handover_to_human çağır.';
    }
    return JSON.stringify(slots.map((s) => ({ start_iso: s.start_iso, label: s.label })));
  }
  if (name === 'book_callback') {
    if (ctx.session?.appointment_task_id) return `Bu kişi için randevu zaten var: ${slotLabel(ctx.session.appointment_at)}. Yeni randevu açılmadı.`;
    if (!ctx.allowedSlots.length) {
      // Saat önceki turda (belki zaman dilimiyle) sunulmuş olabilir: tüm dilimlerin saatleri geçerli
      const lists = await Promise.all(['', ...SLOT_PARTS].map((part) => freeSlotsFor(ctx.settings, Date.now(), { part })));
      const seen = new Map();
      for (const { slots } of lists) for (const s of slots) if (!seen.has(s.start_iso)) seen.set(s.start_iso, s);
      ctx.allowedSlots = [...seen.values()];
    }
    const v = validateBooking(input, {
      allowedStarts: ctx.allowedSlots.map((s) => s.start_iso),
      // Numarası gizli kişide (BSUID) telefon yok; randevu için numara kişiden istenir.
      fallbackPhone:
        String(ctx.conversation.channel) === 'whatsapp' && !isWhatsAppBsuid(ctx.conversation.contact_identifier)
          ? ctx.conversation.contact_identifier
          : ''
    });
    if (!v.ok) return `Randevu oluşturulmadı: ${v.errors.join('; ')}. Eksik bilgiyi müşteriden iste ya da get_available_slots ile güncel saatleri al.`;
    return bookCallback(ctx, v.value);
  }
  if (name === 'handover_to_human') {
    await doHandover(ctx, String(input?.reason || 'model_handover').slice(0, 300));
    return 'Konuşma insan temsilciye devredildi. Müşteriye danışmanımızın en kısa sürede dönüş yapacağını kısa ve nazik bir dille söyle; yeni soru sorma.';
  }
  throw new Error(`Bilinmeyen araç: ${name}`);
}

/** Lead kartına toplanan bilgileri yazar (boş alanların üzerine; mevcut veriyi ezmez). */
async function updateLeadFields(ctx, collected) {
  const lead = ctx.lead;
  if (!lead?.id) return;
  const patch = { updated_at: new Date().toISOString() };
  if (collected.student_name && (!lead.full_name || lead.full_name === ctx.conversation.contact_name)) {
    patch.full_name = collected.student_name;
  }
  if (collected.parent_name && !lead.parent_full_name) patch.parent_full_name = collected.parent_name;
  const code = gradeProgramCode(collected.grade, collected.target);
  if (code && (!lead.grade_program || lead.grade_program === 'unspecified')) patch.grade_program = code;
  if (collected.interest && !lead.interested_package) patch.interested_package = collected.interest.slice(0, 200);
  const { error } = await supabaseAdmin.from('registration_leads').update(patch).eq('id', lead.id);
  if (error) console.warn('[ai-assistant] lead alanları:', error.message);
  else Object.assign(lead, patch);

  // Telefon ayrı: (kurum, normalized_phone) tekil — çakışırsa sessizce atlanır
  const phone = collected.parent_phone || collected.phone;
  if (phone && !lead.phone) {
    const { error: pErr } = await supabaseAdmin
      .from('registration_leads')
      .update({ phone, normalized_phone: `0${phone.slice(2)}` })
      .eq('id', lead.id);
    if (!pErr) lead.phone = phone;
  }
}

async function bookCallback(ctx, b) {
  const { conversation, settings } = ctx;
  const slot = ctx.allowedSlots.find((s) => s.start_iso === b.start_iso);
  const { busyTasks } = await loadSlotInputs(settings);
  const freeNow = (slot?.user_ids || []).filter(
    (uid) =>
      !busyTasks.some((t) => String(t.assigned_to) === uid && Date.parse(t.due_at) >= Date.parse(b.start_iso) && Date.parse(t.due_at) < Date.parse(b.start_iso) + settings.slot_minutes * 60000)
  );
  // Öğretmene özel adayı danışman değil, reklamın öğretmeni arar
  const consultant =
    conversation.is_exclusive && conversation.assigned_user_id
      ? String(conversation.assigned_user_id)
      : pickConsultant(freeNow, busyTasks);
  if (!consultant) return 'Bu saat az önce doldu. get_available_slots ile güncel saatleri alıp yeni seçenek sun.';

  ctx.collected = mergeCollected(ctx.collected, b);
  const leadId = ctx.lead?.id || null;
  // Öğrenci adı artık sorulmuyor; başlıklarda yoksa veli adı kullanılır.
  const who = b.student_name || (b.parent_name ? `Veli ${b.parent_name}` : 'Aday');
  const label = slotLabel(b.start_iso);
  const lines = [
    `Kaynak: AI satış asistanı (${conversation.channel})`,
    `Öğrenci: ${b.student_name || '—'} · ${b.grade} · Hedef: ${b.target}`,
    `Aranacak: ${displayTrPhone(b.parent_phone || b.phone)}${b.parent_name ? ` (veli ${b.parent_name})` : ''}`,
    b.is_minor ? 'Öğrenci 18 yaşından küçük — görüşme veliyle yapılmalı.' : '',
    b.parent_phone && b.phone && b.parent_phone !== b.phone ? `Öğrenci tel: ${displayTrPhone(b.phone)}` : '',
    b.notes ? `Not: ${b.notes}` : '',
    `Sohbet: /crm/inbox?c=${conversation.id}`
  ].filter(Boolean);

  const { data: task, error } = await supabaseAdmin
    .from('registration_tasks')
    .insert({
      lead_id: leadId,
      institution_id: settings.institution_id,
      assigned_to: consultant,
      title: `AI randevu – ${who} (${b.grade}, ${b.target}) – ${label}`.slice(0, 300),
      description: lines.join('\n'),
      task_type: 'call_parent',
      priority: 'high',
      status: 'pending',
      due_at: b.start_iso,
      // created_by users(id)'ye bağlı: 'ai-assistant' yazılırsa kayıt reddediliyordu (randevu hiç oluşmuyordu).
      // AI randevusu deduplication_key 'ai-callback:' önekinden tanınır.
      created_by: null,
      deduplication_key: `ai-callback:${leadId || conversation.id}:${b.start_iso}`,
      auto_generated: true
    })
    .select('id')
    .maybeSingle();
  if (error) {
    if (/duplicate|unique/i.test(error.message || '')) return `Bu saat için randevu zaten oluşturulmuş: ${label}.`;
    throw error;
  }

  await updateLeadFields(ctx, ctx.collected);
  if (leadId) await advanceLeadStage(ctx, { consultant, startIso: b.start_iso, label });

  ctx.session = await patchSession(conversation.id, {
    appointment_task_id: task?.id || null,
    appointment_at: b.start_iso,
    appointment_user_id: consultant,
    collected: ctx.collected,
    state: 'completed'
  });
  ctx.booked = { label, consultant, taskId: task?.id };

  await notifyUsers([consultant], {
    title: `📞 AI randevu: ${label}`,
    body: `${who} (${b.grade}, ${b.target}) — ${displayTrPhone(b.parent_phone || b.phone)}`,
    conversation,
    institutionId: settings.institution_id
  });
  const wa = await notifyConsultantWhatsApp({ settings, conversation, consultant, taskId: task?.id, label, booking: b });
  await logEvent({ institutionId: settings.institution_id, conversationId: conversation.id, leadId, event: 'appointment_booked', detail: { start_iso: b.start_iso, consultant, task_id: task?.id, wa_status: wa.status, wa_error: wa.error || null } });
  return `Randevu oluşturuldu: ${label}. Danışman bu saatte ${displayTrPhone(b.parent_phone || b.phone)} numarasını arayacak. Müşteriye saati ve numarayı teyit et, teşekkür et.`;
}

const CHANNEL_LABELS = { whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook' };

/** Randevu atanan danışmana WhatsApp (personel uyarı hattı) mesajı. Hata randevuyu bozmaz. */
async function notifyConsultantWhatsApp({ settings, conversation, consultant, taskId, label, booking: b }) {
  try {
    const { sendStaffAlert } = await import('./crm-staff-alerts.js');
    const phone = displayTrPhone(b.parent_phone || b.phone);
    const who = [b.parent_name ? `Veli ${b.parent_name}` : '', b.student_name ? `öğrenci ${b.student_name}` : '']
      .filter(Boolean)
      .join(', ');
    return await sendStaffAlert({
      institutionId: settings.institution_id,
      userId: consultant,
      eventType: 'ai_appointment',
      dedupeKey: `ai_appointment:${taskId || conversation.id}`,
      summary: `🤖 AI asistan sizin için randevu ayarladı: ${label}`,
      detail: `takviminize alarm eklendi. Aranacak tel: ${phone} · ${who || 'Aday'} (${[b.grade, b.target].filter(Boolean).join(', ')}) · ${CHANNEL_LABELS[conversation.channel] || conversation.channel}`,
      // Randevu iş saatinde verilir; gece verilen randevu da sabaha kalmadan bildirilsin
      ignoreQuiet: true
    });
  } catch (e) {
    console.warn('[ai-assistant] danışman WhatsApp bildirimi:', errorMessage(e));
    return { status: 'failed', error: errorMessage(e) };
  }
}

async function advanceLeadStage(ctx, { consultant, startIso, label }) {
  const lead = ctx.lead;
  const patch = {
    next_action_at: startIso,
    next_action_type: 'call_parent',
    last_contact_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };
  if (!lead.assigned_user_id) patch.assigned_user_id = consultant;
  const early = !lead.stage || ['new_lead', 'no_response'].includes(String(lead.stage));
  if (early) patch.stage = 'first_contact_pending';
  const { error } = await supabaseAdmin.from('registration_leads').update(patch).eq('id', lead.id);
  if (error) {
    console.warn('[ai-assistant] lead aşaması:', error.message);
    return;
  }
  if (early) {
    await supabaseAdmin
      .from('registration_stage_history')
      .insert({
        lead_id: lead.id,
        old_primary_status: lead.primary_status || null,
        new_primary_status: lead.primary_status || null,
        old_stage: lead.stage || null,
        new_stage: 'first_contact_pending',
        reason: `AI asistan danışman araması planladı (${label})`,
        changed_by: null // users(id) FK; AI olduğu reason metninden anlaşılır
      })
      .then(({ error: e }) => e && console.warn('[ai-assistant] aşama geçmişi:', e.message));
  }
  Object.assign(lead, patch);
}

async function doHandover(ctx, reason) {
  const { conversation, settings } = ctx;
  ctx.handedOver = true;
  ctx.session = await patchSession(conversation.id, {
    state: 'handover',
    handover_at: new Date().toISOString(),
    handover_reason: reason,
    handover_by: BOT_AUTHOR_ID,
    collected: ctx.collected
  });
  const recipients = conversation.assigned_user_id ? [String(conversation.assigned_user_id)] : await adminUserIds(conversation.institution_id);
  await notifyUsers(recipients, {
    title: '🙋 AI asistan konuşmayı devretti',
    body: `${conversation.contact_name || 'Aday'}: ${reason}`,
    conversation,
    institutionId: settings.institution_id
  });
  await logEvent({ institutionId: settings.institution_id, conversationId: conversation.id, leadId: conversation.lead_id, event: 'handover', detail: { reason, by: 'ai' } });
}

const SERVICE_ERROR_TEXT = {
  billing: 'Anthropic hesabında kredi bitti — console.anthropic.com → Plans & Billing’den kredi yükleyin.',
  auth: 'ANTHROPIC_API_KEY geçersiz ya da yetkisiz — Vercel’deki anahtarı kontrol edin.',
  rate_limit: 'Anthropic istek sınırına takıldı.',
  overloaded: 'Claude servisi şu an yoğun.',
  server: 'Claude servisinde geçici hata.',
  network: 'Claude servisine bağlanılamadı.'
};

/**
 * Claude geçici olarak kullanılamıyor: bu mesaja Otomatik Karşılama cevap verir
 * (açıksa), konuşma devredilmez; yöneticilere en fazla saatte bir uyarı gider.
 */
async function handleServiceOutage(ctx, kind, err) {
  const { conversation, settings } = ctx;
  const inst = settings.institution_id;
  try {
    const messages = await loadMessages(conversation.id);
    const lastLead = [...messages].reverse().find((m) => m.sender_type === 'lead');
    if (lastLead?.body) {
      const { runAutoGreetingFlow } = await import('./crm-auto-greeting.js');
      const r = await runAutoGreetingFlow({ conversation, body: lastLead.body });
      await logEvent({ institutionId: inst, conversationId: conversation.id, leadId: conversation.lead_id, event: 'fallback_greeting', detail: { kind, ran: r?.ran === true, reason: r?.reason || null } });
    }
  } catch (e) {
    console.warn('[ai-assistant] yedek karşılama:', errorMessage(e));
  }

  // Aynı sorun için saatte en fazla bir uyarı
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { data: recent } = await supabaseAdmin
    .from(LOG_TABLE)
    .select('id')
    .eq('institution_id', inst)
    .eq('event', 'service_alert')
    .gte('created_at', since)
    .limit(1);
  if (recent?.length) return;
  await logEvent({ institutionId: inst, conversationId: conversation.id, event: 'service_alert', detail: { kind, error: errorMessage(err).slice(0, 300) } });
  await notifyUsers(await adminUserIds(conversation.institution_id), {
    title: '⚠️ AI asistan yanıt veremiyor',
    body: `${SERVICE_ERROR_TEXT[kind] || 'Claude servisine ulaşılamıyor.'} Bu sürede gelen mesajlara Otomatik Karşılama cevap veriyor.`,
    conversation,
    institutionId: inst
  });
}

async function adminUserIds(institutionId) {
  const { data } = await supabaseAdmin
    .from('users')
    .select('id, role, roles, is_active')
    .or(`institution_id.eq.${instKey(institutionId)},role.eq.super_admin`)
    .limit(200);
  return (data || [])
    .filter((u) => u.is_active !== false)
    .filter((u) => (Array.isArray(u.roles) && u.roles.length ? u.roles : [u.role]).some((r) => ['admin', 'super_admin'].includes(String(r))))
    .map((u) => String(u.id));
}

async function notifyUsers(userIds, { title, body, conversation, institutionId }) {
  try {
    const { createCrmNotification, conversationLink } = await import('./crm-notify.js');
    for (const uid of [...new Set(userIds || [])]) {
      await createCrmNotification({
        userId: uid,
        title,
        body,
        link: conversationLink(conversation.id),
        priority: 'high',
        institutionId,
        tag: `ai-${conversation.id}`
      });
    }
  } catch (e) {
    console.warn('[ai-assistant] bildirim:', errorMessage(e));
  }
}

/* ------------------------------------------------------------------ */
/* Özet → lead kartı                                                   */
/* ------------------------------------------------------------------ */

export async function summarizeMessages(messages, settings, create = claudeCreate) {
  const transcript = messages
    .filter((m) => String(m.body || '').trim())
    .slice(-24)
    .map((m) => `${m.sender_type === 'lead' ? 'Müşteri' : m.sender_type === 'bot' ? 'Asistan' : 'Temsilci'}: ${String(m.body).slice(0, 400)}`)
    .join('\n');
  const res = await create({
    model: DEFAULT_MODEL,
    max_tokens: SIDE_TASK_MAX_TOKENS,
    output_config: { effort: 'low' },
    system:
      'CRM için satış görüşmesi özeti yaz. Türkçe, en fazla 6 kısa madde: kim (öğrenci/veli, sınıf, hedef), ne istedi, itirazlar/soru işaretleri, verilen bilgiler, sonuç (randevu saati veya devir nedeni), danışmana öneri. Uydurma bilgi ekleme.',
    messages: [{ role: 'user', content: transcript || '(boş)' }]
  });
  return (res.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

async function writeSummary(ctx) {
  const { conversation, settings } = ctx;
  const messages = await loadMessages(conversation.id, 80);
  const summary = await summarizeMessages(messages, settings);
  if (!summary) return;
  await patchSession(conversation.id, { summary });
  await supabaseAdmin
    .from('crm_conversation_notes')
    .insert({ conversation_id: conversation.id, author_user_id: BOT_AUTHOR_ID, body: `🤖 AI asistan özeti\n${summary}` })
    .then(({ error }) => error && console.warn('[ai-assistant] not:', error.message));
  const leadId = ctx.lead?.id || conversation.lead_id;
  if (leadId) {
    await supabaseAdmin
      .from('registration_interactions')
      .insert({
        lead_id: leadId,
        institution_id: settings.institution_id,
        interaction_type: conversation.channel === 'whatsapp' ? 'whatsapp' : 'other',
        interaction_at: new Date().toISOString(),
        title: ctx.booked ? `AI asistan: randevu ${ctx.booked.label}` : 'AI asistan: konuşma devredildi',
        description: summary,
        result: ctx.booked ? 'appointment_booked' : 'handover',
        next_action_type: ctx.booked ? 'call_parent' : null,
        next_action_at: ctx.session?.appointment_at || null,
        created_by: null // users(id) FK; başlık 'AI asistan:' ile başlar
      })
      .then(({ error }) => error && console.warn('[ai-assistant] etkileşim:', error.message));
  }
}

/* ------------------------------------------------------------------ */
/* Panel işlemleri                                                     */
/* ------------------------------------------------------------------ */

/** "İnsana devret" butonu */
export async function handoverConversation(conversationId, { actorId = null, reason = 'manual' } = {}) {
  const { data: conversation } = await supabaseAdmin.from('crm_conversations').select('*').eq('id', conversationId).maybeSingle();
  if (!conversation) return { ok: false, error: 'conversation_not_found' };
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin.from(SESSION_TABLE).upsert(
    {
      conversation_id: conversationId,
      institution_id: instKey(conversation.institution_id),
      lead_id: conversation.lead_id || null,
      channel: String(conversation.channel || ''),
      state: 'handover',
      handover_at: now,
      handover_reason: reason,
      handover_by: actorId,
      pending_at: null,
      updated_at: now
    },
    { onConflict: 'conversation_id' }
  );
  if (error) throw error;
  await logEvent({ institutionId: instKey(conversation.institution_id), conversationId, leadId: conversation.lead_id, event: 'handover', detail: { reason, by: actorId } });
  return { ok: true };
}

/** Botu bu sohbette yeniden başlat */
export async function resumeConversation(conversationId, { actorId = null } = {}) {
  const session = await getSession(conversationId);
  if (!session) return { ok: false, error: 'session_not_found' };
  await patchSession(conversationId, { state: 'active', handover_at: null, handover_reason: null, handover_by: null, bot_reply_count: 0 });
  await logEvent({ institutionId: session.institution_id, conversationId, leadId: session.lead_id, event: 'resumed', detail: { by: actorId } });
  return { ok: true };
}

/** Siteyi çekip bilgi tabanını yeniler. */
export async function refreshKnowledgeBase(institutionId, { fetchImpl = fetch } = {}) {
  const settings = await getSettings(institutionId);
  const inst = settings.institution_id;
  const platform = isPlatformInst(inst);
  const urls = platform
    ? sanitizeSiteUrls(settings.site_urls?.length ? settings.site_urls : DEFAULT_SITE_URLS)
    : sanitizeSiteUrls(settings.site_urls || [], null);
  const results = [];
  const queue = [...urls];
  async function worker() {
    while (queue.length) {
      const url = queue.shift();
      const row = { institution_id: inst, url, fetched_at: new Date().toISOString() };
      try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 15000);
        const res = await fetchImpl(url, { signal: ctl.signal, headers: { 'User-Agent': 'CRM-KnowledgeBot/1.0', Accept: 'text/html' } });
        clearTimeout(timer);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const { title, text } = htmlToText(await res.text());
        if (text.length < 80) throw new Error('sayfa boş görünüyor');
        const { createHash } = await import('node:crypto');
        Object.assign(row, { title, content: text.slice(0, 40000), content_hash: createHash('sha256').update(text).digest('hex'), status: 'ok', error: null });
      } catch (e) {
        Object.assign(row, { status: 'error', error: errorMessage(e).slice(0, 300) });
      }
      results.push(row);
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  for (const row of results) {
    // Hata alan sayfanın eski içeriği korunur
    const patch = row.status === 'ok' ? row : { institution_id: row.institution_id, url: row.url, status: 'error', error: row.error, fetched_at: row.fetched_at };
    const { error } = await supabaseAdmin.from(KB_TABLE).upsert(patch, { onConflict: 'institution_id,url' });
    if (error) throw error;
  }
  // Listeden çıkarılan adresler bilgi tabanından da silinir
  const { data: existing } = await supabaseAdmin.from(KB_TABLE).select('id, url').eq('institution_id', inst);
  const stale = (existing || []).filter((r) => !urls.includes(r.url)).map((r) => r.id);
  if (stale.length) await supabaseAdmin.from(KB_TABLE).delete().in('id', stale);
  const ok = results.filter((r) => r.status === 'ok').length;
  await logEvent({ institutionId: inst, event: 'kb_refreshed', detail: { ok, failed: results.length - ok } });
  return { ok, failed: results.length - ok, pages: results.map((r) => ({ url: r.url, title: r.title || null, status: r.status, error: r.error || null, chars: r.content?.length || 0 })) };
}

/** Sohbet dışa aktarımı yükler (anonimleştirilmiş örnek olarak saklanır). */
export async function addToneSource(institutionId, { fileName, content, businessAuthor = '' }, actorId = null) {
  const inst = instKey(institutionId);
  const parsed = parseChatExport(fileName, content);
  if (parsed.messages.length < 4) throw new Error('Dosyada yeterli mesaj bulunamadı (WhatsApp .txt veya Instagram message_1.json yükleyin)');
  const { excerpt, businessAuthor: biz, messageCount } = buildToneExcerpt(parsed.messages, { businessAuthor });
  const { data, error } = await supabaseAdmin
    .from(TONE_TABLE)
    .insert({ institution_id: inst, file_name: String(fileName || '').slice(0, 200), source_kind: parsed.kind, message_count: messageCount, excerpt, created_by: actorId })
    .select('id, file_name, source_kind, message_count, created_at')
    .maybeSingle();
  if (error) throw error;
  await logEvent({ institutionId: inst, event: 'tone_uploaded', detail: { file: fileName, messages: messageCount, business_author_detected: Boolean(biz) } });
  return { ...data, business_author: biz };
}

/** Yüklenen örneklerden ton rehberi üretir (Claude). Yönetici panelde düzenleyebilir. */
export async function rebuildToneGuide(institutionId, actorId = null, create = claudeCreate) {
  const settings = await getSettings(institutionId);
  const { data: tones, error } = await supabaseAdmin
    .from(TONE_TABLE)
    .select('excerpt')
    .eq('institution_id', settings.institution_id)
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) throw error;
  if (!tones?.length) throw new Error('Önce geçmiş sohbet yükleyin');
  const res = await create({
    model: DEFAULT_MODEL,
    max_tokens: SIDE_TASK_MAX_TOKENS,
    output_config: { effort: 'low' },
    system:
      'Bir eğitim kurumunun satış temsilcilerinin geçmiş WhatsApp/Instagram yazışmalarından, yeni satış asistanı için kısa bir üslup rehberi çıkar. Türkçe yaz, en fazla 25 madde, şu başlıklarla: Hitap ve ton, Mesaj uzunluğu ve biçim, Sık sorulara yaklaşım, İtiraz karşılama kalıpları (itiraz → cevap örneği), Randevuya/kapanışa geçiş cümleleri, Kaçınılacaklar. Fiyat, tarih, kişi adı gibi somut bilgileri rehbere YAZMA; yalnız üslup ve kalıpları yaz.',
    messages: [{ role: 'user', content: tones.map((t) => t.excerpt).join('\n\n---\n\n').slice(0, TONE_SOURCE_MAX_CHARS) }]
  });
  const guide = (res.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();
  if (!guide) throw new Error('Ton rehberi üretilemedi');
  await saveSettings(settings.institution_id, { tone_guide: guide }, actorId);
  return guide;
}

/**
 * Panel "Deneme sohbeti": hiçbir şey gönderilmez / kaydedilmez,
 * randevu ve devir araçları taklit edilir.
 */
export async function testChat(institutionId, turns = []) {
  const settings = await getSettings(institutionId);
  const messages = (Array.isArray(turns) ? turns : [])
    .slice(-HISTORY_MAX_MESSAGES)
    .map((t) => ({ sender_type: t.role === 'user' ? 'lead' : 'bot', body: String(t.text || '').slice(0, 2000) }));
  const ctx = {
    conversation: { id: 'test', channel: 'whatsapp', contact_identifier: '', contact_name: 'Deneme' },
    settings,
    session: { bot_reply_count: 0 },
    lead: null,
    collected: {},
    allowedSlots: []
  };
  const notes = [];
  const execute = async (name, input) => {
    notes.push({ tool: name, input });
    if (name === 'save_lead_info') {
      ctx.collected = mergeCollected(ctx.collected, input);
      return 'Kaydedildi.';
    }
    if (name === 'get_available_slots') {
      const { slots } = await freeSlotsFor(settings, Date.now(), { part: String(input?.zaman_dilimi || '') });
      ctx.allowedSlots = [...slots, ...ctx.allowedSlots.filter((p) => !slots.some((s) => s.start_iso === p.start_iso))];
      return slots.length ? JSON.stringify(slots.map((s) => ({ start_iso: s.start_iso, label: s.label }))) : 'Boş saat yok.';
    }
    if (name === 'book_callback') {
      const v = validateBooking(input, { allowedStarts: ctx.allowedSlots.map((s) => s.start_iso), fallbackPhone: '905321112233' });
      return v.ok ? `(DENEME) Randevu oluşturuldu: ${slotLabel(v.value.start_iso)}. Müşteriye teyit et.` : `Randevu oluşturulmadı: ${v.errors.join('; ')}`;
    }
    if (name === 'handover_to_human') return '(DENEME) Konuşma devredildi. Müşteriye danışmanın döneceğini söyle.';
    throw new Error(`Bilinmeyen araç: ${name}`);
  };
  const kvkkFirst =
    messages.filter((m) => m.sender_type === 'bot').length === 0
      ? buildKvkkNotice(settings.kvkk_url, await loadAssistantBrand(settings.institution_id, settings))
      : null;
  const quick = matchQuickAnswer(await loadQuickAnswers(instKey(institutionId)), {
    pendingTexts: trailingCustomerMessages(messages).map((m) => m.body),
    hasPriorReply: messages.some((m) => m.sender_type === 'bot')
  });
  if (quick) {
    return { reply: String(quick.answer).trim(), stop_reason: 'quick_answer', tools: [], usage: {}, model: 'hazır cevap', kvkk_notice: kvkkFirst };
  }
  const result = await generateReply({ ctx, messages, execute });
  return {
    reply: result.text || HANDOVER_REPLY,
    stop_reason: result.stopReason,
    tools: notes,
    usage: result.usage,
    model: result.model,
    kvkk_notice: kvkkFirst
  };
}

/** Cron: webhook'un arka plan işi yarıda kaldıysa bekleyen konuşmaları işler. */
export async function processPendingSessions({ limit = 10 } = {}) {
  const cutoff = new Date(Date.now() - 45 * 1000).toISOString();
  const { data, error } = await supabaseAdmin
    .from(SESSION_TABLE)
    .select('conversation_id, pending_at')
    .not('pending_at', 'is', null)
    .lt('pending_at', cutoff)
    .order('pending_at', { ascending: true })
    .limit(limit);
  if (error) {
    if (tableMissing(error)) return { processed: 0, table_missing: true };
    throw error;
  }
  const out = [];
  for (const row of data || []) {
    // Veritabanından okunan zaman damgası (+00:00, mikrosaniye) birebir eşleşmeye
    // güvenilmez; kilit zaten atomik: "bekleyen var ve işlenmiyor" yeterli.
    out.push({ conversation_id: row.conversation_id, ...(await processConversation(row.conversation_id, {})) });
  }
  return { processed: out.length, results: out };
}

export { normalizeTrPhone };
