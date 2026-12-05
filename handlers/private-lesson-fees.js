/**
 * Muhasebe — Özel Ders Ücretleri (veli tahsilatı).
 * Öğretmen hakediş / payroll tablolarına yazmaz; yalnızca tamamlanan özel
 * dersleri okur. Dış öğrenci + payment_accounts (banka) seçimi destekler.
 *
 * ÖLÇÜ BİRİMİ: ders adedi — 1 ders = LESSON_DURATION_MINUTES (40 dk).
 * Birim ücret bir DERSİN ücretidir; satır tutarı = ders adedi × birim ücret.
 * `hours`/`system_hours`/`hours_override` adları eski mobil paketler
 * bozulmasın diye korunuyor, taşıdıkları değer ders adedidir; yeni adlar
 * `units`/`system_units`/`units_override`.
 */
import { requireAuthenticatedActor, hasInstitutionAccess } from '../api/_lib/auth.js';
import { errorMessage } from '../api/_lib/error-msg.js';
import {
  actorIsAdminLike,
  actorRoleSet,
  roleSetHasAdmin,
  roleSetHasSuperAdmin
} from '../api/_lib/actor-roles.js';
import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { LESSON_DURATION_MINUTES, roundUnits } from '../api/_lib/class-lesson-payment-units.js';
import {
  monthBoundsYm,
  scanDeclaredPrivateHoursByStudent,
  scanPrivateLessonHoursByStudent,
  scanPrivateLessonUnitsByStudentMonth,
  unitsToMinutes
} from '../api/_lib/private-lesson-fee-hours.js';
import {
  EXTRA_ITEM_KINDS,
  extraItemsTotal,
  normalizeExtraItems,
  readExtraItems
} from '../api/_lib/private-lesson-fee-extras.js';
import {
  collectPastDebts,
  deriveFeeStatus,
  FEE_STATUSES,
  feeRowKey,
  pastDebtTotal,
  previousYm,
  resolveFeeAmounts,
  shiftYm
} from '../api/_lib/private-lesson-fee-debts.js';

const jsonError = (res, status, error, extra) => res.status(status).json({ error, ...extra });
const YM_RE = /^\d{4}-\d{2}$/;
const STATUSES = FEE_STATUSES;
/** Geçmiş dönem borcu en fazla bu kadar ay geriye bakar */
const PAST_DEBT_LOOKBACK_MONTHS = 12;
const SQL_HINT = 'sql/2026-09-11-private-lesson-fees-external-bank.sql';
const EXTRAS_SQL_HINT = 'sql/2026-10-07-private-lesson-fee-extra-items.sql';

/** extra_items kolonu henüz eklenmemiş mi? Ayrı migration istenir. */
function extrasColumnMissing(err) {
  return /extra_items/i.test(errorMessage(err));
}

function feesSchemaMissing(err) {
  return /private_lesson_monthly_fees|does not exist|schema cache|PGRST205|relation .* does not exist/i.test(
    errorMessage(err)
  );
}

