import { requireAuthenticatedActor } from '../api/_lib/auth.js';
import { authorizeVercelOrCronSecret } from '../api/_lib/cron-auth.js';
import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { errorMessage } from '../api/_lib/error-msg.js';
import { normalizedUserRolesFromDb } from '../api/_lib/user-roles-fetch.js';
import {
  getEdesisConfig,
  loadEdesisRuntimeSecretsFromDb,
  saveEdesisRuntimeSecretsToDb,
  getEdesisAbpAuthStatus,
  probeEdesisApi,
  scanEdesisEndpoints,
  fetchEdesisExamList,
  fetchEdesisJson,
  fetchEdesisExamDetailForStudent,
  enrichEdesisRowsWithSubjectDetails,
  generateEdesisExamReport,
  fetchEdesisDefaultTermId,
  fetchEdesisStudentsList,
  fetchEdesisStudentByOgrenciId,
  fetchEdesisTermsList,
  fetchEdesisExamsCatalog,
  buildEdesisCatalogExamIdSet,
  fetchEdesisExamsCatalogForStudent,
  fetchEdesisExamsCatalogForClassroom,
  resolveAssignedCatalogRowsForStudentAsync,
  catalogQueryLooksFiltered,
  fetchEdesisStudentResults,
  inferEdesisExamProgramKeys,
  buildStudentAvailableEdesisExamItems,
  examCompatibleWithStudentGrade,
  examCompatibleWithStudentProgramSoft,
  sortCatalogExamsByRecencyDesc,
  pickEdesisCatalogExamId,
  pickEdesisResultExamId,
  collectOpenOnlineProgramExams,
  formatEdesisAvailableExamItem,
  fetchEdesisOgrenciAssignedSinavIdsDetailed,
  fetchEdesisExamCatalogRowDetail,
  fetchEdesisExamRosterStudentIds,
  examRosterIncludesStudent,
  catalogExamAssignedToStudent,
  enrichTakeableExamDurations,
  resultRowBelongsToStudent,
  edesisResultLooksSubmitted,
  edesisResultHiddenFromStudent,
  fetchEdesisGradesList,
  fetchEdesisDepartmentsList,
  fetchEdesisClassroomsList,
  createEdesisClassroom,
  createEdesisStudent,
  createEdesisParent,
  fetchEdesisExamStructure,
  fetchEdesisHataKarneleri,
  fetchEdesisHataKarnesiReports,
  fetchEdesisStudentReportTimeline,
  loadEdesisExamBookletPdf,
  loadEdesisHataKarnesiPdf,
  absorbEdesisBookletSource,
  pickGoogleDriveFetchUrl,
  googleDrivePreviewUrl,
  rewriteBookletFilesForBrowser,
  pickEdesisBookletLessons,
  matchIncomingToBookletLessons,
  remapSayisalAnswersToSozelBooklet,
  listEdesisBookletCodes,
  denemeOnlyBookletCodes,
  kitapcikAllowedForExam,
  normalizeKitapcikCode,
  fetchEdesisDenemeAnswerKeyInfo,
  fetchEdesisExamSubjects,
  fetchEdesisExamResultsLessons,
  fetchEdesisExamResultsSubjects,
  submitEdesisExamResults,
  fetchEdesisIngestJobStatus,
  pollEdesisIngestJob,
  V1_PATHS,
  isAuthConnectedResponse,
  isReachableEdesisResponse,
  mapEdesisRowToExamDraft,
  flattenEdesisRows,
  studentMatchKeysFromEdesisRow,
  pickExamDurationSeconds,
  EDESIS_EMPTY_LIST_HELP
} from '../api/_lib/edesis-client.js';
import {
  processEdesisRows,
  findStudentMatchPreview,
  EDESIS_MATCHING_GUIDE
} from '../api/_lib/edesis-student-match.js';
import {
  enrollPlatformStudentsBatch,
  provisionEdesisStudent,
  EDESIS_AUTO_ENROLL_MARKER,
  EDESIS_AUTO_ENROLL_INSTITUTION_ID
} from '../api/_lib/edesis-auto-enroll.js';
import { buildStudentSyncReport } from '../api/_lib/edesis-student-sync-report.js';
import { findOtherStudentWithEdesisId } from '../api/_lib/edesis-link-guard.js';
import {
  recordSubmissionStart,
  recordSubmissionOutcome,
  outcomeFromIngest,
  reconcileEdesisSubmissions
} from '../api/_lib/edesis-submission-log.js';
import { isCoachScopedActor } from '../api/_lib/coach-scope.js';
import { filterExamsToSeason, wantsAllSeasons } from '../api/_lib/academic-season.js';
import {
  syncEdesisExamCatalogToDb,
  listSyncedEdesisExams,
  listAllEdesisExams,
  listEdesisExamAssignments,
  createEdesisExamAssignments,
  deleteEdesisExamAssignment,
  resolveLocallyAssignedEdesisExamIdsForStudent,
  filterExamItemsByLocalAssignment,
  filterExamItemsToLiveEdesisCatalog,
  assertStudentMayAccessEdesisExam
} from '../api/_lib/edesis-exam-assignments.js';

const STAFF = new Set(['super_admin', 'admin', 'coach']);
const EDESIS_PDF_DURATION_MARKER = 'edesis-pdf-duration-2026-08-27';
const EDESIS_ASSIGNED_ONLY_MARKER = 'edesis-student-isolate-2026-08-30';
const EDESIS_LOCAL_ASSIGN_MARKER = 'edesis-local-assign-gate-2026-09-12';
/** Aynı Hobby instance’ta üst üste op=sync 504 üretmesin */
let syncInFlight = null;
/** Öğrencinin kendi Edesis sonuç / karne / sınava giriş ops */
const STUDENT_ALLOWED_OPS = new Set([
  'student-results',
  'hata-karnesi-student',
  'exam-karne-pdf',
  'exam-hata-karnesi-pdf',
  'exam-detail',
  'exam-structure',
  'exam-booklet-pdf',
  'available-exams',
  'submit-exam',
  'ingest-status',
  'exam-results-lessons',
  'exam-results-subjects'
]);

function actorIsStudent(actor, tags) {
  const role = String(actor?.role || '').toLowerCase();
  return role === 'student' || (Array.isArray(tags) && tags.includes('student'));
}

const STUDENT_SELF_COLS =
  'id, name, email, edesis_ogrenci_id, institution_id, user_id, platform_user_id, class_level';
const STUDENT_SELF_COLS_FALLBACK =
  'id, name, email, edesis_ogrenci_id, institution_id, user_id, platform_user_id';

async function selectStudentSelf(buildQuery) {
  let { data, error } = await buildQuery(STUDENT_SELF_COLS);
  if (error && String(error.message || '').includes('class_level')) {
    ({ data, error } = await buildQuery(STUDENT_SELF_COLS_FALLBACK));
  }
  if (error) throw error;
  return data;
}

async function resolveOwnPlatformStudent(actor) {
  const uid = String(actor?.sub || '').trim();
  const sidHint = String(actor?.student_id || '').trim();
  if (sidHint) {
    const data = await selectStudentSelf((cols) =>
      supabaseAdmin.from('students').select(cols).eq('id', sidHint).maybeSingle()
    );
    if (data) return data;
  }
  if (!uid || uid === 'anonymous') return null;
  return selectStudentSelf((cols) =>
    supabaseAdmin
      .from('students')
      .select(cols)
      .or(`platform_user_id.eq.${uid},user_id.eq.${uid}`)
      .limit(1)
      .maybeSingle()
  );
}

async function loadStudentClassLevel(platformStudentId, knownStudent) {
  const fromKnown = String(knownStudent?.class_level || knownStudent?.classLevel || '').trim();
  if (fromKnown) return fromKnown;
  if (!platformStudentId) return '';
  const { data, error } = await supabaseAdmin
    .from('students')
    .select('class_level')
    .eq('id', platformStudentId)
    .maybeSingle();
  if (error && String(error.message || '').includes('class_level')) return '';
  if (error) throw error;
  return data?.class_level != null ? String(data.class_level).trim() : '';
}

async function resolveStudentProgramKeys({ edesisStudentId, platformStudentId, studentHint, cfg }) {
  const scope = await resolveStudentEdesisScope({ edesisStudentId, platformStudentId, studentHint, cfg });
  return scope.programKeys;
}

async function resolveStudentEdesisScope({ edesisStudentId, platformStudentId, studentHint, cfg }) {
  const classLevel = await loadStudentClassLevel(platformStudentId, studentHint);
  let gradeName = '';
  let className = '';
  let classroomId = '';
  let studentGradeId = '';
  try {
    const es = await fetchEdesisStudentByOgrenciId(edesisStudentId, cfg);
    gradeName = es?.gradeName || '';
    className = es?.className || '';
    classroomId = es?.classroomId || '';
    studentGradeId = es?.gradeId || '';
  } catch {
    /* sınıf Edesis’ten gelmezse class_level yeter */
  }
  return {
    programKeys: inferEdesisExamProgramKeys({ gradeName, className, classLevel }),
    classroomId,
    gradeName,
    className,
    classLevel,
    studentGradeId
  };
}

/**
 * Öğrenci Sınava gir — yalnız bu öğrenciye tanımlı / roster’da olan denemeler.
 * Kaynak: ogrenciIds + GetOgrenciSinavIds + rapor ataması +
 * açık katalog (GetOgrenciBySinavId’de bu öğrenci varsa).
 * Boş/ince roster kurum geneline yayılmaz. Süresi dolmuş atama kaybolmaz (expired).
 */
/**
 * Öğrenciye platformda atanmış (öğrenci veya sınıf) Edesis denemelerini "Sınava gir" öğesine çevirir.
 * Katalog satırı: canlı Edesis kataloğu → senkron tablo (edesis_exams.raw) → Edesis detay.
 */
async function resolveLocalAssignedExamItems({
  platformStudentId,
  edesisStudentId,
  actor,
  catalogRows = [],
  catalogIdSet = null,
  cfg,
  excludeIds = new Set()
}) {
  const sid = String(platformStudentId || '').trim();
  if (!sid) return { items: [] };
  let gate;
  try {
    gate = await resolveLocallyAssignedEdesisExamIdsForStudent({
      studentId: sid,
      institutionId: actor?.institution_id || null
    });
  } catch {
    return { items: [] };
  }
  let ids = [...(gate?.examIds || [])].map(String).filter((id) => id && !excludeIds.has(id));
  if (catalogIdSet && catalogIdSet.size > 0) {
    ids = ids.filter((id) => catalogIdSet.has(String(id)));
  }
  if (!ids.length) return { items: [] };

  const byId = new Map();
  for (const ex of catalogRows || []) {
    const id = pickEdesisCatalogExamId(ex);
    if (id) byId.set(String(id), ex);
  }
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length) {
    try {
      const { data } = await supabaseAdmin
        .from('edesis_exams')
        .select('edesis_exam_id, title, exam_date, exam_type, raw')
        .in('edesis_exam_id', missing);
      for (const r of data || []) {
        const raw = r.raw && typeof r.raw === 'object' ? r.raw : {};
        byId.set(String(r.edesis_exam_id), {
          ...raw,
          id: raw.id ?? r.edesis_exam_id,
          name: raw.name || r.title,
          examDate: raw.examDate || r.exam_date,
          examType: raw.examType || r.exam_type
        });
      }
    } catch {
      /* senkron tablo yoksa detaydan dene */
    }
  }
  for (const id of ids.filter((x) => !byId.has(x)).slice(0, 12)) {
    if (catalogIdSet && catalogIdSet.size > 0 && !catalogIdSet.has(String(id))) continue;
    const detail = await fetchEdesisExamCatalogRowDetail(id, cfg).catch(() => null);
    if (detail) byId.set(id, { id, ...detail });
  }

  const items = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) continue;
    const item = formatEdesisAvailableExamItem(id, row, null, {
      studentId: sid || `edesis-${edesisStudentId}`,
      institutionId: actor?.institution_id || null,
      listStatus: 'takeable'
    });
    items.push({ ...item, localAssigned: true });
  }
  return { items };
}

async function loadAvailableEdesisExamsForStudent({
  edesisStudentId,
  platformStudentId,
  actor,
  studentHint,
  cfg
}) {
  const t0 = Date.now();
  const [scope, catalog, studentResults] = await Promise.all([
    resolveStudentEdesisScope({
      edesisStudentId,
      platformStudentId,
      studentHint,
      cfg
    }),
    fetchEdesisExamsCatalog(cfg).catch(() => ({ rows: [], cached: false })),
    fetchEdesisStudentResults(edesisStudentId, cfg, { enrichSubjects: false }).catch(() => ({
      rows: []
    }))
  ]);
  const fullRows = catalog.rows || [];
  const catalogIdSet = buildEdesisCatalogExamIdSet(fullRows);
  const catalogAuthoritative = fullRows.length > 0 && !catalog.error;
  // StudentId/ClassroomId katalog sorguları Edesis’te yok sayılıp 1972 satır dump eder (~4s ×2).
  const assignedResolved = await resolveAssignedCatalogRowsForStudentAsync(
    {
      catalogRows: fullRows,
      studentCatalogRows: [],
      classroomCatalogRows: [],
      edesisStudentId,
      classroomId: scope.classroomId,
      programKeys: scope.programKeys,
      gradeName: scope.gradeName || '',
      studentGradeId: scope.studentGradeId || ''
    },
    cfg
  );
  const assignedCatalogRows = Array.isArray(assignedResolved)
    ? assignedResolved
    : assignedResolved?.rows || [];
  const adminAssignment = Array.isArray(assignedResolved)
    ? null
    : assignedResolved?.adminAssignment || null;

  const hasAssignmentSignal = Array.isArray(assignedCatalogRows) && assignedCatalogRows.length > 0;
  const assignedExamIds = (assignedCatalogRows || [])
    .map((ex) => pickEdesisCatalogExamId(ex))
    .filter(Boolean);
  const assignmentMode = hasAssignmentSignal ? 'assigned' : 'assigned-empty';
  const items = buildStudentAvailableEdesisExamItems({
    catalogRows: fullRows,
    assignedCatalogRows: hasAssignmentSignal ? assignedCatalogRows : [],
    resultRows: studentResults.rows || [],
    edesisStudentId,
    programKeys: scope.programKeys,
    classroomId: scope.classroomId,
    studentId: platformStudentId || `edesis-${edesisStudentId}`,
    institutionId: actor?.institution_id || null,
    gradeName: scope.gradeName || '',
    studentGradeId: scope.studentGradeId || '',
    // Atama yoksa boş liste — kurum kataloğu / program yedeği kapalı
    allowRecencyFallback: false,
    requireExplicitAssignment: true
  });
  await enrichTakeableExamDurations(items, cfg, { limit: 6 });
  const takeableIds = items.filter((x) => x.canTake && !x.hasStudentResult).map((x) => x.examId);
  const resultExamIds = (studentResults.rows || [])
    .map((row) => pickEdesisResultExamId(row))
    .filter(Boolean);
  const takenIdSet = new Set([...resultExamIds, ...takeableIds].map(String));
  const expiredRows = Array.isArray(assignedResolved?.expiredRows) ? assignedResolved.expiredRows : [];
  const expired = expiredRows
    .map((ex) => {
      const examId = pickEdesisCatalogExamId(ex);
      if (!examId || takenIdSet.has(String(examId))) return null;
      if (!examCompatibleWithStudentGrade(ex, scope.gradeName || '', { allowLgsNeighbor: false })) {
        return null;
      }
      return formatEdesisAvailableExamItem(examId, ex, null, {
        studentId: platformStudentId || `edesis-${edesisStudentId}`,
        institutionId: actor?.institution_id || null,
        listStatus: 'expired'
      });
    })
    .filter(Boolean);
  const openOnlineRows = collectOpenOnlineProgramExams(fullRows, {
    programKeys: scope.programKeys,
    gradeName: scope.gradeName || '',
    excludeExamIds: [...resultExamIds, ...takeableIds]
  });
  let openOnline = openOnlineRows.slice(0, 48).map((ex) =>
    formatEdesisAvailableExamItem(pickEdesisCatalogExamId(ex), ex, null, {
      studentId: platformStudentId || `edesis-${edesisStudentId}`,
      institutionId: actor?.institution_id || null
    })
  );
  // Kadro filtresi VARSAYILAN AÇIK: öğrenci yalnız Edesis'te kendisine (veya şubesine) atanmış
  // denemeleri görür. Eskiden kapalıydı ve kurumdaki tüm açık denemeler her öğrencide görünüyordu.
  // Kadrosu okunamayan (boş / erişilemeyen) deneme de gösterilmez: atandığı doğrulanamıyor.
  // Koçun platformdan yaptığı atamalar (Deneme Atama) bundan etkilenmez, ayrıca eklenir.
  // Eski davranışa dönmek için: EDESIS_OPEN_ONLINE_ROSTER_FILTER=0
  const rosterFilterEnabled = String(process.env.EDESIS_OPEN_ONLINE_ROSTER_FILTER ?? '').trim() !== '0';
  let openOnlineRosterHidden = 0;
  let openOnlineRosterUnknown = 0;
  if (rosterFilterEnabled && !items.length && openOnline.length) {
    const kept = [];
    // Önbellek sayesinde eş zamanlı istek sayısı artırılabiliyor; Edesis'e
    // giden gerçek çağrı sayısı aynı kalıyor
    for (let i = 0; i < openOnline.length; i += 12) {
      const batch = openOnline.slice(i, i + 12);
      const rosters = await Promise.all(
        batch.map((it) => fetchEdesisExamRosterStudentIds(it.examId, cfg).catch(() => null))
      );
      batch.forEach((it, j) => {
        const roster = rosters[j];
        if (!Array.isArray(roster)) openOnlineRosterUnknown += 1;
        if (!examRosterIncludesStudent(Array.isArray(roster) ? roster : [], edesisStudentId)) {
          openOnlineRosterHidden += 1;
          return;
        }
        kept.push(it);
      });
    }
    openOnline = kept;
  }
  const abpAuth = adminAssignment?.abpAuth || getEdesisAbpAuthStatus();
  // Edesis atama boşsa açık online program denemelerini öğrenci listesine taşı
  // (Sınava Gir + structure/submit aynı kaynak setini görsün).
  const openOnlineFallback = !items.length && openOnline.length > 0;
  let visibleItems = openOnlineFallback ? openOnline : items;

  // Platformdan (Deneme Atama / Kurumda açık → Öğrenciye ata) atanan denemeler listeye EKLENİR.
  // Edesis ataması gerekmez: sonuç Edesis ham optik ingest'ine öğrenci numarasıyla gider.
  const localAssigned = await resolveLocalAssignedExamItems({
    platformStudentId,
    edesisStudentId,
    actor,
    catalogRows: fullRows,
    catalogIdSet: catalogAuthoritative ? catalogIdSet : null,
    cfg,
    excludeIds: new Set([...visibleItems.map((x) => String(x.examId)), ...resultExamIds.map(String)])
  });
  if (localAssigned.items.length) {
    visibleItems = [...localAssigned.items, ...visibleItems];
  }
  if (catalogAuthoritative) {
    visibleItems = filterExamItemsToLiveEdesisCatalog(visibleItems, catalogIdSet);
    expired.splice(0, expired.length, ...filterExamItemsToLiveEdesisCatalog(expired, catalogIdSet));
    openOnline = filterExamItemsToLiveEdesisCatalog(openOnline, catalogIdSet);
  }
  const localAssignedIds = localAssigned.items.map((x) => x.examId);
  const visibleTakeableIds = visibleItems
    .filter((x) => x.canTake && !x.hasStudentResult)
    .map((x) => x.examId);
  return {
    items: visibleItems,
    expired,
    resultRows: studentResults.rows || [],
    openOnline,
    scope,
    meta: {
      assignmentMode: openOnlineFallback ? 'open-online-fallback' : assignmentMode,
      assignedCount: hasAssignmentSignal ? assignedCatalogRows.length : 0,
      assignedExamIds: [...assignedExamIds, ...localAssignedIds].slice(0, 120),
      localAssignedExamIds: localAssignedIds,
      openOnlineFallback,
      takeableCount: visibleTakeableIds.length,
      takeableExamIds: visibleTakeableIds.slice(0, 40),
      classroomId: scope.classroomId || null,
      studentCatalogCount: 0,
      classroomCatalogCount: 0,
      fullCatalogCount: fullRows.length,
      catalogCached: Boolean(catalog.cached),
      programKeys: [...(scope.programKeys || [])],
      adminAssignmentSource: adminAssignment?.preferredSource || adminAssignment?.source || null,
      adminSinavIdCount: adminAssignment?.ids?.length || 0,
      adminSinavIdsSample: (adminAssignment?.ids || []).slice(0, 20),
      adminAssignmentAttempts: adminAssignment?.attempts || [],
      analysisIdCount: adminAssignment?.analysisIds?.length || 0,
      adminSinavTuruIdCount: adminAssignment?.sinavTuruIds?.length || 0,
      abpAuth,
      probeSkipped: Boolean(assignedResolved?.probeSkipped),
      probeSkipReason: assignedResolved?.probeSkipReason || null,
      probeCandidateCount: assignedResolved?.probeCandidateCount ?? null,
      studentRapor: assignedResolved?.studentRapor || null,
      openCatalogCount: assignedResolved?.openCatalogCount ?? 0,
      openCatalogExamIds: assignedResolved?.openCatalogExamIds || [],
      expiredCount: expired.length,
      expiredExamIds: expired.map((x) => x.examId).slice(0, 40),
      openOnlineCount: openOnline.length,
      openOnlineRosterHidden,
      openOnlineRosterUnknown,
      rosterFilterEnabled,
      totalMs: Date.now() - t0
    }
  };
}

