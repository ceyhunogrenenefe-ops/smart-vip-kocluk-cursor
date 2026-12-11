/**
 * Veli paneli API — yalnız veli token'ı (role = 'parent').
 *
 * GET  ?op=me                         → veli + çocuklar + şifre değiştirme zorunluluğu
 * GET  ?op=overview&student_id=       → devamsızlık, denemeler, yazılılar, ders programı
 * GET  ?op=requests                   → velinin talepleri
 * POST { op:'change_password', current, next }
 * POST { op:'written_upsert', student_id, subject, semester, exam_type, score }
 * POST { op:'request_create', student_id?, category, message }
 *
 * Her işlemde öğrenci, velinin telefonuna bağlı aktif çocuklar arasında doğrulanır.
 */
import { requireParentActor } from '../api/_lib/auth.js';
import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { errorMessage } from '../api/_lib/error-msg.js';
import { attendanceStatusLabelTr } from '../api/_lib/attendance-summary.js';
import { studentHasClassSubject } from '../api/_lib/class-student-subjects.js';
import {
  parentPhoneKey,
  validateNewParentPassword,
  normalizeParentWrittenExamInput,
  PARENT_REQUEST_CATEGORIES,
  formatPhoneKeyTr
} from '../api/_lib/parent-portal-core.js';
import { getIstanbulDateString, isoWeekdayMon1Istanbul, addCalendarDaysYmd } from '../api/_lib/istanbul-time.js';
import { listGoalsForRange } from './coach-weekly-goals.js';
import { getEdesisConfig, generateEdesisExamReport, loadEdesisHataKarnesiPdf } from '../api/_lib/edesis-client.js';
import {
  loadChildrenForPhoneKey,
  loadParentAccountRow,
  loadInstitutionNames
} from '../api/_lib/parent-portal-store.js';

const DEFAULT_WRITTEN_SUBJECTS = ['Türkçe', 'Matematik', 'Fen Bilimleri', 'Sosyal Bilgiler', 'İngilizce', 'Din Kültürü'];

function trDateIso(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(d);
}

function addDaysIso(iso, days) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function loadParentContext(actor) {
  const { data: parent, error } = await supabaseAdmin
    .from('users')
    .select('id, name, phone, role, is_active, institution_id')
    .eq('id', String(actor.sub || ''))
    .maybeSingle();
  if (error) throw error;
  if (!parent || parent.role !== 'parent' || parent.is_active === false) {
    const e = new Error('parent_inactive');
    e.status = 403;
    throw e;
  }
  const { data: acc } = await supabaseAdmin
    .from('parent_accounts')
    .select('phone_key')
    .eq('user_id', parent.id)
    .maybeSingle();
  const phoneKey = acc?.phone_key || parentPhoneKey(parent.phone);
  const children = phoneKey ? await loadChildrenForPhoneKey(phoneKey) : [];
  return { parent, phoneKey, children };
}

function pickChild(ctx, studentId) {
  const sid = String(studentId || '').trim();
  const child = sid ? ctx.children.find((c) => String(c.id) === sid) : ctx.children[0];
  if (!child) {
    const e = new Error('student_forbidden');
    e.status = 403;
    throw e;
  }
  return child;
}

async function loadAttendance(studentId) {
  const { data: rows, error } = await supabaseAdmin
    .from('class_session_attendance')
    .select('session_id, status, camera_status, marked_at')
    .eq('student_id', studentId)
    .order('marked_at', { ascending: false })
    .limit(400);
  if (error) throw error;
  const list = rows || [];
  const sessionIds = [...new Set(list.map((r) => r.session_id).filter(Boolean))];
  const sessions = new Map();
  for (let i = 0; i < sessionIds.length; i += 200) {
    const { data, error: sErr } = await supabaseAdmin
      .from('class_sessions')
      .select('id, lesson_date, start_time, subject, status')
      .in('id', sessionIds.slice(i, i + 200));
    if (sErr) throw sErr;
    for (const s of data || []) sessions.set(s.id, s);
  }
  const items = list
    .map((r) => {
      const s = sessions.get(r.session_id);
      if (!s || s.status === 'cancelled') return null;
      return {
        date: s.lesson_date,
        time: String(s.start_time || '').slice(0, 5),
        subject: s.subject || '',
        status: String(r.status || '').toLowerCase(),
        status_label: attendanceStatusLabelTr(r.status),
        camera: r.camera_status || null
      };
    })
    .filter(Boolean)
    .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
  const summary = { present: 0, absent: 0, late: 0, excused: 0, total: items.length };
  for (const it of items) if (summary[it.status] !== undefined) summary[it.status] += 1;
  return { summary, items: items.slice(0, 120) };
}