function money(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function scopeInstitution(actor, roleSet, queryInst) {
  if (roleSetHasSuperAdmin(roleSet)) {
    return queryInst ? String(queryInst).trim() : actor.institution_id || null;
  }
  return actor.institution_id || null;
}

const deriveStatus = deriveFeeStatus;
const rowKey = feeRowKey;

/**
 * Öğretmen branşı — veli mesajında "Öğretmen – Branş" yazılabilsin diye.
 * Öncelik: öğrenci–öğretmen paketindeki ders (student_teacher_lesson_quota.subject)
 * > öğretmen vitrin profilindeki branş > soru-yardım profilindeki branşlar.
 * Tablolardan biri yoksa sessizce atlanır; branş boş kalırsa mesajda yalnız ad yazar.
 *
 * @returns {Promise<{ pair: Map<string,string>, teacher: Map<string,string> }>}
 *          pair: `${studentId}|${teacherId}` → branş, teacher: teacherId → branş
 */
async function loadTeacherBranches(studentIds, teacherIds) {
  const pair = new Map();
  const teacher = new Map();
  const sids = [...new Set((studentIds || []).map((x) => String(x || '').trim()).filter(Boolean))];
  const tids = [...new Set((teacherIds || []).map((x) => String(x || '').trim()).filter(Boolean))];
  if (!tids.length) return { pair, teacher };
  const clean = (v) => String(v || '').trim();

  try {
    if (sids.length) {
      const { data, error } = await supabaseAdmin
        .from('student_teacher_lesson_quota')
        .select('student_id,teacher_id,subject')
        .in('teacher_id', tids)
        .in('student_id', sids)
        .limit(8000);
      if (!error) {
        for (const r of data || []) {
          const subject = clean(r.subject);
          if (subject) pair.set(`${clean(r.student_id)}|${clean(r.teacher_id)}`, subject);
        }
      }
    }
  } catch (e) {
    console.warn('[private-lesson-fees] paket branşı:', errorMessage(e));
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('teacher_profiles')
      .select('user_id,branch')
      .in('user_id', tids);
    if (!error) {
      for (const r of data || []) {
        const b = clean(r.branch);
        if (b) teacher.set(clean(r.user_id), b);
      }
    }
  } catch (e) {
    console.warn('[private-lesson-fees] profil branşı:', errorMessage(e));
  }

  const missing = tids.filter((t) => !teacher.has(t));
  if (missing.length) {
    try {
      const { data, error } = await supabaseAdmin
        .from('question_help_teacher_profiles')
        .select('user_id,branches')
        .in('user_id', missing);
      if (!error) {
        for (const r of data || []) {
          const list = Array.isArray(r.branches) ? r.branches.map(clean).filter(Boolean) : [];
          if (list.length) teacher.set(clean(r.user_id), list.join(' / '));
        }
      }
    } catch (e) {
      console.warn('[private-lesson-fees] soru-yardım branşı:', errorMessage(e));
    }
  }
  return { pair, teacher };
}

/**
 * Önceki aylardan kalan borçlar — öğrenci anahtarı → borç listesi.
 * Yalnızca okunur; hiçbir tabloya yazılmaz (borç o ayın kendi satırında kalır).
 */
async function loadPastDebts(institutionId, periodYm) {
  const lastYm = previousYm(periodYm);
  const firstYm = shiftYm(periodYm, PAST_DEBT_LOOKBACK_MONTHS);
  if (!lastYm || !firstYm) return new Map();

  let q = supabaseAdmin
    .from('private_lesson_monthly_fees')
    .select('*')
    .gte('period_ym', firstYm)
    .lte('period_ym', lastYm)
    .limit(10000);
  if (institutionId) {
    q = q.or(`institution_id.eq.${institutionId},institution_id.is.null`);
  }
  const { data: feeRows, error } = await q;
  if (error) {
    if (feesSchemaMissing(error)) return new Map();
    throw error;
  }
  if (!feeRows?.length) return new Map();

  // Ders adedi yalnız elle girilmemiş sistem öğrencileri için taranır
  const needUnits = feeRows.filter(
    (f) => String(f.student_id || '').trim() && f.hours_override == null
  );
  const lastBounds = monthBoundsYm(lastYm);
  const from = `${firstYm}-01`;
  const to = lastBounds.to;

  const systemUnits = new Map();
  const declaredUnits = new Map();
  if (needUnits.length) {
    const [sys, declared] = await Promise.all([
      scanPrivateLessonUnitsByStudentMonth({
        supabase: supabaseAdmin,
        from,
        to,
        institutionId,
        studentIds: needUnits.map((f) => f.student_id)
      }),
      scanDeclaredPrivateHoursByStudent({ supabase: supabaseAdmin, from, to, institutionId })
    ]);
    for (const [k, v] of sys) systemUnits.set(k, v);
    for (const [sid, info] of declared) {
      for (const line of info.lines || []) {
        const ym = String(line.period_month || '').slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(ym)) continue;
        const k = `${sid}|${ym}`;
        declaredUnits.set(k, roundUnits((declaredUnits.get(k) || 0) + (Number(line.units) || 0)));
      }
    }
  }

  return collectPastDebts({
    feeRows,
    currentYm: periodYm,
    institutionId,
    systemUnits,
    declaredUnits
  });
}

async function loadFeeRows(institutionId, periodYm) {
  let q = supabaseAdmin
    .from('private_lesson_monthly_fees')
    .select('*')
    .eq('period_ym', periodYm)
    .limit(5000);
  if (institutionId) {
    q = q.or(`institution_id.eq.${institutionId},institution_id.is.null`);
  }
  const { data, error } = await q;
  if (error) {
    if (feesSchemaMissing(error)) return { rows: [], tableMissing: true };
    throw error;
  }
  return { rows: data || [], tableMissing: false };
}