function examResultToUpsertRow(exam, institutionId) {
  const totals = (exam.subjects || []).reduce(
    (a, s) => ({
      correct: a.correct + (s.correct ?? 0),
      wrong: a.wrong + (s.wrong ?? 0),
      blank: a.blank + (s.blank ?? 0)
    }),
    { correct: 0, wrong: 0, blank: 0 }
  );
  const tq = totals.correct + totals.wrong + totals.blank;
  const now = new Date().toISOString();
  return {
    id: exam.id,
    student_id: exam.studentId,
    exam_name: String(exam.examTitle || exam.examType || 'Deneme'),
    date: exam.examDate.slice(0, 10),
    raw_score: null,
    net_score: exam.totalNet,
    correct: totals.correct,
    wrong: totals.wrong,
    blank: totals.blank,
    total_questions: tq > 0 ? tq : null,
    institution_id: institutionId,
    app_payload: exam,
    updated_at: now,
    created_at: exam.createdAt || now
  };
}

function actorIsSuper(actor, tags) {
  return tags.includes('super_admin') || actor?.role === 'super_admin';
}

function actorIsCoach(actor, tags) {
  return tags.includes('coach') || actor?.role === 'coach';
}

/** Kurum + (yalnız koç ise) kendi öğrencileri; koç + yönetici kurumun tümünü görür. Ada göre sıralı */
function filterStudentsForActor(students, actor, tags) {
  let list = Array.isArray(students) ? [...students] : [];
  const inst = actor?.institution_id;
  if (inst && !actorIsSuper(actor, tags)) {
    list = list.filter((s) => !s.institution_id || s.institution_id === inst);
  }
  const coachId = actor?.coach_id ? String(actor.coach_id).trim() : '';
  if (coachId && isCoachScopedActor(actor, tags)) {
    list = list.filter((s) => String(s.coach_id || '').trim() === coachId);
  }
  list.sort((a, b) =>
    String(a.name || '').localeCompare(String(b.name || ''), 'tr', { sensitivity: 'base' })
  );
  return list;
}

function matchEdesisStudentToPlatform(row, students) {
  const keys = studentMatchKeysFromEdesisRow(row);
  let platformStudentId = null;
  let matchMethod = null;

  if (keys.edesisStudentId) {
    const byId = students.find(
      (s) => String(s.edesis_ogrenci_id || '').trim() === String(keys.edesisStudentId).trim()
    );
    if (byId) {
      platformStudentId = byId.id;
      matchMethod = 'edesis_ogrenci_id';
    }
  }

  if (!platformStudentId) {
    const preview = findStudentMatchPreview(students, { name: keys.name, email: keys.email });
    if (preview.studentId) {
      platformStudentId = preview.studentId;
      matchMethod = preview.method;
    }
  }

  const platform = platformStudentId ? students.find((s) => s.id === platformStudentId) : null;
  const flat = row && typeof row === 'object' ? row : {};
  return {
    edesisId: keys.edesisStudentId || null,
    name: keys.name || null,
    termId: flat.termId ?? null,
    termName: flat.termName ?? null,
    studentState: flat.studentState ?? null,
    classroomId: flat.classroomId ?? null,
    modifiedDate: flat.modifiedDate ?? null,
    email: keys.email || null,
    schoolNo: keys.schoolNo || null,
    platformStudentId,
    platformStudentName: platform?.name || null,
    matchMethod,
    linked: Boolean(
      keys.edesisStudentId &&
        platform &&
        String(platform.edesis_ogrenci_id || '').trim() === String(keys.edesisStudentId).trim()
    )
  };
}

async function assertStudentAccess(actor, tags, studentId) {
  const { data: st, error } = await supabaseAdmin
    .from('students')
    .select('id, institution_id, coach_id, edesis_ogrenci_id, name, email')
    .eq('id', studentId)
    .maybeSingle();
  if (error) throw error;
  if (!st) throw new Error('student_not_found');
  const inst = actor?.institution_id;
  if (inst && !actorIsSuper(actor, tags) && st.institution_id && st.institution_id !== inst) {
    throw new Error('forbidden_institution');
  }
  const coachId = actor?.coach_id ? String(actor.coach_id).trim() : '';
  if (coachId && isCoachScopedActor(actor, tags)) {
    if (String(st.coach_id || '').trim() !== coachId) {
      throw new Error('forbidden_coach');
    }
  }
  return st;
}

async function persistEdesisLink(platformStudentId, edesisStudentId) {
  if (!platformStudentId || !edesisStudentId) return false;
  // Otomatik (ad/e-posta) eşleşme başka öğrencinin Edesis kaydını asla devralmaz
  if (await findOtherStudentWithEdesisId(edesisStudentId, platformStudentId)) return false;
  const { error } = await supabaseAdmin
    .from('students')
    .update({ edesis_ogrenci_id: String(edesisStudentId).trim() })
    .eq('id', platformStudentId);
  if (error) {
    const msg = String(error.message || '');
    if (msg.includes('edesis_ogrenci_id')) return false;
    throw error;
  }
  return true;
}

/** DB'de edesis_ogrenci_id yoksa Edesis /students listesinden ad/e-posta ile bul */
async function resolveEdesisIdForPlatformStudent(platformStudentId, actor, tags) {
  const students = filterStudentsForActor(await loadStudentsForMatching(), actor, tags);
  const st = students.find((s) => s.id === platformStudentId);
  if (!st) {
    await assertStudentAccess(actor, tags, platformStudentId);
    return { edesisStudentId: null, student: null, matchMethod: null, autoLinked: false };
  }

  const fromDb = String(st.edesis_ogrenci_id || '').trim();
  if (fromDb) {
    return { edesisStudentId: fromDb, student: st, matchMethod: 'edesis_ogrenci_id', autoLinked: false };
  }

  const fetchResult = await fetchEdesisStudentsList();
  for (const row of fetchResult.rows || []) {
    const m = matchEdesisStudentToPlatform(row, students);
    if (m.platformStudentId === platformStudentId && m.edesisId) {
      const autoLinked = await persistEdesisLink(platformStudentId, m.edesisId);
      return {
        edesisStudentId: String(m.edesisId).trim(),
        student: st,
        matchMethod: m.matchMethod,
        autoLinked
      };
    }
  }

  return { edesisStudentId: null, student: st, matchMethod: null, autoLinked: false };
}

async function loadStudentsForMatching() {
  const withLevel =
    'id, name, email, phone, parent_phone, institution_id, coach_id, edesis_ogrenci_id, user_id, platform_user_id, class_level';
  const cols =
    'id, name, email, phone, parent_phone, institution_id, coach_id, edesis_ogrenci_id, user_id, platform_user_id';
  let { data, error } = await supabaseAdmin.from('students').select(withLevel).limit(5000);
  if (error && String(error.message || '').includes('class_level')) {
    ({ data, error } = await supabaseAdmin.from('students').select(cols).limit(5000));
  }
  if (error) {
    const msg = String(error.message || '');
    if (msg.includes('edesis_ogrenci_id')) {
      ({ data, error } = await supabaseAdmin
        .from('students')
        .select('id, name, email, phone, parent_phone, institution_id, coach_id, user_id, platform_user_id')
        .limit(5000));
    } else if (msg.includes('coach_id')) {
      ({ data, error } = await supabaseAdmin
        .from('students')
        .select('id, name, email, phone, parent_phone, institution_id, edesis_ogrenci_id, user_id, platform_user_id')
        .limit(5000));
    } else {
      throw error;
    }
  }
  let students = data || [];
  const missingEmail = students.filter((s) => !String(s.email || '').trim() && (s.user_id || s.platform_user_id));
  if (missingEmail.length) {
    const userIds = [
      ...new Set(missingEmail.map((s) => s.user_id || s.platform_user_id).filter(Boolean))
    ];
    const { data: users } = await supabaseAdmin.from('users').select('id, email').in('id', userIds);
    const byUser = new Map((users || []).map((u) => [String(u.id), u.email]));
    students = students.map((s) => ({
      ...s,
      email:
        s.email ||
        byUser.get(String(s.user_id || '')) ||
        byUser.get(String(s.platform_user_id || '')) ||
        s.email
    }));
  }
  return students;
}

function mapHubResultExams(rows, platformId, edesisStudentId, institutionId) {
  return (rows || []).map((row) => {
    const draft = mapEdesisRowToExamDraft(row, {
      studentId: platformId || `edesis-${edesisStudentId}`,
      institutionId
    });
    const totals = (draft.subjects || []).reduce(
      (a, s) => ({
        correct: a.correct + (s.correct ?? 0),
        wrong: a.wrong + (s.wrong ?? 0),
        blank: a.blank + (s.blank ?? 0)
      }),
      { correct: 0, wrong: 0, blank: 0 }
    );
    return {
      edesisExamId: draft.edesisExamId || null,
      examTitle: draft.examTitle || draft.examType,
      examType: draft.examType,
      examDate: draft.examDate,
      takenAt: draft.takenAtMs || null,
      totalNet: draft.totalNet,
      correct: totals.correct,
      wrong: totals.wrong,
      blank: totals.blank,
      subjectCount: draft.subjects?.length ?? 0,
      topicCount: (draft.subjects || []).reduce((n, s) => n + (s.topics?.length ?? 0), 0),
      subjects: draft.subjects || [],
      draft
    };
  }).sort((a, b) => {
    const diff = (b.takenAt || 0) - (a.takenAt || 0);
    if (diff) return diff;
    return String(b.examDate || '').localeCompare(String(a.examDate || ''));
  });
}

function buildExamDrafts(processed, students, institutionId) {
  return processed.drafts.map(({ row, studentId }) =>
    mapEdesisRowToExamDraft(row, {
      studentId,
      institutionId:
        institutionId || students.find((s) => s.id === studentId)?.institution_id || null
    })
  );
}

async function upsertExams(exams) {
  let imported = 0;
  let skipped = 0;
  const errors = [];

  for (const exam of exams) {
    try {
      const row = examResultToUpsertRow(exam, exam.institutionId || null);
      const { error } = await supabaseAdmin
        .from('exam_results')
        .upsert(row, { onConflict: 'id' });
      if (error) throw error;
      imported += 1;
    } catch (e) {
      skipped += 1;
      if (errors.length < 20) errors.push({ id: exam.id, error: errorMessage(e) });
    }
  }
  return { imported, skipped, errors };
}

/** Optik submit / tek sınav detayı → platform exam_results (Analizlerim grafikleri) */
async function importEdesisExamResultToLocal({
  examId,
  edesisStudentId,
  platformStudentId,
  institutionId,
  cfg
}) {
  if (!examId || !edesisStudentId || !platformStudentId) {
    return { imported: 0, reason: 'missing_ids' };
  }
  let row = null;
  let fetchMode = null;
  try {
    const detail = await fetchEdesisExamDetailForStudent(examId, edesisStudentId, cfg);
    if (detail?.row) {
      row = detail.row;
      fetchMode = detail.fetchMode;
    }
  } catch {
    /* aşağıda student-results yedek */
  }
  if (!row) {
    try {
      const fr = await fetchEdesisStudentResults(edesisStudentId, cfg, { enrichSubjects: true });
      row =
        (fr.rows || []).find((r) => String(pickEdesisResultExamId(r) || '') === String(examId)) ||
        null;
      fetchMode = fr.fetchMode;
    } catch {
      return { imported: 0, reason: 'fetch_failed' };
    }
  }
  if (!row) return { imported: 0, reason: 'not_found', fetchMode };

  try {
    const enriched = await enrichEdesisRowsWithSubjectDetails([row], cfg, { maxStudents: 5 });
    if (enriched.rows[0]) row = enriched.rows[0];
  } catch {
    /* net/ders yoksa ham satır yeterli */
  }

  const draft = mapEdesisRowToExamDraft(row, {
    studentId: platformStudentId,
    institutionId: institutionId || null
  });
  draft.studentId = platformStudentId;
  draft.id = `edesis-${examId}-${platformStudentId}`;
  draft.edesisExamId = String(examId);
  draft.createdAt = new Date().toISOString();
  const { imported, errors } = await upsertExams([draft]);
  return { imported, exam: draft, fetchMode, errors };
}

async function runSync(actor) {
  const started = new Date().toISOString();
  let result;
  try {
    result = await runSyncInner(actor);
  } catch (e) {
    result = { ok: false, error: errorMessage(e) };
  }
  try {
    await supabaseAdmin.from('edesis_sync_logs').insert({
      institution_id: actor?.institution_id || null,
      started_at: started,
      finished_at: new Date().toISOString(),
      status: result?.ok ? 'completed' : 'failed',
      source: actor?.role === 'cron' ? 'cron' : 'manual',
      fetched: result?.fetched || 0,
      matched: result?.matched || 0,
      imported: result?.imported || 0,
      error_message: result?.error || result?.diagnosis || null,
      payload: {
        unmatchedCount: result?.unmatchedCount || 0,
        httpStatus: result?.httpStatus || null
      }
    });
  } catch {
    /* tablo yoksa senkron yine de döner */
  }
  return result;
}

