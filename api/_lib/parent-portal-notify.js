/**
 * Veliye WhatsApp (gateway) düz metin gönderimi — giriş bilgisi ve talep cevabı.
 * Kurum 'gateway_only' ise yalnız kurumun kendi hattından gider; değilse
 * kurum hattı → gönderen yöneticinin hattı → süper admin hattı sırasıyla denenir.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { sendGatewayTextMessage, resolveSuperAdminGatewaySession } from './whatsapp-gateway-send.js';

export async function sendParentWhatsApp({ phoneKey, text, institutionId, actorSub }) {
  const phone = `+90${phoneKey}`;
  let inst = null;
  if (institutionId) {
    try {
      const { data } = await supabaseAdmin
        .from('institutions')
        .select('id, name, whatsapp_send_mode, whatsapp_gateway_user_id')
        .eq('id', String(institutionId))
        .maybeSingle();
      inst = data || null;
    } catch {
      inst = null;
    }
  }
  const instGateway = inst?.whatsapp_gateway_user_id ? String(inst.whatsapp_gateway_user_id) : '';

  if (String(inst?.whatsapp_send_mode || '') === 'gateway_only') {
    if (!instGateway) {
      return { ok: false, error: `${inst?.name || 'Kurum'}: WhatsApp hattı tanımlı değil.` };
    }
    return sendGatewayTextMessage({
      phone,
      message: text,
      sessionId: instGateway,
      sessionCandidates: [instGateway],
      allowSharedFallback: false
    });
  }

  let superSid = '';
  try {
    superSid = (await resolveSuperAdminGatewaySession())?.sessionId || '';
  } catch {
    superSid = '';
  }
  return sendGatewayTextMessage({
    phone,
    message: text,
    sessionId: actorSub || '',
    sessionCandidates: [instGateway, actorSub, superSid].filter(Boolean),
    allowSharedFallback: true
  });
}
