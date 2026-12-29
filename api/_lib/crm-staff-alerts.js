/**
 * FAZ 7 — Personele (temsilci / yönetici) WhatsApp bildirimi.
 * - Süper admin QR (gateway) hattından düz metin gider; ücretli Meta şablonu kullanılmaz, Meta yedeği yok.
 * - Yalnız CRM temsilci atamalı personele gider; müşteri / veliye asla gitmez.
 * - Kurum ana şalteri (crm_settings.staff_wa_enabled) varsayılan KAPALI.
 * - Sessiz saat 22:00–09:00, kişi başı saatte en fazla 6 mesaj, aynı olay için tek mesaj (dedupe_key UNIQUE).
 */
import { supabaseAdmin } from './supabase-admin.js';
import { loadMetaWhatsAppSecretsFromDb } from './meta-whatsapp.js';
import { createOrReuseMetaMessageTemplate } from './meta-template-create.js';
import { fetchMetaTemplatesFromPhoneWaba, isMetaTemplateSendableStatus } from './meta-templates-sync.js';
import { normalizePhoneToE164 } from './phone-whatsapp.js';
import { sendCrmGatewayText } from './crm-gateway-send.js';
import { waitAutoSendGap } from './whatsapp-gateway-send.js';
import { buildSalesBoard, istanbulDayStart } from './crm-sales-board.js';
import { alertRecipients, getOnDutyUserIds, listShifts } from './crm-shifts.js';
import { runShiftAppointmentLists, runScheduledStaffMessages } from './crm-shift-appointments.js';

export const STAFF_ALERT_TEMPLATE = 'crm_staff_alert';
export const STAFF_ALERT_BODY =
  "Merhaba {{1}}, CRM'de sizi bekleyen bir iş var: {{2}}. Detay: {{3}}. Lütfen CRM'den kontrol edin.";
const CRM_URL = 'https://www.dersonlinevipkocluk.com/crm/bugun';
export const QUIET_START_HOUR = 22;
export const QUIET_END_HOUR = 9;
export const MAX_PER_HOUR = 6;
/** Yalnız son 2 saatte başlayan beklemeler uyarılır (açılışta eski konuşmalar için mesaj yağmasın) */
export const FRESH_WAIT_MS = 2 * 60 * 60 * 1000;
const TEMPLATE_RECHECK_MS = 30 * 60 * 1000;

export function buildStaffAlertTemplatePayload() {
  return {
    name: STAFF_ALERT_TEMPLATE,
    language: 'tr',
    category: 'UTILITY',
    parameter_format: 'POSITIONAL',
    components: [
      {
        type: 'BODY',
        text: STAFF_ALERT_BODY,
        example: { body_text: [['Ayşe', 'Yeni lead size atandı', 'Veli: Mehmet Yılmaz, 8. sınıf, Instagram']] }
      },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: "CRM'de aç", url: CRM_URL }] }
    ]
  };
}

export function istanbulHour(now = Date.now()) {
  return Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', hour12: false }).format(new Date(now))
  ) % 24;
}

export function istanbulMinute(now = Date.now()) {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', minute: '2-digit' }).format(new Date(now)));
}

export function isQuietHour(now = Date.now()) {
  const h = istanbulHour(now);
  return h >= QUIET_START_HOUR || h < QUIET_END_HOUR;
}

function ymd(now) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(now));
}

/** Meta şablon parametresi: yeni satır / sekme / 4+ boşluk yasak */
export function cleanParam(text, max = 120) {
  const s = String(text ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, max);
  return s || '-';
}

/** Gateway düz metni (şablon gövdesiyle aynı içerik + CRM bağlantısı) */
export function buildStaffAlertText({ firstName, summary, detail }) {
  return (
    STAFF_ALERT_BODY.replace('{{1}}', cleanParam(firstName, 40))
      .replace('{{2}}', cleanParam(summary, 80))
      .replace('{{3}}', cleanParam(detail, 160)) + '\n' + CRM_URL
  );
}

