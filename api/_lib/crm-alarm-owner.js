/**
 * Arama / takip alarmı kime kurulur?
 * Alarmlar yalnız AI asistan ayarındaki "danışmanlar"a (crm_ai_assistant_settings.consultant_user_ids)
 * kurulur; hangisine kurulacağı görevin saatine ve Vardiya ekranına göre seçilir
 * (ör. sabah → 09:00–14:00 nöbetçisi, 14:00 ve sonrası → 14:00–19:00 nöbetçisi).
 * Liste ya da vardiya boşsa / okunamazsa eski davranış sürer (yedek kişi).
 */
import { supabaseAdmin } from './supabase-admin.js';
import { istanbulDayMinute, listShifts, shiftCoversMoment, timeToMinutes } from './crm-shifts.js';

/**
 * Saf: verilen ana göre danışman.
 * 1) o gün o saatte nöbette olan, 2) başka günlerde o saatte nöbette olan,
 * 3) saatten önce başlamış en son nöbetin sahibi, 4) günün ilk nöbetinin sahibi.
 */
export function alarmOwnerAt({ shifts, consultantIds, dueAt }) {
  const allow = (consultantIds || []).map(String).filter(Boolean);
  const at = Date.parse(dueAt);
  if (!allow.length || !Number.isFinite(at)) return null;
  const pool = (shifts || [])
    .filter((s) => s && s.is_active !== false && allow.includes(String(s.user_id)) && timeToMinutes(s.start_time) != null)
    .sort((a, b) => timeToMinutes(a.start_time) - timeToMinutes(b.start_time));
  if (!pool.length) return null;
  const { day, minute } = istanbulDayMinute(at);
  const hit =
    pool.find((s) => shiftCoversMoment(s, day, minute)) ||
    pool.find((s) => shiftCoversMoment(s, Number(s.day_of_week), minute)) ||
    pool.filter((s) => timeToMinutes(s.start_time) <= minute).pop() ||
    pool[0];
  return String(hit.user_id);
}

/** Otomatik açılan görevler için: (dueAt) => kullanıcı kimliği. Öğretmene özel aday kendi öğretmeninde kalır. */
export async function loadAlarmOwnerPicker({ institutionId, leadId, fallbackUserId = null }) {
  const keep = () => fallbackUserId;
  if (!institutionId) return keep;
  try {
    const [settings, lead, shifts] = await Promise.all([
      supabaseAdmin
        .from('crm_ai_assistant_settings')
        .select('consultant_user_ids')
        .eq('institution_id', String(institutionId))
        .maybeSingle(),
      supabaseAdmin.from('registration_leads').select('is_exclusive').eq('id', leadId).maybeSingle(),
      listShifts(institutionId)
    ]);
    if (settings.error || lead.error || lead.data?.is_exclusive) return keep;
    const consultantIds = settings.data?.consultant_user_ids;
    return (dueAt) => alarmOwnerAt({ shifts, consultantIds, dueAt }) || fallbackUserId;
  } catch (e) {
    console.warn('[crm-alarm-owner]', e instanceof Error ? e.message : e);
    return keep;
  }
}