async function loadAssignedPrivateStudents(institutionId) {
  let q = supabaseAdmin
    .from('teacher_private_lesson_assignments')
    .select('student_id,teacher_id,institution_id,active')
    .eq('active', true)
    .limit(8000);
  if (institutionId) q = q.eq('institution_id', institutionId);
  const { data, error } = await q;
  if (error) {
    if (
      /teacher_private_lesson_assignments|does not exist|schema cache|PGRST205/i.test(
        errorMessage(error)
      )
    ) {
      return [];
    }
    throw error;
  }
  return data || [];
}

async function loadNames(studentIds, teacherIds) {
  const studentMap = new Map();
  const studentContactMap = new Map();
  const teacherMap = new Map();
  const sids = [...new Set((studentIds || []).map((x) => String(x || '').trim()).filter(Boolean))];
  const tids = [...new Set((teacherIds || []).map((x) => String(x || '').trim()).filter(Boolean))];
  if (sids.length) {
    const { data } = await supabaseAdmin
      .from('students')
      .select('id,name,phone,parent_phone,parent_name,class_level')
      .in('id', sids);
    for (const s of data || []) {
      const id = String(s.id);
      studentMap.set(id, String(s.name || s.id));
      studentContactMap.set(id, {
        parent_name: s.parent_name || null,
        parent_phone: s.parent_phone || null,
        phone: s.phone || null,
        class_level: s.class_level != null && String(s.class_level).trim() ? String(s.class_level) : null
      });
    }
  }
  if (tids.length) {
    const { data } = await supabaseAdmin.from('users').select('id,name,email').in('id', tids);
    for (const u of data || []) teacherMap.set(String(u.id), String(u.name || u.email || u.id));
  }
  return { studentMap, studentContactMap, teacherMap };
}

async function loadPaymentAccountMap(accountIds) {
  const map = new Map();
  const ids = [...new Set((accountIds || []).map((x) => String(x || '').trim()).filter(Boolean))];
  if (!ids.length) return map;
  const { data, error } = await supabaseAdmin
    .from('payment_accounts')
    .select('id,label,bank_name,account_holder,iban,account_type,active')
    .in('id', ids);
  if (error) {
    if (/payment_accounts|does not exist|schema cache|PGRST205/i.test(errorMessage(error))) {
      return map;
    }
    throw error;
  }
  for (const a of data || []) {
    map.set(String(a.id), {
      id: String(a.id),
      label: String(a.label || a.id),
      bank_name: a.bank_name || null,
      account_holder: a.account_holder || null,
      iban: a.iban || null,
      account_type: a.account_type || 'bank'
    });
  }
  return map;
}

