/**
 * WhatsApp'tan gelen fotoğraf / video / ses / belgenin kalıcı kopyası.
 *
 * Meta webhook'ta dosyayı değil kimliğini yollar ve gelen medyayı yalnız 7 gün
 * indirilebilir tutar. Dosya sunucuda Meta'dan alınır, KAPALI `crm-media` deposuna
 * yazılır ve mesajın `media_url` alanına `crm-media:<yol>` konur. Panele adres
 * yalnız sohbet yetkisi denetlendikten sonra, kısa ömürlü imzalı bağlantı olarak verilir.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { resolveMetaConnection } from './crm-meta-connection.js';
import { errorMessage } from './error-msg.js';

export const CRM_MEDIA_BUCKET = 'crm-media';
const STORED_PREFIX = 'crm-media:';
/** Meta "bu kimlik artık yok" dedi: tekrar tekrar denenmesin. */
const EXPIRED_PREFIX = 'meta-media-expired:';
/** Depo sınırından büyük dosya: her turda yeniden indirilmesin. */
const TOO_LARGE_PREFIX = 'meta-media-toolarge:';
/** WhatsApp belge üst sınırı 100 MB; diğer türler daha küçük. */
const MAX_BYTES = 100 * 1024 * 1024;
const LINK_TTL_SEC = 10 * 60;
/** Meta 7 gün diyor; sınırdaki dosya için bir gün pay bırakılır. */
const BACKFILL_DAYS = 8;

export const WA_MEDIA_TYPES = ['image', 'video', 'audio', 'voice', 'document', 'sticker'];

const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/3gpp': '3gp',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/aac-adts': 'aac',
  'audio/mpeg': 'mp3',
  'audio/amr': 'amr',
  'application/pdf': 'pdf'
};
const DEFAULT_EXT = { image: 'jpg', video: 'mp4', audio: 'ogg', voice: 'ogg', sticker: 'webp', document: 'bin' };

const cleanMime = (v) => String(v || '').split(';')[0].trim().toLowerCase();

/** Kayıtlı mesaj satırından medya bilgisi; WhatsApp medyası değilse (ya da açık bağlantısı varsa) null. */
export function messageMediaInfo(row) {
  const type = String(row?.message_type || '').toLowerCase();
  if (!WA_MEDIA_TYPES.includes(type) || /^https?:/i.test(String(row.media_url || ''))) return null;
  const media = row?.payload?.[type];
  const id = String(media?.id || '').trim();
  if (!/^\d+$/.test(id)) return null;
  const mime = cleanMime(media.mime_type);
  const original = String(media.filename || '').trim();
  const originalExt = /\.([a-z0-9]{1,8})$/i.exec(original)?.[1]?.toLowerCase();
  const ext = originalExt || EXT_BY_MIME[mime] || DEFAULT_EXT[type];
  const day = String(row.created_at || '').slice(0, 10);
  return {
    id,
    type,
    mime: mime || 'application/octet-stream',
    ext,
    filename: original || `whatsapp-${type}${day ? `-${day}` : ''}.${ext}`
  };
}

export function storedMediaPath(mediaUrl) {
  const s = String(mediaUrl || '');
  return s.startsWith(STORED_PREFIX) ? s.slice(STORED_PREFIX.length) : null;
}

/** Kalıcı olarak alınamayan dosyanın nedeni: 'expired' | 'too_large' | null */
export function mediaUnavailableReason(mediaUrl) {
  const s = String(mediaUrl || '');
  if (s.startsWith(EXPIRED_PREFIX)) return 'expired';
  return s.startsWith(TOO_LARGE_PREFIX) ? 'too_large' : null;
}

export function mediaStoragePath(row, info) {
  const safe = (v) => String(v || '').replace(/[^a-zA-Z0-9-]/g, '') || 'yok';
  return `${safe(row.institution_id)}/${safe(row.conversation_id)}/${safe(row.id)}.${info.ext}`;
}

/** Erişim anahtarı yalnız Meta'nın kendi sunucularına yollanır. */
export function isMetaMediaHost(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)(facebook\.com|fbsbx\.com|fbcdn\.net|whatsapp\.net)$/i.test(u.hostname);
  } catch {
    return false;
  }
}

function mediaError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

