import { apiFetch } from './session';
import type { CoachWeeklyGoalRow, WeeklyPlannerEntryRow, WeeklyEntryApiRow } from './weeklyPlannerApi';

export type ParentChild = {
  id: string;
  name: string;
  class_level: string;
  branch: string;
  school: string;
  institution_name: string;
};

export type ParentMe = {
  parent: { id: string; name: string; phone: string };
  must_change_password: boolean;
  children: ParentChild[];
};

export type ParentAttendanceItem = {
  date: string;
  time: string;
  subject: string;
  status: 'present' | 'absent' | 'late' | 'excused' | string;
  status_label: string;
  camera: string | null;
};

export type ParentExam = {
  id: string;
  /** Edesis'ten gelen denemede karne / hata karnesi açılabilir */
  has_karne?: boolean;
  name: string;
  type: string;
  date: string | null;
  net: number | null;
  correct: number | null;
  wrong: number | null;
  blank: number | null;
  total_questions: number | null;
  subjects: { name: string; net: number; correct: number; wrong: number; blank: number }[];
};

export type ParentWrittenScore = {
  id: string;
  subject: string;
  semester: number;
  exam_type: string;
  score: number;
  date: string | null;
  entered_by_role: string | null;
};

export type ParentScheduleItem = {
  date: string;
  start: string;
  end: string;
  subject: string;
  teacher: string;
  class_name: string;
};

export type ParentOverview = {
  student_id: string;
  attendance: {
    summary: { present: number; absent: number; late: number; excused: number; total: number };
    items: ParentAttendanceItem[];
  };
  exams: ParentExam[];
  written: { subjects: string[]; scores: ParentWrittenScore[] };
  schedule: ParentScheduleItem[];
};

export type ParentRequest = {
  id: string;
  student_id: string | null;
  category: 'istek' | 'soru' | 'oneri' | 'sikayet';
  message: string;
  status: 'new' | 'in_progress' | 'answered' | 'closed';
  admin_reply: string | null;
  replied_at: string | null;
  created_at: string;
};

export const PARENT_REQUEST_CATEGORY_LABELS: Record<ParentRequest['category'], string> = {
  istek: 'İstek',
  soru: 'Soru',
  oneri: 'Öneri',
  sikayet: 'Şikâyet'
};

export const PARENT_REQUEST_STATUS_LABELS: Record<ParentRequest['status'], string> = {
  new: 'Yeni',
  in_progress: 'İnceleniyor',
  answered: 'Cevaplandı',
  closed: 'Kapandı'
};

async function readJson<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    const code = String(body?.error || '');
    if (code === 'parent_token_not_allowed') {
      throw new Error(
        'Bu tarayıcıda şu an bir veli hesabıyla oturum açık. Çıkış yapıp kendi hesabınızla tekrar girin (veli girişini denemek için gizli pencere kullanın).'
      );
    }
    throw new Error(code || `İstek başarısız (${res.status})`);
  }
  return body;
}

export async function parentGetMe(): Promise<ParentMe> {
  const r = await readJson<{ data: ParentMe }>(await apiFetch('/api/parent-portal?op=me'));
  return r.data;
}

export async function parentGetOverview(studentId: string): Promise<ParentOverview> {
  const r = await readJson<{ data: ParentOverview }>(
    await apiFetch(`/api/parent-portal?op=overview&student_id=${encodeURIComponent(studentId)}`)
  );
  return r.data;
}

export async function parentGetRequests(): Promise<ParentRequest[]> {
  const r = await readJson<{ data: ParentRequest[] }>(await apiFetch('/api/parent-portal?op=requests'));
  return r.data || [];
}

async function parentPost<T>(body: Record<string, unknown>): Promise<T> {
  return readJson<T>(await apiFetch('/api/parent-portal', { method: 'POST', body: JSON.stringify(body) }));
}

export function parentChangePassword(current: string, next: string) {
  return parentPost<{ ok: true }>({ op: 'change_password', current, next });
}

export function parentUpsertWritten(input: {
  student_id: string;
  subject: string;
  semester: number;
  exam_type: string;
  score: number;
}) {
  return parentPost<{ data: ParentWrittenScore }>({ op: 'written_upsert', ...input });
}

export function parentCreateRequest(input: { student_id?: string; category: ParentRequest['category']; message: string }) {
  return parentPost<{ data: ParentRequest }>({ op: 'request_create', ...input });
}

export type ParentWeekLesson = {
  date: string;
  start: string;
  end: string;
  subject: string;
  teacher: string;
  class_name: string;
  status: string;
  attendance: string | null;
};

export type ParentScheduleWeek = {
  student_id: string;
  week_start: string;
  week_end: string;
  lessons: ParentWeekLesson[];
};

