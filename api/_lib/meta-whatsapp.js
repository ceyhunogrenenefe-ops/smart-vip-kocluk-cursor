import { supabaseAdmin } from './supabase-admin.js';
import { normalizePhoneDigitsForMeta, isWhatsAppBsuid, metaRecipientField } from './phone-whatsapp.js';
import { uploadParentPdfForMeta } from './meta-document-storage.js';
import { recipientBlockedForAutomation, mutedRecipientError } from './messaging-send-context.js';

export { normalizePhoneToE164 } from './phone-whatsapp.js';

const GRAPH = () => String(process.env.META_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0';

let metaSecretsAppliedAt = 0;

function applyMetaPageSecrets(page = {}) {
  const pageToken = String(
    page.token || page.access_token || page.page_access_token || ''
  ).trim();
  const pageId = String(page.page_id || page.pageId || page.id || '').trim();
  const igId = String(
    page.instagram_business_account_id || page.ig_business_id || page.igId || ''
  ).trim();
  const configId = String(page.configuration_id || page.config_id || '').trim();
  const boundVia = String(page.bound_via || page.source || '').trim();
  const appSecret = String(page.app_secret || page.facebook_app_secret || '').trim();
  const preferDb = Boolean(pageToken && pageId && boundVia);
  // Widget/OAuth ile kaydedilen Sayfa token’ı Vercel’deki kullanıcı token’ını ezer.
  if (pageToken) {
    process.env.META_BOUND_PAGE_TOKEN = pageToken;
    if (preferDb || !String(process.env.META_PAGE_ACCESS_TOKEN || '').trim()) {
      process.env.META_PAGE_ACCESS_TOKEN = pageToken;
    }
    if (preferDb || !String(process.env.INSTAGRAM_PAGE_ACCESS_TOKEN || '').trim()) {
      process.env.INSTAGRAM_PAGE_ACCESS_TOKEN = pageToken;
    }
  }
  if (pageId && (preferDb || !String(process.env.META_PAGE_ID || '').trim())) {
    process.env.META_PAGE_ID = pageId;
  }
  if (appSecret && !String(process.env.META_APP_SECRET || '').trim()) {
    process.env.META_APP_SECRET = appSecret;
  }
  if (igId) {
    if (!String(process.env.META_IG_BUSINESS_ID || '').trim()) process.env.META_IG_BUSINESS_ID = igId;
    if (!String(process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID || '').trim()) {
      process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID = igId;
    }
  }
  if (configId) process.env.META_CONFIGURATION_ID = configId;
}

function applyMetaWhatsAppSecrets(wa = {}) {
  const tokenVal = String(wa.token || wa.access_token || '').trim();
  const phoneVal = String(wa.phone_number_id || wa.phoneNumberId || '').trim();
  const wabaVal = String(wa.waba_id || wa.wabaId || '').trim();
  if (tokenVal) process.env.META_WHATSAPP_TOKEN = tokenVal;
  if (phoneVal) process.env.META_PHONE_NUMBER_ID = phoneVal;
  if (wabaVal) process.env.META_WABA_ID = wabaVal;
  metaSecretsAppliedAt = Date.now();
  return { token: tokenVal, phone_number_id: phoneVal, waba_id: wabaVal };
}

/** commerce_settings.meta.whatsapp — Vercel WABA yanlışsa panel buradan düzeltir. */
export async function loadMetaWhatsAppSecretsFromDb() {
  if (Date.now() - metaSecretsAppliedAt < 60_000) return;
  try {
    const { data, error } = await supabaseAdmin
      .from('commerce_settings')
      .select('meta')
      .is('institution_id', null)
      .maybeSingle();
    if (error) {
      console.warn('[meta-whatsapp] secrets load:', error.message);
      return;
    }
    const wa = data?.meta?.whatsapp && typeof data.meta.whatsapp === 'object' ? data.meta.whatsapp : {};
    applyMetaWhatsAppSecrets(wa);
    const page = data?.meta?.page && typeof data.meta.page === 'object' ? data.meta.page : {};
    applyMetaPageSecrets(page);
    const ig = data?.meta?.instagram && typeof data.meta.instagram === 'object' ? data.meta.instagram : {};
    applyMetaPageSecrets({
      token: ig.token || ig.access_token || ig.page_access_token,
      page_id: ig.page_id || ig.facebook_page_id,
      instagram_business_account_id:
        ig.instagram_business_account_id || ig.ig_user_id || ig.ig_business_id,
      configuration_id: ig.configuration_id
    });
  } catch (e) {
    console.warn('[meta-whatsapp] secrets load failed:', e instanceof Error ? e.message : e);
  }
}

export async function saveMetaWhatsAppSecretsToDb(patch = {}) {
  const { data: row, error: readErr } = await supabaseAdmin
    .from('commerce_settings')
    .select('id, meta')
    .is('institution_id', null)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (!row?.id) throw new Error('commerce_settings_global_missing');
  const prevMeta = row.meta && typeof row.meta === 'object' ? row.meta : {};
  const prev = prevMeta.whatsapp && typeof prevMeta.whatsapp === 'object' ? prevMeta.whatsapp : {};
  const next = { ...prev };
  if (patch.token) next.token = String(patch.token).trim();
  if (patch.phone_number_id) next.phone_number_id = String(patch.phone_number_id).trim();
  if (patch.waba_id) next.waba_id = String(patch.waba_id).trim();
  next.updated_at = new Date().toISOString();
  const meta = { ...prevMeta, whatsapp: next };
  const { error: writeErr } = await supabaseAdmin
    .from('commerce_settings')
    .update({ meta, updated_at: new Date().toISOString() })
    .eq('id', row.id);
  if (writeErr) throw new Error(writeErr.message);
  applyMetaWhatsAppSecrets(next);
  return next;
}

function token() {
  return process.env.META_WHATSAPP_TOKEN?.trim();
}

/**
 * Kuruma ait WhatsApp Cloud API bilgisi (platform kurumunda boş döner → genel ayar kullanılır).
 * Böylece her kurumun mesajı kendi hattından gider.
 */
async function resolveInstitutionWhatsApp(institutionId) {
  const id = String(institutionId || '').trim();
  if (!id) return {};
  try {
    const { resolveMetaConnection, isPlatformInstitutionId } = await import('./crm-meta-connection.js');
    if (isPlatformInstitutionId(id)) return {};
    const conn = await resolveMetaConnection(id);
    if (conn.source !== 'institution') return {};
    return conn.whatsapp || {};
  } catch (e) {
    console.warn('[meta-whatsapp] kurum bağlantısı okunamadı:', e instanceof Error ? e.message : e);
    return {};
  }
}

function phoneNumberId() {
  return process.env.META_PHONE_NUMBER_ID?.trim();
}

/** Sunucu gönderimi için zorunlu: token + Cloud API telefon numarası kimliği */
export function metaWhatsAppConfigured() {
  return Boolean(token() && phoneNumberId());
}

/**
 * Graph `template.language.code` — Meta BM’de Türkçe şablon bazen `tr`, bazen `tr_TR`.
 * Panelde yanlışlıkla "Turkish" yazılmış olabilir.
 */
export function normalizeMetaLanguageCode(raw) {
  let s = String(raw ?? '')
    .trim()
    .replace(/-/g, '_');
  if (!s) return 'tr';
  const lower = s.toLowerCase();
  if (lower === 'turkish') return 'tr';
  return s.slice(0, 32);
}

/**
 * İstemci / Ayarlar için özet — sırlar döndürülmez.
 */
export function getMetaWhatsAppEnvStatus() {
  const tok = token();
  const pid = phoneNumberId();
  const waba = process.env.META_WABA_ID?.trim();
  const configured = Boolean(tok && pid);
  return {
    configured,
    provider: 'meta_cloud_api',
    graph_api_version: GRAPH(),
    phone_number_id_suffix: pid && pid.length > 4 ? pid.slice(-6) : null,
    waba_id_suffix: waba && waba.length > 4 ? waba.slice(-6) : null,
    has_token: Boolean(tok),
    hint: configured
      ? 'Otomasyon için message_templates.meta_template_name ve Meta Business’ta onaylı şablonlar gerekir; koç otomasyonu için META_COACH_AUTOMATION_TEMPLATE_NAME kullanılır.'
      : 'Vercel’de META_WHATSAPP_TOKEN ve META_PHONE_NUMBER_ID tanımlayın; şablon senkronu için META_WABA_ID önerilir.'
  };
}

/** Meta webhook doğrulama token’ı — teslimat (delivered/failed) güncellemesi için zorunlu. */
export function getMetaWebhookEnvStatus() {
  const verifyToken = String(
    process.env.META_WEBHOOK_VERIFY_TOKEN ||
      process.env.META_VERIFY_TOKEN ||
      process.env.META_WHATSAPP_WEBHOOK_VERIFY_TOKEN ||
      ''
  ).trim();
  return {
    configured: Boolean(verifyToken),
    webhook_url: 'https://www.dersonlinevipkocluk.com/api/meta/webhook',
    verify_env: 'META_WEBHOOK_VERIFY_TOKEN',
    hint: verifyToken
      ? 'Meta BM → Webhook URL bu adres + aynı Verify Token; messages alanına abone olun.'
      : 'Vercel Production’da META_WEBHOOK_VERIFY_TOKEN eksik — Meta kabul (wamid) görünür ama teslim/failed panelde güncellenmez.'
  };
}

function graphUserMessage(json, httpStatus) {
  const err = json?.error;
  const msg = err?.message || json?.message;
  if (msg) return String(msg);
  return `meta_http_${httpStatus}`;
}

/**
 * Graph API hata gövdesinden kısa mesaj + kod (log / UI).
 */
export function parseMetaSendError(error) {
  const e = error && typeof error === 'object' ? error : {};
  const meta = e.meta && typeof e.meta === 'object' ? e.meta : null;
  const graphErr = meta?.error;
  const code =
    graphErr?.code ?? graphErr?.error_subcode ?? e.status ?? e.code ?? undefined;
  const message =
    graphErr?.message ||
    (e instanceof Error ? e.message : String(error || 'meta_send_failed'));
  const hint = metaGraphHint(graphErr);
  return {
    code: code != null ? String(code) : undefined,
    message: hint ? `${message} (${hint})` : message
  };
}

function metaGraphHint(graphErr) {
  const msg = String(graphErr?.message || '').toLowerCase();
  const sc = Number(graphErr?.error_subcode);
  const c = Number(graphErr?.code);
  if (msg.includes('unexpected error') || msg.includes('retry your request')) {
    return 'Meta geçici hata — birkaç saniye sonra tekrar deneyin.';
  }
  if (msg.includes('24 hour') || msg.includes('24-hour') || sc === 2534037) {
    return 'Alıcı için oturum penceresi yok; onaylı şablon kullanın.';
  }
  if (c === 132001 || (msg.includes('translation') && msg.includes('template'))) {
    return 'Meta şablon adı + dil kodu eşleşmiyor: BM’deki ad (büyük/küçük harf) ve dil (tr vs tr_TR) message_templates ile aynı olmalı; Twilio kullanılmıyor.';
  }
  if (msg.includes('template') && msg.includes('not')) {
    return 'Şablon adı/dili Meta’da yok veya henüz onaylanmadı.';
  }
  if (c === 190 || msg.includes('oauth')) {
    return 'META_WHATSAPP_TOKEN süresi dolmuş veya geçersiz olabilir.';
  }
  if (c === 3 || msg.includes('granular permission')) {
    return 'Meta uygulama izni eksik (whatsapp_business_messaging). System User token + WABA/numara bağlantısını kontrol edin.';
  }
  if (c === 132018 || msg.includes('132018')) {
    return 'Meta #132018: şablon parametre sayısı veya adlandırma uyuşmuyor (pozisyonel {{1}} vs named parameter_name).';
  }
  if (c === 100 || msg.includes('invalid parameter') || msg.includes('(#100)')) {
    return 'Şablon dil kodu (tr vs tr_TR), gövde parametre sayısı veya Meta adlandırılmış değişken (parameter_name) uyumsuzluğu olabilir.';
  }
  if (msg.includes('meta_accepted_without_message_id') || msg.includes('meta_no_wamid')) {
    return 'Meta isteği kabul etti ama wamid dönmedi — gerçek gönderim olmayabilir.';
  }
  if (msg.includes('recipient_not_on_whatsapp') || c === 131026) {
    return 'Alıcı numarası WhatsApp\'ta kayıtlı değil veya geçersiz — kitapçı telefonunu kontrol edin.';
  }
  if (msg.includes('re-engagement') || msg.includes('24 hour') || msg.includes('24-hour') || sc === 131047) {
    return 'Veli son 24 saatte yazmadığı için Meta serbest belge gönderemez. Veliden kurumsal hatta kısa bir mesaj isteyin veya onaylı şablon kullanın.';
  }
  if (msg.includes('media url') || msg.includes('downloading the media') || msg.includes('media file')) {
    return 'Meta PDF dosyasını indiremedi — dosya bağlantısı veya format hatası.';
  }
  return '';
}

/**
 * Meta şablon gövdesi metin parametreleri.
 * - `bodyParameterNames` verilmezse: sıra ile ({{1}}, {{2}}…) eşleşir.
 * - Yeni Meta “adlandırılmış” gövde değişkenleri için: her öğe `parameter_name` + `text` gönderilir.
 * @param {string[]} bodyParameterTexts
 * @param {string[] | null | undefined} bodyParameterNames Meta’daki değişken adları (sıra `bodyParameterTexts` ile aynı)
 * @param {string} [headerType] NONE | TEXT | IMAGE | VIDEO | DOCUMENT
 * @param {string} [headerMediaUrl] Medya başlığı için herkese açık http(s) adresi
 * @param {Array<{index?: number, type?: string, text?: string}>} [buttonParameters] Dinamik buton değerleri
 */
/**
 * Yalnız-gateway kurumları (institutions.whatsapp_send_mode='gateway_only'):
 * bu kurumların öğrenci/veli numaralarına Meta'dan mesaj gitmez.
 * Döngüsel import olmasın diye dinamik yüklenir.
 */
async function gatewayOnlyPolicyFor(toE164) {
  try {
    const { gatewayOnlyPolicyForPhone } = await import('./institution-wa-policy.js');
    return await gatewayOnlyPolicyForPhone(toE164);
  } catch {
    return null;
  }
}

async function blockIfGatewayOnly(toE164, kind) {
  const policy = await gatewayOnlyPolicyFor(toE164);
  if (!policy) return;
  const { gatewayOnlyBlockedError } = await import('./institution-wa-policy.js');
  console.warn('[meta-whatsapp] yalnız-gateway kurum, Meta engellendi', { kind, institution: policy.institutionName });
  throw gatewayOnlyBlockedError(policy, kind);
}

/** Yalnız-gateway kurumunda metni kurum gateway'inden gönderir; aksi halde null. */
async function sendTextViaGatewayIfRequired(toE164, text) {
  // Numarası gizli kişi (BSUID) gateway (WhatsApp Web) ile ulaşılamaz; Cloud API kullanılır.
  if (isWhatsAppBsuid(toE164)) return null;
  const policy = await gatewayOnlyPolicyFor(toE164);
  if (!policy) return null;
  const { sendViaInstitutionGateway, gatewayOnlyBlockedError } = await import('./institution-wa-policy.js');
  const r = await sendViaInstitutionGateway({ policy, phone: toE164, text });
  if (!r.ok) {
    const err = gatewayOnlyBlockedError(policy, r.errorCode || 'gateway_failed');
    err.gateway = r;
    throw err;
  }
  return { messageId: r.sid || null, raw: { provider: 'institution_gateway' }, provider: 'institution_gateway' };
}

export async function sendMetaTemplateMessage({
  toE164,
  templateName,
  languageCode = 'tr',
  languageCandidates = null,
  bodyParameterTexts,
  bodyParameterNames = null,
  headerType = 'NONE',
  headerText = '',
  headerMediaUrl = '',
  headerMediaId = '',
  documentFilename = '',
  buttonParameters = []
}) {
  // Panelde kayıtlı güncel hat (commerce_settings.meta.whatsapp) Vercel env'deki eski hattı ezer.
  // Soğuk başlayan cron'larda bu yüklenmeden gönderim eski 0850 kimliğiyle deneniyordu.
  await loadMetaWhatsAppSecretsFromDb();
  if (await recipientBlockedForAutomation(arguments[0]?.toE164)) throw mutedRecipientError();
  const pid = phoneNumberId();
  const tok = token();
  if (!pid || !tok) {
    const err = new Error('missing_meta_whatsapp_env');
    err.code = 'ENV';
    throw err;
  }

  const to = normalizePhoneDigitsForMeta(toE164);
  if (!to || to.length < 8) {
    const err = new Error('invalid_phone');
    err.code = 'PHONE';
    throw err;
  }

  await blockIfGatewayOnly(toE164, 'template');

  const url = `https://graph.facebook.com/${GRAPH()}/${pid}/messages`;
  const name = String(templateName || '').trim();
  if (!name) {
    const err = new Error('template_name_required');
    err.code = 'TEMPLATE';
    throw err;
  }

  let lang = normalizeMetaLanguageCode(languageCode);
  const candidateLangs = (Array.isArray(languageCandidates) && languageCandidates.length
    ? languageCandidates
    : [lang]
  )
    .map((c) => normalizeMetaLanguageCode(c))
    .filter(Boolean);
  const { buildTemplateSendComponents } = await import('./meta-template-send-components.js');
  const sendComponents = buildTemplateSendComponents({
    bodyParameterTexts,
    bodyParameterNames,
    headerType,
    headerText,
    headerMediaUrl,
    headerMediaId,
    documentFilename,
    buttonParameters
  });

  function buildPayload(code) {
    /** @type {Record<string, unknown>} */
    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...metaRecipientField(to),
      type: 'template',
      template: {
        name,
        language: { code }
      }
    };
    if (sendComponents) payload.template.components = sendComponents;
    return payload;
  }

  /** @type {(Error & { status?: number; meta?: unknown }) | null} */
  let lastErr = null;

  function isTranslationError(json) {
    const graphCode = Number(json?.error?.code);
    const msg = String(json?.error?.message || '').toLowerCase();
    return (
      graphCode === 100 ||
      graphCode === 131026 ||
      graphCode === 132001 ||
      msg.includes('template') ||
      msg.includes('translation') ||
      msg.includes('language') ||
      msg.includes('does not exist')
    );
  }

  const seenLang = new Set();
  for (const baseLang of candidateLangs) {
    const rawLang = String(baseLang || '').trim();
    if (!rawLang || seenLang.has(rawLang.toLowerCase())) continue;
    seenLang.add(rawLang.toLowerCase());

    lang = normalizeMetaLanguageCode(rawLang);
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tok}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(buildPayload(lang))
      });

      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        const mid = json?.messages?.[0]?.id || null;
        if (!mid) {
          const err = new Error('meta_accepted_without_message_id');
          err.status = res.status;
          err.meta = json;
          throw err;
        }
        const messageStatus = String(json?.messages?.[0]?.message_status || '').trim() || null;
        const contact = Array.isArray(json?.contacts) ? json.contacts[0] : null;
        const contactWaId = contact?.wa_id ? String(contact.wa_id) : null;
        const contactInput = contact?.input ? String(contact.input) : null;
        return {
          messageId: mid,
          messageStatus,
          contactWaId,
          contactInput,
          raw: json,
          languageUsed: lang
        };
      }
      const err = /** @type {Error & { status?: number; meta?: unknown }} */ (
        new Error(graphUserMessage(json, res.status))
      );
      err.status = res.status;
      err.meta = json;
      lastErr = err;

      const langLower = lang.toLowerCase();
      const retryTrToTrTr = attempt === 0 && langLower === 'tr' && isTranslationError(json);
      if (retryTrToTrTr) {
        lang = 'tr_TR';
        continue;
      }
      const retryTrTrToTr = attempt === 0 && langLower === 'tr_tr' && isTranslationError(json);
      if (retryTrTrToTr) {
        lang = 'tr';
        continue;
      }
      if (!isTranslationError(json)) throw err;
      break;
    }
  }

  throw lastErr;
}