async function saveTemplateState(institutionId, patch) {
  await supabaseAdmin
    .from('crm_settings')
    .upsert({ institution_id: institutionId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'institution_id' });
}

/** Şablon yoksa Meta'ya onaya gönderir; varsa durumunu çeker ve crm_settings'e yazar. */
export async function ensureStaffAlertTemplate(institutionId, { force = false } = {}) {
  const { data: settings } = await supabaseAdmin
    .from('crm_settings')
    .select('staff_wa_template_status, staff_wa_template_checked_at')
    .eq('institution_id', institutionId)
    .maybeSingle();
  const status = String(settings?.staff_wa_template_status || '');
  const checkedAt = settings?.staff_wa_template_checked_at ? new Date(settings.staff_wa_template_checked_at).getTime() : 0;
  if (!force && isMetaTemplateSendableStatus(status)) return { status, approved: true, cached: true };
  if (!force && checkedAt && Date.now() - checkedAt < TEMPLATE_RECHECK_MS) {
    return { status, approved: false, cached: true };
  }

  await loadMetaWhatsAppSecretsFromDb();
  let result;
  try {
    const existing = await fetchMetaTemplatesFromPhoneWaba(STAFF_ALERT_TEMPLATE, { includeComponents: false });
    const hit = (existing.matches || []).find((r) => String(r.name || '') === STAFF_ALERT_TEMPLATE);
    result = hit
      ? { ok: true, status: String(hit.status || 'UNKNOWN') }
      : await createOrReuseMetaMessageTemplate(buildStaffAlertTemplatePayload());
  } catch (e) {
    result = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  const newStatus = result.ok ? String(result.status || 'PENDING').toUpperCase() : 'ERROR';
  await saveTemplateState(institutionId, {
    staff_wa_template_status: newStatus,
    staff_wa_template_checked_at: new Date().toISOString(),
    staff_wa_template_error: result.ok ? null : String(result.error || 'meta_error').slice(0, 500)
  });
  return { status: newStatus, approved: isMetaTemplateSendableStatus(newStatus), error: result.ok ? null : result.error };
}

async function recipient(userId) {
  const { data: assign } = await supabaseAdmin
    .from('crm_user_assignments')
    .select('user_id, is_active, wa_alerts_enabled')
    .eq('user_id', String(userId))
    .maybeSingle();
  if (!assign || assign.is_active === false || assign.wa_alerts_enabled === false) return null;
  const { data: user } = await supabaseAdmin.from('users').select('id, name, phone').eq('id', String(userId)).maybeSingle();
  const phone = normalizePhoneToE164(user?.phone || '');
  if (!user || !phone) return null;
  return { id: String(user.id), firstName: String(user.name || '').trim().split(/\s+/)[0] || 'Merhaba', phone };
}

async function sentLastHour(userId, now) {
  const { count } = await supabaseAdmin
    .from('crm_staff_alert_log')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', String(userId))
    .eq('status', 'sent')
    .gte('created_at', new Date(now - 60 * 60 * 1000).toISOString());
  return count || 0;
}

/**
 * Tek personel bildirimi. Önce dedupe kaydı açılır (UNIQUE) → aynı olay iki kez gönderilmez.
 * buildText: verilirse tek satırlık standart metin yerine bu metin gider (ör. çok satırlı randevu listesi).
 * @returns {Promise<{ status: string, error?: string }>}
 */
export async function sendStaffAlert({
  institutionId,
  userId,
  eventType,
  dedupeKey,
  summary,
  detail,
  now = Date.now(),
  ignoreQuiet = false,
  ignoreRateLimit = false,
  buildText = null
}) {
  if (!userId) return { status: 'skipped', error: 'no_user' };
  if (!ignoreQuiet && isQuietHour(now)) return { status: 'skipped', error: 'quiet_hours' };
  const to = await recipient(userId);
  if (!to) return { status: 'skipped', error: 'recipient_not_eligible' };
  if (!ignoreRateLimit && (await sentLastHour(userId, now)) >= MAX_PER_HOUR) return { status: 'skipped', error: 'rate_limited' };

  const { data: logRow, error: insErr } = await supabaseAdmin
    .from('crm_staff_alert_log')
    .insert({
      institution_id: institutionId,
      user_id: to.id,
      event_type: eventType,
      dedupe_key: dedupeKey,
      to_phone: to.phone,
      summary: `${summary} — ${detail}`.slice(0, 300),
      status: 'pending'
    })
    .select('id')
    .single();
  if (insErr) {
    if (String(insErr.code) === '23505') return { status: 'duplicate' };
    return { status: 'failed', error: insErr.message };
  }

  try {
    const sent = await sendCrmGatewayText({
      phone: to.phone,
      message: buildText ? buildText(to.firstName) : buildStaffAlertText({ firstName: to.firstName, summary, detail })
    });
    if (!sent.ok) throw new Error(sent.error || 'gateway_send_failed');
    await supabaseAdmin
      .from('crm_staff_alert_log')
      .update({ status: 'sent', meta_message_id: sent.sid || null })
      .eq('id', logRow.id);
    // Otomatik gönderimlerde alıcılar arası kısa bekleme (numara güvenliği)
    await waitAutoSendGap();
    return { status: 'sent' };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await supabaseAdmin.from('crm_staff_alert_log').update({ status: 'failed', error: msg.slice(0, 500) }).eq('id', logRow.id);
    return { status: 'failed', error: msg };
  }
}

const CHANNEL_TR = { whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook' };

function contactLabel(w) {
  const name = String(w.contact_name || '').trim();
  if (name && !/^(instagram|facebook) (kullanıcısı|user)/i.test(name)) return name;
  if (w.contact_username) return `@${String(w.contact_username).replace(/^@/, '')}`;
  return String(w.contact_identifier || 'Müşteri');
}

function istanbulSlotLabel(iso) {
  return new Date(iso).toLocaleString('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: 'numeric',
    month: 'long',
    weekday: 'long',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function displayPhone(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  const n = d.startsWith('90') ? d.slice(2) : d.startsWith('0') ? d.slice(1) : d;
  return n.length === 10 ? `0${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6, 8)} ${n.slice(8)}` : String(raw || '-');
}

/** Gelecekteki, danışmana bildirilmemiş AI randevu görevleri için bildirim gönderir. */
async function pendingAiAppointmentAlerts(institutionId, now) {
  const { data: tasks } = await supabaseAdmin
    .from('registration_tasks')
    .select('id, lead_id, assigned_to, due_at, deduplication_key')
    .eq('institution_id', institutionId)
    .like('deduplication_key', 'ai-callback:%')
    .in('status', ['pending', 'in_progress'])
    .not('assigned_to', 'is', null)
    .gt('due_at', new Date(now).toISOString())
    .gte('created_at', new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString())
    .limit(50);
  if (!tasks?.length) return [];
  const keys = tasks.map((t) => `ai_appointment:${t.id}`);
  const { data: done } = await supabaseAdmin
    .from('crm_staff_alert_log')
    .select('dedupe_key, status')
    .in('dedupe_key', keys);
  // Başarısız kayıt da var sayılır (dedupe UNIQUE); tekrar deneme için önce silinmesi gerekir
  const seen = new Set((done || []).map((d) => d.dedupe_key));
  const todo = tasks.filter((t) => !seen.has(`ai_appointment:${t.id}`));
  if (!todo.length) return [];
  const leadIds = todo.map((t) => t.lead_id).filter(Boolean);
  const { data: leads } = leadIds.length
    ? await supabaseAdmin
        .from('registration_leads')
        .select('id, full_name, parent_full_name, phone, normalized_phone, grade_program')
        .in('id', leadIds)
    : { data: [] };
  const leadById = new Map((leads || []).map((l) => [String(l.id), l]));
  const results = [];
  for (const t of todo) {
    const l = leadById.get(String(t.lead_id)) || {};
    const who = [l.parent_full_name ? `Veli ${l.parent_full_name}` : '', l.full_name && l.full_name !== l.parent_full_name ? l.full_name : '']
      .filter(Boolean)
      .join(', ');
    results.push(
      await sendStaffAlert({
        institutionId,
        userId: t.assigned_to,
        eventType: 'ai_appointment',
        dedupeKey: `ai_appointment:${t.id}`,
        summary: `🤖 AI asistan sizin için randevu ayarladı: ${istanbulSlotLabel(t.due_at)}`,
        detail: `takviminize alarm eklendi. Aranacak tel: ${displayPhone(l.phone || l.normalized_phone)} · ${who || 'Aday'}`,
        now,
        ignoreQuiet: true
      })
    );
  }
  return results;
}

/** Zamanlanmış görev: kurum başına SLA 15/30 dk, yeni atanan lead, 09:30 gecikmiş görev özeti. */
export async function runStaffAlertsJob({ now = Date.now() } = {}) {
  const out = { institutions: 0, sent: 0, skipped: 0, failed: 0, template: null, events: [] };

  const { data: settingsRows } = await supabaseAdmin.from('crm_settings').select('*').eq('staff_wa_enabled', true);
  if (!settingsRows?.length) return { ...out, note: 'staff_wa_disabled' };
  out.channel = 'gateway_super_admin';

  const tally = (r, event) => {
    if (r.status === 'sent') out.sent += 1;
    else if (r.status === 'failed') out.failed += 1;
    else out.skipped += 1;
    if (r.status === 'sent' || r.status === 'failed') out.events.push({ event, status: r.status, error: r.error });
  };

  for (const st of settingsRows) {
    const inst = String(st.institution_id);
    out.institutions += 1;

    // 0) AI asistan randevusu: danışmana henüz bildirilmediyse gönder (anında gönderim başarısız
    //    olduysa ya da randevu sonradan elle eklendiyse yakalar). Aynı dedupe anahtarı → tek mesaj.
    for (const r of await pendingAiAppointmentAlerts(inst, now)) tally(r, 'ai_appointment');

    // 0b) Nöbeti yeni başlayan temsilciye bugünkü AI randevularının listesi. Hata diğer uyarıları durdurmaz.
    try {
      const shifts = await listShifts(inst);
      for (const r of await runShiftAppointmentLists({ institutionId: inst, shifts, now, sendStaffAlert })) tally(r, 'shift_list');
    } catch (e) {
      console.warn('[staff-alerts] nöbet randevu listesi:', e instanceof Error ? e.message : e);
      out.events.push({ event: 'shift_list', status: 'error', error: e instanceof Error ? e.message : String(e) });
    }

    // 0c) Saati gelen tek seferlik personel mesajları
    try {
      for (const r of await runScheduledStaffMessages({ institutionId: inst, now, sendStaffAlert })) tally(r, 'scheduled_list');
    } catch (e) {
      console.warn('[staff-alerts] zamanlanmış mesaj:', e instanceof Error ? e.message : e);
      out.events.push({ event: 'scheduled_list', status: 'error', error: e instanceof Error ? e.message : String(e) });
    }

    if (isQuietHour(now)) continue;
    const adminId = st.staff_wa_admin_user_id ? String(st.staff_wa_admin_user_id) : null;
    // Vardiya: o an görevde olan temsilciler (null → vardiya tanımlı değil)
    const onDuty = await getOnDutyUserIds(inst, now);

    // 1) SLA: yalnız son 2 saatte başlayan beklemeler
    const board = await buildSalesBoard({ institutionId: inst, now });
    for (const w of board.waiting) {
      // Yorum / PDF otomasyonundan gelen kişi için uyarı yok
      if (w.from_comment) continue;
      const since = new Date(w.waiting_since).getTime();
      if (now - since > FRESH_WAIT_MS) continue;
      const who = contactLabel(w);
      const ch = CHANNEL_TR[w.channel] || w.channel;
      const base = `${w.conversation_id}:${since}`;
      // Öğretmene özel aday nöbetçi temsilcilere bildirilmez; vardiyasına bakılmadan yalnız öğretmene gider
      const duty = w.is_exclusive && w.assigned_user_id ? null : onDuty;
      const offDuty = Boolean(duty && w.assigned_user_id && !duty.includes(String(w.assigned_user_id)));
      const note = offDuty ? ` — nöbet: ${w.assigned_name || 'sorumlu temsilci'} görevde değil` : '';
      if (w.waiting_minutes >= 15) {
        for (const uid of alertRecipients({ assignedUserId: w.assigned_user_id, onDuty: duty })) {
          tally(
            await sendStaffAlert({
              institutionId: inst,
              userId: uid,
              eventType: 'sla_15',
              dedupeKey: `sla15:${base}:${uid}`,
              summary: `${w.waiting_minutes} dakikadır cevap bekleyen müşteri`,
              detail: `${who} (${ch})${note}`,
              now
            }),
            'sla_15'
          );
        }
      }
      if (w.waiting_minutes >= 30) {
        for (const uid of alertRecipients({
          assignedUserId: w.assigned_user_id,
          onDuty: duty,
          adminUserId: adminId,
          includeAdmin: true
        })) {
          const isAdminCopy = uid === adminId && uid !== String(w.assigned_user_id || '');
          tally(
            await sendStaffAlert({
              institutionId: inst,
              userId: uid,
              eventType: 'sla_30',
              dedupeKey: `sla30:${base}:${uid}`,
              summary: `KIRMIZI: ${w.waiting_minutes} dakikadır cevapsız müşteri`,
              detail: isAdminCopy
                ? `${who} (${ch}) — temsilci: ${w.assigned_name || 'atanmamış'}${note}`
                : `${who} (${ch})${note}`,
              now
            }),
            'sla_30'
          );
        }
      }
    }

    // 2) Son 30 dk içinde oluşturulup birine atanmış lead
    const { data: leads } = await supabaseAdmin
      .from('registration_leads')
      .select('id, full_name, parent_full_name, grade_program, source, origin, assigned_user_id, created_at')
      .eq('institution_id', inst)
      .is('deleted_at', null)
      .eq('is_internal', false)
      .not('assigned_user_id', 'is', null)
      .gte('created_at', new Date(now - 30 * 60 * 1000).toISOString())
      .limit(50);
    for (const l of leads || []) {
      if (l.origin === 'comment') continue;
      const name = l.parent_full_name || l.full_name || 'İsimsiz';
      const parts = [name, l.grade_program, l.source].filter(Boolean).join(', ');
      tally(
        await sendStaffAlert({
          institutionId: inst,
          userId: l.assigned_user_id,
          eventType: 'lead_assigned',
          dedupeKey: `lead:${l.id}:${l.assigned_user_id}`,
          summary: 'Yeni lead size atandı',
          detail: parts,
          now
        }),
        'lead_assigned'
      );
    }

    // 3) 09:30 sonrası (öğlene kadar) günde bir gecikmiş görev özeti
    const h = istanbulHour(now);
    if ((h === 9 && istanbulMinute(now) >= 30) || (h >= 10 && h < 12)) {
      const { data: tasks } = await supabaseAdmin
        .from('registration_tasks')
        .select('assigned_to')
        .eq('institution_id', inst)
        .eq('status', 'pending')
        .lt('due_at', new Date(istanbulDayStart(now)).toISOString())
        .not('assigned_to', 'is', null)
        .limit(1000);
      const counts = new Map();
      for (const t of tasks || []) counts.set(String(t.assigned_to), (counts.get(String(t.assigned_to)) || 0) + 1);
      for (const [uid, n] of counts) {
        tally(
          await sendStaffAlert({
            institutionId: inst,
            userId: uid,
            eventType: 'overdue_digest',
            dedupeKey: `digest:${uid}:${ymd(now)}`,
            summary: `${n} gecikmiş göreviniz var`,
            detail: 'Bugünkü işlerim sayfasında listelendi',
            now
          }),
          'overdue_digest'
        );
      }
    }
  }
  return out;
}
