import { requireAuth, hasInstitutionAccess } from '../api/_lib/auth.js';
import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { checkAsCoachThenAdmin } from '../api/_lib/coach-scope.js';
import { errorMessage } from '../api/_lib/error-msg.js';
import { actorRoleSet } from '../api/_lib/actor-roles.js';

/** Supabase 1000 satır sınırını aşmak için sayfalı okuma */
async function fetchAll(build) {
  const out = [];
  const size = 1000;
  for (let from = 0; from < 100000; from += size) {
    const { data, error } = await build().range(from, from + size - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < size) break;
  }
  return out;
}

/**
 * GET /api/written-exams?op=report[&institution_id=]
 * Yönetici raporu: kurum / sınıf / şube bazında yazılı sonuçları.
 * super_admin: tüm kurumlar (isteğe bağlı kurum filtresi); admin: yalnız kendi kurumu.
 */
async function handleReport(req, res, actor) {
  const roles = await actorRoleSet(actor);
  const isSuper = roles.has('super_admin');
  const isAdmin = roles.has('admin');
  if (!isSuper && !isAdmin) return res.status(403).json({ error: 'forbidden' });

  const wanted = String(req.query?.institution_id || '').trim();
  let instIds = null; // null = tüm kurumlar
  if (isSuper) {
    if (wanted) instIds = [wanted];
  } else {
    const own = String(actor.institution_id || '').trim();
    if (!own) return res.status(200).json({ data: { institutions: [], students: [], scores: [], coaches: [] } });
    instIds = [own];
  }

  const { data: instRows, error: instErr } = await supabaseAdmin.from('institutions').select('id, name');
  if (instErr) throw instErr;
  const institutions = (instRows || []).filter((i) => !instIds || instIds.includes(String(i.id)));

  const students = (
    await fetchAll(() => {
      let q = supabaseAdmin
        .from('students')
        .select('id, name, class_level, school, institution_id, coach_id, enrollment_status, deleted_at')
        .order('id');
      if (instIds) q = q.in('institution_id', instIds);
      return q;
    })
  ).filter((s) => !s.deleted_at && String(s.enrollment_status || '').toLowerCase() !== 'withdrawn');

  const studentIds = new Set(students.map((s) => String(s.id)));
  const scores = (
    await fetchAll(() =>
      supabaseAdmin
        .from('written_exams')
        .select('id, student_id, subject, semester, exam_type, score, date, updated_at')
        .order('id')
    )
  ).filter((w) => studentIds.has(String(w.student_id)));

  const coachIds = [...new Set(students.map((s) => s.coach_id).filter(Boolean).map(String))];
  let coaches = [];
  if (coachIds.length) {
    const { data: cRows, error: cErr } = await supabaseAdmin.from('coaches').select('id, name').in('id', coachIds);
    if (cErr) throw cErr;
    coaches = cRows || [];
  }

  return res.status(200).json({
    data: {
      institutions,
      students: students.map(({ deleted_at, enrollment_status, ...rest }) => rest),
      scores,
      coaches,
      can_pick_institution: isSuper
    }
  });
}

const canAccessExamAs = async (actor, exam) => {
  if (actor.role === 'super_admin') return true;
  if (actor.role === 'teacher') return false;
  if (actor.role === 'admin') return hasInstitutionAccess(actor, exam.institution_id);
  if (actor.role === 'student') return Boolean(actor.student_id && exam.student_id === actor.student_id);
  if (actor.role === 'coach') {
    const { data: student } = await supabaseAdmin
      .from('students')
      .select('id,coach_id')
      .eq('id', exam.student_id)
      .maybeSingle();
    return Boolean(student && actor.coach_id && student.coach_id === actor.coach_id);
  }
  return false;
};

const canAccessExam = (actor, exam) =>
  checkAsCoachThenAdmin(actor, (who) => canAccessExamAs(who, exam));