function buildRow({
  key,
  studentId,
  externalName,
  isExternal,
  hoursInfo,
  declaredInfo,
  fee,
  assignedTeacherIds,
  studentMap,
  studentContactMap,
  teacherMap,
  accountMap,
  branches,
  pastDebts
}) {
  /**
   * Hepsi ders adedi cinsinden. Saat önceliği: elle girilen > sistem ders
   * kaydı > öğretmen beyanı. Ders dışı kalemler (rehberlik, deneme, grup
   * dersi…) aynı veli hesabına girer; satır toplamı ders + kalemdir.
   * Hesap geçmiş dönem borcuyla aynı fonksiyondan gelir (tutarlılık için).
   */
  const {
    systemHours,
    declaredHours,
    hoursOverride,
    hours,
    hoursSource,
    unitPrice,
    lessonTotal,
    extras,
    extrasTotal,
    total,
    collected,
    status,
    remaining
  } = resolveFeeAmounts({
    fee,
    systemUnits: hoursInfo?.system_hours || 0,
    declaredUnits: declaredInfo?.declared_hours || 0
  });
  const accountId = fee?.payment_account_id ? String(fee.payment_account_id) : null;
  const account = accountId ? accountMap.get(accountId) || null : null;

  const teacherIdSet = new Set([
    ...(hoursInfo?.teachers ? hoursInfo.teachers.keys() : []),
    ...(declaredInfo?.teachers ? declaredInfo.teachers.keys() : []),
    ...(assignedTeacherIds || [])
  ]);
  const teachers = [...teacherIdSet]
    .map((tid) => ({
      teacher_id: tid,
      teacher_name: teacherMap.get(tid) || tid,
      hours: roundUnits(hoursInfo?.teachers?.get(tid)?.hours || 0),
      declared_hours: roundUnits(declaredInfo?.teachers?.get(tid)?.hours || 0),
      // Beyanda işaretlenen ders günleri ({ 'YYYY-MM-DD': adet }); yoksa null
      declared_days: declaredInfo?.teachers?.get(tid)?.days || null,
      // Veli mesajında "Öğretmen – Branş" satırı için
      branch:
        (studentId && branches?.pair.get(`${studentId}|${tid}`)) || branches?.teacher.get(tid) || null
    }))
    .sort((a, b) => a.teacher_name.localeCompare(b.teacher_name, 'tr'));

  const displayName = isExternal
    ? externalName || fee?.external_student_name || 'Dış öğrenci'
    : studentMap.get(studentId) || studentId;
  const contact = studentId ? studentContactMap?.get(String(studentId)) : null;
  const parentName = contact?.parent_name
    ? String(contact.parent_name).trim()
    : isExternal
      ? displayName
      : null;
  const parentPhone = contact?.parent_phone || contact?.phone || null;

  return {
    row_key: key,
    student_id: studentId || null,
    external_student_name: isExternal ? externalName || fee?.external_student_name || null : null,
    is_external: Boolean(isExternal),
    student_name: displayName,
    parent_name: parentName,
    parent_phone: parentPhone,
    contact_phone_resolved: parentPhone,
    // Muhasebe ekranındaki sınıf filtresi için
    class_level: contact?.class_level || null,
    teachers,
    system_hours: systemHours,
    declared_hours: declaredHours,
    // Yeni adlar — ölçü birimi açıkça ders adedi
    system_units: systemHours,
    declared_units: declaredHours,
    // Satır satır döküm: hangi ders ne zaman, hangi öğretmen, kaç saat
    lessons: (hoursInfo?.lessons || []).map((l) => ({
      ...l,
      teacher_name: l.teacher_id ? teacherMap.get(String(l.teacher_id)) || l.teacher_id : null
    })),
    declared_lines: (declaredInfo?.lines || []).map((l) => ({
      ...l,
      teacher_name: l.teacher_id ? teacherMap.get(String(l.teacher_id)) || l.teacher_id : null
    })),
    // Kaynak: saat nereden geldi — ekranda açıkça yazılsın
    hours_source: hoursSource,
    hours_override: hoursOverride,
    units_override: hoursOverride,
    hours,
    units: hours,
    // Raporda "toplam süre" yazabilmek için
    total_minutes: unitsToMinutes(hours),
    unit_period_minutes: LESSON_DURATION_MINUTES,
    unit_price_tl: unitPrice,
    lesson_total_tl: lessonTotal,
    extra_items: extras,
    extras_total_tl: extrasTotal,
    total_tl: total,
    amount_collected_tl: collected,
    remaining_tl: remaining,
    collection_status: status,
    payment_account_id: accountId,
    payment_account: account,
    notes: fee?.notes || null,
    fee_row_id: fee?.id || null,
    /**
     * Önceki aylardan ödenmemiş / eksik ödenmiş tutarlar. Bu ayın toplamına
     * EKLENMEZ (mükerrer borç olmasın); yalnız ekranda uyarı ve isteğe bağlı
     * olarak veli mesajında ayrı kalem olur.
     */
    ...(pastDebts
      ? { past_debts: pastDebts, past_debt_total_tl: pastDebtTotal(pastDebts) }
      : {})
  };
}