/**
 * Serbest metin (genelde yönetici testi veya 24 saat penceresi içi).
 */
/**
 * @param {{ toE164: string, text: string, institutionId?: string|null }} opts
 * institutionId verilirse o kurumun kendi Meta hesabı kullanılır (platform dışı kurumlar).
 */
export async function sendMetaTextMessage({ toE164, text, institutionId = null }) {
  // Panelde kayıtlı güncel hat (commerce_settings.meta.whatsapp) Vercel env'deki eski hattı ezer.
  // Soğuk başlayan cron'larda bu yüklenmeden gönderim eski 0850 kimliğiyle deneniyordu.
  await loadMetaWhatsAppSecretsFromDb();
  if (await recipientBlockedForAutomation(arguments[0]?.toE164)) throw mutedRecipientError();
  const viaGateway = await sendTextViaGatewayIfRequired(toE164, text);
  if (viaGateway) return viaGateway;
  const own = await resolveInstitutionWhatsApp(institutionId);
  const pid = own.phoneNumberId || phoneNumberId();
  const tok = own.token || token();
  if (!pid || !tok) {
    const err = new Error('missing_meta_whatsapp_env');
    err.code = 'ENV';
    throw err;
  }
  const to = normalizePhoneDigitsForMeta(toE164);
  if (!to || to.length < 8) {
    const err = new Error('invalid_phone');
    err.code = 'PHONE';
    throw err;
  }
  const body = String(text || '').slice(0, 4096);
  const url = `https://graph.facebook.com/${GRAPH()}/${pid}/messages`;
  console.info('[meta-whatsapp] send text', {
    phone_number_id_suffix: pid.length > 6 ? pid.slice(-6) : pid,
    to_suffix: to.length > 4 ? to.slice(-4) : to,
    text_len: body.length
  });
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    ...metaRecipientField(to),
    type: 'text',
    text: {
      preview_url: false,
      body
    }
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tok}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(graphUserMessage(json, res.status));
    err.status = res.status;
    err.meta = json;
    throw err;
  }
  const mid = json?.messages?.[0]?.id || null;
  return { messageId: mid, raw: json };
}

