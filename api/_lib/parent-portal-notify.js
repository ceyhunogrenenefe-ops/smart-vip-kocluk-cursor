/**
 * Veliye WhatsApp (gateway) düz metin gönderimi — giriş bilgisi ve talep cevabı.
 * Sıra:
 *  1. Kurum 'gateway_only' ise yalnız kurumun kendi hattı (kurum kuralı).
 *  2. Öğrencinin koçu varsa YALNIZ koçun kendi hattı (kardeşlerde sırayla her çocuğun koçu);
 *     koç hattı bağlı değilse süper admin hattına düşmez, hata döner.
 *  3. Koçu olmayan öğrenci: kurum hattı → gönderen kişinin hattı → süper admin hattı.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { sendGatewayTextMessage, resolveSuperAdminGatewaySession } from './whatsapp-gateway-send.js';
import { resolveCoachGatewaySessionId } from './message-service.js';

export async function sendParentWhatsApp({ phoneKey, text, institutionId, actorSub, coachIds = [] }) {
  const phone = `+${phoneKey}`;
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

  const coachSessions = [];
  const coachNames = [];
  for (const cid of [...new Set((coachIds || []).map((c) => String(c || '').trim()).filter(Boolean))]) {
    try {
      const sid = await resolveCoachGatewaySessionId(cid);
      if (sid && !coachSessions.includes(sid)) coachSessions.push(sid);
    } catch {
      /* koç satırı okunamadı */
    }
    try {
      const { data: c } = await supabaseAdmin.from('coaches').select('name').eq('id', cid).maybeSingle();
      if (c?.name) coachNames.push(String(c.name));
    } catch {
      /* ad yalnız hata metni için */
    }
  }
  if (coachIds && coachIds.some(Boolean)) {
    if (!coachSessions.length) {
      return {
        ok: false,
        error: `Koçun (${coachNames.join(', ') || 'koç'}) platform hesabı bulunamadı; mesaj koç hattından gönderilemedi.`,
        errorCode: 'COACH_NOT_LINKED'
      };
    }
    const sent = await sendGatewayTextMessage({
      phone,
      message: text,
      sessionId: coachSessions[0],
      sessionCandidates: coachSessions,
      allowSharedFallback: false
    });
    if (!sent?.ok && sent?.errorCode === 'GATEWAY_NOT_CONNECTED') {
      return {
        ...sent,
        error: `Koçun (${coachNames.join(', ') || 'koç'}) WhatsApp hattı bağlı değil. Koç, WhatsApp merkezinden kendi numarasını QR ile bağlamalı.`
      };
    }
    return { ...sent, via_coach: coachNames.join(', ') || null };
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