export async function parentGetScheduleWeek(studentId: string, weekStart: string): Promise<ParentScheduleWeek> {
  const qs = new URLSearchParams({ op: 'schedule_week', student_id: studentId, week_start: weekStart });
  const r = await readJson<{ data: ParentScheduleWeek }>(await apiFetch(`/api/parent-portal?${qs.toString()}`));
  return r.data;
}

export type ParentWeeklyStudy = {
  student_id: string;
  from: string;
  to: string;
  goals: CoachWeeklyGoalRow[];
  planner: WeeklyPlannerEntryRow[];
  entries: WeeklyEntryApiRow[];
};

export async function parentGetWeeklyStudy(studentId: string, weekStart: string): Promise<ParentWeeklyStudy> {
  const qs = new URLSearchParams({ op: 'weekly_study', student_id: studentId, week_start: weekStart });
  const r = await readJson<{ data: ParentWeeklyStudy }>(await apiFetch(`/api/parent-portal?${qs.toString()}`));
  return r.data;
}

/** Deneme karnesi (kind=karne) ya da hata karnesi (kind=hata): açılacak adres (PDF blob ya da link). */
export async function parentOpenExamReport(input: {
  student_id: string;
  exam_result_id: string;
  kind: 'karne' | 'hata';
}): Promise<string> {
  const res = await apiFetch('/api/parent-portal', {
    method: 'POST',
    headers: { Accept: 'application/pdf,application/json' },
    body: JSON.stringify({ op: 'exam_report', ...input })
  });
  const type = res.headers.get('content-type') || '';
  if (res.ok && type.includes('application/pdf')) {
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  }
  const j = await readJson<{ url?: string }>(res);
  if (!j.url) throw new Error('Karne bulunamadı.');
  return j.url;
}

// ── Yönetim ────────────────────────────────────────────────

export type ParentAccountStudent = {
  id: string;
  name: string;
  class_level: string;
  branch: string;
  coach_name: string;
  classes: string[];
};

export type ParentPhoneProblem = ParentAccountStudent & {
  institution_name: string;
  parent_name: string;
  parent_phone_raw: string;
  reason: 'missing' | 'invalid';
};

export type ParentAccountRow = {
  phone_key: string;
  phone: string;
  parent_name: string;
  institution_name: string;
  students: ParentAccountStudent[];
  has_account: boolean;
  is_active: boolean | null;
  last_login_at: string | null;
  must_change_password: boolean | null;
  credentials_sent_at: string | null;
  credentials_send_status: string | null;
  credentials_send_error: string | null;
};

export type ParentRequestAdminRow = ParentRequest & {
  parent_user_id: string;
  institution_id: string | null;
  parent_name: string;
  parent_phone: string;
  student_name: string;
  student_class: string;
  replied_by_name: string;
};

export type ParentAccountsResult = {
  rows: ParentAccountRow[];
  problems: ParentPhoneProblem[];
  viewer: 'super_admin' | 'admin' | 'coach';
};

export async function adminListParentAccounts(): Promise<ParentAccountsResult> {
  const r = await readJson<{
    data: ParentAccountRow[];
    problems?: ParentPhoneProblem[];
    viewer?: { scope?: ParentAccountsResult['viewer'] };
  }>(await apiFetch('/api/parent-admin?op=accounts'));
  return { rows: r.data || [], problems: r.problems || [], viewer: r.viewer?.scope || 'admin' };
}

async function adminPost<T>(body: Record<string, unknown>): Promise<T> {
  return readJson<T>(await apiFetch('/api/parent-admin', { method: 'POST', body: JSON.stringify(body) }));
}

export function adminSendParentCredentials(phoneKey: string, reset = false) {
  return adminPost<{ ok: boolean; skipped?: boolean; error: string | null; phone_key: string; via_coach?: string | null; via_super_admin?: boolean }>({
    op: 'send_credentials',
    phone_key: phoneKey,
    reset,
    login_url: typeof window !== 'undefined' ? window.location.origin : undefined
  });
}

export function adminSetParentActive(phoneKey: string, active: boolean) {
  return adminPost<{ ok: true }>({ op: 'set_active', phone_key: phoneKey, active });
}

export async function adminListParentRequests(status = ''): Promise<ParentRequestAdminRow[]> {
  const q = status ? `&status=${encodeURIComponent(status)}` : '';
  const r = await readJson<{ data: ParentRequestAdminRow[] }>(await apiFetch(`/api/parent-admin?op=requests${q}`));
  return r.data || [];
}

export function adminUpdateParentRequest(input: {
  id: string;
  status?: ParentRequest['status'];
  reply?: string;
  notify?: boolean;
}) {
  return adminPost<{ data: ParentRequest; notify: { ok: boolean; error: string | null } | null }>({
    op: 'request_update',
    ...input,
    login_url: typeof window !== 'undefined' ? window.location.origin : undefined
  });
}