async function loadExams(studentId) {
  const { data, error } = await supabaseAdmin
    .from('exam_results')
    .select('id, exam_name, date, net_score, correct, wrong, blank, total_questions, app_payload')
    .eq('student_id', studentId)
    .order('date', { ascending: false })
    .limit(60);
  if (error) throw error;
  return (data || []).map((r) => {
    const p = r.app_payload && typeof r.app_payload === 'object' ? r.app_payload : {};
    const subjects = Array.isArray(p.subjects)
      ? p.subjects
          .filter((s) => s && typeof s === 'object')
          .map((s) => ({
            name: String(s.name || ''),
            net: Number(s.net) || 0,
            correct: Number(s.correct) || 0,
            wrong: Number(s.wrong) || 0,
            blank: Number(s.blank) || 0
          }))
      : [];
    return {
      id: r.id,
      has_karne: Boolean(String(p.edesisExamId || '').trim()),
      name: r.exam_name || p.examTitle || 'Deneme',
      type: p.examType || '',
      date: r.date,
      net: r.net_score === null || r.net_score === undefined ? null : Number(r.net_score),
      correct: r.correct,
      wrong: r.wrong,
      blank: r.blank,
      total_questions: r.total_questions,
      subjects: subjects.length > 1 ? subjects : []
    };
  });
}

async function loadWritten(child) {
  const [{ data: rows, error }, { data: prefs }] = await Promise.all([
    supabaseAdmin
      .from('written_exams')
      .select('id, subject, semester, exam_type, score, date, entered_by_role, updated_at')
      .eq('student_id', child.id),
    child.institution_id
      ? supabaseAdmin
          .from('institution_written_exam_prefs')
          .select('global_subjects, per_student_subjects')
          .eq('institution_id', String(child.institution_id))
          .maybeSingle()
      : Promise.resolve({ data: null })
  ]);
  if (error) throw error;
  const per = prefs?.per_student_subjects && typeof prefs.per_student_subjects === 'object'
    ? prefs.per_student_subjects[child.id]
    : null;
  const base = Array.isArray(per) && per.length
    ? per
    : Array.isArray(prefs?.global_subjects) && prefs.global_subjects.length
      ? prefs.global_subjects
      : DEFAULT_WRITTEN_SUBJECTS;
  const subjects = [...new Set([...base, ...(rows || []).map((r) => r.subject)].map((s) => String(s || '').trim()).filter(Boolean))];
  return { subjects, scores: rows || [] };
}

async function loadSchedule(studentId) {
  const { data: links, error } = await supabaseAdmin
    .from('class_students')
    .select('class_id, subjects')
    .eq('student_id', studentId);
  if (error) throw error;
  const classIds = [...new Set((links || []).map((l) => l.class_id).filter(Boolean))];
  if (!classIds.length) return [];
  const subjByClass = new Map((links || []).map((l) => [String(l.class_id), l.subjects]));
  const today = trDateIso();
  const until = addDaysIso(today, 13);
  const [{ data: sessions, error: sErr }, { data: classes }] = await Promise.all([
    supabaseAdmin
      .from('class_sessions')
      .select('id, class_id, lesson_date, start_time, end_time, subject, teacher_id, status')
      .in('class_id', classIds)
      .gte('lesson_date', today)
      .lte('lesson_date', until)
      .neq('status', 'cancelled')
      .order('lesson_date')
      .order('start_time')
      .limit(300),
    supabaseAdmin.from('classes').select('id, name').in('id', classIds)
  ]);
  if (sErr) throw sErr;
  const classNames = new Map((classes || []).map((c) => [String(c.id), c.name || '']));
  const visible = (sessions || []).filter((s) => studentHasClassSubject(subjByClass.get(String(s.class_id)), s.subject));
  const teacherIds = [...new Set(visible.map((s) => s.teacher_id).filter(Boolean))];
  const teacherNames = new Map();
  if (teacherIds.length) {
    const { data: ts } = await supabaseAdmin.from('users').select('id, name').in('id', teacherIds);
    for (const t of ts || []) teacherNames.set(String(t.id), t.name || '');
  }
  return visible.map((s) => ({
    date: s.lesson_date,
    start: String(s.start_time || '').slice(0, 5),
    end: String(s.end_time || '').slice(0, 5),
    subject: s.subject || '',
    teacher: teacherNames.get(String(s.teacher_id)) || '',
    class_name: classNames.get(String(s.class_id)) || ''
  }));
}

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Verilen günün haftasının pazartesisi (İstanbul); geçersizse bu hafta. */
function mondayOf(ymdRaw) {
  const ymd = YMD_RE.test(String(ymdRaw || '')) ? String(ymdRaw) : getIstanbulDateString();
  const wd = isoWeekdayMon1Istanbul(ymd) || 1;
  return addCalendarDaysYmd(ymd, -(wd - 1));
}