async function handleList(req, res, actor, roleSet) {
  const inst = scopeInstitution(actor, roleSet, req.query?.institution_id);
  if (!inst && !roleSetHasSuperAdmin(roleSet)) {
    return res.status(200).json({ error: 'institution_required' });
  }
  if (inst && !hasInstitutionAccess(actor, inst) && !roleSetHasSuperAdmin(roleSet)) {
    return jsonError(res, 403, 'forbidden');
  }

  const periodYm = String(req.query?.month || req.query?.period_ym || '').trim();
  const bounds = monthBoundsYm(periodYm);
  if (!bounds) return jsonError(res, 400, 'invalid_month');

  // Geçmiş dönem borcu yalnız istenirse hesaplanır ("Tüm aylar" görünümü istemez)
  const wantPastDebts = /^(1|true|yes)$/i.test(String(req.query?.past_debts || ''));

  const [hoursMap, declaredMap, assignments, feePack, pastDebtMap] = await Promise.all([
    scanPrivateLessonHoursByStudent({
      supabase: supabaseAdmin,
      from: bounds.from,
      to: bounds.to,
      institutionId: inst
    }),
    // Ders kaydı girilmemişse öğretmen beyanındaki özel ders adedi kullanılır
    scanDeclaredPrivateHoursByStudent({
      supabase: supabaseAdmin,
      from: bounds.from,
      to: bounds.to,
      institutionId: inst
    }),
    loadAssignedPrivateStudents(inst),
    loadFeeRows(inst, periodYm),
    wantPastDebts
      ? loadPastDebts(inst, periodYm).catch((e) => {
          // Borç hesabı ana listeyi bozmasın
          console.warn('[private-lesson-fees] geçmiş borç:', errorMessage(e));
          return null;
        })
      : Promise.resolve(null)
  ]);

  const feeByKey = new Map();
  for (const row of feePack.rows) {
    const key = rowKey(row);
    if (key) feeByKey.set(key, row);
  }

  const assignedTeachersByStudent = new Map();
  for (const a of assignments) {
    const sid = String(a.student_id || '').trim();
    const tid = String(a.teacher_id || '').trim();
    if (!sid || !tid) continue;
    if (!assignedTeachersByStudent.has(sid)) assignedTeachersByStudent.set(sid, new Set());
    assignedTeachersByStudent.get(sid).add(tid);
  }

  const systemStudentIds = new Set([
    ...hoursMap.keys(),
    ...declaredMap.keys(),
    ...assignedTeachersByStudent.keys(),
    ...feePack.rows.map((r) => String(r.student_id || '').trim()).filter(Boolean)
  ]);

  const teacherIds = new Set();
  for (const sid of systemStudentIds) {
    const h = hoursMap.get(sid);
    if (h) for (const tid of h.teachers.keys()) teacherIds.add(tid);
    const d = declaredMap.get(sid);
    if (d) for (const tid of d.teachers.keys()) teacherIds.add(tid);
    const assigned = assignedTeachersByStudent.get(sid);
    if (assigned) for (const tid of assigned) teacherIds.add(tid);
  }

  const accountIds = feePack.rows.map((r) => r.payment_account_id).filter(Boolean);
  const [{ studentMap, studentContactMap, teacherMap }, accountMap, branches] = await Promise.all([
    loadNames([...systemStudentIds], [...teacherIds]),
    loadPaymentAccountMap(accountIds),
    loadTeacherBranches([...systemStudentIds], [...teacherIds])
  ]);
  const debtsFor = (key) => (pastDebtMap ? pastDebtMap.get(key) || [] : undefined);

  const rows = [];
  let sumSystemHours = 0;
  let sumHours = 0;
  let sumTotal = 0;
  let sumExtras = 0;
  let sumCollected = 0;
  let sumRemaining = 0;
  const seenKeys = new Set();

  for (const sid of systemStudentIds) {
    const key = `s:${sid}`;
    seenKeys.add(key);
    const built = buildRow({
      key,
      studentId: sid,
      externalName: null,
      isExternal: false,
      hoursInfo: hoursMap.get(sid) || { system_hours: 0, teachers: new Map(), lessons: [] },
      declaredInfo: declaredMap.get(sid) || { declared_hours: 0, teachers: new Map(), lines: [] },
      fee: feeByKey.get(key) || null,
      assignedTeacherIds: assignedTeachersByStudent.get(sid) || [],
      studentMap,
      studentContactMap,
      teacherMap,
      accountMap,
      branches,
      pastDebts: debtsFor(key)
    });
    sumSystemHours = roundUnits(sumSystemHours + built.system_hours);
    sumHours = roundUnits(sumHours + built.hours);
    sumTotal = money(sumTotal + built.total_tl);
    sumExtras = money(sumExtras + built.extras_total_tl);
    sumCollected = money(sumCollected + built.amount_collected_tl);
    sumRemaining = money(sumRemaining + built.remaining_tl);
    rows.push(built);
  }

  // Dış öğrenciler / yalnızca ücret kaydı olan satırlar
  for (const fee of feePack.rows) {
    const key = rowKey(fee);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    const isExternal = !String(fee.student_id || '').trim();
    const built = buildRow({
      key,
      studentId: isExternal ? null : String(fee.student_id),
      externalName: fee.external_student_name || null,
      isExternal,
      hoursInfo: { system_hours: 0, teachers: new Map(), lessons: [] },
      declaredInfo: { declared_hours: 0, teachers: new Map(), lines: [] },
      fee,
      assignedTeacherIds: [],
      studentMap,
      studentContactMap,
      teacherMap,
      accountMap,
      branches,
      pastDebts: debtsFor(key)
    });
    sumSystemHours = roundUnits(sumSystemHours + built.system_hours);
    sumHours = roundUnits(sumHours + built.hours);
    sumTotal = money(sumTotal + built.total_tl);
    sumExtras = money(sumExtras + built.extras_total_tl);
    sumCollected = money(sumCollected + built.amount_collected_tl);
    sumRemaining = money(sumRemaining + built.remaining_tl);
    rows.push(built);
  }

  rows.sort((a, b) => String(a.student_name || '').localeCompare(String(b.student_name || ''), 'tr'));

  return res.status(200).json({
    month: periodYm,
    from: bounds.from,
    to: bounds.to,
    rows,
    summary: {
      student_count: rows.length,
      system_hours: sumSystemHours,
      hours: sumHours,
      // Ders adedi — adı açık olan eşleri
      system_units: sumSystemHours,
      units: sumHours,
      total_minutes: unitsToMinutes(sumHours),
      total_tl: sumTotal,
      extras_tl: sumExtras,
      collected_tl: sumCollected,
      remaining_tl: sumRemaining
    },
    unit_period_minutes: LESSON_DURATION_MINUTES,
    extra_item_kinds: EXTRA_ITEM_KINDS,
    hint: feePack.tableMissing ? SQL_HINT : null
  });
}

