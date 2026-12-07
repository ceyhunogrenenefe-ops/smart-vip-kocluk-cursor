/**
 * Pasife alınan öğrencilere otomatik WhatsApp mesajı gitmesin.
 *
 * Öğrenci pasife alındığında `enrollment_status` 'withdrawn' olur (ve genelde
 * `deleted_at` dolar). Otomasyonların çoğu öğrenciyi kimliğiyle değil TELEFON
 * NUMARASIYLA gönderdiği için susturma numara bazında yapılır.
 *
 * DİKKAT — kardeş durumu: aynı veli numarası hem pasif hem aktif öğrenciye
 * bağlı olabilir. Böyle bir numara susturulmaz; aktif kardeş yüzünden mesaj
 * almaya devam etmeli. Yalnızca SADECE pasif öğrencilere ait numaralar susar.
 *
 * Bu yalnız OTOMATİK gönderimleri kapsar. Temsilcinin elle yazdığı mesaj
 * engellenmez — pasif bir öğrenciye bilinçli mesaj atılabilmeli.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { errorMessage } from './error-msg.js';
import { normalizePhoneToE164 } from './phone-whatsapp.js';

/** Pasif sayılan kayıt durumları. */
export const INACTIVE_ENROLLMENT_STATUSES = new Set([
  'withdrawn',
  'cancelled',
  'canceled',
  'inactive',
  'passive',
  'archived',
  'frozen'
]);

/** Öğrenci satırı pasif mi? (enrollment_status veya deleted_at) */
export function studentRowIsInactive(row) {
  if (!row) return false;
  if (row.deleted_at) return true;
  const st = String(row.enrollment_status || '').trim().toLowerCase();
  return INACTIVE_ENROLLMENT_STATUSES.has(st);
}

/**
 * Otomatik mesaj almamalı mı? Pasif/arşiv öğrenci ya da aktif olup
 * "WhatsApp otomasyonu" kapatılmış öğrenci (whatsapp_automation_enabled = false).
 */
export function studentRowIsMessagingMuted(row) {
  if (!row) return false;
  if (studentRowIsInactive(row)) return true;
  return row.whatsapp_automation_enabled === false;
}

/** Karşılaştırma için numara anahtarı; normalize edilemezse ham rakamlar. */
export function phoneKey(value) {
  const e164 = normalizePhoneToE164(value);
  if (e164) return e164;
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 10 ? `+${digits}` : '';
}

const PHONE_FIELDS = ['phone', 'parent_phone', 'parent_phone_2', 'mother_phone', 'father_phone'];

function rowPhoneKeys(row) {
  const out = [];
  for (const field of PHONE_FIELDS) {
    if (row[field] === undefined) continue;
    const key = phoneKey(row[field]);
    if (key) out.push(key);
  }
  return out;
}

/**
 * Susturulacak numaralar (saf fonksiyon — test edilir).
 *
 * Bir numara SADECE pasif/silinmiş öğrencilere aitse susar. Aynı numara aktif
 * bir öğrencide (kardeş) ya da aktif bir personelde (öğretmen, koç, yönetici —
 * öğretmenin çocuğu ya da kendisi öğrenci kaydında olabiliyor) geçiyorsa susmaz.
 */
export function buildMutedPhoneKeys(students = [], activeStaff = []) {
  const inactive = new Set();
  const active = new Set();
  for (const row of students || []) {
    const target = studentRowIsMessagingMuted(row) ? inactive : active;
    for (const key of rowPhoneKeys(row)) target.add(key);
  }
  for (const user of activeStaff || []) {
    if (!user || user.is_active === false) continue;
    const key = phoneKey(user.phone);
    if (key) active.add(key);
  }
  for (const key of active) inactive.delete(key);
  return inactive;
}

async function loadAllStudentsForMute() {
  const all = [];
  // Supabase tek seferde en fazla 1000 satır döndürür; sayfalayarak oku
  for (let from = 0; from < 50000; from += 1000) {
    const { data, error } = await supabaseAdmin
      .from('students')
      .select('id, enrollment_status, deleted_at, whatsapp_automation_enabled, phone, parent_phone')
      .order('id', { ascending: true })
      .range(from, from + 999);
    if (error) throw error;
    all.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return all;
}

async function loadActiveStaffForMute() {
  try {
    const { data, error } = await supabaseAdmin
      .from('users')
      .select('id, role, is_active, phone')
      .neq('role', 'student')
      .limit(5000);
    if (error) throw error;
    return data || [];
  } catch (e) {
    console.warn('[student-mute] personel listesi okunamadı:', errorMessage(e));
    return [];
  }
}

let cache = { at: 0, muted: new Set() };
const CACHE_MS = 60_000;

/** Yalnızca pasif öğrencilere ait numaralar. */
export async function loadMutedPhoneKeys({ force = false } = {}) {
  if (!force && Date.now() - cache.at < CACHE_MS) return cache.muted;
  try {
    const [students, staff] = await Promise.all([loadAllStudentsForMute(), loadActiveStaffForMute()]);
    const muted = buildMutedPhoneKeys(students, staff);
    cache = { at: Date.now(), muted };
    return muted;
  } catch (e) {
    console.warn('[student-mute] liste okunamadı:', errorMessage(e));
    // Okuyamazsak kimseyi susturma: mevcut davranış bozulmasın
    return cache.muted.size ? cache.muted : new Set();
  }
}

/** Bu numaraya otomatik mesaj gitmeli mi? */
export async function isAutomationMutedPhone(phone) {
  const key = phoneKey(phone);
  if (!key) return false;
  const muted = await loadMutedPhoneKeys();
  return muted.has(key);
}

/** Öğrenci kimliğiyle doğrudan kontrol (kimliği elinde olan otomasyonlar için). */
export async function isStudentInactive(studentId) {
  const id = String(studentId || '').trim();
  if (!id) return false;
  try {
    const { data, error } = await supabaseAdmin
      .from('students')
      .select('id, enrollment_status, deleted_at, whatsapp_automation_enabled')
      .eq('id', id)
      .maybeSingle();
    if (error || !data) return false;
    return studentRowIsMessagingMuted(data);
  } catch {
    return false;
  }
}

/** Test / öğrenci güncellemesi sonrası önbelleği düşür. */
export function resetMutedPhoneCache() {
  cache = { at: 0, muted: new Set() };
}
