import { runAsManualSend } from '../api/_lib/messaging-send-context.js';
import { requireAuthenticatedActor } from '../api/_lib/auth.js';
import { enrichStudentActor } from '../api/_lib/enrich-student-actor.js';
import { insertWhatsAppAutomationLog } from '../api/_lib/message-log.js';
import { getIstanbulDateString } from '../api/_lib/istanbul-time.js';
import {
  getMetaWhatsAppEnvStatus,
  loadMetaWhatsAppSecretsFromDb,
  metaWhatsAppConfigured,
  normalizePhoneToE164,
  parseMetaSendError,
  saveMetaWhatsAppSecretsToDb,
  sendMetaTextMessage
} from '../api/_lib/meta-whatsapp.js';
import { sendParentPdfToWhatsapp, institutionNameForStudentId } from '../api/_lib/parent-pdf-meta-send.js';
import { ensureMetaInboundDelivery, publicInboundStatus } from '../api/_lib/meta-inbound-ensure.js';

function parseBody(req) {
  const raw = req.body;
  if (raw == null) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw || '{}');
    } catch {
      return {};
    }
  }
  return raw && typeof raw === 'object' ? raw : {};
}

async function handlerInner(req, res) {
  let actor;
  try {
    actor = requireAuthenticatedActor(req);
  } catch {
    return res.status(401).json({ error: 'Missing token' });
  }
  actor = await enrichStudentActor(actor);

  const role = String(actor.role || '').trim();
  const allowed =
    role === 'super_admin' || role === 'admin' || role === 'coach' || role === 'teacher';
  if (!allowed) {
    return res.status(403).json({
      error: 'forbidden',
      hint: 'Meta WhatsApp yalnızca yönetici, koç veya öğretmen oturumu içindir.'
    });
  }

  await loadMetaWhatsAppSecretsFromDb();

  if (req.method === 'GET') {
    return res.status(200).json({ data: getMetaWhatsAppEnvStatus() });
  }

  if (req.method === 'POST') {
    const b = parseBody(req);
    if (String(b.op || '').trim() === 'configure') {
      if (role !== 'super_admin') {
        return res.status(403).json({ error: 'forbidden', hint: 'Meta bağlantısını yalnızca süper admin kaydeder.' });
      }
      const token = String(b.token || b.access_token || '').trim();
      const phoneNumberId = String(b.phone_number_id || b.phoneNumberId || '').trim();
      const wabaId = String(b.waba_id || b.wabaId || '').trim();
      if (!token || !phoneNumberId || !wabaId) {
        return res.status(400).json({
          error: 'token_phone_waba_required',
          hint: 'token + phone_number_id + waba_id gerekli.'
        });
      }
      const graphVer = String(process.env.META_GRAPH_API_VERSION || 'v21.0').trim() || 'v21.0';
      const probe = await fetch(
        `https://graph.facebook.com/${graphVer}/${encodeURIComponent(wabaId)}/phone_numbers?fields=id,display_phone_number,verified_name`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const probeJson = await probe.json().catch(() => ({}));
      const phones = probeJson?.data || [];
      const phoneOk = phones.some((p) => String(p?.id || '') === phoneNumberId);
      if (!probe.ok || !phoneOk) {
        return res.status(400).json({
          error: 'meta_probe_failed',
          hint: 'Token bu WhatsApp hesabına veya numaraya erişemiyor. WABA ve Phone number ID’yi kontrol edin.',
          graph: probeJson?.error || null,
          phones: phones.map((p) => ({ id_suffix: String(p?.id || '').slice(-6), display: p?.display_phone_number || null }))
        });
      }
      await saveMetaWhatsAppSecretsToDb({ token, phone_number_id: phoneNumberId, waba_id: wabaId });
      const inbound = await ensureMetaInboundDelivery({ apply: true }).catch((e) => ({
        ok: false,
        error: e instanceof Error ? e.message : String(e)
      }));
      return res.status(200).json({
        ok: true,
        data: getMetaWhatsAppEnvStatus(),
        display_phone_number: phones.find((p) => String(p?.id || '') === phoneNumberId)?.display_phone_number || null,
        inbound: publicInboundStatus(inbound)
      });
    }
    if (String(b.op || '').trim() === 'ensure_inbound') {
      if (role !== 'super_admin' && role !== 'admin') {
        return res.status(403).json({ error: 'forbidden', hint: 'Webhook bağlamayı yalnızca yönetici çalıştırır.' });
      }
      const inbound = await ensureMetaInboundDelivery({ apply: true });
      return res.status(200).json({
        ok: Boolean(inbound?.ok),
        data: getMetaWhatsAppEnvStatus(),
        inbound: publicInboundStatus(inbound),
        detail: {
          steps: inbound?.steps || [],
          display_phone: inbound?.display_phone || null,
          verified_name: inbound?.verified_name || null,
          subscribed_apps: inbound?.subscribed_apps || [],
          error: inbound?.error || null
        }
      });
    }
    const to = typeof b.to === 'string' ? b.to.trim() : '';
    const message = typeof b.message === 'string' ? b.message : '';
    const documentBase64 =
      typeof b.document_base64 === 'string'
        ? b.document_base64.trim()
        : typeof b.data_base64 === 'string'
          ? b.data_base64.trim()
          : '';
    const pdfUrl = typeof b.pdf_url === 'string' ? b.pdf_url.trim() : '';
    const isPdfSend = Boolean(documentBase64 || pdfUrl);
    const filename = typeof b.filename === 'string' ? b.filename.trim() : 'document.pdf';
    const caption = typeof b.caption === 'string' ? b.caption.trim() : '';
    const mimeType = typeof b.mime_type === 'string' ? b.mime_type.trim() : 'application/pdf';
    const studentId = typeof b.student_id === 'string' ? b.student_id.trim() : '';
    const studentName = typeof b.student_name === 'string' ? b.student_name.trim() : '';
    const pdfTitle = typeof b.pdf_title === 'string' ? b.pdf_title.trim() : '';

    if (!to) {
      return res.status(400).json({ error: 'to required' });
    }
    if (!message && !isPdfSend) {
      return res.status(400).json({ error: 'message or document_base64 required' });
    }
    const e164 = normalizePhoneToE164(to);
    if (!e164) {
      return res.status(400).json({ error: 'invalid_phone' });
    }

    if (!metaWhatsAppConfigured()) {
      return res.status(503).json({
        ok: false,
        error: 'meta_whatsapp_not_configured',
        hint:
          'Vercel Production’da META_WHATSAPP_TOKEN ve META_PHONE_NUMBER_ID dolu olmalı. Kaydettikten sonra redeploy.'
      });
    }

    if (role === 'coach' && !actor.coach_id && !isPdfSend) {
      return res.status(403).json({
        error: 'coach_id_required',
        hint: 'Koç hesabı veritabanıyla eşleşmedi. Çıkış yapıp tekrar giriş yapın veya yöneticinizin coaches kaydınızı e-postanızla eşlemesini isteyin.'
      });
    }

    try {
      if (isPdfSend) {
        const institutionName =
          (typeof b.institution_name === 'string' && b.institution_name.trim()) ||
          (await institutionNameForStudentId(studentId));
        const sent = await sendParentPdfToWhatsapp({
          toE164: e164,
          documentBase64,
          pdfUrl,
          filename,
          caption,
          mimeType,
          studentName,
          title: pdfTitle || caption,
          institutionName
        });
        if (!sent.ok || !sent.sid) {
          await insertWhatsAppAutomationLog({
            studentId: studentId || null,
            relatedId: null,
            kind: 'parent_pdf_meta',
            message: caption || filename,
            status: 'failed',
            logDate: getIstanbulDateString(),
            phone: e164,
            error: [sent.error, sent.hint, sent.template_error].filter(Boolean).join(' — '),
            twilio_error_code: sent.channel || null
          });
          return res.status(sent.download_url ? 409 : 500).json({
            ok: false,
            error: sent.error || 'parent_pdf_send_failed',
            hint: sent.hint || null,
            download_url: sent.download_url || null,
            channel: sent.channel || 'parent_pdf',
            template_error: sent.template_error || null,
            method: sent.method || null
          });
        }
        await insertWhatsAppAutomationLog({
          studentId: studentId || null,
          relatedId: null,
          kind: 'parent_pdf_meta',
          message: caption || filename,
          status: 'sent',
          logDate: getIstanbulDateString(),
          phone: e164,
          meta_message_id: sent.sid,
          meta_template_name: sent.meta_template_name || null
        });
        return res.status(200).json({
          ok: true,
          sid: sent.sid,
          channel: sent.channel || 'meta_template',
          method: sent.method || 'template_link',
          download_url: sent.download_url || null
        });
      }

      const { messageId } = await sendMetaTextMessage({ toE164: e164, text: message });
      if (!messageId) {
        return res.status(502).json({
          ok: false,
          error: 'meta_accepted_without_message_id',
          channel: 'meta_cloud_api'
        });
      }
      return res.status(200).json({ ok: true, sid: messageId, channel: 'meta_cloud_api' });
    } catch (e) {
      const parsed = parseMetaSendError(e);
      await insertWhatsAppAutomationLog({
        studentId: studentId || null,
        relatedId: null,
        kind: isPdfSend ? 'parent_pdf_meta' : 'manual_whatsapp',
        message: isPdfSend ? caption || filename : message,
        status: 'failed',
        logDate: getIstanbulDateString(),
        phone: e164,
        error: parsed.message,
        twilio_error_code: parsed.code || null
      });
      return res.status(500).json({ ok: false, error: parsed.message, channel: 'meta_cloud_api' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}


/** Elle gönderim: arşiv/pasif susturması elle yazılan mesajları engellemez. */
export default function handler(req, res) {
  return runAsManualSend(() => handlerInner(req, res));
}