async function runSyncInner(actor) {
  const cfg = getEdesisConfig();
  if (!cfg.apiKey) {
    return { ok: false, error: 'EDESIS_API_KEY_missing', hint: 'Vercel Environment Variables' };
  }

  const institutionId = actor?.institution_id || null;
  const students = await loadStudentsForMatching();

  /**
   * Eskiden cron TAM senkron (enrich dahil) yapıyordu ve 120 sn sınırını aşıp
   * "operation was aborted due to timeout" ile düşüyordu; 15 Eylül'den sonra
   * hiç başarılı cron çalışmadı. Artık cron da hafif modda çalışır, ama daha
   * çok sayfa okur: liste eksiksiz gelir, süre sınırına takılmaz.
   */
  const isCron = String(actor?.role || '') === 'cron';
  const skipEnrich = true;
  const tFetch = Date.now();
  const fetchResult = await fetchEdesisExamList({
    skipEnrich,
    lightMaxPages: isCron ? 12 : 6
  });
  const fetchMs = Date.now() - tFetch;
  const {
    rows,
    baseUrl,
    path,
    fetchMode,
    rowsWithStudentFields,
    sampleRowKeys,
    httpStatus,
    jsonShape,
    apiHint,
    rawPreview,
    contentType,
    parseOk
  } = fetchResult;
  const processed = processEdesisRows(rows, students);
  const exams = buildExamDrafts(processed, students, institutionId);
  /**
   * Üst sınır eskiden 150'ydi ve liste eskiden yeniye geldiği için hep ilk 150
   * (en eski) kayıt yazılıyordu; yeni denemeler asla girmiyordu. Artık önce
   * tarihe göre YENİDEN ESKİYE sıralanır, sınır da yükseltildi.
   */
  const sortedExams = [...exams].sort((a, b) => {
    const da = String(a?.exam_date || a?.date || '');
    const db = String(b?.exam_date || b?.date || '');
    return db.localeCompare(da);
  });
  const examCap = isCron ? 1200 : 600;
  const cappedExams = sortedExams.slice(0, examCap);
  const { imported, skipped, errors } = await upsertExams(cappedExams);

  /**
   * Sınav KATALOĞU (edesis_exams) ayrı bir işti ve ne cron ne de senkron
   * düğmesi çalıştırıyordu; katalog 21 Eylül'de dondu, yeni tanımlanan
   * denemeler sistemde hiç görünmedi. Artık her senkronda güncellenir.
   */
  let catalog = null;
  try {
    const { syncEdesisExamCatalogToDb } = await import('../api/_lib/edesis-exam-assignments.js');
    catalog = await syncEdesisExamCatalogToDb({ institutionId, cfg });
  } catch (e) {
    catalog = { ok: false, error: errorMessage(e) };
    console.warn('[edesis-sync] katalog:', errorMessage(e));
  }

  return {
    catalog,
    ok: true,
    baseUrl,
    path,
    fetchMode: fetchMode || 'exams',
    skipEnrich,
    fetchMs,
    httpStatus: httpStatus ?? null,
    jsonShape: jsonShape ?? null,
    apiHint: apiHint ?? null,
    rawPreview: rawPreview ?? null,
    contentType: contentType ?? null,
    parseOk: parseOk ?? true,
    probeAttempts: fetchResult.probeAttempts ?? undefined,
    studentsInDb: students.length,
    fetched: rows.length,
    rowsWithStudentFields: rowsWithStudentFields ?? 0,
    sampleRowKeys: sampleRowKeys || [],
    sampleSubjectCount: fetchResult.sampleSubjectCount ?? null,
    sampleTopicCount: fetchResult.sampleTopicCount ?? null,
    enrichedCount: fetchResult.enrichedCount ?? 0,
    enrichStudentQueries: fetchResult.enrichStudentQueries ?? 0,
    enrichAnalyticsQueries: fetchResult.enrichAnalyticsQueries ?? 0,
    matched: exams.length,
    imported,
    skipped,
    capped: exams.length > cappedExams.length,
    capLimit: examCap,
    unmatchedCount: processed.unmatched.length,
    unmatchedSample: processed.unmatched.slice(0, 15),
    matchedByMethod: processed.matchedByMethod,
    matchingGuide: EDESIS_MATCHING_GUIDE.tr,
    emptyListHelp: rows.length === 0 ? EDESIS_EMPTY_LIST_HELP.tr : null,
    errors,
    diagnosis:
      apiHint ||
      (rows.length === 0
        ? 'Edesis API 0 kayıt döndü. Vercel: EDESIS_RESULTS_PATH=/api/external/sinav-sonuclari ekleyin VEYA Ayarlar → JSON içe aktar (Edesis Excel/JSON export)'
        : (rowsWithStudentFields ?? 0) === 0
          ? 'Sınav listesi geldi, öğrenci/net yok — sonuç endpoint gerekir (/api/external/sinav-sonuclari)'
          : exams.length === 0
            ? 'Öğrenci adları geldi ama eşleşmedi — Smart Koçluk öğrenci adı = Edesis adı'
            : imported === 0
              ? 'Eşleşti ama DB yazılamadı — errors alanına bakın'
              : null)
  };
}

/** Manuel JSON içe aktarım (API çalışmazsa) */
async function runImport(body, actor) {
  const raw =
    body?.rows ??
    body?.data ??
    body?.result ??
    (Array.isArray(body) ? body : body);
  const rows = flattenEdesisRows(raw);
  if (!rows.length) {
    return {
      ok: false,
      error: 'empty_payload',
      hint: 'Edesis export: ogrenciAdi, toplamNet, sinavAdi alanlı JSON dizisi veya API yanıtının tamamını yapıştırın'
    };
  }

  const institutionId = actor?.institution_id || null;
  const students = await loadStudentsForMatching();
  const processed = processEdesisRows(rows, students);
  const exams = buildExamDrafts(processed, students, institutionId);
  const { imported, skipped, errors } = await upsertExams(exams);
  return {
    ok: true,
    mode: 'import',
    received: Array.isArray(raw) ? raw.length : 1,
    flattened: rows.length,
    studentsInDb: students.length,
    matched: exams.length,
    imported,
    skipped,
    unmatchedCount: processed.unmatched.length,
    unmatchedSample: processed.unmatched.slice(0, 15),
    matchedByMethod: processed.matchedByMethod,
    matchingGuide: EDESIS_MATCHING_GUIDE.tr,
    errors,
    diagnosis:
      exams.length === 0
        ? 'JSON içinde öğrenci alanları (email, ogrenciAdi, ogrenciId) ve Smart Koçluk kartları uyuşmuyor'
        : null
  };
}

/**
 * Edesis profil onarımı: bölüm + Ogrenci rolü + şube; ardından öğrencinin
 * Edesis sonuçlarını yeniden çekip exam_results'a yazar (görünmeyen denemeler geri gelir).
 */
async function runStudentProfileRepair({
  offset = 0,
  limit = 40,
  dryRun = false,
  reimport = true,
  studentId = '',
  createdWithinDays = 0,
  budgetMs = 85_000
} = {}) {
  const { ensureEdesisStudentProfile, EDESIS_PROFILE_MARKER } = await import('../api/_lib/edesis-student-profile.js');
  const cfg = getEdesisConfig();
  const started = Date.now();
  let q = supabaseAdmin
    .from('students')
    .select('id, name, class_level, institution_id, edesis_ogrenci_id, created_at')
    .not('edesis_ogrenci_id', 'is', null)
    .or(`institution_id.eq.${EDESIS_AUTO_ENROLL_INSTITUTION_ID},institution_id.is.null`)
    .order('created_at', { ascending: false });
  if (studentId) q = q.eq('id', studentId);
  if (createdWithinDays > 0) {
    q = q.gte('created_at', new Date(Date.now() - createdWithinDays * 86400_000).toISOString());
  }
  const { data, error } = await q.limit(5000);
  if (error) throw error;
  const all = (data || []).filter((s) => String(s.edesis_ogrenci_id || '').trim());
  const slice = all.slice(offset, offset + Math.min(Math.max(limit, 1), 80));
  const items = [];
  let processed = 0;

  const work = async (st) => {
    const edesisId = String(st.edesis_ogrenci_id).trim();
    const row = { id: st.id, name: st.name, class_level: st.class_level, edesisStudentId: edesisId };
    try {
      const profile = await ensureEdesisStudentProfile(edesisId, { classLevel: st.class_level, dryRun });
      row.profile = profile;
      if (reimport && !dryRun && (profile.changed || studentId)) {
        const fr = await fetchEdesisStudentResults(edesisId, cfg, { enrichSubjects: false });
        const mapped = mapHubResultExams(fr.rows || [], st.id, edesisId, st.institution_id || null);
        const drafts = mapped.map((m) => m.draft).filter(Boolean);
        const up = await upsertExams(drafts);
        row.results = { fetched: (fr.rows || []).length, imported: up.imported, skipped: up.skipped };
      }
    } catch (e) {
      row.profile = { ok: false, error: errorMessage(e) };
    }
    items.push(row);
  };

  const queue = slice.slice();
  const workers = Array.from({ length: 4 }, async () => {
    while (queue.length && Date.now() - started < budgetMs) {
      const st = queue.shift();
      await work(st);
      processed += 1;
    }
  });
  await Promise.all(workers);

  const changed = items.filter((it) => it.profile?.changed);
  const failed = items.filter((it) => it.profile && it.profile.ok === false);
  const nextOffset = offset + processed;
  return {
    ok: true,
    marker: EDESIS_PROFILE_MARKER,
    dryRun,
    total: all.length,
    offset,
    processed,
    nextOffset,
    done: nextOffset >= all.length,
    changedCount: changed.length,
    failedCount: failed.length,
    importedResults: items.reduce((n, it) => n + (it.results?.imported || 0), 0),
    items
  };
}

async function runSubmissionReconcile(opts = {}) {
  const cfg = getEdesisConfig();
  return reconcileEdesisSubmissions({
    ...opts,
    submit: (examId, payload) => submitEdesisExamResults(examId, payload, cfg),
    pollJob: (examId, jobId) => pollEdesisIngestJob(examId, jobId, { maxAttempts: 6, delayMs: 4000 }, cfg),
    hasEdesisResult: async (examId, edesisStudentId) => {
      const fr = await fetchEdesisStudentResults(edesisStudentId, cfg, { enrichSubjects: false });
      return (fr.rows || []).some(
        (row) => String(pickEdesisResultExamId(row) || '') === String(examId) && edesisResultLooksSubmitted(row)
      );
    }
  });
}

