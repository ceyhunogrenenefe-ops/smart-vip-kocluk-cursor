/**
 * Nöbet başı randevu listesi — AI asistanın verdiği randevular, nöbeti başlayan temsilciye TEK mesajda.
 * Saatler Vardiya ekranından okunur (ör. 09:00 ve 14:00). Randevu başına 5 dk kala giden
 * hatırlatma (crm-task-reminders.js) ve randevu anındaki bildirim aynen sürer; bu liste onlara ektir.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { istanbulDayMinute, timeToMinutes } from './crm-shifts.js';

/** Nöbet başladıktan sonra bu süre içinde gönderilir / başarısızsa yeniden denenir */
export const SHIFT_LIST_WINDOW_MIN = 60;
export const SHIFT_LIST_MAX_ATTEMPTS = 3;
const PANEL_URL = 'https://www.dersonlinevipkocluk.com/crm/bugun';
const DAY_MS = 24 * 60 * 60 * 1000;

function istanbulDate(ms) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(ms));
}

function istanbulTime(ms) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
}

/**
 * Saf: son SHIFT_LIST_WINDOW_MIN dakikada başlayan nöbetler.
 * untilMs: gün sonu; nöbet gece yarısını geçiyorsa nöbet bitişi.
 */
export function shiftsJustStarted(shifts, now = Date.now()) {
  const { day, minute } = istanbulDayMinute(now);
  const date = istanbulDate(now);
  const dayStart = Date.parse(`${date}T00:00:00+03:00`);
  const out = new Map();
  for (const s of shifts || []) {
    if (!s || s.is_active === false || Number(s.day_of_week) !== day) continue;
    const start = timeToMinutes(s.start_time);
    const end = timeToMinutes(s.end_time);
    if (start == null || end == null) continue;
    if (minute < start || minute >= start + SHIFT_LIST_WINDOW_MIN) continue;
    const overnight = end !== 0 && end <= start;
    if (!overnight && end !== 0 && minute >= end) continue;
    const startLabel = String(s.start_time).slice(0, 5);
    out.set(`${s.user_id}:${startLabel}`, {
      userId: String(s.user_id),
      startMs: dayStart + start * 60000,
      untilMs: dayStart + DAY_MS + (overnight ? end * 60000 : 0),
      startLabel,
      endLabel: String(s.end_time).slice(0, 5),
      key: `shift_list:${s.user_id}:${date}:${startLabel}`
    });
  }
  return [...out.values()];
}

/** Saf: bu nöbetin listesine girecek randevular (nöbetten önce verilmiş, saati nöbet başından sonra) */
export function appointmentsForShift(tasks, shift) {
  return (tasks || [])
    .filter((t) => {
      const due = Date.parse(t.due_at);
      return (
        String(t.assigned_to) === shift.userId &&
        due >= shift.startMs &&
        due < shift.untilMs &&
        Date.parse(t.created_at) < shift.startMs
      );
    })
    .sort((a, b) => Date.parse(a.due_at) - Date.parse(b.due_at));
}

function descLine(description, label) {
  const m = String(description || '').match(new RegExp(`^${label}: *(.+)$`, 'm'));
  return m ? m[1].trim() : '';
}

/** Saf: WhatsApp metni */
export function buildShiftListText({ firstName, shift, tasks, leadById = new Map() }) {
  const items = tasks.map((t, i) => {
    const lead = leadById.get(String(t.lead_id)) || {};
    // Başlık: "AI randevu – Kişi (sınıf, hedef) – 30 Aralık Çarşamba 12:00"
    const who =
      String(t.title || '').match(/^AI randevu – (.+) – [^–]+$/)?.[1] || lead.parent_full_name || lead.full_name || 'Aday';
    const phone = descLine(t.description, 'Aranacak') || lead.phone || lead.normalized_phone || 'numara kartta yok';
    const note = descLine(t.description, 'Not');
    const lines = [`${i + 1}) *${istanbulTime(Date.parse(t.due_at))}* — ${who}`, `   Tel: ${phone}`];
    if (note) lines.push(`   Not: ${note.length > 160 ? `${note.slice(0, 159).trimEnd()}…` : note}`);
    return lines.join('\n');
  });
  return [
    `Merhaba ${firstName}, nöbetiniz başladı (${shift.startLabel}–${shift.endLabel}).`,
    `🤖 AI asistanın bugün için size verdiği randevular (${tasks.length}):`,
    '',
    items.join('\n\n'),
    '',
    'Lütfen her kişiyi kendi randevu saatinde arayın. Randevulardan 5 dakika önce ayrıca hatırlatma gelecek.',
    PANEL_URL
  ].join('\n');
}

/**
 * Saf: gönderim kaydına göre sıradaki deneme anahtarı; null → gönderme.
 * Yalnız kesin başarısız denemeler tekrarlanır; gönderilmiş ya da sonucu belirsiz (pending) kayıt varsa durulur.
 */
export function nextAttemptKey(baseKey, logRows) {
  const rows = logRows || [];
  if (rows.some((r) => r.status !== 'failed')) return null;
  if (rows.length >= SHIFT_LIST_MAX_ATTEMPTS) return null;
  return rows.length ? `${baseKey}:r${rows.length + 1}` : baseKey;
}

/** Gönderim kaydına bakıp sıradaki deneme anahtarını verir (null → gönderme) */
async function resolveAttemptKey(baseKey) {
  const keys = [baseKey];
  for (let n = 2; n <= SHIFT_LIST_MAX_ATTEMPTS; n += 1) keys.push(`${baseKey}:r${n}`);
  const { data, error } = await supabaseAdmin.from('crm_staff_alert_log').select('dedupe_key, status').in('dedupe_key', keys);
  if (error) throw new Error(error.message);
  return { key: nextAttemptKey(baseKey, data), attempt: (data || []).length + 1 };
}