/**
 * Fotoğraf veya belge. Yalnız-gateway kurumunda kurum oturumundan gider.
 * Cloud API'de dosya önce Media API'ye yüklenir, mesaj dönen kimlikle gider.
 * @param {{ toE164: string, buffer: Buffer, mimeType: string, filename: string, caption?: string, kind: 'image'|'document', institutionId?: string|null }} opts
 */
export async function sendMetaMediaMessage({
  toE164,
  buffer,
  mimeType,
  filename,
  caption = '',
  kind,
  institutionId = null
}) {
  // Panelde kayıtlı güncel hat (commerce_settings.meta.whatsapp) Vercel env'deki eski hattı ezer.
  // Soğuk başlayan cron'larda bu yüklenmeden gönderim eski 0850 kimliğiyle deneniyordu.
  await loadMetaWhatsAppSecretsFromDb();
  if (await recipientBlockedForAutomation(arguments[0]?.toE164)) throw mutedRecipientError();
  const viaGateway = await sendMediaViaGatewayIfRequired({
    toE164,
    buffer,
    mimeType,
    filename,
    caption
  });
  if (viaGateway) return viaGateway;

  const own = await resolveInstitutionWhatsApp(institutionId);
  const pid = own.phoneNumberId || own.phone_number_id || phoneNumberId();
  const tok = own.token || own.access_token || token();
  if (!pid || !tok) {
    const err = new Error('missing_meta_whatsapp_env');
    err.code = 'ENV';
    throw err;
  }
  const to = normalizePhoneDigitsForMeta(toE164);
  if (!to || to.length < 8) {
    const err = new Error('invalid_phone');
    err.code = 'PHONE';
    throw err;
  }
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  const mime = String(mimeType || '').trim();
  const safeName = String(filename || (kind === 'image' ? 'fotograf.png' : 'belge')).slice(0, 120);
  const cap = String(caption || '').trim().slice(0, 1024);
  const mediaKind = kind === 'image' ? 'image' : 'document';

  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mime);
  form.append('file', new Blob([buf], { type: mime }), safeName);
  const uploadUrl = `https://graph.facebook.com/${GRAPH()}/${pid}/media`;
  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tok}` },
    body: form
  });
  const uploadJson = await uploadRes.json().catch(() => ({}));
  const mediaId = String(uploadJson?.id || '').trim();
  if (!uploadRes.ok || !mediaId) {
    const err = new Error(graphUserMessage(uploadJson, uploadRes.status) || 'Meta dosyayı kabul etmedi.');
    err.status = uploadRes.status;
    err.meta = uploadJson;
    throw err;
  }

  const media = { id: mediaId };
  if (cap) media.caption = cap;
  if (mediaKind === 'document') media.filename = safeName;

  const sendUrl = `https://graph.facebook.com/${GRAPH()}/${pid}/messages`;
  const sendRes = await fetch(sendUrl, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...metaRecipientField(to),
      type: mediaKind,
      [mediaKind]: media
    })
  });
  const sendJson = await sendRes.json().catch(() => ({}));
  if (!sendRes.ok) {
    const err = new Error(graphUserMessage(sendJson, sendRes.status));
    err.status = sendRes.status;
    err.meta = sendJson;
    throw err;
  }
  return { messageId: sendJson?.messages?.[0]?.id || null, raw: sendJson, provider: 'meta' };
}

