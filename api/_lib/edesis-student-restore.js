/**
 * Arşivden geri alınan öğrencinin Edesis kaydını yeniden kullanılır hale getir.
 *
 * Arşive kaldırırken Edesis kaydı siliniyordu (edesis-student-remove.js) ama geri alırken
 * Edesis'e hiçbir şey yapılmıyordu: öğrenci panelde aktif, Edesis'te yoktu ve deneme
 * tanımlanamıyordu.
 *
 *  - Edesis kaydı duruyorsa dokunulmaz (numarası ve geçmişi korunur).
 *  - Kesin olarak yoksa bulunup bağlanır ya da yeniden açılır ("Senkron durumu > Yeniden ekle" ile aynı yol).
 *  - Edesis'e ulaşılamıyorsa karar verilmez: "ulaşılamadı" ile "silinmiş" karışırsa çift kayıt açılır.
 *
 * Hata fırlatmaz; öğrencinin paneldeki geri alınması Edesis yüzünden düşmemeli.
 */
function str(v) {
  return v == null ? '' : String(v).trim();
}

async function defaultDeps() {
  const [{ supabaseAdmin }, client, enroll] = await Promise.all([
    import('./supabase-admin.js'),
    import('./edesis-client.js'),
    import('./edesis-auto-enroll.js')
  ]);
  return {
    loadSecrets: () => client.loadEdesisRuntimeSecretsFromDb(supabaseAdmin),
    isEdesisInstitution: enroll.shouldAutoEnrollEdesis,
    fetchStudent: (id) => client.fetchEdesisStudentByOgrenciId(id),
    listStudents: () => client.fetchEdesisStudentsList({}, {}),
    rowId: (row) => str(client.studentMatchKeysFromEdesisRow(row).edesisStudentId),
    provision: (row) =>
      enroll.provisionEdesisStudent({
        pending: enroll.studentToPending(row),
        platformStudentId: row.id,
        institutionId: row.institution_id
      }),
    setLink: async (studentId, edesisId) => {
      const { error } = await supabaseAdmin
        .from('students')
        .update({ edesis_ogrenci_id: edesisId })
        .eq('id', studentId);
      if (error) throw error;
    }
  };
}

/** 'exists' | 'missing' | 'unknown' */
async function edesisRecordState(edesisId, deps) {
  const found = await deps.fetchStudent(edesisId);
  if (found && (found.gradeName || found.className || found.classroomId)) return 'exists';
  // Tekil sorgu, Edesis hata verdiğinde de boş dönebiliyor: listeyle doğrula
  const listed = await deps.listStudents();
  const rows = listed?.rows || [];
  if (rows.some((r) => deps.rowId(r) === edesisId)) return 'exists';
  // Liste boş, hatalı ya da yarım geldiyse (sayfa düştü) "silinmiş" denmez
  if (listed?.error || !rows.length || Number(listed?.totalCount || 0) > rows.length) return 'unknown';
  return 'missing';
}

export async function restoreStudentInEdesis(studentRow, depsOverride) {
  const studentId = str(studentRow?.id);
  if (!studentId) return { ok: true, skipped: 'no_student' };
  const oldId = str(studentRow?.edesis_ogrenci_id);
  let deps;
  let unlinked = false;
  const relinkOld = async () => {
    if (!unlinked) return;
    try {
      await deps.setLink(studentId, oldId);
    } catch (e) {
      console.warn('[edesis restore] eski bağlantı geri yazılamadı:', e instanceof Error ? e.message : e);
    }
  };

  try {
    deps = depsOverride || (await defaultDeps());
    if (!deps.isEdesisInstitution(studentRow.institution_id)) {
      return { ok: true, skipped: 'institution_not_edesis' };
    }
    await Promise.resolve(deps.loadSecrets()).catch(() => null);

    if (oldId) {
      const state = await edesisRecordState(oldId, deps);
      if (state === 'exists') return { ok: true, alreadyThere: true, edesisStudentId: oldId };
      if (state === 'unknown') return { ok: false, edesisStudentId: oldId, error: 'edesis_unreachable' };
      await deps.setLink(studentId, null);
      unlinked = true;
    }

    const r = await deps.provision(studentRow);
    const newId = str(r?.edesisStudentId);
    if (r?.ok && newId) {
      return {
        ok: true,
        restored: true,
        created: Boolean(r.created),
        edesisStudentId: newId,
        ...(oldId ? { previousEdesisId: oldId } : {}),
        ...(r.classroom?.name ? { classroom: { name: r.classroom.name } } : {})
      };
    }
    await relinkOld();
    if (r?.skipped) return { ok: true, skipped: str(r.reason) || 'skipped' };
    return { ok: false, error: str(r?.error) || 'edesis_restore_failed' };
  } catch (e) {
    await relinkOld();
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
