/**
 * Veliye WhatsApp (gateway) düz metin gönderimi — giriş bilgisi ve talep cevabı.
 * Sıra:
 *  1. Kurum 'gateway_only' ise yalnız kurumun kendi hattı (kurum kuralı).
 *  2. Öğrencinin koçu varsa önce koçun kendi hattı (kardeşlerde sırayla her çocuğun koçu);
 *     koç hattı bağlı değilse / düştüyse (ya da koçun platform hesabı yoksa) süper admin
 *     hattından (yoksa kurum hattından) gönderilir. Gönderilmiş olabilecek durumlarda
 *     (zaman aşımı, onaysız gönderim) mükerrer mesaj olmasın diye yedeğe geçilmez.
 *  3. Koçu olmayan öğrenci: kurum hattı → gönderen kişinin hattı → süper admin hattı.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { sendGatewayTextMessage, resolveSuperAdminGatewaySession } from './whatsapp-gateway-send.js';
import { resolveCoachGatewaySessionId } from './message-service.js';

/**
 * Koç hattı bu hatalarla dönerse mesaj kesin gitmemiştir → süper admin hattına geçilebilir.
 * Zaman aşımı / onaysız gönderim burada YOK: mesaj gitmiş olabilir, ikinci kez gönderilmez.
 */
export const COACH_LINE_FALLBACK_CODES = new Set([
  'COACH_NOT_LINKED',
  'GATEWAY_NOT_CONNECTED',
  'SESSION_NOT_CONNECTED',
  'SEND_PRECHECK_TIMEOUT',
  'GATEWAY_FETCH_FAILED'
]);

export function shouldFallbackFromCoachLine(result) {
  if (!result || result.ok) return false;
  return COACH_LINE_FALLBACK_CODES.has(String(result.errorCode || '').toUpperCase());
}

const defaultDeps = {
  sendGatewayTextMessage,
  resolveSuperAdminGatewaySession,
  resolveCoachGatewaySessionId
};

export async function sendParentWhatsApp(
  { phoneKey, text, institutionId, actorSub, coachIds = [] },
  deps = defaultDeps
) {
  const { sendGatewayTextMessage, resolveSuperAdminGatewaySession, resolveCoachGatewaySessionId } = {
    ...defaultDeps,
    ...deps
  };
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
  const resolveSuperSid = async () => {
    try {
      return (await resolveSuperAdminGatewaySession())?.sessionId || '';
    } catch {
      return '';
    }
  };

  if (coachIds && coachIds.some(Boolean)) {
    const coachLabel = coachNames.join(', ') || 'koç';
    let coachResult;
    if (!coachSessions.length) {
      coachResult = {
        ok: false,
        error: `Koçun (${coachLabel}) platform hesabı bulunamadı; mesaj koç hattından gönderilemedi.`,
        errorCode: 'COACH_NOT_LINKED'
      };
    } else {
      const sent = await sendGatewayTextMessage({
        phone,
        message: text,
        sessionId: coachSessions[0],
        sessionCandidates: coachSessions,
        allowSharedFallback: false
      });
      if (sent?.ok) return { ...sent, via_coach: coachNames.join(', ') || null };
      coachResult = sent?.errorCode === 'GATEWAY_NOT_CONNECTED'
        ? {
            ...sent,
            error: `Koçun (${coachLabel}) WhatsApp hattı bağlı değil. Koç, WhatsApp merkezinden kendi numarasını QR ile bağlamalı.`
          }
        : sent;
    }

    if (!shouldFallbackFromCoachLine(coachResult)) return coachResult;

    // Koç hattı yok / düştü → süper admin hattı (yoksa kurum hattı).
    const superSid = await resolveSuperSid();
    const fallbackCandidates = [...new Set([superSid, instGateway].filter(Boolean))].filter(
      (sid) => !coachSessions.includes(sid)
    );
    if (!fallbackCandidates.length) {
      return {
        ...coachResult,
        error: `${coachResult.error} Süper admin WhatsApp hattı da bağlı değil.`
      };
    }
    const viaSuper = await sendGatewayTextMessage({
      phone,
      message: text,
      sessionId: fallbackCandidates[0],
      sessionCandidates: fallbackCandidates,
      allowSharedFallback: false
    });
    if (viaSuper?.ok) {
      return {
        ...viaSuper,
        via_coach: null,
        via_super_admin: Boolean(superSid) && (viaSuper.gateway_session_id || superSid) === superSid,
        coach_fallback_reason: coachResult.error || null
      };
    }
    return {
      ...viaSuper,
      error: `${coachResult.error} Süper admin hattından da gönderilemedi: ${viaSuper?.error || 'bilinmeyen hata'}`
    };
  }

  const superSid = await resolveSuperSid();
  return sendGatewayTextMessage({
    phone,
    message: text,
    sessionId: actorSub || '',
    sessionCandidates: [instGateway, actorSub, superSid].filter(Boolean),
    allowSharedFallback: true
  });
}