async function findExistingFee({ inst, studentId, externalName, periodYm, feeRowId }) {
  if (feeRowId) {
    const { data, error } = await supabaseAdmin
      .from('private_lesson_monthly_fees')
      .select('*')
      .eq('id', feeRowId)
      .limit(1);
    if (error) throw error;
    return (data || [])[0] || null;
  }

  let q = supabaseAdmin
    .from('private_lesson_monthly_fees')
    .select('*')
    .eq('period_ym', periodYm)
    .limit(1);
  if (inst) q = q.eq('institution_id', inst);
  else q = q.is('institution_id', null);

  if (studentId) {
    q = q.eq('student_id', studentId);
  } else {
    q = q.is('student_id', null).ilike('external_student_name', externalName);
  }

  const { data, error } = await q;
  if (error) throw error;
  return (data || [])[0] || null;
}

async function handleUpsert(req, res, actor, roleSet) {
  const body = req.body || {};
  const inst = scopeInstitution(actor, roleSet, body.institution_id || req.query?.institution_id);
  if (!inst && !roleSetHasSuperAdmin(roleSet)) {
    return jsonError(res, 400, 'institution_required');
  }
  if (inst && !hasInstitutionAccess(actor, inst) && !roleSetHasSuperAdmin(roleSet)) {
    return jsonError(res, 403, 'forbidden');
  }

  const periodYm = String(body.month || body.period_ym || '').trim();
  if (!YM_RE.test(periodYm)) return jsonError(res, 400, 'invalid_month');

  const isExternal = Boolean(
    body.is_external || (!String(body.student_id || '').trim() && body.external_student_name)
  );
  const studentId = isExternal ? null : String(body.student_id || '').trim() || null;
  const externalName = isExternal
    ? String(body.external_student_name || body.student_name || '').trim()
    : null;

  if (!isExternal && !studentId) return jsonError(res, 400, 'student_id_required');
  if (isExternal && !externalName) return jsonError(res, 400, 'external_student_name_required');

  const feeRowId = body.fee_row_id ? String(body.fee_row_id).trim() : null;

  const patch = {
    institution_id: inst || null,
    student_id: studentId,
    external_student_name: externalName,
    period_ym: periodYm,
    updated_by: actor.sub || actor.id || null,
    updated_at: new Date().toISOString()
  };

  // Elle girilen ders adedi — `units_override` yeni ad, `hours_override` eski
  const overrideKey = Object.prototype.hasOwnProperty.call(body, 'units_override')
    ? 'units_override'
    : Object.prototype.hasOwnProperty.call(body, 'hours_override')
      ? 'hours_override'
      : null;
  if (overrideKey) {
    const raw = body[overrideKey];
    if (raw === null || raw === '') {
      patch.hours_override = null;
    } else {
      const h = Number(raw);
      if (!Number.isFinite(h) || h < 0) return jsonError(res, 400, 'invalid_hours_override');
      patch.hours_override = money(h);
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, 'unit_price_tl')) {
    const p = Number(body.unit_price_tl);
    if (!Number.isFinite(p) || p < 0) return jsonError(res, 400, 'invalid_unit_price');
    patch.unit_price_tl = money(p);
  }

  if (Object.prototype.hasOwnProperty.call(body, 'amount_collected_tl')) {
    const c = Number(body.amount_collected_tl);
    if (!Number.isFinite(c) || c < 0) return jsonError(res, 400, 'invalid_amount_collected');
    patch.amount_collected_tl = money(c);
  }

  if (Object.prototype.hasOwnProperty.call(body, 'payment_account_id')) {
    if (body.payment_account_id === null || body.payment_account_id === '') {
      patch.payment_account_id = null;
    } else {
      patch.payment_account_id = String(body.payment_account_id).trim();
    }
  }

  if (Object.prototype.hasOwnProperty.call(body, 'notes')) {
    patch.notes = body.notes == null ? null : String(body.notes).slice(0, 2000);
  }

  // Ders dışı kalemler: tutar adet × birim ücretten sunucuda yeniden hesaplanır
  if (Object.prototype.hasOwnProperty.call(body, 'extra_items')) {
    patch.extra_items = normalizeExtraItems(body.extra_items);
  }

  let existing;
  try {
    existing = await findExistingFee({
      inst,
      studentId,
      externalName,
      periodYm,
      feeRowId
    });
  } catch (findErr) {
    if (feesSchemaMissing(findErr)) {
      return jsonError(res, 400, 'schema_missing', { hint: SQL_HINT });
    }
    // external_student_name / payment_account_id kolonları yoksa alter SQL iste
    if (/external_student_name|payment_account_id|schema cache/i.test(errorMessage(findErr))) {
      return jsonError(res, 400, 'schema_missing', { hint: SQL_HINT });
    }
    throw findErr;
  }

  const bounds = monthBoundsYm(periodYm);
  let systemHours = 0;
  if (studentId) {
    const hoursMap = await scanPrivateLessonHoursByStudent({
      supabase: supabaseAdmin,
      from: bounds.from,
      to: bounds.to,
      institutionId: inst
    });
    systemHours = roundUnits(hoursMap.get(studentId)?.system_hours || 0);
  }

  const hoursOverride =
    patch.hours_override !== undefined
      ? patch.hours_override
      : existing?.hours_override != null
        ? Number(existing.hours_override)
        : null;
  const hours = hoursOverride != null ? money(hoursOverride) : systemHours;
  const unitPrice =
    patch.unit_price_tl !== undefined
      ? patch.unit_price_tl
      : existing
        ? money(existing.unit_price_tl)
        : 0;
  // Tahsilat durumu ders tutarı + ek kalemler üzerinden belirlenir
  const extras =
    patch.extra_items !== undefined ? patch.extra_items : readExtraItems(existing?.extra_items);
  const total = money(money(hours * unitPrice) + extraItemsTotal(extras));
  const collected =
    patch.amount_collected_tl !== undefined
      ? patch.amount_collected_tl
      : existing
        ? money(existing.amount_collected_tl)
        : 0;

  if (Object.prototype.hasOwnProperty.call(body, 'collection_status')) {
    const st = String(body.collection_status || '').trim();
    if (!STATUSES.has(st)) return jsonError(res, 400, 'invalid_collection_status');
    patch.collection_status = st;
  } else {
    patch.collection_status = deriveStatus(collected, total);
  }

  if (!existing) {
    if (patch.unit_price_tl === undefined) patch.unit_price_tl = 0;
    if (patch.amount_collected_tl === undefined) patch.amount_collected_tl = 0;
    if (patch.hours_override === undefined) patch.hours_override = isExternal ? hoursOverride ?? 0 : null;
    if (patch.payment_account_id === undefined) patch.payment_account_id = null;
    const { data, error } = await supabaseAdmin
      .from('private_lesson_monthly_fees')
      .insert(patch)
      .select('*')
      .single();
    if (error) {
      if (extrasColumnMissing(error)) {
        return jsonError(res, 400, 'schema_missing', { hint: EXTRAS_SQL_HINT });
      }
      if (
        feesSchemaMissing(error) ||
        /external_student_name|payment_account_id|schema cache/i.test(errorMessage(error))
      ) {
        return jsonError(res, 400, 'schema_missing', { hint: SQL_HINT });
      }
      throw error;
    }
    return res.status(200).json({ data, system_hours: systemHours, hours, total_tl: total });
  }

  const { data, error } = await supabaseAdmin
    .from('private_lesson_monthly_fees')
    .update(patch)
    .eq('id', existing.id)
    .select('*')
    .single();
  if (error) {
    if (extrasColumnMissing(error)) {
      return jsonError(res, 400, 'schema_missing', { hint: EXTRAS_SQL_HINT });
    }
    if (/external_student_name|payment_account_id|schema cache/i.test(errorMessage(error))) {
      return jsonError(res, 400, 'schema_missing', { hint: SQL_HINT });
    }
    throw error;
  }
  return res.status(200).json({ data, system_hours: systemHours, hours, total_tl: total });
}