/** Haftalık ders takvimi: iptaller dahil, geçmiş derslerde yoklama durumu. */
async function loadScheduleWeek(studentId, weekStart) {
  const from = weekStart;
  const to = addCalendarDaysYmd(weekStart, 6);
  const { data: links, error } = await supabaseAdmin
    .from('class_students')
    .select('class_id, subjects')
    .eq('student_id', studentId);
  if (error) throw error;
  const classIds = [...new Set((links || []).map((l) => l.class_id).filter(Boolean))];
  if (!classIds.length) return { week_start: from, week_end: to, lessons: [] };
  const subjByClass = new Map((links || []).map((l) => [String(l.class_id), l.subjects]));
  const [{ data: sessions, error: sErr }, { data: classes }] = await Promise.all([
    supabaseAdmin
      .from('class_sessions')
      .select('id, class_id, lesson_date, start_time, end_time, subject, teacher_id, status')
      .in('class_id', classIds)
      .gte('lesson_date', from)
      .lte('lesson_date', to)
      .order('lesson_date')
      .order('start_time')
      .limit(500),
    supabaseAdmin.from('classes').select('id, name').in('id', classIds)
  ]);
  if (sErr) throw sErr;
  const classNames = new Map((classes || []).map((c) => [String(c.id), c.name || '']));
  const visible = (sessions || []).filter((x) => studentHasClassSubject(subjByClass.get(String(x.class_id)), x.subject));
  const teacherIds = [...new Set(visible.map((x) => x.teacher_id).filter(Boolean))];
  const sessionIds = visible.map((x) => x.id);
  const [{ data: ts }, { data: att }] = await Promise.all([
    teacherIds.length ? supabaseAdmin.from('users').select('id, name').in('id', teacherIds) : Promise.resolve({ data: [] }),
    sessionIds.length
      ? supabaseAdmin
          .from('class_session_attendance')
          .select('session_id, status')
          .eq('student_id', studentId)
          .in('session_id', sessionIds)
      : Promise.resolve({ data: [] })
  ]);
  const teacherNames = new Map((ts || []).map((t) => [String(t.id), t.name || '']));
  const attBySession = new Map((att || []).map((a) => [String(a.session_id), String(a.status || '').toLowerCase()]));
  return {
    week_start: from,
    week_end: to,
    lessons: visible.map((x) => ({
      date: x.lesson_date,
      start: String(x.start_time || '').slice(0, 5),
      end: String(x.end_time || '').slice(0, 5),
      subject: x.subject || '',
      teacher: teacherNames.get(String(x.teacher_id)) || '',
      class_name: classNames.get(String(x.class_id)) || '',
      status: x.status || 'scheduled',
      attendance: attBySession.get(String(x.id)) || null
    }))
  };
}

/** Haftalık hedef / plan / günlük kayıt: öğrencinin «Analizlerim» ekranıyla aynı ham veri. */
async function loadWeeklyStudy(studentId, from, to) {
  const [goals, { data: planner, error: pErr }, { data: entries, error: eErr }] = await Promise.all([
    listGoalsForRange(studentId, from, to),
    supabaseAdmin
      .from('weekly_planner_entries')
      .select('*')
      .eq('student_id', studentId)
      .gte('planner_date', from)
      .lte('planner_date', to)
      .order('planner_date')
      .order('start_time'),
    supabaseAdmin
      .from('weekly_entries')
      .select(
        'id, student_id, date, subject, topic, target_questions, solved_questions, correct, wrong, blank, notes, reading_minutes, pages_read, screen_time_minutes, study_minutes, book_id, book_title, created_at'
      )
      .eq('student_id', studentId)
      .gte('date', from)
      .lte('date', to)
      .order('date')
  ]);
  if (pErr) throw pErr;
  if (eErr) throw eErr;
  return { from, to, goals: goals || [], planner: planner || [], entries: entries || [] };
}