/** Meta'dan indirir. Hata kodları: expired | auth | too_large | meta */
export async function downloadMetaMedia(mediaId, token) {
  const version = String(process.env.META_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0';
  const headers = { Authorization: `Bearer ${token}` };
  const metaRes = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(mediaId)}`, { headers });
  const meta = await metaRes.json().catch(() => ({}));
  if (!metaRes.ok) {
    const code = Number(meta?.error?.code) || 0;
    if (metaRes.status === 401 || code === 190 || code === 10 || code === 200) {
      throw mediaError('auth', `Meta erişim izni vermedi (${metaRes.status}/${code})`);
    }
    // 100/33: nesne yok ya da bu anahtarla görünmüyor
    if (metaRes.status === 404 || code === 100) {
      throw mediaError('expired', `Meta dosyayı artık vermiyor (${metaRes.status}/${code})`);
    }
    throw mediaError('meta', `Meta medya bilgisi alınamadı (${metaRes.status}/${code})`);
  }
  if (Number(meta.file_size) > MAX_BYTES) throw mediaError('too_large', 'Dosya 100 MB sınırını aşıyor');
  if (!isMetaMediaHost(meta.url)) throw mediaError('meta', 'Meta beklenmeyen bir adres döndürdü');

  const fileRes = await fetch(meta.url, { headers });
  if (!fileRes.ok) throw mediaError('meta', `Meta dosyası indirilemedi (${fileRes.status})`);
  const buffer = Buffer.from(await fileRes.arrayBuffer());
  if (!buffer.length) throw mediaError('meta', 'Meta boş dosya döndürdü');
  if (buffer.length > MAX_BYTES) throw mediaError('too_large', 'Dosya 100 MB sınırını aşıyor');
  return { buffer, mime: cleanMime(meta.mime_type) };
}

let bucketReady = null;
function ensureBucket() {
  bucketReady ||= (async () => {
    // fileSizeLimit verilmez: projenin genel sınırını aşan değerle depo hiç açılmıyor
    const { error } = await supabaseAdmin.storage.createBucket(CRM_MEDIA_BUCKET, { public: false });
    if (error && !/exist/i.test(error.message || '')) {
      bucketReady = null;
      throw new Error(`Medya deposu açılamadı: ${error.message}`);
    }
  })();
  return bucketReady;
}

/**
 * Mesajın dosyasını depoya alır. Zaten alınmışsa yolu döndürür; aynı anda iki kez
 * çağrılması zararsızdır (yol sabit, üzerine yazılır).
 * @returns {Promise<string|null>} depo yolu; medya mesajı değilse null
 */
export async function archiveMessageMedia(row) {
  const stored = storedMediaPath(row?.media_url);
  if (stored) return stored;
  const info = messageMediaInfo(row);
  if (!info) return null;
  const reason = mediaUnavailableReason(row.media_url);
  if (reason) throw mediaError(reason, 'Dosya kalıcı olarak alınamıyor');
  const markUnavailable = (prefix) =>
    supabaseAdmin.from('crm_messages').update({ media_url: `${prefix}${info.id}` }).eq('id', row.id);

  const conn = await resolveMetaConnection(row.institution_id);
  const token = String(conn?.whatsapp?.token || '').trim();
  if (!token) throw mediaError('auth', 'Kurumun WhatsApp bağlantısı yok');

  let file;
  try {
    file = await downloadMetaMedia(info.id, token);
  } catch (e) {
    // Yeni mesajda "yok" cevabı geçici olabilir; yalnız Meta'nın süresi dolduysa kalıcı işaretle
    const ageMs = Date.now() - Date.parse(row.created_at || '');
    if (e.code === 'expired' && ageMs > 7 * 86_400_000) await markUnavailable(EXPIRED_PREFIX);
    if (e.code === 'too_large') await markUnavailable(TOO_LARGE_PREFIX);
    throw e;
  }

  await ensureBucket();
  const path = mediaStoragePath(row, info);
  const { error: upErr } = await supabaseAdmin.storage.from(CRM_MEDIA_BUCKET).upload(path, file.buffer, {
    contentType: file.mime || info.mime,
    cacheControl: '3600',
    upsert: true
  });
  if (upErr && /exceeded the maximum allowed size/i.test(upErr.message || '')) {
    await markUnavailable(TOO_LARGE_PREFIX);
    throw mediaError('too_large', 'Dosya depo sınırından büyük');
  }
  if (upErr) throw new Error(`Dosya depoya yazılamadı: ${upErr.message}`);

  const { data: updated, error } = await supabaseAdmin
    .from('crm_messages')
    .update({ media_url: `${STORED_PREFIX}${path}` })
    .eq('id', row.id)
    .select('id');
  if (error) throw error;
  // İndirme sürerken mesaj silindiyse sahipsiz kişisel dosya kalmasın
  if (!updated?.length) {
    await supabaseAdmin.storage.from(CRM_MEDIA_BUCKET).remove([path]);
    throw mediaError('deleted', 'Mesaj silinmiş');
  }
  return path;
}

/** Webhook'u bekletmeden arşivler; kaçarsa cron tamamlar. */
export async function archiveInBackground(row) {
  if (!messageMediaInfo(row)) return;
  const p = archiveMessageMedia(row).catch((e) =>
    console.warn('[crm-media] arka plan:', row.id, e?.code || '', errorMessage(e))
  );
  try {
    const { waitUntil } = await import('@vercel/functions');
    waitUntil(p);
  } catch {
    /* Vercel dışı ortam: söz yine çalışır */
  }
}

/** Yetki denetimi ÇAĞIRANA aittir. */
export async function createMediaLink(row, { download = false } = {}) {
  const info = messageMediaInfo(row);
  if (!info) return null;
  const path = await archiveMessageMedia(row);
  const { data, error } = await supabaseAdmin.storage
    .from(CRM_MEDIA_BUCKET)
    .createSignedUrl(path, LINK_TTL_SEC, download ? { download: info.filename } : undefined);
  if (error || !data?.signedUrl) throw new Error(error?.message || 'Bağlantı oluşturulamadı');
  return { url: data.signedUrl, filename: info.filename, mime: info.mime, type: info.type, expires_in: LINK_TTL_SEC };
}

/** Mesaj silinince dosyası da silinir. Satırlar silinmeden ÖNCE okunmuş olmalı. */
export async function removeStoredMedia(rows) {
  const paths = (rows || []).map((r) => storedMediaPath(r?.media_url)).filter(Boolean);
  let removed = 0;
  for (let i = 0; i < paths.length; i += 100) {
    const batch = paths.slice(i, i + 100);
    const { error } = await supabaseAdmin.storage.from(CRM_MEDIA_BUCKET).remove(batch);
    if (error) console.warn('[crm-media] silinemedi:', error.message);
    else removed += batch.length;
  }
  return removed;
}

/** Sohbetteki depolanmış medya satırları (sohbet silinmeden önce). */
export async function listConversationStoredMedia(conversationId) {
  const { data, error } = await supabaseAdmin
    .from('crm_messages')
    .select('id, media_url')
    .eq('conversation_id', conversationId)
    .like('media_url', `${STORED_PREFIX}%`)
    .limit(1000);
  if (error) throw error;
  return data || [];
}

/**
 * Cron: kaçan ve önceden gelmiş medyayı alır. En eski önce (süresi ilk dolacak olan).
 * Anahtarı reddedilen kurum o turda atlanır ki diğerlerinin süresini yemesin.
 */
export async function runMediaArchiveJob({ budgetMs = 80_000, now = Date.now(), concurrency = 4 } = {}) {
  const started = Date.now();
  const { data, error } = await supabaseAdmin
    .from('crm_messages')
    .select('id, conversation_id, institution_id, message_type, media_url, payload, created_at')
    .in('message_type', WA_MEDIA_TYPES)
    .gte('created_at', new Date(now - BACKFILL_DAYS * 86_400_000).toISOString())
    .or('media_url.is.null,media_url.like.meta-media*')
    .order('created_at', { ascending: true })
    .limit(500);
  if (error) throw error;

  const out = { candidates: 0, archived: 0, failed: 0, left: 0, errors: {} };
  const blocked = new Set();
  const queue = (data || []).filter((row) => messageMediaInfo(row) && !mediaUnavailableReason(row.media_url));
  out.candidates = queue.length;
  const archiveOne = async (row) => {
    const inst = String(row.institution_id || '');
    if (blocked.has(inst) || Date.now() - started > budgetMs) {
      out.left += 1;
      return;
    }
    try {
      await archiveMessageMedia(row);
      out.archived += 1;
    } catch (e) {
      const code = e?.code || 'other';
      out.failed += 1;
      out.errors[code] = (out.errors[code] || 0) + 1;
      if (code === 'auth') blocked.add(inst);
      console.warn('[crm-media] cron:', row.id, code, errorMessage(e));
    }
  };
  const worker = async () => {
    for (let row = queue.shift(); row; row = queue.shift()) await archiveOne(row);
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return out;
}