async function sendMediaViaGatewayIfRequired({ toE164, buffer, mimeType, filename, caption }) {
  const policy = await gatewayOnlyPolicyFor(toE164);
  if (!policy) return null;
  const { sendViaInstitutionGatewayMedia, gatewayOnlyBlockedError } = await import('./institution-wa-policy.js');
  const r = await sendViaInstitutionGatewayMedia({
    policy,
    phone: toE164,
    dataBase64: Buffer.from(buffer).toString('base64'),
    filename,
    mimetype: mimeType,
    caption
  });
  if (!r.ok) {
    const err = gatewayOnlyBlockedError(policy, r.error || r.errorCode || 'gateway_failed');
    err.gateway = r;
    throw err;
  }
  return { messageId: r.sid || null, raw: { provider: 'institution_gateway' }, provider: 'institution_gateway' };
}

/**
 * Seçmeli (buton / liste) mesaj — Cloud API interactive.
 * Gövde crm-interactive-message.js'de kurulur; burada yalnız gönderilir.
 * Interactive reddedilirse çağıran taraf düz metne düşer.
 */
export async function sendMetaInteractiveMessage({ toE164, interactive, institutionId = null }) {
  // Panelde kayıtlı güncel hat (commerce_settings.meta.whatsapp) Vercel env'deki eski hattı ezer.
  // Soğuk başlayan cron'larda bu yüklenmeden gönderim eski 0850 kimliğiyle deneniyordu.
  await loadMetaWhatsAppSecretsFromDb();
  if (await recipientBlockedForAutomation(arguments[0]?.toE164)) throw mutedRecipientError();
  await blockIfGatewayOnly(toE164, 'interactive');
  const own = await resolveInstitutionWhatsApp(institutionId);
  const pid = own.phoneNumberId || phoneNumberId();
  const tok = own.token || token();
  if (!pid || !tok) {
    const err = new Error('missing_meta_whatsapp_env');
    err.code = 'ENV';
    throw err;
  }
  const to = normalizePhoneDigitsForMeta(toE164);
  if (!to || to.length < 8) {
    const err = new Error('invalid_phone');
    err.code = 'PHONE';
    throw err;
  }
  if (!interactive || typeof interactive !== 'object') {
    const err = new Error('interactive_payload_required');
    err.code = 'PAYLOAD';
    throw err;
  }
  const url = `https://graph.facebook.com/${GRAPH()}/${pid}/messages`;
  console.info('[meta-whatsapp] send interactive', {
    phone_number_id_suffix: pid.length > 6 ? pid.slice(-6) : pid,
    to_suffix: to.length > 4 ? to.slice(-4) : to,
    kind: interactive.type
  });
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...metaRecipientField(to),
      type: 'interactive',
      interactive
    })
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(graphUserMessage(json, res.status));
    err.status = res.status;
    err.meta = json;
    throw err;
  }
  return { messageId: json?.messages?.[0]?.id || null, raw: json };
}

