/**
 * Öğrenci arşive kaldırıldığında ya da kalıcı silindiğinde Edesis kaydını da sil.
 *
 * Edesis panelindeki "Sil" ile aynı çağrı: DELETE /api/services/app/Ogrencies/Delete?Id=
 * Edesis bunu kendi içinde "silinmiş öğrenciler" listesine alır (geri alınabilir).
 * Aynı Edesis kaydı başka AKTİF bir platform öğrencisine bağlıysa (aynı çocuğun
 * ikinci kaydı) Edesis'e dokunulmaz.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { loadEdesisRuntimeSecretsFromDb, edesisAbpRequest } from './edesis-client.js';
import { studentRowIsInactive } from './student-messaging-mute.js';

export async function removeStudentFromEdesis(studentRow, { excludeStudentId } = {}) {
  const eid = String(studentRow?.edesis_ogrenci_id || '').trim();
  if (!eid) return { ok: true, skipped: 'not_linked' };
  try {
    const { data: others } = await supabaseAdmin
      .from('students')
      .select('id, name, enrollment_status, deleted_at')
      .eq('edesis_ogrenci_id', eid)
      .neq('id', String(excludeStudentId || studentRow.id || ''));
    const activeOther = (others || []).find((o) => !studentRowIsInactive(o));
    if (activeOther) return { ok: true, skipped: 'shared_with_active_student', otherStudent: activeOther.name };

    await loadEdesisRuntimeSecretsFromDb(supabaseAdmin).catch(() => null);
    const r = await edesisAbpRequest(`/api/services/app/Ogrencies/Delete?Id=${encodeURIComponent(eid)}`, {
      method: 'DELETE'
    });
    if (r.ok) return { ok: true, deleted: true, edesisStudentId: eid };
    const msg = r?.json?.error?.message || r?.text || '';
    return { ok: false, edesisStudentId: eid, error: `edesis_delete_failed HTTP ${r.status || '?'} ${String(msg).slice(0, 200)}` };
  } catch (e) {
    return { ok: false, edesisStudentId: eid, error: e instanceof Error ? e.message : String(e) };
  }
}