async function notifyInPanel({ institutionId, userId, title, text, tag }) {
  try {
    const { error } = await supabaseAdmin.from('platform_notifications').insert({
      title,
      body: text.slice(0, 4000),
      target_type: 'user',
      target_user_id: userId,
      sender_user_id: 'system',
      sender_role: 'admin',
      institution_id: institutionId,
      priority: 'high',
      link_url: '/crm/bugun'
    });
    if (error) throw new Error(error.message);
    const { sendPushToUser } = await import('./crm-notify.js');
    await sendPushToUser(userId, { title, body: text.slice(0, 300), url: '/crm/bugun', tag });
  } catch (e) {
    console.warn('[shift-list] panel bildirimi:', e instanceof Error ? e.message : e);
  }
}

/** Nöbeti yeni başlayan her temsilciye listesini gönderir. Randevusu yoksa mesaj gitmez. */
export async function runShiftAppointmentLists({ institutionId, shifts, now = Date.now(), sendStaffAlert }) {
  const results = [];
  for (const shift of shiftsJustStarted(shifts, now)) {
    const { data: tasks, error } = await supabaseAdmin
      .from('registration_tasks')
      .select('id, lead_id, assigned_to, title, description, due_at, created_at')
      .eq('institution_id', institutionId)
      .eq('assigned_to', shift.userId)
      .like('deduplication_key', 'ai-callback:%')
      .in('status', ['pending', 'in_progress', 'overdue'])
      .gte('due_at', new Date(shift.startMs).toISOString())
      .lt('due_at', new Date(shift.untilMs).toISOString())
      .limit(50);
    if (error) throw new Error(error.message);
    const list = appointmentsForShift(tasks, shift);
    if (!list.length) continue;

    const { key: dedupeKey } = await resolveAttemptKey(shift.key);
    if (!dedupeKey) continue;

    const leadIds = [...new Set(list.map((t) => t.lead_id).filter(Boolean))];
    const { data: leads } = leadIds.length
      ? await supabaseAdmin
          .from('registration_leads')
          .select('id, full_name, parent_full_name, phone, normalized_phone')
          .in('id', leadIds)
      : { data: [] };
    const leadById = new Map((leads || []).map((l) => [String(l.id), l]));
    const textFor = (firstName) => buildShiftListText({ firstName, shift, tasks: list, leadById });

    const r = await sendStaffAlert({
      institutionId,
      userId: shift.userId,
      eventType: 'shift_list',
      dedupeKey,
      summary: `Nöbet randevu listesi (${list.length})`,
      detail: list.map((t) => istanbulTime(Date.parse(t.due_at))).join(', '),
      now,
      ignoreQuiet: true,
      ignoreRateLimit: true,
      buildText: textFor
    });
    results.push(r);
    // Panele bir kez (ilk denemede) düşer: WhatsApp hattı kopuk olsa da liste görülsün
    if (dedupeKey === shift.key && (r.status === 'sent' || r.status === 'failed')) {
      const { data: u } = await supabaseAdmin.from('users').select('name').eq('id', shift.userId).maybeSingle();
      const firstName = String(u?.name || '').trim().split(/\s+/)[0] || '';
      await notifyInPanel({
        institutionId,
        userId: shift.userId,
        title: `📋 Nöbet randevu listeniz (${list.length})`,
        text: textFor(firstName),
        tag: 'shift-list'
      });
    }
  }
  return results;
}

/** Saati gelen mesaj en geç bu kadar gecikmeyle gider; daha eskisi gönderilmez */
export const SCHEDULED_MAX_DELAY_MS = 3 * 60 * 60 * 1000;

/** Saati gelmiş tek seferlik personel mesajları (crm_scheduled_staff_messages). Metin aynen gider. */
export async function runScheduledStaffMessages({ institutionId, now = Date.now(), sendStaffAlert }) {
  const { data: rows, error } = await supabaseAdmin
    .from('crm_scheduled_staff_messages')
    .select('id, user_id, title, body')
    .eq('institution_id', institutionId)
    .eq('status', 'pending')
    .lte('send_at', new Date(now).toISOString())
    .gte('send_at', new Date(now - SCHEDULED_MAX_DELAY_MS).toISOString())
    .order('send_at')
    .limit(10);
  if (error) throw new Error(error.message);
  const results = [];
  for (const row of rows || []) {
    const { key, attempt } = await resolveAttemptKey(`scheduled:${row.id}`);
    // Önceki denemesi belirsiz kalan (pending) mesaj tekrarlanmaz
    if (!key) continue;
    const r = await sendStaffAlert({
      institutionId,
      userId: row.user_id,
      eventType: 'scheduled_list',
      dedupeKey: key,
      summary: row.title,
      detail: 'zamanlanmış liste',
      now,
      ignoreQuiet: true,
      ignoreRateLimit: true,
      buildText: () => row.body
    });
    results.push(r);
    if (attempt === 1 && (r.status === 'sent' || r.status === 'failed')) {
      await notifyInPanel({ institutionId, userId: row.user_id, title: row.title, text: row.body, tag: `scheduled-${row.id}` });
    }
    const status = r.status === 'sent' ? 'sent' : r.status === 'failed' && attempt >= SHIFT_LIST_MAX_ATTEMPTS ? 'failed' : null;
    if (status) {
      const { error: upErr } = await supabaseAdmin
        .from('crm_scheduled_staff_messages')
        .update({ status, sent_at: status === 'sent' ? new Date().toISOString() : null })
        .eq('id', row.id);
      if (upErr) console.warn('[scheduled-staff] durum yazılamadı:', upErr.message);
    }
  }
  return results;
}