/**
 * Hazır HTTPS bağlantısı ile PDF/belge (oturum penceresi gerekir).
 */
export async function sendMetaDocumentWithLink({
  toE164,
  documentUrl,
  filename = 'document.pdf',
  caption = ''
}) {
  // Panelde kayıtlı güncel hat (commerce_settings.meta.whatsapp) Vercel env'deki eski hattı ezer.
  // Soğuk başlayan cron'larda bu yüklenmeden gönderim eski 0850 kimliğiyle deneniyordu.
  await loadMetaWhatsAppSecretsFromDb();
  if (await recipientBlockedForAutomation(arguments[0]?.toE164)) throw mutedRecipientError();
  {
    const cap = String(caption || '').trim();
    const link = String(documentUrl || '').trim();
    const gatewayText = [cap, `📄 ${String(filename || 'Belge')}: ${link}`].filter(Boolean).join('\n\n');
    const viaGateway = link ? await sendTextViaGatewayIfRequired(toE164, gatewayText) : null;
    if (viaGateway) return { ...viaGateway, contactWaId: null };
  }
  const pid = phoneNumberId();
  const tok = token();
  if (!pid || !tok) {
    const err = new Error('missing_meta_whatsapp_env');
    err.code = 'ENV';
    throw err;
  }

  const to = normalizePhoneDigitsForMeta(toE164);
  if (!to || to.length < 8) {
    const err = new Error('invalid_phone');
    err.code = 'PHONE';
    throw err;
  }

  const link = String(documentUrl || '').trim();
  if (!link) {
    const err = new Error('document_url_required');
    err.code = 'DOCUMENT';
    throw err;
  }

  const safeName =
    String(filename || 'document.pdf')
      .trim()
      .replace(/[^\w.\-() ]+/g, '_')
      .slice(0, 120) || 'document.pdf';
  const cap = String(caption || '').trim().slice(0, 1024);

  /** @type {Record<string, unknown>} */
  const document = { link, filename: safeName };
  if (cap) document.caption = cap;

  const sendUrl = `https://graph.facebook.com/${GRAPH()}/${pid}/messages`;
  const sendRes = await fetch(sendUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tok}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...metaRecipientField(to),
      type: 'document',
      document
    })
  });
  const sendJson = await sendRes.json().catch(() => ({}));
  if (!sendRes.ok) {
    const err = new Error(graphUserMessage(sendJson, sendRes.status));
    err.status = sendRes.status;
    err.meta = sendJson;
    throw err;
  }

  const mid = sendJson?.messages?.[0]?.id || null;
  if (!mid) {
    const err = new Error('meta_accepted_without_message_id');
    err.status = sendRes.status;
    err.meta = sendJson;
    throw err;
  }

  const contact = Array.isArray(sendJson?.contacts) ? sendJson.contacts[0] : null;
  const contactWaId = contact?.wa_id ? String(contact.wa_id) : null;
  if (!contactWaId) {
    const err = new Error('recipient_not_on_whatsapp');
    err.status = sendRes.status;
    err.meta = sendJson;
    throw err;
  }

  return {
    messageId: mid,
    contactWaId,
    raw: sendJson
  };
}