/** Genel bakış için: ay içi tahsil edilen özel ders ücretleri toplamı */
export async function loadPrivateLessonFeeCollections(institutionId, from, to) {
  const empty = { collected_sum: 0, row_count: 0 };
  const ymFrom = String(from || '').slice(0, 7);
  const ymTo = String(to || '').slice(0, 7);
  if (!YM_RE.test(ymFrom) || !YM_RE.test(ymTo)) return empty;

  let q = supabaseAdmin
    .from('private_lesson_monthly_fees')
    .select('period_ym,amount_collected_tl')
    .gte('period_ym', ymFrom)
    .lte('period_ym', ymTo)
    .limit(5000);
  if (institutionId) {
    q = q.or(`institution_id.eq.${institutionId},institution_id.is.null`);
  }
  const { data, error } = await q;
  if (error) {
    if (feesSchemaMissing(error)) return empty;
    throw error;
  }

  let collected = 0;
  for (const row of data || []) collected += Number(row.amount_collected_tl) || 0;
  return { collected_sum: money(collected), row_count: (data || []).length };
}

async function handleDelete(req, res, actor, roleSet) {
  const body = req.body || {};
  const inst = scopeInstitution(actor, roleSet, body.institution_id || req.query?.institution_id);
  if (!inst && !roleSetHasSuperAdmin(roleSet)) {
    return jsonError(res, 400, 'institution_required');
  }
  if (inst && !hasInstitutionAccess(actor, inst) && !roleSetHasSuperAdmin(roleSet)) {
    return jsonError(res, 403, 'forbidden');
  }

  const periodYm = String(body.month || body.period_ym || req.query?.month || '').trim();
  const feeRowId = String(body.fee_row_id || req.query?.fee_row_id || '').trim() || null;
  const studentId = String(body.student_id || req.query?.student_id || '').trim() || null;
  const externalName = String(
    body.external_student_name || req.query?.external_student_name || ''
  ).trim() || null;

  if (!feeRowId && !studentId && !externalName) {
    return jsonError(res, 400, 'fee_row_id_or_student_required');
  }
  if (!feeRowId && !YM_RE.test(periodYm)) {
    return jsonError(res, 400, 'invalid_month');
  }

  let existing;
  try {
    existing = await findExistingFee({
      inst,
      studentId: studentId || null,
      externalName: externalName || null,
      periodYm: periodYm || '',
      feeRowId
    });
  } catch (findErr) {
    if (feesSchemaMissing(findErr)) {
      return jsonError(res, 400, 'schema_missing', { hint: SQL_HINT });
    }
    throw findErr;
  }

  if (!existing) {
    return jsonError(res, 404, 'fee_row_not_found');
  }

  if (inst && existing.institution_id && String(existing.institution_id) !== String(inst)) {
    return jsonError(res, 403, 'forbidden');
  }

  const { error } = await supabaseAdmin
    .from('private_lesson_monthly_fees')
    .delete()
    .eq('id', existing.id);
  if (error) {
    if (feesSchemaMissing(error)) {
      return jsonError(res, 400, 'schema_missing', { hint: SQL_HINT });
    }
    throw error;
  }

  return res.status(200).json({
    ok: true,
    deleted_id: existing.id,
    was_external: !String(existing.student_id || '').trim()
  });
}

export default async function handler(req, res) {
  try {
    const actor = requireAuthenticatedActor(req);
    const roleSet = await actorRoleSet(actor);
    if (!actorIsAdminLike(actor, roleSet) && !roleSetHasAdmin(roleSet)) {
      return jsonError(res, 403, 'forbidden');
    }
    if (req.method === 'GET') return handleList(req, res, actor, roleSet);
    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
      return handleUpsert(req, res, actor, roleSet);
    }
    if (req.method === 'DELETE') return handleDelete(req, res, actor, roleSet);
    return jsonError(res, 405, 'method_not_allowed');
  } catch (e) {
    const msg = errorMessage(e);
    if (/Missing token|Invalid token|Token expired|Invalid signature/i.test(msg)) {
      return jsonError(res, 401, msg);
    }
    console.error('[private-lesson-fees]', msg);
    return jsonError(res, 500, msg);
  }
}
