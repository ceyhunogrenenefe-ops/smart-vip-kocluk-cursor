/**
 * CRM personel bildirimleri — süper admin QR (gateway) hattından düz metin.
 * Meta şablonu ücretli olduğu için kullanılmaz; Meta'ya yedek gönderim YOK.
 * Oturum: CRM_ALERT_GATEWAY_SESSION_ID (varsa) → aktif süper admin kullanıcı id'leri (QR = users.id).
 * O oturum kopuksa AYNI telefon numarasının başka hesapta açık oturumu kullanılır (gönderen numara
 * değişmez). Başka numaralı bir hatta asla geçilmez.
 */
import { supabaseAdmin } from './supabase-admin.js';
import {
  sendGatewayTextMessage,
  getGatewaySessionStatus,
  listConnectedGatewaySessionIds
} from './whatsapp-gateway-send.js';

const CACHE_MS = 10 * 60 * 1000;
let cache = { at: 0, ids: [] };

export async function crmGatewaySessionIds() {
  const envId = String(process.env.CRM_ALERT_GATEWAY_SESSION_ID || '').trim();
  if (envId) return [envId];
  if (Date.now() - cache.at < CACHE_MS && cache.ids.length) return cache.ids;
  const { data } = await supabaseAdmin
    .from('users')
    .select('id')
    .eq('role', 'super_admin')
    .eq('is_active', true)
    .limit(5);
  const ids = (data || []).map((r) => String(r.id || '').trim()).filter(Boolean);
  cache = { at: Date.now(), ids };
  return ids;
}

/** Son 10 hane: 0501…, 90501…, +90501… aynı numaradır; kısa / boş değer '' */
export function phoneKey(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
}

/** Saf: asıl hattın numarasıyla kayıtlı, şu an bağlı diğer oturumlar */
export function sameNumberCandidates({ primaryIds, connectedIds, users }) {
  const primary = new Set((primaryIds || []).map(String));
  const live = new Set((connectedIds || []).map(String));
  const phones = new Set((users || []).filter((u) => primary.has(String(u.id))).map((u) => phoneKey(u.phone)).filter(Boolean));
  return (users || [])
    .filter((u) => live.has(String(u.id)) && !primary.has(String(u.id)) && phones.has(phoneKey(u.phone)))
    .map((u) => ({ id: String(u.id), phone: phoneKey(u.phone) }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Gönderimde kullanılacak oturumlar. Asıl hat bağlıysa o; değilse aynı numaranın açık oturumu.
 * Profildeki numara yetmez: oturuma gerçekten bağlı WhatsApp numarası da aynı olmalı.
 * @returns {Promise<{ ids: string[], backup: boolean }>}
 */
export async function resolveCrmGatewaySessions() {
  const ids = await crmGatewaySessionIds();
  if (!ids.length) return { ids, backup: false };
  try {
    const live = await listConnectedGatewaySessionIds();
    if (!live.length || ids.some((id) => live.includes(id))) return { ids, backup: false };
    const { data: users } = await supabaseAdmin.from('users').select('id, phone').in('id', [...ids, ...live]);
    for (const c of sameNumberCandidates({ primaryIds: ids, connectedIds: live, users })) {
      const st = await getGatewaySessionStatus(c.id, { skipHealth: true });
      const linked = phoneKey(st?.raw?.linkedPhone || st?.raw?.linked_phone);
      if (st.ok && linked === c.phone) return { ids: [c.id], backup: true };
    }
  } catch (e) {
    console.warn('[crm-gateway] yedek oturum:', e instanceof Error ? e.message : e);
  }
  return { ids, backup: false };
}

/** @returns {Promise<{ ok: boolean, sid?: string|null, error?: string }>} */
export async function sendCrmGatewayText({ phone, message }) {
  const { ids } = await resolveCrmGatewaySessions();
  if (!ids.length) return { ok: false, error: 'super_admin_gateway_session_missing' };
  return sendGatewayTextMessage({
    phone,
    message,
    sessionId: ids[0],
    sessionCandidates: ids,
    allowSharedFallback: false
  });
}

/** Ayar ekranı için: hat bağlı mı (backup: aynı numaranın başka hesaptaki oturumu kullanılıyor) */
export async function crmGatewayStatus() {
  const { ids, backup } = await resolveCrmGatewaySessions();
  if (!ids.length) return { connected: false, status: 'missing_session' };
  const st = await getGatewaySessionStatus(ids[0]).catch(() => ({ ok: false, status: 'error' }));
  return { connected: Boolean(st.ok), backup, status: st.status || 'unknown', error: st.ok ? null : st.error || null };
}