function sendError(res, e) {
  const msg = errorMessage(e);
  const status =
    e?.status ||
    (/Missing token|Invalid token|Invalid signature|Token expired/i.test(msg) ? 401 : /parent_only/.test(msg) ? 403 : 500);
  return res.status(status).json({ error: msg });
}

export default async function handler(req, res) {
  let actor;
  try {
    actor = requireParentActor(req);
  } catch (e) {
    return sendError(res, e);
  }

  try {
    const ctx = await loadParentContext(actor);
    const op = String((req.method === 'GET' ? req.query?.op : req.body?.op) || '').trim();

    if (req.method === 'GET' && op === 'me') {
      const [account, instNames] = await Promise.all([
        loadParentAccountRow(ctx.parent.id),
        loadInstitutionNames(ctx.children.map((c) => c.institution_id))
      ]);
      return res.status(200).json({
        data: {
          parent: { id: ctx.parent.id, name: ctx.parent.name, phone: formatPhoneKeyTr(ctx.phoneKey) },
          must_change_password: account ? account.must_change_password !== false : true,
          children: ctx.children.map((c) => ({
            id: c.id,
            name: c.name,
            class_level: c.class_level || '',
            branch: c.branch || '',
            school: c.school || '',
            institution_name: instNames.get(String(c.institution_id)) || ''
          }))
        }
      });
    }

    if (req.method === 'GET' && op === 'overview') {
      const child = pickChild(ctx, req.query?.student_id);
      const [attendance, exams, written, schedule] = await Promise.all([
        loadAttendance(child.id),
        loadExams(child.id),
        loadWritten(child),
        loadSchedule(child.id)
      ]);
      return res.status(200).json({ data: { student_id: child.id, attendance, exams, written, schedule } });
    }

    if (req.method === 'GET' && op === 'schedule_week') {
      const child = pickChild(ctx, req.query?.student_id);
      const data = await loadScheduleWeek(child.id, mondayOf(req.query?.week_start));
      return res.status(200).json({ data: { student_id: child.id, ...data } });
    }

    if (req.method === 'GET' && op === 'weekly_study') {
      const child = pickChild(ctx, req.query?.student_id);
      const from = mondayOf(req.query?.week_start);
      const to = addCalendarDaysYmd(from, 6);
      const data = await loadWeeklyStudy(child.id, from, to);
      return res.status(200).json({ data: { student_id: child.id, ...data } });
    }

    if (req.method === 'POST' && op === 'exam_report') {
      const child = pickChild(ctx, req.body?.student_id);
      const kind = req.body?.kind === 'hata' ? 'hata' : 'karne';
      const { data: row, error: rErr } = await supabaseAdmin
        .from('exam_results')
        .select('id, student_id, app_payload')
        .eq('id', String(req.body?.exam_result_id || ''))
        .maybeSingle();
      if (rErr) throw rErr;
      if (!row || String(row.student_id) !== String(child.id)) return res.status(404).json({ error: 'Deneme bulunamadı.' });
      const p = row.app_payload && typeof row.app_payload === 'object' ? row.app_payload : {};
      const examId = String(p.edesisExamId || '').trim();
      if (!examId) return res.status(400).json({ error: 'Bu deneme Edesis üzerinden gelmediği için karnesi yok.' });
      let edesisStudentId = String(p.edesisStudentId || '').trim();
      if (!edesisStudentId) {
        const { data: st } = await supabaseAdmin.from('students').select('edesis_ogrenci_id').eq('id', child.id).maybeSingle();
        edesisStudentId = String(st?.edesis_ogrenci_id || '').trim();
      }
      if (!edesisStudentId) return res.status(400).json({ error: 'Öğrencinin Edesis eşlemesi yok; kurumla iletişime geçin.' });
      const cfg = getEdesisConfig();
      if (!cfg.apiKey) return res.status(503).json({ error: 'Karne servisi şu an kullanılamıyor.' });
      if (kind === 'karne') {
        const report = await generateEdesisExamReport(
          { examId, termId: null, studentIds: [edesisStudentId], reportCodes: [102], forceNew: false },
          cfg
        );
        if (!report?.reportUrl) {
          return res.status(502).json({ error: report?.message || 'Karne şu an hazırlanamadı, biraz sonra tekrar deneyin.' });
        }
        return res.status(200).json({ ok: true, url: report.reportUrl });
      }
      const pdf = await loadEdesisHataKarnesiPdf({ examId, edesisStudentId }, cfg);
      if (pdf?.buf && pdf.looksPdf) {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'inline; filename="hata-karnesi.pdf"');
        res.setHeader('Cache-Control', 'private, max-age=120');
        return res.status(200).send(pdf.buf);
      }
      if (pdf?.reportUrl) return res.status(200).json({ ok: true, url: pdf.reportUrl });
      return res.status(404).json({ error: pdf?.hint || pdf?.message || 'Bu deneme için hata karnesi bulunamadı.' });
    }

    if (req.method === 'GET' && op === 'requests') {
      const { data, error } = await supabaseAdmin
        .from('parent_requests')
        .select('id, student_id, category, message, status, admin_reply, replied_at, created_at')
        .eq('parent_user_id', ctx.parent.id)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return res.status(200).json({ data: data || [] });
    }

    if (req.method === 'POST' && op === 'change_password') {
      const current = String(req.body?.current ?? '');
      const next = String(req.body?.next ?? '');
      const { data: row, error } = await supabaseAdmin
        .from('users')
        .select('password_hash')
        .eq('id', ctx.parent.id)
        .maybeSingle();
      if (error) throw error;
      if (!row || row.password_hash !== current) return res.status(400).json({ error: 'Mevcut şifre hatalı.' });
      const invalid = validateNewParentPassword(next);
      if (invalid) return res.status(400).json({ error: invalid });
      if (next === current) return res.status(400).json({ error: 'Yeni şifre eskisiyle aynı olamaz.' });
      const now = new Date().toISOString();
      const { error: uErr } = await supabaseAdmin
        .from('users')
        .update({ password_hash: next, updated_at: now })
        .eq('id', ctx.parent.id);
      if (uErr) throw uErr;
      await supabaseAdmin
        .from('parent_accounts')
        .update({ must_change_password: false, updated_at: now })
        .eq('user_id', ctx.parent.id);
      return res.status(200).json({ ok: true });
    }

    if (req.method === 'POST' && op === 'written_upsert') {
      const child = pickChild(ctx, req.body?.student_id);
      const norm = normalizeParentWrittenExamInput(req.body);
      if (norm.error) return res.status(400).json({ error: norm.error });
      const v = norm.value;
      const now = new Date().toISOString();
      const { data: existing, error: exErr } = await supabaseAdmin
        .from('written_exams')
        .select('id')
        .eq('student_id', child.id)
        .eq('subject', v.subject)
        .eq('semester', v.semester)
        .eq('exam_type', v.exam_type)
        .maybeSingle();
      if (exErr) throw exErr;
      if (existing) {
        const { data, error } = await supabaseAdmin
          .from('written_exams')
          .update({ score: v.score, entered_by_role: 'parent', updated_at: now })
          .eq('id', existing.id)
          .select()
          .single();
        if (error) throw error;
        return res.status(200).json({ data });
      }
      const { data, error } = await supabaseAdmin
        .from('written_exams')
        .insert({
          id: `exam-${Date.now()}`,
          student_id: child.id,
          subject: v.subject,
          semester: v.semester,
          exam_type: v.exam_type,
          score: v.score,
          date: trDateIso(),
          notes: null,
          institution_id: child.institution_id || null,
          entered_by_role: 'parent',
          created_at: now,
          updated_at: now
        })
        .select()
        .single();
      if (error) throw error;
      return res.status(200).json({ data });
    }

    if (req.method === 'POST' && op === 'request_create') {
      const message = String(req.body?.message ?? '').trim();
      const category = String(req.body?.category ?? 'istek').trim();
      if (!message) return res.status(400).json({ error: 'Mesaj boş olamaz.' });
      if (message.length > 4000) return res.status(400).json({ error: 'Mesaj en fazla 4000 karakter olabilir.' });
      if (!PARENT_REQUEST_CATEGORIES.includes(category)) return res.status(400).json({ error: 'Geçersiz tür.' });
      const child = req.body?.student_id ? pickChild(ctx, req.body.student_id) : ctx.children[0] || null;
      const { data, error } = await supabaseAdmin
        .from('parent_requests')
        .insert({
          parent_user_id: ctx.parent.id,
          student_id: child?.id || null,
          institution_id: child?.institution_id || ctx.parent.institution_id || null,
          category,
          message
        })
        .select('id, student_id, category, message, status, admin_reply, replied_at, created_at')
        .single();
      if (error) throw error;
      return res.status(200).json({ data });
    }

    return res.status(400).json({ error: 'unknown_op' });
  } catch (e) {
    console.error('[parent-portal]', errorMessage(e));
    return sendError(res, e);
  }
}