export default async function handler(req, res) {
  const op = String(req.query?.op || req.body?.op || 'status').trim();

  if (op === 'cron-sync') {
    const auth = authorizeVercelOrCronSecret(req);
    if (!auth.ok) return res.status(401).json({ error: 'Unauthorized cron' });
    try {
      // Anahtar yalnız panelde tanımlıysa (commerce_settings.meta.edesis) cron da okusun
      await loadEdesisRuntimeSecretsFromDb(supabaseAdmin).catch(() => null);
      const result = await runSync({ institution_id: null, role: 'cron' });
      // Güvenlik ağı: son günlerde açılan öğrencilerde Edesis bölüm/rol eksikse tamamla
      let profileRepair = null;
      try {
        profileRepair = await runStudentProfileRepair({ createdWithinDays: 3, limit: 40, budgetMs: 25_000 });
        profileRepair = {
          checked: profileRepair.processed,
          changed: profileRepair.changedCount,
          failed: profileRepair.failedCount
        };
      } catch (e) {
        profileRepair = { ok: false, error: errorMessage(e) };
      }
      let submissionReconcile = null;
      try {
        const r = await runSubmissionReconcile({ budgetMs: 25_000 });
        submissionReconcile = r.skipped
          ? { skipped: r.skipped }
          : { checked: r.checked, confirmed: r.confirmed, resent: r.resent, gaveUp: r.gaveUp };
      } catch (e) {
        submissionReconcile = { ok: false, error: errorMessage(e) };
      }
      return res.status(200).json({ ...result, profileRepair, submissionReconcile });
    } catch (e) {
      return res.status(500).json({ ok: false, error: errorMessage(e) });
    }
  }

  try {
    let actor = requireAuthenticatedActor(req);
    try {
      const { enrichStudentActor } = await import('../api/_lib/enrich-student-actor.js');
      actor = await enrichStudentActor(actor);
    } catch {
      /* coach_id zenginleştirmesi opsiyonel */
    }
    const tags = await normalizedUserRolesFromDb(actor.sub);
    const isStaff = tags.some((t) => STAFF.has(t)) || STAFF.has(actor.role);
    const isStudent = actorIsStudent(actor, tags);
    const studentAllowedOp = STUDENT_ALLOWED_OPS.has(op);

    if (!isStaff && !(isStudent && studentAllowedOp)) {
      return res.status(403).json({ error: 'forbidden' });
    }

    // Vercel env yoksa commerce_settings.meta.edesis (configure-edesis)
    await loadEdesisRuntimeSecretsFromDb(supabaseAdmin);

    /** Öğrenci yalnızca kendi kartına erişir; yabancı ID'leri yok sayar */
    let studentSelf = null;
    if (isStudent && !isStaff && studentAllowedOp) {
      studentSelf = await resolveOwnPlatformStudent(actor);
      if (!studentSelf) {
        return res.status(400).json({
          error: 'student_profile_missing',
          hint: 'Öğrenci kartınız bulunamadı. Çıkış yapıp tekrar giriş yapın veya koçunuza başvurun.'
        });
      }
      // Force ownership on query/body for downstream ops
      if (req.query && typeof req.query === 'object') {
        req.query.studentId = String(studentSelf.id);
        const ownEdesis = String(studentSelf.edesis_ogrenci_id || '').trim();
        if (ownEdesis) req.query.edesisStudentId = ownEdesis;
        else delete req.query.edesisStudentId;
      }
      if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
        req.body.studentId = String(studentSelf.id);
        const ownEdesis = String(studentSelf.edesis_ogrenci_id || '').trim();
        if (ownEdesis) req.body.edesisStudentId = ownEdesis;
        else delete req.body.edesisStudentId;
      }
    }

    if (op === 'status') {
      const cfg = getEdesisConfig();
      const institutionId = actor?.institution_id || null;
      const students = await loadStudentsForMatching();
      const withEdesisId = students.filter((s) => s.edesis_ogrenci_id).length;
      const withEmail = students.filter((s) => s.email).length;
      const keyOk = Boolean(cfg.apiKey);
      const abpAuth = getEdesisAbpAuthStatus();
      return res.status(200).json({
        configured: keyOk,
        apiVersion: 'v1.5',
        deployMarker: EDESIS_PDF_DURATION_MARKER,
        institutionCode: cfg.institutionCode || null,
        baseUrl: cfg.baseUrl,
        authMode: cfg.authMode,
        tenantId: cfg.tenantId || null,
        abpAuth,
        endpoints: {
          students: '/api/external/v1/students',
          exams: '/api/external/v1/exams',
          examResults: '/api/external/v1/exams/results',
          examStructure: '/api/external/v1/exams/{id}/structure',
          examIngest: 'POST /api/external/v1/exams/{id}/results',
          ingestStatus: '/api/external/v1/exams/{id}/results/status'
        },
        studentsInDb: students.length,
        studentsWithEdesisId: withEdesisId,
        studentsWithEmail: withEmail,
        matchingGuide: EDESIS_MATCHING_GUIDE.tr,
        hint: keyOk
          ? abpAuth.configured
            ? 'probe veya sync — v1.5 + ABP TokenAuth (GetOgrenciSinavIds)'
            : 'API key var; Sınava gir için ABP: op=configure-edesis (abpUser/abpPassword) veya Vercel EDESIS_ABP_USER/PASSWORD'
          : 'Vercel: EDESIS_API_KEY + EDESIS_API_BASE_URL=https://onlinevipdershane.api.edesis.com + EDESIS_AUTH_MODE=x-api-key'
      });
    }

    if (op === 'configure-edesis' && (req.method === 'POST' || req.method === 'PUT')) {
      if (!actorIsSuper(actor, tags)) {
        return res.status(403).json({ error: 'super_admin_required' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const patch = {};
      if (body.apiKey != null) patch.apiKey = body.apiKey;
      if (body.baseUrl != null) patch.baseUrl = body.baseUrl;
      if (body.abpUser != null || body.abpUsername != null) {
        patch.abpUser = body.abpUser || body.abpUsername;
      }
      if (body.abpPassword != null) patch.abpPassword = body.abpPassword;
      if (body.abpBearer != null || body.abpToken != null) {
        patch.abpBearer = body.abpBearer || body.abpToken;
      }
      if (body.tenantId != null) patch.tenantId = body.tenantId;
      if (!Object.keys(patch).length) {
        return res.status(400).json({
          error: 'empty_patch',
          hint: 'apiKey, abpUser, abpPassword, tenantId, baseUrl alanlarından en az birini gönderin'
        });
      }
      try {
        const saved = await saveEdesisRuntimeSecretsToDb(supabaseAdmin, patch);
        const cfg = getEdesisConfig();
        // ABP doğrula (şifre yazıldıysa)
        let abpProbe = null;
        if (cfg.abpUser && cfg.abpPassword) {
          const { resolveEdesisAbpAccessToken } = await import('../api/_lib/edesis-client.js');
          abpProbe = await resolveEdesisAbpAccessToken(cfg);
        }
        return res.status(200).json({
          ok: true,
          deployMarker: EDESIS_PDF_DURATION_MARKER,
          configured: Boolean(cfg.apiKey),
          abpAuth: getEdesisAbpAuthStatus(),
          abpProbe: abpProbe
            ? { status: abpProbe.status, error: abpProbe.error, hasToken: Boolean(abpProbe.token) }
            : null,
          tenantId: cfg.tenantId || null,
          savedKeys: Object.keys(patch),
          // asla şifre/token döndürme
          hasApiKey: Boolean(saved.apiKey || cfg.apiKey),
          hasAbpUser: Boolean(saved.abpUser || cfg.abpUser),
          hasAbpPassword: Boolean(saved.abpPassword || cfg.abpPassword)
        });
      } catch (e) {
        return res.status(500).json({ ok: false, error: errorMessage(e) });
      }
    }

    if (op === 'students-preview') {
      const institutionId = actor?.institution_id || null;
      const students = await loadStudentsForMatching();
      return res.status(200).json({
        count: students.length,
        sample: students.slice(0, 20).map((s) => ({
          id: s.id,
          name: s.name,
          email: s.email,
          phone: s.phone,
          edesis_ogrenci_id: s.edesis_ogrenci_id || null
        })),
        matchingGuide: EDESIS_MATCHING_GUIDE.tr
      });
    }

    if (op === 'debug-fetch') {
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const paths = [
        '/api/external/v1/students?MaxResultCount=1',
        '/api/external/v1/exams?MaxResultCount=1',
        '/api/external/v1/exams/results?MaxResultCount=1'
      ];
      const out = [];
      for (const path of paths) {
        const r = await fetchEdesisJson({ ...cfg, baseUrl: cfg.baseUrl || cfg.bases[0] }, path);
        out.push({
          path,
          status: r.status,
          ok: r.ok,
          contentType: r.contentType,
          rawPreview: (r.rawPreview || r.text || '').slice(0, 160),
          authConnected: isAuthConnectedResponse(r),
          reachable: isReachableEdesisResponse(r),
          rowCount: isReachableEdesisResponse(r) ? flattenEdesisRows(r.json).length : 0,
          totalCount: r.json?.totalCount ?? null,
          apiError: r.json?.error ?? null
        });
      }
      return res.status(200).json({
        apiVersion: 'v1.5',
        deployMarker: EDESIS_PDF_DURATION_MARKER,
        baseUrl: cfg.baseUrl,
        attempts: out
      });
    }

    if (op === 'exam-booklet-debug') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const examId = String(req.query?.examId || req.body?.examId || '').trim();
      const kitapcikTuru = String(req.query?.kitapcikTuru || req.body?.kitapcikTuru || 'A').trim();
      if (!examId) return res.status(400).json({ error: 'examId_required' });
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const localCfg = { ...cfg, baseUrl: cfg.baseUrl || cfg.bases[0] };
      const byId = await fetchEdesisJson(localCfg, `/api/external/v1/exams/${encodeURIComponent(examId)}`);
      const detail = await fetchEdesisExamCatalogRowDetail(examId, cfg);
      const absorbed = detail ? absorbEdesisBookletSource(detail, examId) : null;
      const pdf = await loadEdesisExamBookletPdf(examId, kitapcikTuru, cfg);
      const denemeId = pdf.denemeId || absorbed?.denemeId || null;
      const keyInfo = denemeId ? await fetchEdesisDenemeAnswerKeyInfo(denemeId, localCfg) : { codes: [], detail: [] };
      return res.status(200).json({
        ok: Boolean(pdf.ok && pdf.looksPdf),
        examId,
        kitapcikTuru,
        denemeId,
        answerKeyBookletCodes: keyInfo.codes || [],
        answerKeyDetail: keyInfo.detail || [],
        answerKeyError: keyInfo.error || null,
        files: (pdf.files || []).map((f) => ({
          url: f.url,
          name: f.name,
          kitapcikTuru: f.kitapcikTuru || '',
          hasBuf: Boolean(f.buf),
          hasFileToken: Boolean(f.fileToken)
        })),
        attempts: pdf.attempts || [],
        catalogDetail: detail
          ? {
              keys: Object.keys(detail).slice(0, 80),
              denemeId: absorbed?.denemeId || null,
              denemeUrl: String(detail.denemeUrl || detail.DenemeUrl || '').slice(0, 300),
              nestedDenemeUrl: String(detail.sinav?.denemeUrl || detail.sinav?.DenemeUrl || '').slice(0, 300),
              txtDosyayasi: String(detail.txtDosyayasi || '').slice(0, 300),
              sinavSuresi: detail.sinavSuresi ?? detail.sinav?.sinavSuresi ?? null,
              kalanSure: detail.kalanSure ?? detail.sinav?.kalanSure ?? null,
              kalanSaniye: detail.kalanSaniye ?? detail.sinav?.kalanSaniye ?? null,
              isSinavSuresiForStudent:
                detail.isSinavSuresiForStudent ?? detail.sinav?.isSinavSuresiForStudent ?? null,
              remainingSeconds: pickExamDurationSeconds(detail),
              fileCount: absorbed?.files?.length || 0,
              fileUrls: (absorbed?.files || []).slice(0, 8).map((f) => f.url)
            }
          : null,
        examById: {
          status: byId.status,
          ok: byId.ok,
          keys:
            byId.json && typeof byId.json === 'object' && !Array.isArray(byId.json)
              ? Object.keys(byId.json).slice(0, 80)
              : [],
          preview: String(byId.rawPreview || byId.text || '').slice(0, 500)
        },
        pdfBytes: pdf.ok && pdf.buf ? pdf.buf.length : 0
      });
    }

    if (op === 'probe') {
      const result = await probeEdesisApi();
      return res.status(200).json({
        ...result,
        emptyListHelp: EDESIS_EMPTY_LIST_HELP.tr
      });
    }

    if (op === 'match-check') {
      const q = String(req.query?.name || req.body?.name || '').trim();
      const em = String(req.query?.email || req.body?.email || '').trim();
      const students = await loadStudentsForMatching();
      const preview = findStudentMatchPreview(students, { name: q, email: em });
      return res.status(200).json({
        ok: true,
        query: { name: q, email: em },
        studentsInDb: students.length,
        preview,
        hint: preview.studentId
          ? 'Eşleşme bulundu — JSON içe aktar veya API satırında aynı email/ogrenciAdi olmalı'
          : 'Kartta e-posta yok veya ad farklı — Öğrenciler menüsünde email alanını doldurun'
      });
    }

    if (op === 'discover') {
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const scan = await scanEdesisEndpoints(cfg);
      return res.status(200).json({
        ...scan,
        emptyListHelp: EDESIS_EMPTY_LIST_HELP.tr
      });
    }

    if (op === 'sync' && (req.method === 'POST' || req.method === 'GET')) {
      try {
        if (syncInFlight) {
          const result = await syncInFlight;
          return res.status(200).json({ ...result, coalesced: true });
        }
        const pending = runSync(actor);
        syncInFlight = pending;
        try {
          const result = await pending;
          return res.status(200).json(result);
        } finally {
          if (syncInFlight === pending) syncInFlight = null;
        }
      } catch (e) {
        return res.status(200).json({
          ok: true,
          fetched: 0,
          matched: 0,
          imported: 0,
          error: errorMessage(e),
          diagnosis: `Senkron hatası: ${errorMessage(e)}`
        });
      }
    }

    if (op === 'import' && req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      const result = await runImport(body, actor);
      return res.status(result.ok ? 200 : 400).json(result);
    }

    if (op === 'exam-detail') {
      const examId = String(req.query?.examId || req.body?.examId || '').trim();
      const studentId = String(req.query?.studentId || req.body?.studentId || '').trim();
      const edesisStudentId = String(req.query?.edesisStudentId || req.body?.edesisStudentId || '').trim();
      if (!examId) return res.status(400).json({ error: 'examId_required' });
      if (!studentId && !edesisStudentId) {
        return res.status(400).json({ error: 'studentId_or_edesisStudentId_required' });
      }

      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });

      let resolvedEdesisId = edesisStudentId;
      let autoLinked = false;
      if (!resolvedEdesisId && studentId) {
        const resolved = await resolveEdesisIdForPlatformStudent(studentId, actor, tags);
        resolvedEdesisId = resolved.edesisStudentId || '';
        autoLinked = resolved.autoLinked;
      }
      if (!resolvedEdesisId && studentId) {
        const { data: st } = await supabaseAdmin
          .from('students')
          .select('edesis_ogrenci_id')
          .eq('id', studentId)
          .maybeSingle();
        resolvedEdesisId = String(st?.edesis_ogrenci_id || '').trim();
      }

      const detail = await fetchEdesisExamDetailForStudent(examId, resolvedEdesisId, cfg);
      if (!detail.row) {
        return res.status(404).json({
          error: 'exam_detail_not_found',
          examId,
          edesisStudentId: resolvedEdesisId || null,
          hint: 'Edesis sınav sonucu bulunamadı — önce senkron çalıştırın veya edesis_ogrenci_id eşleşmesini kontrol edin'
        });
      }

      let row = detail.row;
      const enriched = await enrichEdesisRowsWithSubjectDetails([row], cfg, { maxStudents: 25 });
      if (enriched.rows[0]) row = enriched.rows[0];

      const topicCount = (mapEdesisRowToExamDraft(row, {
        studentId: studentId || `pending-${resolvedEdesisId}`,
        institutionId: actor?.institution_id || null
      }).subjects || []).reduce((n, s) => n + (s.topics?.length ?? 0), 0);

      const institutionId = actor?.institution_id || null;
      const draft = mapEdesisRowToExamDraft(row, {
        studentId: studentId || `pending-${resolvedEdesisId}`,
        institutionId
      });
      if (studentId) {
        draft.studentId = studentId;
        draft.id = `edesis-${examId}-${studentId}`;
        const { imported } = await upsertExams([draft]);
        return res.status(200).json({
          ok: true,
          imported,
          exam: draft,
          autoLinked,
          subjectCount: draft.subjects?.length ?? 0,
          topicCount,
          enrichedCount: enriched.enrichedCount,
          fetchMode: detail.fetchMode,
          needsTopicRetry: topicCount === 0
        });
      }

      return res.status(200).json({
        ok: true,
        exam: draft,
        autoLinked,
        subjectCount: draft.subjects?.length ?? 0,
        topicCount,
        enrichedCount: enriched.enrichedCount,
        fetchMode: detail.fetchMode,
        needsTopicRetry: topicCount === 0
      });
    }

    if (op === 'list-students') {
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const students = filterStudentsForActor(await loadStudentsForMatching(), actor, tags);
      const wantFull = String(req.query?.full || req.body?.full || '') === '1';
      if (!wantFull) {
        // Edesis numarası olmayan öğrenciler de listelenir (bağlı değil olarak); eskiden
        // filtrelenip hiç görünmüyorlardı. Gerçek senkron durumu: op=student-sync-report
        const items = students
          .map((s) => ({
            edesisId: s.edesis_ogrenci_id || null,
            name: s.name,
            email: s.email,
            schoolNo: null,
            platformStudentId: s.id,
            platformStudentName: s.name,
            matchMethod: s.edesis_ogrenci_id ? 'edesis_ogrenci_id' : null,
            linked: Boolean(s.edesis_ogrenci_id),
            parent_phone: s.parent_phone || null,
            class_level: s.class_level || null
          }));
        return res.status(200).json({
          ok: true,
          light: true,
          count: items.length,
          items,
          platformStudents: students.map((s) => ({
            id: s.id,
            name: s.name,
            email: s.email,
            edesis_ogrenci_id: s.edesis_ogrenci_id || null,
            parent_phone: s.parent_phone || null,
            class_level: s.class_level || null
          }))
        });
      }
      const filters = {
        TermId: req.query?.TermId ?? req.query?.termId ?? req.body?.TermId,
        StudentState: req.query?.StudentState ?? req.query?.studentState ?? req.body?.StudentState,
        ClassroomId: req.query?.ClassroomId ?? req.query?.classroomId ?? req.body?.ClassroomId,
        IsActive: req.query?.IsActive ?? req.query?.isActive ?? req.body?.IsActive,
        ModifiedAfter: req.query?.ModifiedAfter ?? req.query?.modifiedAfter ?? req.body?.ModifiedAfter,
        Filter: req.query?.Filter ?? req.query?.filter ?? req.body?.Filter
      };
      const fetchResult = await fetchEdesisStudentsList(cfg, filters);
      const items = (fetchResult.rows || []).map((row) => matchEdesisStudentToPlatform(row, students));
      return res.status(200).json({
        ok: true,
        count: items.length,
        items,
        platformStudents: students.map((s) => ({
          id: s.id,
          name: s.name,
          email: s.email,
          edesis_ogrenci_id: s.edesis_ogrenci_id || null,
          parent_phone: s.parent_phone || null,
          class_level: s.class_level || null
        }))
      });
    }

    if (op === 'list-terms') {
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const fetchResult = await fetchEdesisTermsList();
      return res.status(200).json({
        ok: true,
        count: fetchResult.totalCount,
        items: fetchResult.rows || []
      });
    }

    if (op === 'list-exams') {
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const fetchResult = await fetchEdesisExamsCatalog(cfg, {
        Filter: req.query?.Filter ?? req.query?.filter ?? req.body?.Filter,
        resultsUpdatedAfter:
          req.query?.resultsUpdatedAfter ?? req.body?.resultsUpdatedAfter ?? null
      });
      return res.status(200).json({
        ok: true,
        count: fetchResult.totalCount,
        items: fetchResult.rows || []
      });
    }

    /** Edesis katalog → edesis_exams (yerel atama için) */
    if (op === 'sync-exam-catalog' && (req.method === 'POST' || req.method === 'GET')) {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      try {
        const result = await syncEdesisExamCatalogToDb({
          institutionId: actor?.institution_id || null,
          cfg
        });
        return res.status(200).json({ ok: true, deployMarker: EDESIS_LOCAL_ASSIGN_MARKER, ...result });
      } catch (e) {
        if (e?.code === 'SCHEMA_MISSING') {
          return res.status(503).json({
            error: 'schema_missing',
            hint:
              e.hint ||
              'Tablolar otomatik kurulamadı. Vercel’e SUPABASE_DB_URL veya SUPABASE_DB_PASSWORD ekleyip Redeploy edin.'
          });
        }
        throw e;
      }
    }

    if (op === 'list-synced-exams') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const result = await listSyncedEdesisExams({
        institutionId: actor?.institution_id || null,
        limit: Number(req.query?.limit || 300)
      });
      return res.status(200).json({
        ok: true,
        deployMarker: EDESIS_LOCAL_ASSIGN_MARKER,
        count: result.items.length,
        items: result.items,
        schemaMissing: result.schemaMissing,
        hint: result.schemaHint || null
      });
    }

    /** Tüm denemelerden ata — tekilleştirilmiş tam katalog, filtre + sayfalama */
    if (op === 'list-all-exams') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const qp = req.query || {};
      const result = await listAllEdesisExams({
        institutionId: actor?.institution_id || null,
        q: String(qp.q || ''),
        examType: String(qp.examType || ''),
        grade: String(qp.grade || ''),
        assigned: ['yes', 'no'].includes(String(qp.assigned)) ? String(qp.assigned) : 'all',
        dateFrom: String(qp.dateFrom || ''),
        dateTo: String(qp.dateTo || ''),
        page: Number(qp.page || 1),
        pageSize: Number(qp.pageSize || 50)
      });
      return res.status(200).json({
        ok: true,
        deployMarker: EDESIS_LOCAL_ASSIGN_MARKER,
        ...result,
        hint: result.schemaHint || null
      });
    }

    if (op === 'list-exam-assignments') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const result = await listEdesisExamAssignments({
        institutionId: actor?.institution_id || null,
        edesisExamId: req.query?.edesisExamId || req.query?.examId || req.body?.edesisExamId || '',
        limit: Number(req.query?.limit || 400)
      });
      return res.status(200).json({
        ok: true,
        count: result.items.length,
        items: result.items,
        schemaMissing: result.schemaMissing,
        hint: result.schemaHint || null
      });
    }

    if (op === 'assign-exam' && (req.method === 'POST' || req.method === 'PUT')) {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      // Koç (admin değilse): yalnız kendi öğrencilerine; sınıf ataması diğer koçların öğrencilerini de etkiler
      const coachOnlyAssign =
        (tags.includes('coach') || actor.role === 'coach') &&
        !tags.includes('admin') &&
        !actorIsSuper(actor, tags) &&
        actor.role !== 'admin';
      if (coachOnlyAssign) {
        const tType = String(body.targetType || body.target_type || '').trim();
        if (tType !== 'student') {
          return res.status(403).json({
            error: 'coach_student_only',
            hint: 'Koçlar yalnız kendi öğrencilerine tek tek atama yapabilir; sınıf ataması admin yetkisindedir.'
          });
        }
        const wanted = [...new Set((body.studentIds || body.student_ids || []).map(String))];
        const { data: own } = await supabaseAdmin
          .from('students')
          .select('id')
          .eq('coach_id', String(actor.coach_id || ''))
          .in('id', wanted.length ? wanted : ['-']);
        const ownIds = new Set((own || []).map((r) => String(r.id)));
        const foreign = wanted.filter((id) => !ownIds.has(id));
        if (!actor.coach_id || foreign.length) {
          return res.status(403).json({
            error: 'not_your_student',
            hint: 'Yalnız kendi öğrencilerinize deneme atayabilirsiniz.'
          });
        }
      }
      try {
        const result = await createEdesisExamAssignments({
          institutionId: actor?.institution_id || null,
          edesisExamId: body.edesisExamId || body.examId,
          targetType: body.targetType || body.target_type,
          classIds: body.classIds || body.class_ids || [],
          studentIds: body.studentIds || body.student_ids || [],
          assignedBy: actor?.sub || null,
          startsAt: body.startsAt || body.starts_at || null,
          endsAt: body.endsAt || body.ends_at || null,
          notes: body.notes || null
        });
        return res.status(200).json({ ok: true, deployMarker: EDESIS_LOCAL_ASSIGN_MARKER, ...result });
      } catch (e) {
        if (e?.code === 'SCHEMA_MISSING') {
          return res.status(503).json({
            error: 'schema_missing',
            hint:
              e.hint ||
              'Tablolar otomatik kurulamadı. Vercel’e SUPABASE_DB_URL veya SUPABASE_DB_PASSWORD ekleyip Redeploy edin.'
          });
        }
        // Asil Postgres hatasi gorunsun: eskiden her hata sema uyarisina donusuyordu
        return res.status(400).json({
          error: errorMessage(e),
          code: e?.code || null,
          detail: e?.details || e?.detail || null,
          dbHint: e?.hint || null
        });
      }
    }

    if (op === 'unassign-exam' && (req.method === 'POST' || req.method === 'DELETE')) {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      const assignmentId = String(body.assignmentId || body.id || req.query?.id || '').trim();
      await deleteEdesisExamAssignment(assignmentId);
      return res.status(200).json({ ok: true });
    }

    /** Atama modalı için sınıf + aktif öğrenci listesi */
    if (op === 'list-assign-targets') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const inst = actor?.institution_id || null;
      let classQ = supabaseAdmin
        .from('classes')
        .select('id, name, class_level, institution_id')
        .order('name', { ascending: true })
        .limit(300);
      if (inst && !actorIsSuper(actor, tags)) classQ = classQ.eq('institution_id', inst);
      const { data: classes, error: cErr } = await classQ;
      if (cErr) throw cErr;

      let stuQ = supabaseAdmin
        .from('students')
        .select('id, name, email, institution_id, class_level, coach_id, enrollment_status, deleted_at')
        .is('deleted_at', null)
        .order('name', { ascending: true })
        .limit(800);
      if (inst && !actorIsSuper(actor, tags)) stuQ = stuQ.eq('institution_id', inst);
      // Koç: kendi öğrencileri (coach_id seçilmeyince süzgeç herkesi eliyor ve liste boş geliyordu)
      // Admin yetkisi olan koç tüm kurumu görür (atama ucu da admine tüm öğrencileri açıyor).
      const assignCoachId = actor?.coach_id ? String(actor.coach_id).trim() : '';
      const assignCoachOnly =
        actorIsCoach(actor, tags) && !actorIsSuper(actor, tags) && !tags.includes('admin') && actor.role !== 'admin';
      if (assignCoachOnly) stuQ = stuQ.eq('coach_id', assignCoachId || '-');
      const { data: studentsRaw, error: sErr } = await stuQ;
      if (sErr) throw sErr;
      const visible = assignCoachOnly
        ? filterStudentsForActor(studentsRaw || [], actor, tags)
        : (studentsRaw || []).filter((s) => !inst || actorIsSuper(actor, tags) || !s.institution_id || s.institution_id === inst);
      const students = visible.filter(
        (s) => !s.enrollment_status || s.enrollment_status === 'confirmed' || s.enrollment_status === 'trial'
      );

      const classIds = (classes || []).map((c) => c.id);
      let memberships = [];
      if (classIds.length) {
        const { data: mem } = await supabaseAdmin
          .from('class_students')
          .select('class_id, student_id')
          .in('class_id', classIds)
          .limit(5000);
        memberships = mem || [];
      }

      return res.status(200).json({
        ok: true,
        classes: classes || [],
        students,
        memberships
      });
    }

    if (op === 'student-results') {
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });

      let edesisStudentId = String(
        req.query?.edesisStudentId || req.query?.StudentId || req.body?.edesisStudentId || ''
      ).trim();
      const platformStudentId = String(req.query?.studentId || req.body?.studentId || '').trim();
      let autoLinked = false;
      let matchMethod = null;

      if (!edesisStudentId && platformStudentId) {
        const resolved = await resolveEdesisIdForPlatformStudent(platformStudentId, actor, tags);
        edesisStudentId = resolved.edesisStudentId || '';
        autoLinked = resolved.autoLinked;
        matchMethod = resolved.matchMethod;
      }
      if (!edesisStudentId) {
        return res.status(400).json({
          error: 'edesis_student_id_missing',
          hint:
            'Edesis öğrenci ID bulunamadı — Edesis Öğrencileri sekmesinden ad eşleşmesiyle bağlayın veya Edesis ID girin'
        });
      }

      const fetchResult = await fetchEdesisStudentResults(edesisStudentId, cfg, { enrichSubjects: false });
      const students = filterStudentsForActor(await loadStudentsForMatching(), actor, tags);
      const institutionId = actor?.institution_id || null;
      let matched =
        students.find((s) => String(s.edesis_ogrenci_id || '').trim() === edesisStudentId) ||
        (platformStudentId ? students.find((s) => s.id === platformStudentId) : null);
      const platformId = platformStudentId || matched?.id || null;

      let parentPhone = matched?.parent_phone || null;
      let platformStudentName = matched?.name || null;
      if (platformId) {
        let { data: stFresh, error: stErr } = await supabaseAdmin
          .from('students')
          .select('parent_phone, name, class_level')
          .eq('id', platformId)
          .maybeSingle();
        if (stErr && String(stErr.message || '').includes('class_level')) {
          ({ data: stFresh, error: stErr } = await supabaseAdmin
            .from('students')
            .select('parent_phone, name')
            .eq('id', platformId)
            .maybeSingle());
        }
        if (stFresh) {
          parentPhone = stFresh.parent_phone || parentPhone;
          platformStudentName = stFresh.name || platformStudentName;
          if (stFresh.class_level != null) matched = { ...(matched || {}), class_level: stFresh.class_level };
        }
      }

      const mappedExams = mapHubResultExams(
        (fetchResult.rows || []).filter((row) => !(isStudent && !isStaff && edesisResultHiddenFromStudent(row))),
        platformId,
        edesisStudentId,
        institutionId || matched?.institution_id || null
      );
      // Öğrencinin kendi Edesis sonuçlarını programla süzme.
      // Atanmış çapraz program denemeleri (ör. sınıf 12/YKS iken YÖS SARMAL)
      // ingest sonrası Sonuçlarım’da kayboluyordu.
      // Yalnız geçerli sezon (2026-2027, yaz kampı dahil); ?season=all tümü
      const seasonCut = filterExamsToSeason(mappedExams, { all: wantsAllSeasons(req) });
      const exams = seasonCut.items;

      return res.status(200).json({
        ok: true,
        edesisStudentId,
        platformStudentId: platformId,
        platformStudentName: platformStudentName || null,
        parent_phone: parentPhone || null,
        parent_phone_source: 'coaching_system',
        count: exams.length,
        season: { ...seasonCut.season, hiddenCount: seasonCut.hiddenCount, all: wantsAllSeasons(req) },
        fetchMode: fetchResult.fetchMode,
        autoLinked,
        matchMethod,
        exams
      });
    }

    if (op === 'link-student' && (req.method === 'POST' || req.method === 'GET')) {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      const platformStudentId = String(
        req.query?.platformStudentId || body.platformStudentId || ''
      ).trim();
      const edesisStudentId = String(req.query?.edesisStudentId || body.edesisStudentId || '').trim();
      if (!platformStudentId || !edesisStudentId) {
        return res.status(400).json({ error: 'platformStudentId_and_edesisStudentId_required' });
      }

      await assertStudentAccess(actor, tags, platformStudentId);
      const force = /^(1|true)$/i.test(String(req.query?.force ?? body.force ?? ''));
      const other = await findOtherStudentWithEdesisId(edesisStudentId, platformStudentId);
      if (other && !force) {
        return res.status(409).json({
          error: 'edesis_id_linked_to_other_student',
          otherStudent: other,
          hint: `Bu Edesis kaydı zaten ${other.name} öğrencisine bağlı. Aynı çocuksa önce diğer kaydın bağlantısını kaldırın.`
        });
      }
      const { error: upErr } = await supabaseAdmin
        .from('students')
        .update({ edesis_ogrenci_id: edesisStudentId })
        .eq('id', platformStudentId);
      if (upErr) {
        const msg = String(upErr.message || '');
        if (msg.includes('edesis_ogrenci_id')) {
          return res.status(501).json({
            error: 'edesis_column_missing',
            hint: 'students tablosuna edesis_ogrenci_id kolonu ekleyin'
          });
        }
        throw upErr;
      }
      return res.status(200).json({ ok: true, platformStudentId, edesisStudentId });
    }

    /**
     * Tanı: bir deneme neden öğrencinin "Sınava gir" listesinde yok?
     * GET ?op=exam-visibility&examId=...&studentId=... (personel)
     */
    if (op === 'exam-visibility') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const examId = String(req.query?.examId || req.body?.examId || '').trim();
      const studentId = String(req.query?.studentId || req.body?.studentId || '').trim();
      // examId verilmezse öğrenci geneli tanı: Edesis ne döndürüyor, ne eleniyor
      if (!studentId) return res.status(400).json({ error: 'studentId_required' });

      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });

      const { data: st } = await supabaseAdmin
        .from('students')
        .select('id, name, class_level, edesis_ogrenci_id')
        .eq('id', studentId)
        .maybeSingle();
      if (!st) return res.status(404).json({ error: 'student_not_found' });
      const edesisStudentId = String(st.edesis_ogrenci_id || '').trim();
      if (!edesisStudentId) {
        return res.status(200).json({
          ok: false,
          reason: 'student_edesis_id_missing',
          hint: 'Öğrenci kartında Edesis öğrenci ID boş — Öğrenci sınav köprüsünden eşleştirin.',
          student: { id: st.id, name: st.name }
        });
      }

      const scopeForDiag = await resolveStudentEdesisScope({
        edesisStudentId,
        platformStudentId: studentId,
        studentHint: st,
        cfg
      }).catch(() => ({ programKeys: new Set(), gradeName: '', className: '', classroomId: '' }));
      const catalog = await fetchEdesisExamsCatalog(cfg).catch(() => ({ rows: [] }));
      const rows = catalog.rows || [];
      const catalogRow = examId
        ? rows.find((r) => String(pickEdesisCatalogExamId(r)) === examId) || null
        : null;
      const available = await loadAvailableEdesisExamsForStudent({
        edesisStudentId,
        platformStudentId: studentId,
        actor,
        studentHint: st,
        cfg
      }).catch((e) => ({ items: [], openOnline: [], meta: { error: errorMessage(e) } }));

      /**
       * examId yoksa: öğrencinin gördüğü liste + kataloğun son denemeleri.
       * "5-6. sınıfta deneme çıkmıyor" gibi durumlarda hangi aşamada elendiğini
       * tek bakışta gösterir (katalogda var mı, atanmış mı, filtre mi eledi).
       */
      if (!examId) {
        const visibleIds = new Set((available.items || []).map((x) => String(x.examId)));
        const recent = sortCatalogExamsByRecencyDesc(rows).slice(0, 25).map((r) => {
          const id = String(pickEdesisCatalogExamId(r) || '');
          return {
            examId: id,
            name: r.name || r.title || r.examName || null,
            examType: r.examType || null,
            examDate: r.examDate || r.date || null,
            isOnline: r.isOnline ?? null,
            visibleToStudent: visibleIds.has(id),
            gradeOk: examCompatibleWithStudentGrade(r, scopeForDiag.gradeName || ''),
            programOk: examCompatibleWithStudentProgramSoft(r, scopeForDiag.programKeys)
          };
        });
        return res.status(200).json({
          ok: true,
          mode: 'student',
          student: {
            id: st.id,
            name: st.name,
            classLevel: st.class_level,
            edesisStudentId,
            gradeName: scopeForDiag.gradeName || null,
            className: scopeForDiag.className || null,
            classroomId: scopeForDiag.classroomId || null,
            programKeys: [...(scopeForDiag.programKeys || [])]
          },
          counts: {
            catalogRows: rows.length,
            visible: (available.items || []).length,
            openOnline: (available.openOnline || []).length,
            edesisAssigned: (available.meta?.assignedExamIds || []).length
          },
          visibleExams: (available.items || []).slice(0, 15).map((x) => ({
            examId: x.examId,
            name: x.name || x.title || null,
            examDate: x.examDate || null
          })),
          recentCatalog: recent,
          meta: available.meta || null
        });
      }

      const inVisible = (available.items || []).some((x) => String(x.examId) === examId);
      const inOpenOnline = (available.openOnline || []).some((x) => String(x.examId) === examId);
      const inEdesisAssignment = (available.meta?.assignedExamIds || []).map(String).includes(examId);
      const inLocalAssignment = (available.meta?.localAssignedExamIds || []).map(String).includes(examId);
      const roster = await fetchEdesisExamRosterStudentIds(examId, cfg).catch(() => null);
      const rosterKnown = Array.isArray(roster) && roster.length > 0;
      const rosterHasStudent = rosterKnown ? examRosterIncludesStudent(roster, edesisStudentId) : null;

      let reason = 'visible';
      let hint = 'Deneme öğrencinin listesinde görünüyor.';
      if (!inVisible) {
        if (!catalogRow) {
          reason = 'not_in_catalog';
          hint = 'Deneme Edesis kataloğundan gelmiyor. Edesis’te sınav tanımlı ve yayında mı kontrol edin.';
        } else if (rosterKnown && rosterHasStudent === false) {
          reason = 'student_not_in_roster';
          hint = 'Edesis’te sınav belirli öğrencilere tanımlı ve bu öğrenci listede yok. Edesis’te öğrenciyi sınava ekleyin.';
        } else if (!inEdesisAssignment && !inLocalAssignment && !inOpenOnline) {
          reason = 'not_assigned';
          hint =
            'Sınav öğrenciye Edesis’te atanmamış ve programına uygun "kurumda açık" listesine de düşmüyor. Edesis’te atayın veya panelden "Öğrenciye ata" ile ekleyin.';
        } else {
          reason = 'filtered_out';
          hint = 'Sınav katalogda var ama sınıf/program eşleşmesi nedeniyle listelenmiyor.';
        }
      }

      return res.status(200).json({
        ok: inVisible,
        reason,
        hint,
        student: { id: st.id, name: st.name, classLevel: st.class_level, edesisStudentId },
        exam: catalogRow
          ? {
              examId,
              name: catalogRow.name || catalogRow.title || null,
              examType: catalogRow.examType || null,
              examDate: catalogRow.examDate || null,
              isOnline: catalogRow.isOnline ?? null
            }
          : { examId, found: false },
        checks: {
          inCatalog: Boolean(catalogRow),
          inStudentList: inVisible,
          inOpenOnline,
          inEdesisAssignment,
          inLocalAssignment,
          rosterKnown,
          rosterHasStudent,
          rosterSize: rosterKnown ? roster.length : 0
        },
        meta: available.meta || null
      });
    }

    if (op === 'exam-karne-pdf') {
      const examId = String(req.query?.examId || req.body?.examId || '').trim();
      const studentId = String(req.query?.studentId || req.body?.studentId || '').trim();
      const termId = req.query?.termId ?? req.body?.termId ?? null;
      if (!examId) return res.status(400).json({ error: 'examId_required' });

      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });

      let edesisStudentId = String(req.query?.edesisStudentId || req.body?.edesisStudentId || '').trim();
      if (!edesisStudentId && studentId) {
        const { data: st } = await supabaseAdmin
          .from('students')
          .select('edesis_ogrenci_id')
          .eq('id', studentId)
          .maybeSingle();
        edesisStudentId = String(st?.edesis_ogrenci_id || '').trim();
      }
      if (!edesisStudentId) {
        return res.status(400).json({
          error: 'edesis_student_id_missing',
          hint: 'Edesis öğrenci ID girin veya students.edesis_ogrenci_id doldurun'
        });
      }

      try {
        const codesRaw = req.query?.reportCodes ?? req.body?.reportCodes ?? [102];
        const reportCodes = (Array.isArray(codesRaw) ? codesRaw : String(codesRaw).split(','))
          .map((c) => Number(c))
          .filter((c) => [102, 104, 105].includes(c));
        const forceNew = String(req.query?.forceNew || req.body?.forceNew || '') === '1' || req.body?.forceNew === true;
        const report = await generateEdesisExamReport(
          {
            examId,
            termId,
            studentIds: [edesisStudentId],
            reportCodes: reportCodes.length ? reportCodes : [102],
            forceNew
          },
          cfg
        );
        if (!report.reportUrl) {
          return res.status(502).json({
            error: 'report_url_missing',
            status: report.status,
            jobId: report.jobId,
            message: report.message,
            hint: 'API key admin veya student_dashboard paketi olmalı (reports:generate). termId otomatik seçildi.'
          });
        }
        return res.status(200).json({ ok: true, ...report });
      } catch (e) {
        return res.status(502).json({
          error: 'exam_report_failed',
          message: errorMessage(e),
          hint: 'API key paketi student_dashboard, admin veya full_read olmalı (reports:generate)'
        });
      }
    }

    if (op === 'exam-hata-karnesi-pdf') {
      const examId = String(req.query?.examId || req.body?.examId || '').trim();
      const download = String(req.query?.download || req.body?.download || '') === '1';
      if (!examId) return res.status(400).json({ error: 'examId_required' });

      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });

      let edesisStudentId = String(req.query?.edesisStudentId || req.body?.edesisStudentId || '').trim();
      const studentId = String(req.query?.studentId || req.body?.studentId || '').trim();
      if (!edesisStudentId && studentId) {
        const { data: st } = await supabaseAdmin
          .from('students')
          .select('edesis_ogrenci_id')
          .eq('id', studentId)
          .maybeSingle();
        edesisStudentId = String(st?.edesis_ogrenci_id || '').trim();
      }
      if (!edesisStudentId) {
        return res.status(400).json({
          error: 'edesis_student_id_missing',
          hint: 'Edesis öğrenci ID girin veya students.edesis_ogrenci_id doldurun'
        });
      }

      try {
        const pdf = await loadEdesisHataKarnesiPdf({ examId, edesisStudentId }, cfg);
        if (download && pdf.buf && pdf.looksPdf) {
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Disposition', 'inline; filename="hata-karnesi.pdf"');
          res.setHeader('Cache-Control', 'private, max-age=120');
          return res.status(200).send(pdf.buf);
        }
        if (!pdf.ok && !pdf.reportUrl) {
          return res.status(200).json({
            ok: false,
            error: 'hata_karnesi_pdf_missing',
            message: pdf.message,
            hint: pdf.hint || 'Bu sınav için hata karnesi PDF’si Edesis’te bulunamadı'
          });
        }
        return res.status(200).json({
          ok: true,
          examId,
          edesisStudentId,
          reportUrl: pdf.reportUrl || null,
          source: pdf.source || null,
          fileName: pdf.fileName || 'hata-karnesi.pdf',
          message: pdf.message,
          hint: pdf.hint || null
        });
      } catch (e) {
        return res.status(502).json({
          error: 'hata_karnesi_pdf_failed',
          message: errorMessage(e),
          hint: 'Edesis hata karnesi (boş + yanlış sorular) — hata kitapçığı değildir'
        });
      }
    }

    // ── Hata karnesi (Edesis HataKarneleri) ────────────────────────────────
    // Öğrenci: yalnız kendi karnesi (studentId sunucuda kendi kartına sabitlenir)
    // Koç / öğretmen: yalnız kendi öğrencisi · Yönetici: tümü
    if (op === 'hata-karnesi-student') {
      const studentId = String(req.query?.studentId || req.body?.studentId || '').trim();
      let edesisStudentId = String(req.query?.edesisStudentId || req.body?.edesisStudentId || '').trim();
      let studentName = '';
      if (studentId) {
        try {
          const st = isStaff ? await assertStudentAccess(actor, tags, studentId) : studentSelf;
          if (st) {
            studentName = String(st.name || '');
            if (!edesisStudentId) edesisStudentId = String(st.edesis_ogrenci_id || '').trim();
          }
        } catch (e) {
          return res.status(403).json({ error: 'forbidden', message: errorMessage(e) });
        }
      }
      if (!edesisStudentId) {
        return res.status(200).json({
          ok: false,
          items: [],
          error: 'edesis_student_id_missing',
          hint: 'Bu öğrenci Edesis ile eşleşmemiş — Edesis sayfasından öğrenciyi eşleyin.'
        });
      }
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const donemId = String(req.query?.donemId || req.body?.donemId || '').trim() || null;
      const r = await fetchEdesisStudentReportTimeline(edesisStudentId, cfg, { donemId });
      return res.status(200).json({
        ok: !r.error,
        items: r.items,
        studentName: r.studentName || studentName,
        classroom: r.classroom || '',
        edesisStudentId,
        error: r.error || null
      });
    }

    if (op === 'hata-karnesi-list') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const donemId = String(req.query?.donemId || req.body?.donemId || '').trim() || null;
      const r = await fetchEdesisHataKarneleri(cfg, { donemId });
      return res.status(200).json({ ok: !r.error, items: r.items, error: r.error || null });
    }

    if (op === 'hata-karnesi-reports') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const hataKarnesiId = String(req.query?.hataKarnesiId || req.body?.hataKarnesiId || '').trim();
      if (!hataKarnesiId) return res.status(400).json({ error: 'hataKarnesiId_required' });
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const r = await fetchEdesisHataKarnesiReports(hataKarnesiId, cfg);
      let items = r.items;
      // Koç / öğretmen: yalnız kendi öğrencileri; koç + yönetici: kurumundaki öğrenciler
      if (actor?.coach_id && actorIsCoach(actor, tags) && !actorIsSuper(actor, tags) && !isCoachScopedActor(actor, tags)) {
        const visible = filterStudentsForActor(await loadStudentsForMatching(), actor, tags);
        const allowed = new Set(visible.map((x) => String(x.edesis_ogrenci_id || '')).filter(Boolean));
        items = items.filter((x) => allowed.has(String(x.edesisStudentId)));
      } else if (!actorIsSuper(actor, tags) && actor?.coach_id) {
        const { data: mine } = await supabaseAdmin
          .from('students')
          .select('edesis_ogrenci_id')
          .eq('coach_id', actor.coach_id)
          .not('edesis_ogrenci_id', 'is', null);
        const allowed = new Set((mine || []).map((x) => String(x.edesis_ogrenci_id)));
        items = items.filter((x) => allowed.has(String(x.edesisStudentId)));
      }
      return res.status(200).json({ ok: !r.error, items, error: r.error || null });
    }

    if (op === 'list-grades') {
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      try {
        const fetchResult = await fetchEdesisGradesList();
        return res.status(200).json({ ok: true, count: fetchResult.totalCount, items: fetchResult.rows || [] });
      } catch (e) {
        return res.status(502).json({ error: 'grades_fetch_failed', message: errorMessage(e), hint: 'Admin API paketi gerekli (GET /grades)' });
      }
    }

    if (op === 'list-departments') {
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      try {
        const fetchResult = await fetchEdesisDepartmentsList();
        return res.status(200).json({ ok: true, count: fetchResult.totalCount, items: fetchResult.rows || [] });
      } catch (e) {
        return res.status(502).json({ error: 'departments_fetch_failed', message: errorMessage(e), hint: 'Admin API paketi gerekli (GET /departments)' });
      }
    }

    if (op === 'list-classrooms') {
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      try {
        const fetchResult = await fetchEdesisClassroomsList();
        return res.status(200).json({ ok: true, count: fetchResult.totalCount, items: fetchResult.rows || [] });
      } catch (e) {
        return res.status(502).json({ error: 'classrooms_fetch_failed', message: errorMessage(e) });
      }
    }

    if (op === 'create-classroom' && (req.method === 'POST' || req.method === 'GET')) {
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      try {
        const created = await createEdesisClassroom(body, cfg);
        return res.status(200).json({ ok: true, item: created, path: V1_PATHS.classrooms });
      } catch (e) {
        return res.status(502).json({ error: 'create_classroom_failed', message: errorMessage(e), hint: 'Admin paketi + gradeId gerekli' });
      }
    }

    if (op === 'create-student' && (req.method === 'POST' || req.method === 'GET')) {
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      try {
        const created = await createEdesisStudent(body, cfg);
        return res.status(200).json({ ok: true, item: created, path: V1_PATHS.students });
      } catch (e) {
        return res.status(502).json({ error: 'create_student_failed', message: errorMessage(e), hint: 'classroomId ve bolumId (lise) gerekli' });
      }
    }

    if (op === 'create-parent' && (req.method === 'POST' || req.method === 'GET')) {
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      try {
        const created = await createEdesisParent(body, cfg);
        return res.status(200).json({ ok: true, item: created, path: V1_PATHS.parents });
      } catch (e) {
        return res.status(502).json({ error: 'create_parent_failed', message: errorMessage(e), hint: 'studentId (Edesis) gerekli' });
      }
    }

    if (op === 'exam-structure') {
      const examId = String(req.query?.examId || req.body?.examId || '').trim();
      if (!examId) return res.status(400).json({ error: 'examId_required' });
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      if (isStudent && !isStaff) {
        let edesisStudentId = String(
          req.query?.edesisStudentId || req.body?.edesisStudentId || studentSelf?.edesis_ogrenci_id || ''
        ).trim();
        const platformStudentId = String(req.query?.studentId || req.body?.studentId || studentSelf?.id || '').trim();
        if (!edesisStudentId && platformStudentId) {
          const resolved = await resolveEdesisIdForPlatformStudent(platformStudentId, actor, tags);
          edesisStudentId = resolved.edesisStudentId || '';
        }
        if (!edesisStudentId) {
          return res.status(400).json({
            error: 'edesis_student_id_missing',
            hint: 'Sınav yapısı için Edesis öğrenci eşlemesi gerekli'
          });
        }
        const loaded = await loadAvailableEdesisExamsForStudent({
          edesisStudentId,
          platformStudentId,
          actor,
          studentHint: studentSelf,
          cfg
        });
        const assignedIdSet = new Set((loaded.meta?.assignedExamIds || []).map((id) => String(id)));
        const takeableIdSet = new Set((loaded.items || []).map((ex) => String(ex.examId)));
        const openOnlineIdSet = new Set(
          (loaded.openOnline || []).map((ex) => String(ex.examId || '').trim()).filter(Boolean)
        );
        if (
          !assignedIdSet.has(examId) &&
          !takeableIdSet.has(examId) &&
          !openOnlineIdSet.has(examId)
        ) {
          return res.status(403).json({
            error: 'exam_not_assigned',
            hint: 'Bu deneme size tanımlanmamış'
          });
        }
        const sidForGate = String(platformStudentId || studentSelf?.id || '').trim();
        if (sidForGate) {
          const access = await assertStudentMayAccessEdesisExam({
            studentId: sidForGate,
            edesisExamId: examId,
            institutionId: actor?.institution_id || studentSelf?.institution_id || null
          });
          if (!access.ok) {
            return res.status(403).json({
              error: 'exam_not_locally_assigned',
              reason: access.reason,
              hint: 'Bu deneme size (veya sınıfınıza) platformda atanmamış.'
            });
          }
        }
      }
      const structure = await fetchEdesisExamStructure(examId, cfg);
      if (structure.error && !structure.rows?.length) {
        return res.status(structure.httpStatus && structure.httpStatus >= 400 ? structure.httpStatus : 502).json({
          error: 'exam_structure_failed',
          message: structure.error,
          hint: 'GET /exams/{id}/structure — exams:read gerekli'
        });
      }
      return res.status(200).json({
        ok: true,
        examId,
        count: structure.rows.length,
        items: structure.rows,
        booklets: structure.booklets,
        availableBookletCodes: structure.availableBookletCodes || listEdesisBookletCodes(structure),
        answerKeyBookletCodes: structure.answerKeyBookletCodes || [],
        answerKeyDetail: structure.answerKeyDetail || [],
        denemeOnlyBookletCodes: structure.denemeOnlyBookletCodes || denemeOnlyBookletCodes(structure),
        denemeId: structure.denemeId || null,
        bookletPdfs: rewriteBookletFilesForBrowser(structure.bookletPdfs || []),
        examFamily: structure.examFamily || 'generic',
        bookletMode: structure.bookletMode || 'single',
        choiceCount: structure.choiceCount || 4,
        remainingSeconds: structure.remainingSeconds || 0,
        examTitle: structure.examTitle || '',
        examType: structure.examType || '',
        /**
         * Tanı: gönderim sırasında her kitapçık için beklenen ders düzeni.
         * Optikteki düzenle karşılaştırılır; uyuşmazlık "answer_length_mismatch" üretir.
         */
        bookletLessonLayouts: [
          ...new Set([
            ...(structure.availableBookletCodes || listEdesisBookletCodes(structure)),
            ...denemeOnlyBookletCodes(structure)
          ])
        ].reduce(
          (acc, code) => {
            try {
              acc[code] = pickEdesisBookletLessons(structure, code).map((l) => ({
                lessonName: l.lessonName || null,
                lessonId: l.lessonId,
                dersGrupId: l.dersGrupId,
                questionCount: l.questionCount
              }));
            } catch {
              acc[code] = [];
            }
            return acc;
          },
          {}
        ),
        deployMarker: EDESIS_PDF_DURATION_MARKER
      });
    }

    if (op === 'exam-booklet-pdf') {
      const examId = String(req.query?.examId || req.body?.examId || '').trim();
      const kitapcikTuru = String(req.query?.kitapcikTuru || req.body?.kitapcikTuru || '').trim();
      const preferredFileUrl = String(req.query?.fileUrl || req.body?.fileUrl || '').trim();
      const download = String(req.query?.download || req.body?.download || '') === '1';
      if (!examId) return res.status(400).json({ error: 'examId_required' });
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });

      if (isStudent && !isStaff) {
        const edesisStudentId = String(
          req.query?.edesisStudentId || req.body?.edesisStudentId || studentSelf?.edesis_ogrenci_id || ''
        ).trim();
        if (!edesisStudentId) {
          return res.status(400).json({
            error: 'edesis_student_id_missing',
            hint: 'Kitapçık PDF için Edesis öğrenci eşlemesi gerekli'
          });
        }
        // Kitapçık kurum paylaşımıdır; atama listesi gecikince 403 boş PDF üretmesin.
        // Öğrenci kimliği + sınav UUID yeter (structure zaten aynı id ile açılır).
      }

      const pdf = await loadEdesisExamBookletPdf(examId, kitapcikTuru, cfg, {
        preferredFileUrl: preferredFileUrl || undefined
      });
      const files = rewriteBookletFilesForBrowser(
        (pdf.files || []).map((f) => ({
          url: f.url,
          kitapcikTuru: f.kitapcikTuru || '',
          name: f.name || 'Kitapçık PDF'
        }))
      );
      if (download) {
        res.setHeader('Cache-Control', 'private, no-store');
        const driveUrl = pickGoogleDriveFetchUrl([pdf.url, ...(pdf.files || []).map((f) => f.url)]);
        if (pdf.ok && pdf.buf && pdf.looksPdf && pdf.buf.length <= 4_000_000) {
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader(
            'Content-Disposition',
            `inline; filename="kitapcik-${(kitapcikTuru || 'A').replace(/[^A-Za-z0-9]/g, '')}.pdf"`
          );
          return res.status(200).send(pdf.buf);
        }
        // Drive 7MB: Vercel gövde limiti + tarayıcı CORS/CORP. 302 Chrome’da Failed to fetch.
        // 200 JSON + /preview iframe — konsolda 404 yok, PDF görünür.
        const preview =
          pdf.previewUrl ||
          googleDrivePreviewUrl(driveUrl || pdf.url || preferredFileUrl);
        if (preview) {
          return res.status(200).json({
            ok: true,
            publicFetch: true,
            viewer: 'google-drive-preview',
            url: preview,
            downloadUrl: driveUrl || pdf.downloadUrl || pdf.url || null,
            files,
            denemeId: pdf.denemeId || null
          });
        }
        return res.status(200).json({
          ok: false,
          error: 'booklet_pdf_missing',
          hint: kitapcikTuru
            ? `Bu denemenin soruları ekranda açılmıyor, basılı kitapçığınızdan çözebilirsiniz. ${String(kitapcikTuru).toUpperCase()} kitapçığı seçili: cevaplarınızı optik forma işaretleyip “Bitir” ile gönderin.`
            : 'Bu denemenin soruları ekranda açılmıyor, basılı kitapçığınızdan çözebilirsiniz. Cevaplarınızı optik forma işaretleyip “Bitir” ile gönderin.',
          files,
          denemeId: pdf.denemeId || null,
          attempts: Array.isArray(pdf.attempts) ? pdf.attempts.slice(0, 25) : []
        });
      }
      if (!pdf.ok && !files.length) {
        return res.status(404).json({
          ok: false,
          error: 'booklet_pdf_missing',
          hint: kitapcikTuru
            ? `Bu denemenin soruları ekranda açılmıyor, basılı kitapçığınızdan çözebilirsiniz. ${String(kitapcikTuru).toUpperCase()} kitapçığı seçili: cevaplarınızı optik forma işaretleyip “Bitir” ile gönderin.`
            : 'Bu denemenin soruları ekranda açılmıyor, basılı kitapçığınızdan çözebilirsiniz. Cevaplarınızı optik forma işaretleyip “Bitir” ile gönderin.',
          files,
          denemeId: pdf.denemeId || null,
          attempts: Array.isArray(pdf.attempts) ? pdf.attempts.slice(0, 25) : []
        });
      }
      return res.status(200).json({
        ok: true,
        examId,
        kitapcikTuru: kitapcikTuru || null,
        url: pdf.url || files[0]?.url || null,
        files,
        denemeId: pdf.denemeId || null
      });
    }

    if (op === 'exam-subjects') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const examId = String(req.query?.examId || req.body?.examId || '').trim();
      if (!examId) return res.status(400).json({ error: 'examId_required' });
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const subjects = await fetchEdesisExamSubjects(examId, cfg);
      return res.status(200).json({ ok: true, examId, count: subjects.rows.length, items: subjects.rows });
    }

    if (op === 'exam-results-lessons' || op === 'exam-results-subjects') {
      const examId = String(req.query?.examId || req.body?.examId || '').trim();
      if (!examId) return res.status(400).json({ error: 'examId_required' });
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      let edesisStudentId = String(
        req.query?.edesisStudentId || req.body?.edesisStudentId || ''
      ).trim();
      const platformStudentId = String(req.query?.studentId || req.body?.studentId || '').trim();
      if (!edesisStudentId && platformStudentId) {
        const resolved = await resolveEdesisIdForPlatformStudent(platformStudentId, actor, tags);
        edesisStudentId = resolved.edesisStudentId || '';
      }
      if (isStudent && !isStaff) {
        if (!edesisStudentId) {
          return res.status(400).json({
            error: 'edesis_student_id_missing',
            hint: 'Kırılım için Edesis öğrenci eşlemesi gerekli'
          });
        }
      }
      const fetchFn = op === 'exam-results-lessons' ? fetchEdesisExamResultsLessons : fetchEdesisExamResultsSubjects;
      const result = await fetchFn(
        examId,
        { studentId: edesisStudentId || undefined },
        cfg
      );
      const rows = (result.rows || []).filter((row) =>
        !edesisStudentId || resultRowBelongsToStudent(row, edesisStudentId)
      );
      return res.status(200).json({
        ok: true,
        examId,
        edesisStudentId: edesisStudentId || null,
        count: rows.length,
        items: rows
      });
    }

    if (op === 'available-exams') {
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });

      let edesisStudentId = String(
        req.query?.edesisStudentId || req.body?.edesisStudentId || ''
      ).trim();
      const platformStudentId = String(req.query?.studentId || req.body?.studentId || '').trim();
      let studentHint = studentSelf || null;
      if (!edesisStudentId && platformStudentId) {
        const resolved = await resolveEdesisIdForPlatformStudent(platformStudentId, actor, tags);
        edesisStudentId = resolved.edesisStudentId || '';
        studentHint = resolved.student || studentHint;
      }
      if (!edesisStudentId) {
        return res.status(400).json({
          error: 'edesis_student_id_missing',
          hint: 'Sınava girmek için Edesis öğrenci eşlemesi gerekli — koçunuzdan Edesis ID bağlatın'
        });
      }

      const loaded = await loadAvailableEdesisExamsForStudent({
        edesisStudentId,
        platformStudentId,
        actor,
        studentHint,
        cfg
      });
      const items = loaded.items || [];
      const expired = loaded.expired || [];
      const meta = loaded.meta || {};
      const taken = mapHubResultExams(
        (loaded.resultRows || []).filter(
          (row) => resultRowBelongsToStudent(row, edesisStudentId)
        ),
        platformStudentId || null,
        edesisStudentId,
        actor?.institution_id || null
      );

      // Yerel atama kapısı: yalnızca kurumda platform ataması varken filtreler.
      // Storage/SQL boş bootstrap kapıyı AÇMAZ → Edesis atamaları görünür kalır.
      let localGate = {
        schemaMissing: true,
        gateActive: false,
        examIds: new Set(),
        assignmentCount: 0,
        institutionAssignmentCount: 0
      };
      const platformSid = String(platformStudentId || studentSelf?.id || '').trim();
      if (platformSid) {
        localGate = await resolveLocallyAssignedEdesisExamIdsForStudent({
          studentId: platformSid,
          institutionId: actor?.institution_id || studentSelf?.institution_id || null
        });
      }
      const gateActive = localGate.gateActive === true;
      let gatedItems = items;
      let gatedExpired = expired;
      const openOnline = Array.isArray(loaded.openOnline) ? loaded.openOnline : [];
      // Edesis atama listesi boşsa ve kapı pasifse, açık online denemelere düş
      if (!gatedItems.length && !gateActive && openOnline.length) {
        gatedItems = openOnline;
      }
      let localAssignmentMeta = {
        deployMarker: EDESIS_LOCAL_ASSIGN_MARKER,
        schemaMissing: Boolean(localGate.schemaMissing),
        gateActive,
        assignmentCount: localGate.assignmentCount || 0,
        institutionAssignmentCount: localGate.institutionAssignmentCount || 0,
        backend: localGate.backend || null,
        allowedExamIds: [...(localGate.examIds || [])].slice(0, 80),
        openOnlineFallback: Boolean(!items.length && !gateActive && openOnline.length)
      };
      // Yerel Deneme Atama kapısı Edesis tanımlı listeyi GİZLEMEZ.
      // Kapı yalnızca meta/telemetri; öğrenci Edesis’te kendisine tanımlı tüm açık denemeleri görür.
      // (Önceki subtractive filtre Safiye’de 1 denemeye düşürüyordu.)
      if (gateActive && localGate.examIds instanceof Set && localGate.examIds.size) {
        localAssignmentMeta.localAssignedExamIds = [...localGate.examIds].slice(0, 80);
        localAssignmentMeta.gateFiltersList = false;
      }

      return res.status(200).json({
        ok: true,
        deployMarker: EDESIS_ASSIGNED_ONLY_MARKER,
        edesisStudentId,
        count: gatedItems.length,
        items: gatedItems,
        expired: gatedExpired,
        expiredCount: gatedExpired.length,
        taken,
        takenCount: taken.length,
        scope: meta.assignmentMode || 'assigned',
        // Öğrenci panelindeki "Sınıfıma uygun" filtresi için sınıf/program bilgisi
        studentScope: {
          classLevel: loaded.scope?.classLevel ?? null,
          gradeName: loaded.scope?.gradeName || null,
          className: loaded.scope?.className || null,
          programKeys: [...(loaded.scope?.programKeys || [])]
        },
        assignmentMeta: { ...meta, localAssignment: localAssignmentMeta },
        takeableCount: gatedItems.filter((x) => x.canTake && !x.hasStudentResult).length,
        hint: (() => {
          const takeable = gatedItems.filter((x) => x.canTake && !x.hasStudentResult).length;
          if (takeable > 0) return null;
          const attempts = meta.adminAssignmentAttempts || [];
          const getIds401 = attempts.some(
            (a) => a?.label === 'GetOgrenciSinavIds' && (a.status === 401 || a.status === 403)
          );
          const analysisN = Number(meta.analysisIdCount || 0);
          if (getIds401 && analysisN > 0) {
            return 'Edesis online atama listesi (GetOgrenciSinavIds) şu an API key ile açılamıyor. Analiz geçmişi Sınava gir’e dökülmez; ABP oturumu (configure-edesis / EDESIS_ABP_USER) gerekir. Girilmiş denemeler Sonuçlarım’da.';
          }
          const getIdsEmpty = attempts.some(
            (a) => a?.label === 'GetOgrenciSinavIds' && a.status === 200 && Number(a.count || 0) === 0
          );
          if (getIdsEmpty && !meta?.abpAuth?.configured) {
            return 'GetOgrenciSinavIds boş/401 — ABP panel kullanıcısı + tenantId (3226) gerekli. op=configure-edesis ile kaydedin.';
          }
          if (items.length || openOnline.length) {
            return 'Girilmiş sonuçlarınız var; henüz girilmemiş açık deneme bulunamadı.';
          }
          return 'Size tanımlı açık Edesis denemesi yok. Edesis’te öğrenciye online deneme tanımlayıp Yenile’ye basın.';
        })()
      });
    }

    if (op === 'student-dossier') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      let edesisStudentId = String(
        req.query?.edesisStudentId || req.body?.edesisStudentId || ''
      ).trim();
      const platformStudentId = String(req.query?.studentId || req.body?.studentId || '').trim();
      let studentHint = null;
      let autoLinked = false;
      let matchMethod = null;
      if (!edesisStudentId && platformStudentId) {
        const resolved = await resolveEdesisIdForPlatformStudent(platformStudentId, actor, tags);
        edesisStudentId = resolved.edesisStudentId || '';
        studentHint = resolved.student || null;
        autoLinked = Boolean(resolved.autoLinked);
        matchMethod = resolved.matchMethod || null;
      }
      if (!edesisStudentId) {
        return res.status(400).json({
          error: 'edesis_student_id_missing',
          hint: 'Öğrenciyi Edesis ID ile bağlayın — listeden seçip kaydedin'
        });
      }
      const students = filterStudentsForActor(await loadStudentsForMatching(), actor, tags);
      const matched =
        students.find((s) => String(s.edesis_ogrenci_id || '').trim() === edesisStudentId) ||
        (platformStudentId ? students.find((s) => s.id === platformStudentId) : null) ||
        studentHint;
      const platformId = platformStudentId || matched?.id || null;
      const loaded = await loadAvailableEdesisExamsForStudent({
        edesisStudentId,
        platformStudentId: platformId,
        actor,
        studentHint: matched || studentHint,
        cfg
      });
      const takenSeason = filterExamsToSeason(
        mapHubResultExams(
          loaded.resultRows || [],
          platformId,
          edesisStudentId,
          actor?.institution_id || matched?.institution_id || null
        ),
        { all: wantsAllSeasons(req) }
      );
      const taken = takenSeason.items;
      const takeable = (loaded.items || []).filter((x) => x.canTake && !x.hasStudentResult);
      return res.status(200).json({
        ok: true,
        deployMarker: EDESIS_ASSIGNED_ONLY_MARKER,
        edesisStudentId,
        platformStudentId: platformId,
        autoLinked,
        matchMethod,
        profile: {
          name: matched?.name || null,
          email: matched?.email || null,
          classLevel: matched?.class_level || loaded.scope?.classLevel || null,
          gradeName: loaded.scope?.gradeName || null,
          className: loaded.scope?.className || null,
          classroomId: loaded.scope?.classroomId || null,
          parentPhone: matched?.parent_phone || null,
          programKeys: [...(loaded.scope?.programKeys || [])],
          edesis: { id: edesisStudentId }
        },
        takeable,
        taken,
        season: { ...takenSeason.season, hiddenCount: takenSeason.hiddenCount },
        openOnline: loaded.openOnline || [],
        counts: {
          takeable: takeable.length,
          taken: taken.length,
          openOnline: (loaded.openOnline || []).length
        },
        assignmentMeta: loaded.meta || {}
      });
    }

    if (op === 'debug-assignment') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      let edesisStudentId = String(
        req.query?.edesisStudentId || req.body?.edesisStudentId || ''
      ).trim();
      const platformStudentId = String(req.query?.studentId || req.body?.studentId || '').trim();
      if (!edesisStudentId && platformStudentId) {
        const resolved = await resolveEdesisIdForPlatformStudent(platformStudentId, actor, tags);
        edesisStudentId = resolved.edesisStudentId || '';
      }
      if (!edesisStudentId) {
        return res.status(400).json({ error: 'edesis_student_id_missing' });
      }
      const adminAssignment = await fetchEdesisOgrenciAssignedSinavIdsDetailed(edesisStudentId, cfg);
      const loaded = await loadAvailableEdesisExamsForStudent({
        edesisStudentId,
        platformStudentId,
        actor,
        studentHint: null,
        cfg
      });
      return res.status(200).json({
        ok: true,
        deployMarker: EDESIS_ASSIGNED_ONLY_MARKER,
        edesisStudentId,
        adminAssignment,
        assignmentMeta: loaded.meta,
        takeableCount: (loaded.items || []).filter((x) => x.canTake && !x.hasStudentResult).length,
        takeableSample: (loaded.items || [])
          .filter((x) => x.canTake && !x.hasStudentResult)
          .slice(0, 20)
          .map((x) => ({ examId: x.examId, examTitle: x.examTitle || x.name, examType: x.examType })),
        resultCount: (loaded.items || []).filter((x) => x.hasStudentResult).length
      });
    }

    if (op === 'debug-exam-assign') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const examId = String(req.query?.examId || req.body?.examId || '').trim();
      let edesisStudentId = String(
        req.query?.edesisStudentId || req.body?.edesisStudentId || ''
      ).trim();
      const platformStudentId = String(req.query?.studentId || req.body?.studentId || '').trim();
      if (!examId) return res.status(400).json({ error: 'examId_required' });
      if (!edesisStudentId && platformStudentId) {
        const resolved = await resolveEdesisIdForPlatformStudent(platformStudentId, actor, tags);
        edesisStudentId = resolved.edesisStudentId || '';
      }
      if (!edesisStudentId) return res.status(400).json({ error: 'edesis_student_id_missing' });
      const detail = await fetchEdesisExamCatalogRowDetail(examId, cfg);
      const roster = await fetchEdesisExamRosterStudentIds(examId, cfg);
      const classroomId = String(req.query?.classroomId || '294965');
      const assign = catalogExamAssignedToStudent(detail || {}, {
        edesisStudentId,
        classroomId,
        allowClassroomOnly: true,
        requireStudentIdMatch: true
      });
      return res.status(200).json({
        ok: true,
        examId,
        edesisStudentId,
        classroomId,
        assign,
        detailKeys: detail ? Object.keys(detail).slice(0, 40) : [],
        ogrenciIds: detail?.ogrenciIds || detail?.studentIds || null,
        classRoomIds: detail?.classRoomIds || detail?.classroomIds || null,
        isAllClasses: detail?.isAllClasses ?? null,
        isOnlineSinavForStudent: detail?.isOnlineSinavForStudent ?? null,
        rosterCount: Array.isArray(roster) ? roster.length : null,
        rosterHasStudent: Array.isArray(roster)
          ? roster.some((id) => String(id) === String(edesisStudentId))
          : null,
        detailSample: detail
          ? {
              id: detail.id,
              sinavAdi: detail.sinavAdi || detail.name,
              gradeId: detail.gradeId ?? detail.sinav?.gradeId ?? null,
              isAllClasses: detail.isAllClasses,
              ogrenciIds: detail.ogrenciIds,
              classRoomIds: detail.classRoomIds,
              startDate: detail.startDate || detail.sinav?.startDate || null,
              endDate: detail.endDate || detail.sinav?.endDate || null,
              sinavTarihi: detail.sinavTarihi || detail.examDate || null,
              toplamOgrenci: detail.toplamOgrenci ?? null,
              sinavKatilanOgrenci: detail.sinavKatilanOgrenci ?? null
            }
          : null
      });
    }

    if (op === 'submit-exam' && req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      const examId = String(body.examId || req.query?.examId || '').trim();
      const kitapcikTuru = String(body.kitapcikTuru || '').trim();
      const kitapcikTuruSay = String(body.kitapcikTuruSay || '').trim();
      const replace = Boolean(body.replace);
      if (!examId) return res.status(400).json({ error: 'examId_required' });
      if (!kitapcikTuru) return res.status(400).json({ error: 'kitapcikTuru_required' });

      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });

      let edesisStudentId = String(body.edesisStudentId || req.query?.edesisStudentId || '').trim();
      const platformStudentId = String(body.studentId || req.query?.studentId || '').trim();
      if (!edesisStudentId && platformStudentId) {
        const resolved = await resolveEdesisIdForPlatformStudent(platformStudentId, actor, tags);
        edesisStudentId = resolved.edesisStudentId || '';
      }
      if (!edesisStudentId) {
        return res.status(400).json({
          error: 'edesis_student_id_missing',
          hint: 'Sınava girmek için Edesis öğrenci eşlemesi gerekli'
        });
      }

      const loaded = await loadAvailableEdesisExamsForStudent({
        edesisStudentId,
        platformStudentId,
        actor,
        studentHint: studentSelf,
        cfg
      });
      const assigned = loaded.items || [];
      const assignedExam = assigned.find((ex) => String(ex.examId) === examId);
      const assignedIdSet = new Set((loaded.meta?.assignedExamIds || []).map((id) => String(id)));
      const openOnlineExam = (loaded.openOnline || []).find((ex) => String(ex.examId) === examId);
      const inAssigned =
        assignedIdSet.has(examId) || Boolean(assignedExam) || Boolean(openOnlineExam);
      if (!inAssigned) {
        return res.status(403).json({
          error: 'exam_not_assigned',
          hint: 'Bu deneme size tanımlanmamış'
        });
      }

      // Yerel sınıf/öğrenci atama kapısı — gateActive değilse Edesis/openOnline yeter
      const sidForGate = String(platformStudentId || studentSelf?.id || '').trim();
      if (sidForGate) {
        const access = await assertStudentMayAccessEdesisExam({
          studentId: sidForGate,
          edesisExamId: examId,
          institutionId: actor?.institution_id || studentSelf?.institution_id || null
        });
        if (!access.ok) {
          return res.status(403).json({
            error: 'exam_not_locally_assigned',
            reason: access.reason,
            hint: 'Bu deneme size (veya sınıfınıza) platformda atanmamış. Koçunuz Akademik Takip → Edesis → Atama Yap ile tanımlamalı.'
          });
        }
      }

      const submittedFromResults = (loaded.resultRows || []).some((row) => {
        if (String(pickEdesisResultExamId(row) || '') !== examId) return false;
        if (edesisStudentId && !resultRowBelongsToStudent(row, edesisStudentId)) return false;
        return edesisResultLooksSubmitted(row);
      });
      if (isStudent && !isStaff && (assignedExam?.hasStudentResult || submittedFromResults)) {
        return res.status(409).json({
          ok: false,
          conflict: true,
          error: 'already_submitted',
          message: 'Bu sınava daha önce girdiniz',
          hint: 'Girilmiş denemeye tekrar girilemez. Sonuçlarım ve Analizlerim sekmelerine bakın.'
        });
      }
      const replaceForIngest = isStudent && !isStaff ? false : replace;

      const structure = await fetchEdesisExamStructure(examId, cfg);
      const kitapcikNorm = normalizeKitapcikCode(kitapcikTuru) || kitapcikTuru;
      const allowed = kitapcikAllowedForExam(structure, kitapcikNorm);
      if (!allowed.ok) {
        return res.status(400).json({
          error: 'invalid_kitapcik',
          message: `${kitapcikNorm} kitapçığı bu denemede tanımlı değil.`,
          hint: allowed.available.length
            ? `Bu denemede yalnız ${allowed.available.join(', ')} kitapçığı var. Elinizdeki kitapçığı kontrol edip yeniden seçin.`
            : 'Edesis’te bu deneme için cevap anahtarı yok — koçunuza bildirin.',
          availableBookletCodes: allowed.available,
          answerKeyBookletCodes: structure.answerKeyBookletCodes || []
        });
      }
      if (kitapcikTuruSay) {
        const allowedSay = kitapcikAllowedForExam(structure, kitapcikTuruSay);
        if (!allowedSay.ok) {
          return res.status(400).json({
            error: 'invalid_kitapcik',
            message: `Kitapçık türü için cevap anahtarı bulunamadı. KitapcikTuruSay=${normalizeKitapcikCode(kitapcikTuruSay)}`,
            hint: allowedSay.available.length
              ? `Bu sınavda kayıtlı kitapçıklar: ${allowedSay.available.join(', ')}`
              : 'Edesis’te bu deneme için sayısal kitapçık cevap anahtarı yok',
            availableBookletCodes: allowedSay.available,
            answerKeyBookletCodes: structure.answerKeyBookletCodes || []
          });
        }
      }
      const bookletLessons = pickEdesisBookletLessons(structure, kitapcikTuru);
      if (!bookletLessons.length) {
        return res.status(400).json({
          error: 'exam_structure_empty',
          message: 'Sınav ders yapısı alınamadı',
          hint: 'Edesis structure endpoint boş döndü',
          booklets: structure.booklets
        });
      }

      const incoming = Array.isArray(body.dersCevaplari) ? body.dersCevaplari : [];
      // B/C/D kitapçığının ders / grup kimlikleri A'dan farklı olabilir; optik A düzeniyle gelir -> eşle
      const matchedLessons = matchIncomingToBookletLessons(bookletLessons, incoming);
      const dersCevaplari = [];
      for (const { lesson, hit } of matchedLessons) {
        const cevaplar = String(hit?.cevaplar ?? '');
        if (cevaplar.length !== lesson.questionCount) {
          // Tanı: kitapçığın beklediği ders düzeni ile optikten gelen düzen
          const expectedLayout = bookletLessons.map((l) => ({
            lessonName: l.lessonName || null,
            lessonId: l.lessonId,
            dersGrupId: l.dersGrupId,
            questionCount: l.questionCount
          }));
          const incomingLayout = incoming.map((d) => ({
            lessonName: d?.lessonName || null,
            lessonId: d?.lessonId ?? null,
            dersGrupId: d?.dersGrupId ?? null,
            length: String(d?.cevaplar ?? '').length
          }));
          return res.status(400).json({
            error: 'answer_length_mismatch',
            message: hit
              ? `${lesson.lessonName || 'Ders'}: ${lesson.questionCount} cevap bekleniyor, ${cevaplar.length} geldi.`
              : `${lesson.lessonName || 'Ders'} dersi ${kitapcikNorm} kitapçığında eşleşmedi.`,
            hint: hit
              ? `${lesson.lessonName || 'Ders'} için ${lesson.questionCount} cevap bekleniyor, ${cevaplar.length} geldi. Optik formu kapatıp yeniden açın; sorun sürerse bu denemenin ${kitapcikNorm} kitapçığı Edesis'te A'dan farklı tanımlanmış demektir.`
              : `${kitapcikNorm} kitapçığında "${lesson.lessonName || 'ders'}" için optikten cevap gelmedi. Bu denemede ${kitapcikNorm} kitapçığının ders düzeni A'dan farklı.`,
            kitapcikTuru: kitapcikNorm,
            lessonId: lesson.lessonId,
            dersGrupId: lesson.dersGrupId,
            expected: lesson.questionCount,
            actual: cevaplar.length,
            matched: Boolean(hit),
            expectedLayout,
            incomingLayout
          });
        }
        dersCevaplari.push({
          lessonId: lesson.lessonId,
          dersGrupId: lesson.dersGrupId,
          cevaplar,
          lessonName: lesson.lessonName || hit?.lessonName || ''
        });
      }

      /**
       * LGS sözel ≠ sayısal kitapçık: Edesis ingest satır başına tek kitapçık türüyle puanlıyor,
       * kitapcikTuruSay'ı dikkate almayabiliyor. Sayısal cevaplar sözel kitapçığın soru sırasına
       * çevrilir ve tek kitapçık türüyle gönderilir. Çeviri yapılamazsa eski davranış sürer.
       */
      const kitapcikSayNorm = kitapcikTuruSay ? normalizeKitapcikCode(kitapcikTuruSay) || kitapcikTuruSay : '';
      let sendKitapcikTuruSay = kitapcikSayNorm;
      let dualRemapNote = null;
      if (kitapcikSayNorm && kitapcikSayNorm !== kitapcikNorm) {
        const remap = remapSayisalAnswersToSozelBooklet({
          answerKeyQuestions: structure.answerKeyQuestions || [],
          sozelBooklet: kitapcikNorm,
          sayisalBooklet: kitapcikSayNorm,
          dersCevaplari
        });
        if (remap.ok && remap.changed) {
          dersCevaplari.splice(0, dersCevaplari.length, ...remap.dersCevaplari);
          sendKitapcikTuruSay = '';
          dualRemapNote = `Sayısal ${kitapcikSayNorm} cevapları ${kitapcikNorm} sırasına çevrildi (${remap.remappedLessons.join(', ')})`;
        } else if (!remap.ok) {
          dualRemapNote = `Sayısal kitapçık çevrilemedi: ${remap.reason}`;
          console.warn('[edesis submit-exam] dual booklet remap skipped', { examId, kitapcikNorm, kitapcikSayNorm, reason: remap.reason });
        }
      }
      for (const d of dersCevaplari) delete d.lessonName;

      const submissionLogId = await recordSubmissionStart({
        institutionId: actor?.institution_id || studentSelf?.institution_id || null,
        studentId: platformStudentId || studentSelf?.id || null,
        edesisStudentId,
        examId,
        kitapcikTuru: kitapcikNorm,
        kitapcikTuruSay: kitapcikTuruSay ? normalizeKitapcikCode(kitapcikTuruSay) || kitapcikTuruSay : null,
        dersCevaplari,
        submittedBy: actor?.id || actor?.user_id || null
      });

      let ingest;
      try {
        ingest = await submitEdesisExamResults(
        examId,
        {
          replace: replaceForIngest,
          results: [
            {
              ogrenciId: Number(edesisStudentId),
              kitapcikTuru: kitapcikNorm,
              ...(sendKitapcikTuruSay ? { kitapcikTuruSay: sendKitapcikTuruSay } : {}),
              dersCevaplari
            }
          ]
        },
        cfg
      );
      } catch (e) {
        await recordSubmissionOutcome(submissionLogId, { status: 'error', message: errorMessage(e).slice(0, 500) });
        throw e;
      }

      if (ingest.conflict || !ingest.ok) {
        await recordSubmissionOutcome(submissionLogId, outcomeFromIngest({ ingest }));
      }

      if (ingest.conflict) {
        return res.status(409).json({
          ok: false,
          conflict: true,
          error: 'existing_result',
          message: ingest.message,
          hint:
            isStudent && !isStaff
              ? 'Bu sınava daha önce girdiniz; tekrar gönderilemez'
              : 'Aynı sınava tekrar girmek için replace: true gönderin'
        });
      }
      if (!ingest.ok) {
        const status = ingest.httpStatus && ingest.httpStatus >= 400 ? ingest.httpStatus : 422;
        const reason = String(ingest.rejected?.[0]?.reason || ingest.message || '');
        return res.status(status).json({
          ok: false,
          error: 'ingest_rejected',
          message: ingest.message,
          accepted: ingest.accepted,
          rejected: ingest.rejected,
          hint:
            ingest.httpStatus === 403
              ? 'API key exam_results:write kapsamına sahip olmalı (admin veya custom paket)'
              : reason || ingest.message,
          availableBookletCodes: listEdesisBookletCodes(structure)
        });
      }

      let job = {
        jobId: ingest.jobId,
        state: ingest.jobId ? 'Pending' : null,
        message: ingest.message
      };
      if (ingest.jobId) {
        job = await pollEdesisIngestJob(examId, ingest.jobId, { maxAttempts: 10, delayMs: 4000 }, cfg);
      }

      let localImport = null;
      const jobState = String(job?.state || '');
      const shouldImportLocal =
        Boolean(platformStudentId) &&
        (!ingest.jobId || ['Completed', 'Success', 'Succeeded'].includes(jobState) || !jobState);
      if (shouldImportLocal) {
        try {
          localImport = await importEdesisExamResultToLocal({
            examId,
            edesisStudentId,
            platformStudentId,
            institutionId: actor?.institution_id || studentSelf?.institution_id || null,
            cfg
          });
          // İnvest henüz skor üretmediyse kısa retry
          if (!localImport?.imported) {
            await new Promise((r) => setTimeout(r, 2500));
            localImport = await importEdesisExamResultToLocal({
              examId,
              edesisStudentId,
              platformStudentId,
              institutionId: actor?.institution_id || studentSelf?.institution_id || null,
              cfg
            });
          }
        } catch (e) {
          localImport = { imported: 0, error: errorMessage(e) };
        }
      }

      await recordSubmissionOutcome(submissionLogId, outcomeFromIngest({ ingest, job, localImport }));

      return res.status(202).json({
        ok: true,
        submissionId: submissionLogId,
        accepted: ingest.accepted,
        rejected: ingest.rejected,
        jobId: ingest.jobId,
        statusUrl: ingest.statusUrl,
        ...(dualRemapNote ? { bookletNote: dualRemapNote } : {}),
        job,
        localImport,
        message: ingest.message
      });
    }

    if (op === 'ingest-results' && req.method === 'POST') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      const examId = String(body.examId || req.query?.examId || '').trim();
      if (!examId) return res.status(400).json({ error: 'examId_required' });
      if (!Array.isArray(body.results) || !body.results.length) {
        return res.status(400).json({ error: 'results_required', hint: 'results dizisinde en az bir öğrenci satırı olmalı' });
      }
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });

      const ingest = await submitEdesisExamResults(
        examId,
        { replace: Boolean(body.replace), results: body.results },
        cfg
      );
      if (ingest.conflict) {
        return res.status(409).json({
          ok: false,
          conflict: true,
          error: 'existing_result',
          message: ingest.message,
          hint: 'replace gövde alanıdır; ?replace=true query string yok sayılır'
        });
      }
      if (!ingest.ok) {
        const status = ingest.httpStatus && ingest.httpStatus >= 400 ? ingest.httpStatus : 422;
        return res.status(status).json({
          ok: false,
          error: 'ingest_rejected',
          message: ingest.message,
          accepted: ingest.accepted,
          rejected: ingest.rejected
        });
      }

      let job = null;
      if (ingest.jobId && body.poll !== false) {
        job = await pollEdesisIngestJob(examId, ingest.jobId, { maxAttempts: 8, delayMs: 4000 }, cfg);
      }

      return res.status(202).json({
        ok: true,
        accepted: ingest.accepted,
        rejected: ingest.rejected,
        jobId: ingest.jobId,
        statusUrl: ingest.statusUrl,
        job,
        message: ingest.message
      });
    }

    if (op === 'ingest-status') {
      const examId = String(req.query?.examId || req.body?.examId || '').trim();
      const jobId = String(req.query?.jobId || req.body?.jobId || '').trim();
      if (!examId) return res.status(400).json({ error: 'examId_required' });
      if (!jobId) return res.status(400).json({ error: 'jobId_required' });
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const job = await fetchEdesisIngestJobStatus(examId, jobId, cfg);
      return res.status(200).json({
        ok: true,
        examId,
        jobId: job.jobId,
        state: job.state,
        message: job.message
      });
    }

    if (op === 'group-class-sync') {
      if (!(actor.role === 'super_admin' || actor.role === 'admin')) {
        return res.status(403).json({ error: 'admin_required' });
      }
      const { buildGroupClassSyncPlan, applyGroupClassSyncPlan } = await import(
        '../api/_lib/edesis-group-class-sync.js'
      );
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const institutionId =
        actor.role === 'admin' && actor.institution_id
          ? String(actor.institution_id)
          : EDESIS_AUTO_ENROLL_INSTITUTION_ID;
      try {
        // GET = önizleme (hiçbir şey değişmez); POST + apply:true = uygula
        if (req.method === 'POST' && body.apply === true) {
          return res.status(200).json(await applyGroupClassSyncPlan({ institutionId, limit: body.limit }));
        }
        return res.status(200).json(await buildGroupClassSyncPlan({ institutionId }));
      } catch (e) {
        return res.status(200).json({ ok: false, error: errorMessage(e) });
      }
    }

    /**
     * Edesis ↔ sistem öğrenci senkron raporu (personel).
     * Her öğrenci: bağlı / Edesis'te silinmiş / Edesis no yok / yalnız Edesis'te / sistemde pasif.
     */
    if (op === 'student-sync-report') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(400).json({ error: 'EDESIS_API_KEY_missing' });
      const base = filterStudentsForActor(await loadStudentsForMatching(), actor, tags);
      const ids = base.map((s) => s.id);
      const extra = new Map();
      for (let i = 0; i < ids.length; i += 400) {
        const { data } = await supabaseAdmin
          .from('students')
          .select('id, deleted_at, enrollment_status')
          .in('id', ids.slice(i, i + 400));
        for (const r of data || []) extra.set(r.id, r);
      }
      const students = base.map((s) => ({ ...s, ...(extra.get(s.id) || {}) }));

      const listed = await fetchEdesisStudentsList(cfg, {});
      const rows = listed.rows || [];
      if (!rows.length) {
        return res.status(502).json({
          error: 'edesis_student_list_unavailable',
          hint: 'Edesis öğrenci listesi alınamadı; karşılaştırma yapılmadı (kimse silinmiş sayılmadı).',
          detail: listed.error || null
        });
      }
      const listedIds = new Set(
        rows.map((r) => String(studentMatchKeysFromEdesisRow(r).edesisStudentId || '').trim()).filter(Boolean)
      );
      // Listede olmayan Edesis no'larını tek tek sor: başka dönemdeyse silinmiş sayılmaz
      const missing = [
        ...new Set(
          students
            .map((s) => String(s.edesis_ogrenci_id || '').trim())
            .filter((id) => id && !listedIds.has(id))
        )
      ].slice(0, 80);
      const lookedUp = new Map();
      for (let i = 0; i < missing.length; i += 8) {
        const batch = missing.slice(i, i + 8);
        const found = await Promise.all(
          batch.map((id) => fetchEdesisStudentByOgrenciId(id, cfg).catch(() => undefined))
        );
        batch.forEach((id, j) => {
          const f = found[j];
          if (f === undefined) return; // sorgu hata verdi: karar verme
          const real = f && (f.gradeName || f.className || f.classroomId);
          lookedUp.set(id, real ? f : null);
        });
      }
      const coachScoped = Boolean(actor?.coach_id) && isCoachScopedActor(actor, tags);
      const report = buildStudentSyncReport({
        students,
        edesisRows: rows,
        keysOf: studentMatchKeysFromEdesisRow,
        suggest: findStudentMatchPreview,
        lookedUp,
        includeEdesisOnly: !coachScoped
      });
      return res.status(200).json({
        ok: true,
        generatedAt: new Date().toISOString(),
        edesisListCount: rows.length,
        platformCount: students.length,
        ...report
      });
    }

    /**
     * Senkron düzeltme (personel): add = Edesis'e ekle/bağla, unlink = Edesis bağlantısını kaldır.
     * body: { action, platformStudentId }
     */
    if (op === 'student-sync-fix' && req.method === 'POST') {
      if (!isStaff) return res.status(403).json({ error: 'forbidden' });
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
      const action = String(body.action || '').trim();
      const platformStudentId = String(body.platformStudentId || '').trim();
      if (!platformStudentId) return res.status(400).json({ error: 'platformStudentId_required' });
      let st;
      try {
        st = await assertStudentAccess(actor, tags, platformStudentId);
      } catch (e) {
        return res.status(403).json({ error: errorMessage(e) });
      }
      if (action === 'unlink') {
        const { error } = await supabaseAdmin
          .from('students')
          .update({ edesis_ogrenci_id: null })
          .eq('id', platformStudentId);
        if (error) throw error;
        return res.status(200).json({ ok: true, action, previousEdesisId: st.edesis_ogrenci_id || null });
      }
      if (action === 'add') {
        const stale = String(st.edesis_ogrenci_id || '').trim();
        if (stale && body.replaceStale) {
          // Edesis'te silinmiş kayda bağlı: bağlantıyı kaldırıp yeniden bul/oluştur
          await supabaseAdmin.from('students').update({ edesis_ogrenci_id: null }).eq('id', platformStudentId);
        }
        const result = await provisionEdesisStudent({
          platformStudentId,
          institutionId: st.institution_id || actor?.institution_id || null
        });
        if (result?.ok === false || (result?.skipped && !result?.edesisStudentId)) {
          if (stale && body.replaceStale) {
            await supabaseAdmin.from('students').update({ edesis_ogrenci_id: stale }).eq('id', platformStudentId);
          }
          return res.status(422).json({
            ok: false,
            action,
            error: result?.error || result?.reason || 'edesis_add_failed',
            result
          });
        }
        return res.status(200).json({
          ok: true,
          action,
          created: Boolean(result?.created),
          edesisStudentId: result?.edesisStudentId || null,
          matchMethod: result?.matchMethod || null,
          classroom: result?.classroom || null
        });
      }
      return res.status(400).json({ error: 'unknown_action', allowed: ['add', 'unlink'] });
    }

    if (op === 'submission-reconcile' && (req.method === 'POST' || req.method === 'GET')) {
      if (!(actor.role === 'super_admin' || actor.role === 'admin')) {
        return res.status(403).json({ error: 'admin_required' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      try {
        const r = await runSubmissionReconcile({
          budgetMs: 85_000,
          limit: Number(req.query?.limit || body.limit || 25),
          onlyId: String(req.query?.id || body.id || '').trim()
        });
        return res.status(200).json(r);
      } catch (e) {
        return res.status(200).json({ ok: false, error: errorMessage(e) });
      }
    }

    if (op === 'student-profile-repair' && (req.method === 'POST' || req.method === 'GET')) {
      if (!(actor.role === 'super_admin' || actor.role === 'admin')) {
        return res.status(403).json({ error: 'admin_required' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const pick = (k) => req.query?.[k] ?? body[k];
      const truthy = (v) => v === true || v === 1 || /^(1|true|yes)$/i.test(String(v || ''));
      try {
        const result = await runStudentProfileRepair({
          offset: Math.max(0, Number(pick('offset') || 0)),
          limit: Number(pick('limit') || 40),
          dryRun: truthy(pick('dryRun')),
          reimport: pick('reimport') == null ? true : truthy(pick('reimport')),
          studentId: String(pick('studentId') || '').trim()
        });
        return res.status(200).json(result);
      } catch (e) {
        return res.status(200).json({ ok: false, error: errorMessage(e) });
      }
    }

    if (op === 'enroll-platform-students' && (req.method === 'POST' || req.method === 'GET')) {
      if (!(actor.role === 'super_admin' || actor.role === 'admin')) {
        return res.status(403).json({ error: 'admin_required' });
      }
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const limit = Number(req.query?.limit || body.limit || 6);
      const institutionId =
        actor.role === 'admin' && actor.institution_id
          ? String(actor.institution_id)
          : EDESIS_AUTO_ENROLL_INSTITUTION_ID;
      try {
        const result = await enrollPlatformStudentsBatch({
          limit,
          institutionId
        });
        return res.status(200).json(result);
      } catch (e) {
        return res.status(200).json({
          ok: false,
          error: errorMessage(e),
          marker: EDESIS_AUTO_ENROLL_MARKER
        });
      }
    }

    return res.status(400).json({
      error: 'unknown_op',
      allowed: [
        'status',
        'probe',
        'discover',
        'match-check',
        'sync',
        'import',
        'exam-detail',
        'exam-karne-pdf',
        'exam-hata-karnesi-pdf',
        'exam-structure',
        'exam-booklet-pdf',
        'exam-booklet-debug',
        'student-sync-report',
        'student-sync-fix',
        'debug-fetch',
        'exam-subjects',
        'exam-results-lessons',
        'exam-results-subjects',
        'available-exams',
        'debug-assignment',
        'debug-exam-assign',
        'submit-exam',
        'ingest-results',
        'ingest-status',
        'list-students',
        'list-terms',
        'list-exams',
        'student-results',
        'link-student',
        'list-grades',
        'list-departments',
        'list-classrooms',
        'create-classroom',
        'create-student',
        'student-profile-repair',
        'submission-reconcile',
        'create-parent',
        'enroll-platform-students',
        'group-class-sync'
      ]
    });
  } catch (e) {
    const msg = errorMessage(e);
    if (msg === 'Missing token' || msg === 'Token expired' || msg === 'Invalid token') {
      return res.status(401).json({ error: msg });
    }
    return res.status(500).json({ ok: false, error: msg });
  }
}

export { runSync };