export default async function handler(req, res) {
  try {
    const actor = requireAuth(req);

    if (req.method === 'GET' && String(req.query?.op || '') === 'report') {
      return await handleReport(req, res, actor);
    }

    if (req.method === 'GET') {
      if (actor.role === 'student' && !actor.student_id) {
        return res.status(200).json({ data: [] });
      }
      let query = supabaseAdmin.from('written_exams').select('*').order('date', { ascending: false });
      if (actor.role === 'admin' || actor.role === 'teacher') {
        const inst = actor.institution_id;
        if (inst) {
          query = query.or(`institution_id.eq.${inst},institution_id.is.null`);
        }
      }
      if (actor.role === 'student') query = query.eq('student_id', actor.student_id);
      if (actor.role === 'coach') {
        const { data: students } = await supabaseAdmin.from('students').select('id').eq('coach_id', actor.coach_id);
        const ids = (students || []).map((s) => s.id);
        if (ids.length === 0) return res.status(200).json({ data: [] });
        query = query.in('student_id', ids);
      }
      const { data, error } = await query;
      if (error) throw error;
      return res.status(200).json({ data: data || [] });
    }

    if (req.method === 'POST') {
      if (!['super_admin', 'admin', 'coach', 'student'].includes(actor.role)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      const body = req.body || {};

      if (actor.role === 'student') {
        if (!actor.student_id) return res.status(403).json({ error: 'student_profile_missing' });
        const stated =
          body.student_id != null && String(body.student_id).trim()
            ? String(body.student_id).trim()
            : body.studentId != null && String(body.studentId).trim()
              ? String(body.studentId).trim()
              : '';
        if (stated && stated !== String(actor.student_id)) {
          return res.status(403).json({ error: 'student_forbidden' });
        }
        const { data: stu, error: stuErr } = await supabaseAdmin
          .from('students')
          .select('id, institution_id')
          .eq('id', actor.student_id)
          .maybeSingle();
        if (stuErr) throw stuErr;
        if (!stu) return res.status(403).json({ error: 'student_profile_missing' });
        const institutionId =
          stu.institution_id || body.institution_id || actor.institution_id || null;
        const semester = typeof body.semester === 'number' ? body.semester : Number(body.semester);
        const payload = {
          id: body.id || `exam-${Date.now()}`,
          student_id: actor.student_id,
          subject: String(body.subject ?? ''),
          semester: semester === 1 || semester === 2 ? semester : 1,
          exam_type: String(body.exam_type ?? body.examType ?? ''),
          score: typeof body.score === 'number' ? body.score : Number(body.score),
          date: body.date ?? null,
          notes: body.notes ?? null,
          institution_id: institutionId,
          created_at: body.created_at || new Date().toISOString(),
          updated_at: new Date().toISOString()
        };
        if (!payload.subject.trim()) {
          return res.status(400).json({ error: 'subject_required' });
        }
        if (!payload.exam_type.trim()) {
          return res.status(400).json({ error: 'exam_type_required' });
        }
        if (!Number.isFinite(payload.score)) {
          return res.status(400).json({ error: 'score_required' });
        }
        const { data: existingRow } = await supabaseAdmin
          .from('written_exams')
          .select('*')
          .eq('student_id', actor.student_id)
          .eq('subject', payload.subject)
          .eq('semester', payload.semester)
          .eq('exam_type', payload.exam_type)
          .maybeSingle();
        if (existingRow) {
          const { data, error } = await supabaseAdmin
            .from('written_exams')
            .update({
              score: payload.score,
              date: payload.date,
              notes: payload.notes,
              institution_id: payload.institution_id ?? existingRow.institution_id,
              updated_at: new Date().toISOString()
            })
            .eq('id', existingRow.id)
            .select()
            .single();
          if (error) throw error;
          return res.status(200).json({ data });
        }
        const { data, error } = await supabaseAdmin.from('written_exams').insert(payload).select().single();
        if (error) throw error;
        return res.status(200).json({ data });
      }

      const institutionId = body.institution_id || actor.institution_id || null;
      if (actor.role === 'admin' && !hasInstitutionAccess(actor, institutionId)) {
        return res.status(403).json({ error: 'institution_forbidden' });
      }

      const sidRaw =
        body.student_id != null && String(body.student_id).trim()
          ? String(body.student_id).trim()
          : body.studentId != null && String(body.studentId).trim()
            ? String(body.studentId).trim()
            : '';
      if (!sidRaw) {
        return res.status(400).json({ error: 'student_id_required' });
      }

      const semRaw = typeof body.semester === 'number' ? body.semester : Number(body.semester);
      const semesterStaff = semRaw === 1 || semRaw === 2 ? semRaw : 1;
      const examTypeStaff = String(body.exam_type ?? body.examType ?? '');
      const scoreStaff =
        typeof body.score === 'number' && Number.isFinite(body.score) ? body.score : Number(body.score);
      if (!examTypeStaff.trim()) {
        return res.status(400).json({ error: 'exam_type_required' });
      }
      if (!Number.isFinite(scoreStaff)) {
        return res.status(400).json({ error: 'score_required' });
      }

      const payload = {
        id: body.id || `exam-${Date.now()}`,
        student_id: sidRaw,
        subject: String(body.subject ?? '').trim(),
        semester: semesterStaff,
        exam_type: examTypeStaff,
        score: scoreStaff,
        date: body.date ?? null,
        notes: body.notes ?? null,
        institution_id: institutionId,
        created_at: body.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      if (!payload.subject) {
        return res.status(400).json({ error: 'subject_required' });
      }

      const { data: existingStaff } = await supabaseAdmin
        .from('written_exams')
        .select('*')
        .eq('student_id', sidRaw)
        .eq('subject', payload.subject)
        .eq('semester', payload.semester)
        .eq('exam_type', payload.exam_type)
        .maybeSingle();
      if (existingStaff) {
        const { data, error } = await supabaseAdmin
          .from('written_exams')
          .update({
            score: payload.score,
            date: payload.date,
            notes: payload.notes,
            institution_id: payload.institution_id ?? existingStaff.institution_id,
            updated_at: new Date().toISOString()
          })
          .eq('id', existingStaff.id)
          .select()
          .single();
        if (error) throw error;
        return res.status(200).json({ data });
      }

      const { data, error } = await supabaseAdmin.from('written_exams').insert(payload).select().single();
      if (error) throw error;
      return res.status(200).json({ data });
    }

    if (req.method === 'PATCH') {
      const id = String(req.query.id || '');
      const { data: existing } = await supabaseAdmin.from('written_exams').select('*').eq('id', id).maybeSingle();
      if (!existing || !(await canAccessExam(actor, existing))) return res.status(403).json({ error: 'forbidden' });
      const { data, error } = await supabaseAdmin
        .from('written_exams')
        .update({ ...(req.body || {}), updated_at: new Date().toISOString() })
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      return res.status(200).json({ data });
    }

    if (req.method === 'DELETE') {
      const id = String(req.query.id || '');
      const { data: existing } = await supabaseAdmin.from('written_exams').select('*').eq('id', id).maybeSingle();
      if (!existing || !(await canAccessExam(actor, existing))) return res.status(403).json({ error: 'forbidden' });
      const { error } = await supabaseAdmin.from('written_exams').delete().eq('id', id);
      if (error) throw error;
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    console.error('[written-exams]', errorMessage(e));
    return res.status(500).json({ error: errorMessage(e) });
  }
}


