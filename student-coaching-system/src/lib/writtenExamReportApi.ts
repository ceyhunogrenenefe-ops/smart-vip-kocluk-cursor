import { apiFetch } from './session';

export type WerInstitution = { id: string; name: string };
export type WerStudent = {
  id: string;
  name: string;
  class_level: string | null;
  school: string | null;
  institution_id: string | null;
  coach_id: string | null;
};
export type WerScore = {
  id: string;
  student_id: string;
  subject: string;
  semester: number;
  exam_type: string;
  score: number;
  date: string | null;
  updated_at: string | null;
};
export type WerCoach = { id: string; name: string };

export type WrittenExamReport = {
  institutions: WerInstitution[];
  students: WerStudent[];
  scores: WerScore[];
  coaches: WerCoach[];
  can_pick_institution: boolean;
};

/** Yönetici raporu: kurum / sınıf / şube bazında yazılı sonuçları */
export async function fetchWrittenExamReport(institutionId?: string): Promise<WrittenExamReport> {
  const qs = new URLSearchParams({ op: 'report' });
  if (institutionId) qs.set('institution_id', institutionId);
  const res = await apiFetch(`/api/written-exams?${qs}`);
  const j = (await res.json().catch(() => ({}))) as { data?: WrittenExamReport; error?: string };
  if (!res.ok || !j.data) throw new Error(String(j.error || 'Yazılı sonuçları yüklenemedi'));
  return {
    institutions: j.data.institutions || [],
    students: j.data.students || [],
    scores: j.data.scores || [],
    coaches: j.data.coaches || [],
    can_pick_institution: Boolean(j.data.can_pick_institution)
  };
}
