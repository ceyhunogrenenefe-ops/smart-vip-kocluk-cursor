/**
 * Bir Edesis öğrenci kaydı yalnız bir platform öğrencisine bağlanabilir.
 *
 * Neden: "Zeynep Erdoğan" (7-A) ad eşleşmesiyle "ZEYNEP TANEM ERDOĞAN"ın (8-C)
 * Edesis kaydına, Tuana Elif Yıldız (10-A) Talha Çevik'in kaydına bağlanmıştı;
 * karne ve sonuçlarda başka çocuğun verisi görünüyordu.
 */
import { supabaseAdmin } from './supabase-admin.js';

/** Aynı Edesis id'sine bağlı başka öğrenci var mı? Varsa {id,name,class_level} döner. */
export async function findOtherStudentWithEdesisId(edesisStudentId, platformStudentId) {
  const eid = String(edesisStudentId || '').trim();
  if (!eid) return null;
  const { data, error } = await supabaseAdmin
    .from('students')
    .select('id, name, class_level')
    .eq('edesis_ogrenci_id', eid)
    .neq('id', String(platformStudentId || ''))
    .limit(1);
  if (error) return null;
  return data?.[0] || null;
}