/**
 * PDF / belge — önce depolamaya yükle, sonra document mesajı.
 * @param {object} opts
 * @param {string} opts.toE164
 * @param {string} opts.documentBase64
 * @param {string} [opts.filename]
 * @param {string} [opts.caption]
 * @param {string} [opts.mimeType]
 */
export async function sendMetaDocumentMessage({
  toE164,
  documentBase64,
  filename = 'document.pdf',
  caption = '',
  mimeType = 'application/pdf'
}) {
  // Panelde kayıtlı güncel hat (commerce_settings.meta.whatsapp) Vercel env'deki eski hattı ezer.
  // Soğuk başlayan cron'larda bu yüklenmeden gönderim eski 0850 kimliğiyle deneniyordu.
  await loadMetaWhatsAppSecretsFromDb();
  if (await recipientBlockedForAutomation(arguments[0]?.toE164)) throw mutedRecipientError();
  await blockIfGatewayOnly(toE164, 'document');
  const pid = phoneNumberId();
  const tok = token();
  if (!pid || !tok) {
    const err = new Error('missing_meta_whatsapp_env');
    err.code = 'ENV';
    throw err;
  }

  const to = normalizePhoneDigitsForMeta(toE164);
  if (!to || to.length < 8) {
    const err = new Error('invalid_phone');
    err.code = 'PHONE';
    throw err;
  }

  const b64 = String(documentBase64 || '').trim();
  if (!b64) {
    const err = new Error('document_base64_required');
    err.code = 'DOCUMENT';
    throw err;
  }

  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) {
    const err = new Error('invalid_document_base64');
    err.code = 'DOCUMENT';
    throw err;
  }
  if (buf.length > 16 * 1024 * 1024) {
    const err = new Error('document_too_large');
    err.code = 'DOCUMENT';
    throw err;
  }
  const pdfMagic = buf.subarray(0, 4).toString('ascii');
  if (pdfMagic !== '%PDF') {
    const err = new Error('invalid_pdf_content');
    err.code = 'DOCUMENT';
    throw err;
  }

  const safeName =
    String(filename || 'document.pdf')
      .trim()
      .replace(/[^\w.\-() ]+/g, '_')
      .slice(0, 120) || 'document.pdf';
  const mime = String(mimeType || 'application/pdf').trim() || 'application/pdf';
  const cap = String(caption || '').trim().slice(0, 1024);

  const hosted = await uploadParentPdfForMeta({
    buffer: buf,
    filename: safeName,
    mimeType: mime
  });

  const sent = await sendMetaDocumentWithLink({
    toE164,
    documentUrl: hosted.signedUrl,
    filename: hosted.filename || safeName,
    caption: cap
  });

  return {
    messageId: sent.messageId,
    contactWaId: sent.contactWaId,
    storagePath: hosted.path,
    raw: sent.raw
  };
}
