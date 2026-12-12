import { supabaseAdmin } from './supabase-admin.js';
import { buildClassSessionAttendanceRoster } from './class-session-attendance-roster.js';

/**
 * Koç yoklama özeti için dersin TAM listesi.
 *
 * Öğretmen bazen yalnız değiştirdiği satırları gönderir (toplu deneme/etüt yoklaması,
 * ikinci Kaydet). Özet yalnız o isteğin satırlarından kurulursa koç eksik rapor alır
 * (ör. 7 kişilik sınıfta "Toplam 4"). Burada:
 *   1) bu istekte gelen satırlar,
 *   2) bu ders için daha önce kaydedilmiş satırlar,
 *   3) sınıf listesinde olup hiç işaretlenmemiş öğrenciler (Katılmadı — ekranda da öyle görünür)
 * birleştirilir. Öncelik: istek > kayıt > liste.
 */
export function mergeCoachSummaryRows({ prepared = [], savedRows = [], roster = [], nameById = new Map() }) {
  const byId = new Map();
  const order = [];
  const put = (id, row) => {
    if (!byId.has(id)) order.push(id);
    byId.set(id, row);
  };

  const rosterNames = new Map(roster.map((r) => [String(r.student_id), r.student_name]));
  const nameFor = (id, fallback) =>
    String(fallback || '').trim() || rosterNames.get(id) || nameById.get(id) || null;

  for (const r of roster) {
    const id = String(r.student_id || '').trim();
    if (!id) continue;
    put(id, { student_id: id, student_name: nameFor(id, r.student_name), status: 'absent', camera_status: 'n_a', unmarked: true });
  }
  for (const r of savedRows) {
    const id = String(r.student_id || '').trim();
    if (!id) continue;
    put(id, {
      student_id: id,
      student_name: nameFor(id, byId.get(id)?.student_name),
      status: r.status,
      camera_status: r.camera_status ?? null
    });
  }
  for (const r of prepared) {
    const id = String(r.student_id || '').trim();
    if (!id) continue;
    put(id, { ...r, student_name: nameFor(id, r.student_name || byId.get(id)?.student_name) });
  }
  return order.map((id) => byId.get(id));
}

export async function loadCoachSummaryFullRows({ session, prepared }) {
  const sessionId = String(session?.id || '').trim();
  let savedRows = [];
  let roster = [];
  try {
    const { data } = await supabaseAdmin
      .from('class_session_attendance')
      .select('student_id,status,camera_status')
      .eq('session_id', sessionId);
    savedRows = data || [];
  } catch {
    savedRows = [];
  }
  try {
    roster = await buildClassSessionAttendanceRoster({ classId: session?.class_id, subject: session?.subject });
  } catch {
    roster = [];
  }

  // Liste dışında kalan kayıtlı öğrencilerin adları
  const known = new Set([
    ...roster.map((r) => String(r.student_id)),
    ...prepared.filter((r) => r.student_name).map((r) => String(r.student_id))
  ]);
  const missing = [...new Set(savedRows.map((r) => String(r.student_id)))].filter((id) => !known.has(id));
  const nameById = new Map();
  if (missing.length) {
    try {
      const { data } = await supabaseAdmin.from('students').select('id,name').in('id', missing);
      for (const s of data || []) nameById.set(String(s.id), s.name);
    } catch {
      /* ad yoksa id ile yazılır */
    }
  }

  const rows = mergeCoachSummaryRows({ prepared, savedRows, roster, nameById });
  const trialIds = new Set(roster.filter((r) => r.is_trial).map((r) => String(r.student_id)));
  return { rows, trialIds };
}
