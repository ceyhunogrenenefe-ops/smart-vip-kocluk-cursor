import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { jsPDF } from 'jspdf';
import { useAuth } from '../context/AuthContext';
import { useApp } from '../context/AppContext';
import { apiFetch } from '../lib/session';
import { detectPlatform } from '../lib/detectMeetingPlatform';
import type { TeacherLesson, TeacherStudentLessonSummaryRow, UserRole } from '../types';
import BbbAutoLinkFieldHint from '../components/liveLessons/BbbAutoLinkFieldHint';
import LiveLessonCard from '../components/liveLessons/LiveLessonCard';
import StudentLiveLessonsPanel from '../components/liveLessons/StudentLiveLessonsPanel';
import { ClassLiveStudentMobileCalendar } from '../components/liveLessons/ClassLiveStudentMobileCalendar';
import { WeeklyLiveGridShell } from '../components/liveLessons/WeeklyLiveGridShell';
import { useMobileAppShell } from '../hooks/useMobileAppShell';
import { liveSubjectAccent } from '../components/liveLessons/liveSubjectAccent';
import { lessonJoinUrl, needsBbbJoinFlow, shouldUsePanelBbbJoin, isExternalMeetingPlatform } from '../lib/liveLessonUtils';
import { openBbbJoin } from '../lib/bbbJoin';
import { markPostLessonHomeworkPrompt } from '../components/eduPanel/EduPostLessonHomeworkModal';
import { useCoachLessonsMeetingsLock } from '../lib/coachLessonsLock';
import { userRoleTags } from '../config/rolePermissions';
import { CoachLessonsLockBanner } from '../components/coach/CoachLessonsLockBanner';
import { copyGuestJoinShareText } from '../lib/bbbGuestJoin';
import { copyTextToClipboard } from '../lib/copyToClipboard';
import { toast } from 'sonner';
import { Radio, Plus, Loader2, Filter, Clock, Pencil, Move, GripVertical, Trash2, FileDown, Copy, Image as ImageIcon, ClipboardCopy } from 'lucide-react';
import {
  AppModal,
  AppModalBody,
  AppModalFooter,
  AppModalHeader
} from '../components/ui/AppModal';
import {
  WEEKDAY_SHORT_MON_FIRST,
  downloadCalendarPdfWithSnapshot,
  formatDdMmYyyyDots as formatDdMmYyyyDotsGrid
} from '../lib/pdfLiveWeekGrid';
import {
  copyPrivateLessonWeekSchedulePng,
  downloadPrivateLessonWeekSchedulePng
} from '../lib/privateLessonWeekSchedulePng';


function startOfWeek(d: Date): Date {
  const x = new Date(d);
  const day = x.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  x.setDate(x.getDate() + diff);
  x.setHours(0, 0, 0, 0);
  return x;
}

function addDays(d: Date, n: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + n);
  return out;
}

/** Yerel takvim günü YYYY-AA-GG (UTC toISOString sütun kaymasını önler — Pzt…Paz doğru hizalanır). */
function isoFromLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function todayLocalIso(): string {
  return isoFromLocalDate(new Date());
}

/** Pazartesi=1 … Pazar=7 */
function dowSlotFromIso(iso: string): number {
  const d = new Date(`${iso}T12:00:00`);
  const day = d.getDay();
  return day === 0 ? 7 : day;
}

function monthStartLocalIso(): string {
  const d = new Date();
  return isoFromLocalDate(new Date(d.getFullYear(), d.getMonth(), 1));
}

function defaultListFromIso(): string {
  const d = new Date();
  d.setDate(d.getDate() - 90);
  return isoFromLocalDate(d);
}

function defaultListToIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 180);
  return isoFromLocalDate(d);
}

function lessonTimeRange(lesson: TeacherLesson): string {
  const raw = String(lesson.start_time || '09:00:00');
  const st = raw.length >= 5 ? raw.slice(0, 5) : '09:00';
  const dm = Number(lesson.duration_minutes ?? 60);
  const [h, m] = st.split(':').map((x) => Number(x || 0));
  const startM = (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 0);
  const endM = startM + (Number.isFinite(dm) ? dm : 60);
  const eh = Math.floor(endM / 60) % 24;
  const em = endM % 60;
  return `${st}–${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`;
}

type StaffUser = {
  id: string;
  name: string;
  email?: string;
  role: string;
};

export default function LiveLessons({ hideCalendar = false }: { hideCalendar?: boolean } = {}) {
  const { effectiveUser, user, isImpersonating } = useAuth();
  const { students, teacherScopeStudents, institution, coaches } = useApp();
  const roleTags = useMemo(() => userRoleTags(effectiveUser), [effectiveUser]);
  /** /api/teacher-scope — AppContext gecikmesi / filtreye bağlı kalmadan güncel kapsam */
  const [apiScopeStudents, setApiScopeStudents] = useState<
    Array<{ id: string; name: string; email?: string | null }>
  >([]);
  const liveLessonStudents = useMemo(() => {
    const fromApi = apiScopeStudents.map((s) => ({
      id: s.id,
      name: s.name || s.id,
      email: s.email || undefined
    }));
    if (fromApi.length) {
      const byId = new Map(fromApi.map((s) => [String(s.id), s]));
      // Context’tekileri de ekle (isim güncellemesi için)
      for (const s of roleTags.includes('teacher') || roleTags.includes('coach')
        ? teacherScopeStudents
        : students) {
        if (!byId.has(String(s.id))) {
          byId.set(String(s.id), { id: s.id, name: s.name, email: s.email });
        }
      }
      return [...byId.values()];
    }
    return roleTags.includes('teacher') || roleTags.includes('coach')
      ? teacherScopeStudents
      : students;
  }, [apiScopeStudents, roleTags, teacherScopeStudents, students]);
  const role = (effectiveUser?.role || '') as UserRole;

  const [lessons, setLessons] = useState<TeacherLesson[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Tablo yok / şema önbelleği — kurulum SQL’i gerekir */
  const [schemaHint, setSchemaHint] = useState<string | null>(null);
  const [uiTick, setUiTick] = useState(0);

  const [staffUsers, setStaffUsers] = useState<StaffUser[]>([]);

  const [filterTeacherId, setFilterTeacherId] = useState('');
  const [filterStudentId, setFilterStudentId] = useState('');
  const [filterPlatform, setFilterPlatform] = useState<string>('');
  const [summaryRows, setSummaryRows] = useState<TeacherStudentLessonSummaryRow[]>([]);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryFrom, setSummaryFrom] = useState(monthStartLocalIso);
  const [summaryTo, setSummaryTo] = useState(todayLocalIso);

  /** API listesi: koç / öğretmen / yönetici seçilen aralıktaki dersleri çeker */
  const [listRangeFrom, setListRangeFrom] = useState(defaultListFromIso);
  const [listRangeTo, setListRangeTo] = useState(defaultListToIso);

  /** Haftalık takvim — görüntülenen hafta (Pzt başlangıcı) */
  const [calendarWeekAnchor, setCalendarWeekAnchor] = useState(() => new Date());

  const [formOpen, setFormOpen] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [studentId, setStudentId] = useState('');
  const [title, setTitle] = useState('');
  const [dateStr, setDateStr] = useState(() => todayLocalIso());
  const [startTime, setStartTime] = useState('09:00');
  const [durationMin, setDurationMin] = useState(60);
  const [meetingLink, setMeetingLink] = useState('');
  const [platformDraft, setPlatformDraft] = useState(detectPlatform(''));

  const [lessonRecurrence, setLessonRecurrence] = useState(false);
  const [lessonIntervalDays, setLessonIntervalDays] = useState<7 | 15>(7);
  const [lessonRecurrenceUntil, setLessonRecurrenceUntil] = useState('');

  const [adminTeacherId, setAdminTeacherId] = useState('');

  const [editingLesson, setEditingLesson] = useState<TeacherLesson | null>(null);
  const [pendingDeleteLesson, setPendingDeleteLesson] = useState<{
    lesson: TeacherLesson;
    peerCount: number;
  } | null>(null);
  const [deleteLessonBusy, setDeleteLessonBusy] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [pdfSnapBusy, setPdfSnapBusy] = useState(false);
  const [schedulePngBusy, setSchedulePngBusy] = useState(false);
  const liveCalendarPdfRef = useRef<HTMLDivElement>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDateStr, setEditDateStr] = useState('');
  const [editStart, setEditStart] = useState('09:00');
  const [editDuration, setEditDuration] = useState(60);
  const [editMeetingLink, setEditMeetingLink] = useState('');
  const [editTeacherId, setEditTeacherId] = useState('');
  const [editApplyScope, setEditApplyScope] = useState<'single' | 'series'>('single');

  const canManage =
    role === 'super_admin' || role === 'admin' || role === 'teacher' || role === 'coach';
  const mobileAppShell = useMobileAppShell();
  const [isCompactMobile, setIsCompactMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 767px)').matches : false
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsCompactMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  const showMobileLessonCalendar = canManage && (mobileAppShell || isCompactMobile);
  const showAdminExtras = role === 'super_admin' || role === 'admin';
  const showTeacherPicker = role === 'super_admin' || role === 'admin';
  /** Yeni derste öğretmen seçimi: yönetici + Kullanıcı Yönetimi yetkili personel (sunucu da denetler) */
  const showCreateTeacherPicker = showTeacherPicker || roleTags.includes('user_manager');
  /** Düzenleme formunda öğretmen seçimi (koç dahil) */
  const showEditTeacherPicker =
    role === 'super_admin' || role === 'admin' || role === 'coach';
  const loadStaffDirectory = showCreateTeacherPicker || role === 'coach';
  /** Liste / PDF / öğrenci filtresi: tüm yetkili roller */
  const showScopeFilters = canManage;

  const joinLiveLesson = useCallback(
    async (lesson: TeacherLesson) => {
      const url = lessonJoinUrl(lesson);
      try {
        if (
          shouldUsePanelBbbJoin(lesson, url) ||
          lesson.platform === 'bbb' ||
          needsBbbJoinFlow(url)
        ) {
          markPostLessonHomeworkPrompt();
          await openBbbJoin('teacher-lessons', lesson.id);
          return;
        }
        if (!url) {
          setError('Toplantı bağlantısı yok.');
          return;
        }
        if (url && isExternalMeetingPlatform(url)) {
          window.open(url, '_blank', 'noopener,noreferrer');
          return;
        }
        window.open(url, '_blank', 'noopener,noreferrer');
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    []
  );

  const copyLessonShareLink = useCallback(async (lesson: TeacherLesson) => {
    const when = lesson.date
      ? `${new Date(lesson.date + 'T12:00:00').toLocaleDateString('tr-TR')} ${String(lesson.start_time || '').slice(0, 5)}`
      : '';
    const isBbb = lesson.platform === 'bbb' || needsBbbJoinFlow(lessonJoinUrl(lesson));
    try {
      if (isBbb) {
        await copyGuestJoinShareText('private', lesson.id);
        toast.success('Kopyalandı — davet metni panoya alındı');
        return;
      }
      const url = lessonJoinUrl(lesson);
      if (!url) {
        setError('Toplantı bağlantısı yok.');
        toast.error('Toplantı bağlantısı yok.');
        return;
      }
      await copyTextToClipboard(
        [lesson.title, when ? `Tarih: ${when}` : '', '', `Katılım: ${url}`].filter(Boolean).join('\n')
      );
      toast.success('Kopyalandı');
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      toast.error(msg);
    }
  }, []);

  const sortedStudents = useMemo(
    () => [...liveLessonStudents].sort((a, b) => a.name.localeCompare(b.name, 'tr')),
    [liveLessonStudents]
  );

  /** API kapsamına güven — ekstra coachId filtresi özel ders atamalarını gizler */
  const studentsForFilter = useMemo(() => sortedStudents, [sortedStudents]);

  useEffect(() => {
    const id = window.setInterval(() => setUiTick((t) => t + 1), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setPlatformDraft(detectPlatform(meetingLink));
  }, [meetingLink]);

  /** Özel ders / sınıf kapsamını doğrudan API’den al — AppContext gecikmesine bağlı kalma */
  useEffect(() => {
    if (!roleTags.includes('teacher') && !roleTags.includes('coach')) {
      setApiScopeStudents([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const realTags = userRoleTags(user);
        const realCanViewAs =
          realTags.includes('super_admin') || realTags.includes('admin');
        const qs =
          isImpersonating && realCanViewAs && effectiveUser?.id
            ? `?view_as_user_id=${encodeURIComponent(effectiveUser.id)}`
            : '';
        const res = await apiFetch(`/api/teacher-scope${qs}`);
        const j = (await res.json().catch(() => ({}))) as {
          data?: { students?: Array<{ id: string; name?: string; email?: string | null }> };
          error?: string;
        };
        if (!res.ok) throw new Error(String(j.error || 'teacher_scope_failed'));
        if (cancelled) return;
        const rows = Array.isArray(j.data?.students) ? j.data!.students! : [];
        setApiScopeStudents(
          rows.map((s) => ({
            id: String(s.id),
            name: String(s.name || '').trim() || String(s.id),
            email: s.email ?? null
          }))
        );
      } catch (e) {
        console.warn('[LiveLessons] teacher-scope', e);
        if (!cancelled) setApiScopeStudents([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [roleTags, effectiveUser?.id, user, isImpersonating]);

  const loadLessons = useCallback(async () => {
    if (!canManage) return;
    setLoading(true);
    setError(null);
    setSchemaHint(null);
    try {
      const qs = new URLSearchParams();
      if (filterPlatform && ['bbb', 'zoom', 'meet', 'other'].includes(filterPlatform)) {
        qs.set('platform', filterPlatform);
      }
      if (showTeacherPicker && filterTeacherId.trim()) {
        qs.set('teacher_id', filterTeacherId.trim());
      }
      if (showScopeFilters && filterStudentId.trim()) {
        qs.set('student_id', filterStudentId.trim());
      }
      let from =
        listRangeFrom.trim() && /^\d{4}-\d{2}-\d{2}$/.test(listRangeFrom.trim())
          ? listRangeFrom.trim()
          : defaultListFromIso();
      let to =
        listRangeTo.trim() && /^\d{4}-\d{2}-\d{2}$/.test(listRangeTo.trim())
          ? listRangeTo.trim()
          : defaultListToIso();
      if (from > to) {
        const swap = from;
        from = to;
        to = swap;
      }
      qs.set('from', from);
      qs.set('to', to);
      const url = `/api/teacher-lessons${qs.toString() ? `?${qs.toString()}` : ''}`;
      const res = await apiFetch(url);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errParts = [j.error, j.details, j.hint].filter(Boolean);
        setError(errParts.length ? errParts.map(String).join(' — ') : 'Liste yüklenemedi');
        if (j.code === 'supabase_permission_denied') {
          setSchemaHint(
            'Vercel’de sunucu ortamına SUPABASE_SERVICE_ROLE_KEY ekleyin (Supabase → Project Settings → API → service_role; istemciye asla koymayın). Yalnızca anon anahtar ile /api RLS’e takılır.'
          );
        }
        setLessons([]);
        return;
      }
      setLessons(Array.isArray(j.data) ? j.data : []);
      if (j.hint === 'teacher_lessons_sql_missing') {
        setSchemaHint(
          'Supabase veritabanında `teacher_lessons` tablosu yok (veya API şemayı henüz görmedi). SQL Editor’da `student-coaching-system/sql/2026-05-08-teacher-lessons.sql` içeriğini çalıştırın; dosyanın sonundaki şema bildirimi yeterli olmazsa birkaç dakika bekleyin veya projeyi yeniden deploy edin.'
        );
      }
      if (
        j.hint === 'teacher_lessons_bbb_columns_sql_missing' ||
        j.code === 'teacher_lessons_bbb_columns_missing' ||
        /bbb_meeting_id|bbb_attendee_pw/i.test(String(j.error || ''))
      ) {
        setSchemaHint(
          'Supabase’de `teacher_lessons.bbb_meeting_id` kolonları eksik. SQL Editor’da `student-coaching-system/sql/RUN_IN_SUPABASE_teacher_lessons_bbb_columns.sql` dosyasını çalıştırın, sonra sayfayı yenileyin.'
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Hata');
      setLessons([]);
    } finally {
      setLoading(false);
    }
  }, [
    canManage,
    filterPlatform,
    filterTeacherId,
    filterStudentId,
    showScopeFilters,
    showTeacherPicker,
    listRangeFrom,
    listRangeTo
  ]);

  const loadSummary = useCallback(async () => {
    if (!showAdminExtras) return;
    setSummaryLoading(true);
    try {
      const qs = new URLSearchParams({ op: 'summary' });
      if (filterTeacherId.trim()) qs.set('teacher_id', filterTeacherId.trim());
      if (filterStudentId.trim()) qs.set('student_id', filterStudentId.trim());
      if (summaryFrom.trim()) qs.set('from', summaryFrom.trim());
      if (summaryTo.trim()) qs.set('to', summaryTo.trim());
      const res = await apiFetch(`/api/teacher-lessons?${qs.toString()}`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSummaryRows([]);
        return;
      }
      setSummaryRows(Array.isArray(j.data) ? (j.data as TeacherStudentLessonSummaryRow[]) : []);
    } catch {
      setSummaryRows([]);
    } finally {
      setSummaryLoading(false);
    }
  }, [showAdminExtras, filterTeacherId, filterStudentId, summaryFrom, summaryTo]);

  useEffect(() => {
    void loadLessons();
  }, [loadLessons]);

  useEffect(() => {
    if (!showAdminExtras) {
      setSummaryRows([]);
      return;
    }
    void loadSummary();
  }, [showAdminExtras, loadSummary]);

  const mergedStaff = useMemo(() => {
    const m = new Map<string, StaffUser>();
    staffUsers.forEach((u) => m.set(u.id, u));
    if (effectiveUser?.id && !m.has(effectiveUser.id)) {
      m.set(effectiveUser.id, {
        id: effectiveUser.id,
        name: effectiveUser.name,
        email: effectiveUser.email,
        role: effectiveUser.role
      });
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [staffUsers, effectiveUser]);

  const editTeacherOptions = useMemo(() => {
    if (!editingLesson) return mergedStaff;
    if (mergedStaff.some((u) => u.id === editingLesson.teacher_id)) return mergedStaff;
    return [
      {
        id: editingLesson.teacher_id,
        name: `Mevcut öğretmen (${editingLesson.teacher_id.slice(0, 8)}…)`,
        role: 'teacher'
      },
      ...mergedStaff
    ];
  }, [mergedStaff, editingLesson]);

  const editingSeriesPeerCount = useMemo(() => {
    if (!editingLesson?.series_id) return 0;
    return lessons.filter(
      (l) => l.series_id === editingLesson.series_id && l.status === 'scheduled'
    ).length;
  }, [editingLesson, lessons]);

  useEffect(() => {
    if (!loadStaffDirectory) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/api/users');
        const j = await res.json().catch(() => ({}));
        if (!res.ok || cancelled) return;
        const rows = Array.isArray(j.data) ? j.data : [];
        const staff = rows.filter((u: StaffUser) =>
          ['teacher', 'coach', 'admin'].includes(String(u.role))
        );
        setStaffUsers(staff);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadStaffDirectory]);

  useEffect(() => {
    if (effectiveUser?.id && showTeacherPicker && !adminTeacherId) {
      setAdminTeacherId(effectiveUser.id);
    }
  }, [effectiveUser?.id, showTeacherPicker, adminTeacherId]);

  const studentName = useCallback(
    (sid: string) => liveLessonStudents.find((s) => s.id === sid)?.name || sid,
    [liveLessonStudents]
  );

  const lessonListGroups = useMemo(() => {
    const singles: TeacherLesson[] = [];
    const bySeries = new Map<string, TeacherLesson[]>();
    for (const l of lessons) {
      if (!l.series_id) singles.push(l);
      else {
        const arr = bySeries.get(l.series_id) || [];
        arr.push(l);
        bySeries.set(l.series_id, arr);
      }
    }
    for (const arr of bySeries.values()) {
      arr.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.start_time.localeCompare(b.start_time));
    }
    const groups = [...bySeries.entries()].map(([seriesId, items]) => {
      let intervalLabel = 'Tekrarlayan';
      if (items.length >= 2) {
        const t0 = new Date(items[0].date + 'T12:00:00');
        const t1 = new Date(items[1].date + 'T12:00:00');
        const gap = (t1.getTime() - t0.getTime()) / 86400000;
        intervalLabel = Math.round(gap) >= 14 ? '15 günde bir' : 'Haftalık';
      }
      return { seriesId, items, first: items[0], intervalLabel };
    });
    groups.sort((a, b) => String(a.first.date).localeCompare(String(b.first.date)));
    singles.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.start_time.localeCompare(b.start_time));
    return { singles, groups };
  }, [lessons]);

  const weeklyLessonBuckets = useMemo(() => {
    const weekStart = startOfWeek(calendarWeekAnchor);
    const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    const key = (d: Date) => isoFromLocalDate(d);
    const bucket: Record<string, TeacherLesson[]> = {};
    for (const d of days) bucket[key(d)] = [];
    for (const l of lessons) {
      if (l.status === 'cancelled') continue;
      const k = l.date;
      if (bucket[k]) bucket[k].push(l);
    }
    return days.map((d, i) => ({
      shortDow: WEEKDAY_SHORT_MON_FIRST[i],
      key: key(d),
      items: (bucket[key(d)] || []).slice().sort((a, b) => a.start_time.localeCompare(b.start_time))
    }));
  }, [lessons, calendarWeekAnchor]);

  const weekColumnDates = useMemo(() => weeklyLessonBuckets.map((b) => b.key), [weeklyLessonBuckets]);

  const privateMobileSessions = useMemo(
    () =>
      lessons
        .filter((l) => l.status !== 'cancelled' && weekColumnDates.includes(l.date))
        .map((l) => ({
          id: l.id,
          lesson_date: l.date,
          start_time: l.start_time,
          end_time: l.end_time,
          subject: `${l.title}${studentName(l.student_id) ? ` · ${studentName(l.student_id)}` : ''}`,
          teacher_id: l.teacher_id,
          teacher_name: l.teacher_name,
          status: l.status,
          meeting_link: l.meeting_link,
          join_link: l.join_link,
          recording_link: l.recording_link,
          bbb_meeting_id: l.bbb_meeting_id
        })),
    [lessons, weekColumnDates, studentName]
  );

  const liveCalendarWeekRangeLabel = useMemo(() => {
    const ws = startOfWeek(calendarWeekAnchor);
    const we = addDays(ws, 6);
    const fmt = (d: Date) =>
      d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
    return `${fmt(ws)} – ${fmt(we)}`;
  }, [calendarWeekAnchor]);

  const selectedFilterStudent = useMemo(() => {
    const id = filterStudentId.trim();
    if (!id) return null;
    return studentsForFilter.find((s) => s.id === id) || null;
  }, [filterStudentId, studentsForFilter]);

  const runStudentSchedulePng = useCallback(
    async (mode: 'download' | 'copy') => {
      if (!selectedFilterStudent) {
        toast.error('Önce bir öğrenci seçin');
        return;
      }
      if (weeklyLessonBuckets.length !== 7) {
        toast.error('Haftalık takvim hazır değil');
        return;
      }
      setSchedulePngBusy(true);
      try {
        const weekIsoSet = new Set(weeklyLessonBuckets.map((b) => b.key));
        const staffMap = new Map(mergedStaff.map((u) => [u.id, u.name]));
        const weekLessons = lessons
          .filter(
            (l) =>
              l.status !== 'cancelled' &&
              l.student_id === selectedFilterStudent.id &&
              weekIsoSet.has(String(l.date || '').slice(0, 10))
          )
          .map((l) => ({
            date: String(l.date || '').slice(0, 10),
            start_time: l.start_time,
            end_time: l.end_time || null,
            duration_minutes: l.duration_minutes ?? null,
            title: l.title,
            teacher_id: l.teacher_id,
            teacher_name: l.teacher_name || staffMap.get(l.teacher_id) || null,
            status: l.status
          }));
        const payload = {
          studentName: selectedFilterStudent.name,
          weekStartIso: weeklyLessonBuckets[0].key,
          lessons: weekLessons,
          teacherNameById: staffMap,
          branding: {
            institutionName: institution?.name || 'Kurum',
            logoUrl: institution?.logo?.trim() || null,
          }
        };
        if (mode === 'copy') {
          await copyPrivateLessonWeekSchedulePng(payload);
          toast.success('Ders programı görseli panoya kopyalandı');
        } else {
          const filename = await downloadPrivateLessonWeekSchedulePng(payload);
          toast.success(`PNG indirildi: ${filename}`);
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'PNG oluşturulamadı';
        toast.error(msg);
      } finally {
        setSchedulePngBusy(false);
      }
    },
    [
      selectedFilterStudent,
      weeklyLessonBuckets,
      lessons,
      mergedStaff,
      institution?.name,
      institution?.logo
    ]
  );


  const deleteLessonSeries = async (seriesId: string) => {
    if (!window.confirm('Bu tekrarlayan ders serisindeki tüm planlı oturumlar silinsin mi?')) return;
    setError(null);
    try {
      const res = await apiFetch('/api/teacher-lessons?op=delete-series', {
        method: 'POST',
        body: JSON.stringify({ series_id: seriesId })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(String(j.error || 'Silinemedi'));
        return;
      }
      await loadLessons();
      if (showAdminExtras) void loadSummary();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentId || !title.trim()) return;
    if (lessonRecurrence) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(lessonRecurrenceUntil.trim())) {
        setError('Tekrar için son tarih (YYYY-AA-GG) girin.');
        return;
      }
    }
    setCreateBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        student_id: studentId,
        title: title.trim(),
        date: dateStr,
        start_time: startTime.length === 5 ? `${startTime}:00` : startTime,
        duration_minutes: durationMin
      };
      const trimmedLink = meetingLink.trim();
      if (trimmedLink) {
        body.meeting_link = trimmedLink;
        body.platform = platformDraft;
      }
      if (showCreateTeacherPicker && adminTeacherId.trim()) {
        body.teacher_id = adminTeacherId.trim();
      }
      if (lessonRecurrence) {
        body.interval_days = lessonIntervalDays;
        body.recurrence_until = lessonRecurrenceUntil.trim().slice(0, 10);
      }
      const op = lessonRecurrence ? 'create-series' : '';
      const url = op
        ? `/api/teacher-lessons?op=${encodeURIComponent(op)}`
        : '/api/teacher-lessons';
      const res = await apiFetch(url, { method: 'POST', body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (j.code === 'lesson_quota_exceeded') {
          setError(
            'Paket birimi yetersiz (ders süresine göre gerekli birim kotayı aşıyor). Öğrenciler sayfasından paket üst limitini artırın veya daha kısa süreli ders planlayın.'
          );
        } else if (j.code === 'meeting_link_required' || j.code === 'bbb_create_failed') {
          setError(String(j.error || 'Toplantı bağlantısı oluşturulamadı'));
        } else {
          const errParts = [j.error, j.details, j.hint].filter(Boolean);
          setError(errParts.length ? errParts.map(String).join(' — ') : 'Kayıt oluşturulamadı');
        }
        if (j.code === 'supabase_permission_denied') {
          setSchemaHint(
            'Vercel ortamına SUPABASE_SERVICE_ROLE_KEY (service_role) ekleyip yeniden deploy edin.'
          );
        }
        if (j.hint === 'teacher_lessons_sql_missing' || j.code === 'teacher_lessons_table_missing') {
          setSchemaHint(String(j.error || ''));
        }
        return;
      }
      setFormOpen(false);
      setTitle('');
      setMeetingLink('');
      setLessonRecurrence(false);
      setLessonRecurrenceUntil('');
      await loadLessons();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hata');
    } finally {
      setCreateBusy(false);
    }
  };

  const patchStatus = async (id: string, status: 'cancelled' | 'completed') => {
    try {
      const res = await apiFetch('/api/teacher-lessons', {
        method: 'PATCH',
        body: JSON.stringify({ id, status })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(String(j.error || 'Güncellenemedi'));
        return;
      }
      await loadLessons();
      if (showAdminExtras) void loadSummary();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Hata');
    }
  };

  const openEdit = (lesson: TeacherLesson) => {
    setEditingLesson(lesson);
    setEditApplyScope('single');
    setEditTitle(lesson.title);
    setEditDateStr(lesson.date);
    const st = lesson.start_time || '09:00:00';
    setEditStart(st.length >= 5 ? st.slice(0, 5) : '09:00');
    setEditDuration(lesson.duration_minutes ?? 60);
    setEditMeetingLink(lesson.meeting_link);
    setEditTeacherId(lesson.teacher_id);
    setError(null);
  };

  const saveEdit = async () => {
    if (!editingLesson || !editTitle.trim()) return;
    setEditBusy(true);
    setError(null);
    try {
      const trimmedLink = editMeetingLink.trim();
      const body: Record<string, unknown> = {
        id: editingLesson.id,
        title: editTitle.trim(),
        meeting_link: trimmedLink
      };
      if (trimmedLink) {
        body.platform = detectPlatform(trimmedLink);
      }
      if (editingLesson.status === 'scheduled') {
        body.date = editDateStr;
        body.start_time = editStart.length === 5 ? `${editStart}:00` : editStart;
        body.duration_minutes = editDuration;
      }
      if (
        showEditTeacherPicker &&
        editTeacherId.trim() &&
        editTeacherId.trim() !== editingLesson.teacher_id
      ) {
        body.teacher_id = editTeacherId.trim();
      }
      if (editApplyScope === 'series' && editingSeriesPeerCount > 1) {
        body.apply_scope = 'series';
      }
      const res = await apiFetch('/api/teacher-lessons', {
        method: 'PATCH',
        body: JSON.stringify(body)
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (j.code === 'meeting_link_required' || j.code === 'bbb_create_failed') {
          setError(String(j.error || 'Toplantı bağlantısı oluşturulamadı'));
        } else {
          setError(String(j.error || 'Kaydedilemedi'));
        }
        return;
      }
      setEditingLesson(null);
      await loadLessons();
      if (showAdminExtras) void loadSummary();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setEditBusy(false);
    }
  };

  const requestDeleteLesson = (lesson: TeacherLesson) => {
    const seriesPeers = lesson.series_id
      ? lessons.filter((l) => l.series_id === lesson.series_id && l.status === 'scheduled')
      : [];
    if (seriesPeers.length > 1) {
      setPendingDeleteLesson({ lesson, peerCount: seriesPeers.length });
      return;
    }
    if (!window.confirm('Bu ders kaydını kalıcı olarak silmek istediğinize emin misiniz?')) return;
    void executeDeleteLesson(lesson, 'single');
  };

  const executeDeleteLesson = async (lesson: TeacherLesson, scope: 'single' | 'series') => {
    setDeleteLessonBusy(true);
    setError(null);
    try {
      const qs =
        scope === 'series'
          ? `id=${encodeURIComponent(lesson.id)}&apply_scope=series`
          : `id=${encodeURIComponent(lesson.id)}`;
      const res = await apiFetch(`/api/teacher-lessons?${qs}`, {
        method: 'DELETE'
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(String(j.error || 'Silinemedi'));
        return;
      }
      setPendingDeleteLesson(null);
      setEditingLesson((cur) => (cur?.id === lesson.id ? null : cur));
      await loadLessons();
      if (showAdminExtras) void loadSummary();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDeleteLessonBusy(false);
    }
  };

  if (!canManage) {
    const isStudent =
      roleTags.includes('student') ||
      role === 'student';
    if (isStudent) {
      return (
        <div className="space-y-3 p-2 md:p-0">
          <div className="rounded-xl border border-sky-100 bg-sky-50/90 px-4 py-3 text-sm text-sky-950">
            Canlı özel dersleriniz — <strong>Derse Katıl</strong> saatinden 2 saat önce açılır.
          </div>
          <StudentLiveLessonsPanel />
        </div>
      );
    }
    return (
      <div className="p-6 text-center text-slate-600">
        Bu sayfaya erişim yetkiniz yok.
      </div>
    );
  }

  const lessonsLock = useCoachLessonsMeetingsLock(effectiveUser, coaches, students);
  if (lessonsLock.locked && role === 'coach') {
    return (
      <div className="p-6">
        <CoachLessonsLockBanner coachName={lessonsLock.coachName} />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-2 md:p-0">
      <span className="hidden" aria-hidden>
        {uiTick}
      </span>
      <div className="bg-gradient-to-r from-indigo-600 to-violet-600 rounded-2xl p-6 text-white shadow-lg">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-white/20 flex items-center justify-center">
              <Radio className="w-7 h-7" />
            </div>
            <div>
              <h1 className="text-2xl font-bold">Canlı özel ders entegrasyonu</h1>
              <p className="text-indigo-100 text-sm mt-0.5">
                Zoom, Google Meet ve BigBlueButton bağlantılarıyla özel ders planlayın
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setFormOpen((v) => !v)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white text-indigo-700 font-semibold hover:bg-indigo-50"
          >
            <Plus className="w-5 h-5" />
            Yeni canlı özel ders
          </button>
        </div>
      </div>

      {schemaHint && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 text-amber-950 px-4 py-3 text-sm leading-relaxed">
          <strong className="font-semibold">Veritabanı kurulumu:</strong> {schemaHint}
        </div>
      )}

      {showScopeFilters && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap gap-4 items-end">
          <div className="flex items-center gap-2 text-slate-600">
            <Filter className="w-4 h-4" />
            <span className="text-sm font-medium">{hideCalendar ? 'Liste filtreleri' : 'Liste ve takvim'}</span>
          </div>
          {showTeacherPicker ? (
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-slate-500">Öğretmen / koç kullanıcı</span>
              <select
                value={filterTeacherId}
                onChange={(e) => setFilterTeacherId(e.target.value)}
                className="border border-slate-200 rounded-lg px-3 py-2 min-w-[200px]"
              >
                <option value="">Tümü</option>
                {mergedStaff.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.role}) — {u.email || u.id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-slate-500">Öğrenci</span>
            <select
              value={filterStudentId}
              onChange={(e) => setFilterStudentId(e.target.value)}
              className="border border-slate-200 rounded-lg px-3 py-2 min-w-[200px]"
            >
              <option value="">Tümü</option>
              {studentsForFilter.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-slate-500">Liste başlangıç</span>
            <input
              type="date"
              value={listRangeFrom}
              onChange={(e) => setListRangeFrom(e.target.value)}
              className="border border-slate-200 rounded-lg px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-slate-500">Liste bitiş</span>
            <input
              type="date"
              value={listRangeTo}
              onChange={(e) => setListRangeTo(e.target.value)}
              className="border border-slate-200 rounded-lg px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-slate-500">Platform</span>
            <select
              value={filterPlatform}
              onChange={(e) => setFilterPlatform(e.target.value)}
              className="border border-slate-200 rounded-lg px-3 py-2"
            >
              <option value="">Tümü</option>
              <option value="zoom">Zoom</option>
              <option value="meet">Google Meet</option>
              <option value="bbb">BigBlueButton</option>
              <option value="other">Diğer</option>
            </select>
          </label>
          <button
            type="button"
            onClick={() => {
              const ws = startOfWeek(calendarWeekAnchor);
              const we = addDays(ws, 6);
              setListRangeFrom(isoFromLocalDate(ws));
              setListRangeTo(isoFromLocalDate(we));
            }}
            className="px-3 py-2 rounded-lg border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50"
          >
            Görünen haftayı aralığa al
          </button>
          <button
            type="button"
            onClick={() => {
              void loadLessons();
              if (showAdminExtras) void loadSummary();
            }}
            className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
          >
            Uygula
          </button>
          <button
            type="button"
            onClick={() => {
              const staffMap = new Map(mergedStaff.map((u) => [u.id, u.name]));
              const rows = [...lessons]
                .filter((l) => l.status !== 'cancelled')
                .sort(
                  (a, b) =>
                    String(a.date).localeCompare(String(b.date)) || a.start_time.localeCompare(b.start_time)
                );
              const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
              doc.setFontSize(14);
              doc.text('Canlı özel ders programı', 14, 14);
              doc.setFontSize(10);
              doc.text(`Tarih aralığı: ${listRangeFrom} – ${listRangeTo}`, 14, 22);
              doc.setFontSize(8);
              let y = 30;
              const line = (parts: string[]) => {
                const t = parts.join('  |  ');
                const wrapped = doc.splitTextToSize(t, 270);
                for (const w of wrapped) {
                  if (y > 190) {
                    doc.addPage();
                    y = 14;
                  }
                  doc.text(w, 14, y);
                  y += 4;
                }
                y += 1;
              };
              line(['Tarih', 'Saat', 'Öğrenci', 'Öğretmen', 'Ders', 'Durum', 'Bağlantı']);
              doc.setFont('helvetica', 'bold');
              line(['—', '—', '—', '—', '—', '—', '—']);
              doc.setFont('helvetica', 'normal');
              for (const l of rows) {
                line([
                  l.date,
                  lessonTimeRange(l),
                  studentName(l.student_id),
                  staffMap.get(l.teacher_id) || l.teacher_id.slice(0, 8),
                  l.title || '',
                  l.status,
                  (l.meeting_link || '').slice(0, 80)
                ]);
              }
              if (rows.length === 0) {
                line(['Bu aralıkta ders yok.']);
              }
              doc.save(`canli-ozel-dersler-${listRangeFrom}_${listRangeTo}.pdf`);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700"
          >
            <FileDown className="w-4 h-4" />
            PDF liste
          </button>
          <button
            type="button"
            disabled={pdfSnapBusy}
            onClick={() => {
              void (async () => {
                const el = liveCalendarPdfRef.current;
                if (!el || weeklyLessonBuckets.length !== 7) return;
                setPdfSnapBusy(true);
                try {
                  const weekIsoSet = new Set(weeklyLessonBuckets.map((b) => b.key));
                  const staffMap = new Map(mergedStaff.map((u) => [u.id, u.name]));
                  const lessonLines = [...lessons]
                    .filter(
                      (l) =>
                        l.status !== 'cancelled' &&
                        weekIsoSet.has(String(l.date || '').slice(0, 10))
                    )
                    .sort(
                      (a, b) =>
                        String(a.date).localeCompare(String(b.date)) ||
                        a.start_time.localeCompare(b.start_time)
                    )
                    .map((l) => {
                      const tn = staffMap.get(l.teacher_id) || l.teacher_id.slice(0, 8);
                      const st =
                        l.status === 'scheduled'
                          ? 'Planlı'
                          : l.status === 'completed'
                            ? 'Tamamlandı'
                            : l.status;
                      return `${l.date} ${lessonTimeRange(l)} | ${studentName(l.student_id)} | ${l.title} | ${tn} | ${st}`;
                    });
                  const stu =
                    filterStudentId.trim() &&
                    studentsForFilter.find((s) => s.id === filterStudentId.trim());
                  await downloadCalendarPdfWithSnapshot({
                    calendarElement: el,
                    filename: `canli-ozel-ders-takvim-${weeklyLessonBuckets[0].key}_${weeklyLessonBuckets[6].key}.pdf`,
                    titleLine: 'Canlı özel ders — haftalık takvim',
                    subtitleLines: [
                      `Hafta: ${liveCalendarWeekRangeLabel}`,
                      stu ? `Öğrenci filtresi: ${stu.name}` : 'Tüm yetkili öğrenciler (filtreye göre)',
                      '1. sayfa: ekrandaki takvim görüntüsü. Sonrası: bu haftanın ders satırları.'
                    ],
                    listHeading: 'Ders listesi (bu hafta, metin)',
                    lessonLines:
                      lessonLines.length > 0
                        ? lessonLines
                        : ['Bu hafta görünen aralıkta planlı ders yok (takvim boş olabilir).'],
                    footerNote:
                      'Veli ve öğrenciyle paylaşabilirsiniz. Bağlantılar için uygulamadaki «Katıl» düğmesini kullanın.',
                    branding: {
                      institutionName: institution?.name || 'Kurum',
                      logoUrl: institution?.logo?.trim() || null,
                    }
                  });
                } catch (e) {
                  window.alert(e instanceof Error ? e.message : 'PDF oluşturulamadı');
                } finally {
                  setPdfSnapBusy(false);
                }
              })();
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border-2 border-emerald-500/80 bg-white text-emerald-800 text-sm font-semibold hover:bg-emerald-50 disabled:cursor-wait disabled:opacity-70"
          >
            {pdfSnapBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
            PDF görüntü + ders listesi
          </button>
          <button
            type="button"
            disabled={schedulePngBusy || !filterStudentId.trim() || hideCalendar}
            onClick={() => void runStudentSchedulePng('download')}
            title={
              filterStudentId.trim()
                ? 'Seçili öğrencinin haftalık ders programını yüksek çözünürlüklü PNG olarak indir'
                : 'PNG için önce öğrenci seçin'
            }
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border-2 border-indigo-500/80 bg-white text-indigo-800 text-sm font-semibold hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {schedulePngBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />}
            Ders Programını İndir (PNG)
          </button>
          <button
            type="button"
            disabled={schedulePngBusy || !filterStudentId.trim() || hideCalendar}
            onClick={() => void runStudentSchedulePng('copy')}
            title={
              filterStudentId.trim()
                ? 'Seçili öğrencinin program görselini panoya kopyala'
                : 'Kopyalamak için önce öğrenci seçin'
            }
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {schedulePngBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ClipboardCopy className="w-4 h-4" />}
            Görseli Kopyala
          </button>
        </div>
      )}

      {showAdminExtras && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
          <div className="px-4 py-3 border-b border-slate-100 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between bg-slate-50">
            <div className="flex items-start gap-2">
              <Clock className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-slate-800">Ders saati özeti (tamamlanan)</h2>
                <p className="text-xs text-slate-500">
                  Üstteki öğretmen ve öğrenci filtreleriyle; aşağıdaki özet tarih aralığında kayıtlı{' '}
                  <strong>tamamlanan</strong> derslerin toplam süresi. Faturalama ve kontrol için kullanın.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-slate-500">Özet başlangıç</span>
                <input
                  type="date"
                  value={summaryFrom}
                  onChange={(e) => setSummaryFrom(e.target.value)}
                  className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm bg-white"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                <span className="text-slate-500">Özet bitiş</span>
                <input
                  type="date"
                  value={summaryTo}
                  onChange={(e) => setSummaryTo(e.target.value)}
                  className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm bg-white"
                />
              </label>
              <button
                type="button"
                onClick={() => void loadSummary()}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
              >
                Özeti yenile
              </button>
            </div>
            {summaryLoading && <Loader2 className="w-4 h-4 animate-spin text-slate-400 sm:ml-auto" />}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2 font-medium">Öğretmen</th>
                  <th className="px-4 py-2 font-medium">Öğrenci</th>
                  <th className="px-4 py-2 font-medium text-right">Tamamlanan ders</th>
                  <th className="px-4 py-2 font-medium text-right">Toplam (saat)</th>
                  <th className="px-4 py-2 font-medium text-right text-slate-400">Dakika</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summaryRows.length === 0 && !summaryLoading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                      Bu filtrelere uygun tamamlanan ders kaydı yok veya henüz özet yüklenmedi.
                    </td>
                  </tr>
                ) : (
                  summaryRows.map((row) => (
                    <tr key={`${row.teacher_id}-${row.student_id}`} className="hover:bg-slate-50/80">
                      <td className="px-4 py-2.5 text-slate-900">{row.teacher_name}</td>
                      <td className="px-4 py-2.5 text-slate-900">{row.student_name}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{row.completed_lesson_count}</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-indigo-700 tabular-nums">
                        {row.total_hours.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-500 tabular-nums text-xs">
                        {row.total_minutes}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {formOpen && (
        <form
          onSubmit={handleCreate}
          className="bg-white rounded-xl border border-slate-200 p-6 space-y-4 shadow-sm"
        >
          <h2 className="text-lg font-semibold text-slate-800">Yeni canlı özel ders</h2>
          {showCreateTeacherPicker && (
            <label className="block text-sm">
              <span className="text-slate-600">Öğretmen (platform kullanıcısı)</span>
              <select
                required
                value={adminTeacherId}
                onChange={(e) => setAdminTeacherId(e.target.value)}
                className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2"
              >
                <option value="">Seçin</option>
                {mergedStaff.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} — {u.role}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block text-sm">
            <span className="text-slate-600">Öğrenci</span>
            <select
              required
              value={studentId}
              onChange={(e) => setStudentId(e.target.value)}
              className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2"
            >
              <option value="">Seçin</option>
              {sortedStudents.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="text-slate-600">Ders adı</span>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2"
              placeholder="Örn. Matematik tekrar"
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block text-sm">
              <span className="text-slate-600">Tarih</span>
              <input
                type="date"
                required
                value={dateStr}
                onChange={(e) => setDateStr(e.target.value)}
                className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2"
              />
            </label>
            <label className="block text-sm">
              <span className="text-slate-600">Başlangıç saati</span>
              <input
                type="time"
                required
                value={startTime.length > 5 ? startTime.slice(0, 5) : startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2"
              />
            </label>
            <label className="block text-sm">
              <span className="text-slate-600">Süre (dk)</span>
              <input
                type="number"
                min={15}
                step={5}
                value={durationMin}
                onChange={(e) => setDurationMin(Number(e.target.value))}
                className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2"
              />
            </label>
          </div>
          <BbbAutoLinkFieldHint
            id="live-lesson-meeting-link"
            value={meetingLink}
            onChange={setMeetingLink}
          />
          <p className="text-sm text-slate-600">
            {meetingLink.trim() ? (
              <>
                Algılanan platform:{' '}
                <strong className="text-indigo-700">{platformDraft}</strong>
              </>
            ) : (
              <>
                Bağlantı boş — BBB API etkinse platform:{' '}
                <strong className="text-indigo-700">bbb</strong> (otomatik)
              </>
            )}
          </p>
          <div className="rounded-lg border border-violet-100 bg-violet-50/50 p-4 space-y-3">
            <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
              <input
                type="checkbox"
                checked={lessonRecurrence}
                onChange={(e) => setLessonRecurrence(e.target.checked)}
                className="rounded border-slate-300"
              />
              Tekrarlayan ders (aynı bağlantı, haftalık veya 15 günde bir)
            </label>
            {lessonRecurrence ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">
                  <span className="text-slate-600">Sıklık</span>
                  <select
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2"
                    value={lessonIntervalDays}
                    onChange={(e) => setLessonIntervalDays(Number(e.target.value) as 7 | 15)}
                  >
                    <option value={7}>Her hafta (7 gün)</option>
                    <option value={15}>15 günde bir</option>
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="text-slate-600">Son tekrar tarihi (dahil)</span>
                  <input
                    type="date"
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2"
                    value={lessonRecurrenceUntil}
                    onChange={(e) => setLessonRecurrenceUntil(e.target.value)}
                  />
                </label>
              </div>
            ) : null}
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={createBusy}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 disabled:opacity-60"
            >
              {createBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              {lessonRecurrence ? 'Tekrarlayan seriyi oluştur' : 'Kaydet'}
            </button>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700"
            >
              Vazgeç
            </button>
          </div>
        </form>
      )}

      {error && (
        <div className="rounded-lg bg-red-50 text-red-800 px-4 py-3 text-sm border border-red-100">{error}</div>
      )}

            {!hideCalendar ? (
      <>
      {selectedFilterStudent ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-100 bg-indigo-50/70 px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-indigo-950 truncate">
              {selectedFilterStudent.name} — haftalık ders programı
            </p>
            <p className="text-xs text-indigo-800/80">
              Veliye gönderime uygun PNG: yalnızca program tablosu (düzenle/sil düğmeleri yok).
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={schedulePngBusy}
              onClick={() => void runStudentSchedulePng('download')}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60"
            >
              {schedulePngBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImageIcon className="h-3.5 w-3.5" />}
              Ders Programını İndir (PNG)
            </button>
            <button
              type="button"
              disabled={schedulePngBusy}
              onClick={() => void runStudentSchedulePng('copy')}
              className="inline-flex items-center gap-2 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-50 disabled:opacity-60"
            >
              {schedulePngBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
              Görseli Kopyala
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          Haftalık program PNG’si için yukarıdan bir öğrenci seçin.
        </div>
      )}
      <WeeklyLiveGridShell
        title="Haftalık canlı özel ders takvimi"
        subtitle="Sütunlar Pazartesi–Pazar (yerel tarih). WhatsApp hatırlatması: Meta şablonları lesson_reminder + lesson_reminder_parent; cron her 5 dk, varsayılan dersden en fazla 45 dk önce (LESSON_REMINDER_MAX_LEAD_MINUTES)."
        weekRangeLabel={liveCalendarWeekRangeLabel}
        loading={loading}
        onPrevWeek={() => setCalendarWeekAnchor((d) => addDays(d, -7))}
        onNextWeek={() => setCalendarWeekAnchor((d) => addDays(d, 7))}
        onThisWeek={() => setCalendarWeekAnchor(new Date())}
        legend={
          <>
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-semibold text-emerald-50 backdrop-blur-sm">
              <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-sm shadow-emerald-400/60" />
              Planlı özel ders
            </span>
            <span className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-white backdrop-blur-sm">
              <Move className="h-3.5 w-3.5 text-sky-300" aria-hidden />
              Alttaki listeden düzenle
            </span>
          </>
        }
        hint={
          showMobileLessonCalendar
            ? 'Gün seçin · Davet linki ile WhatsApp paylaşımı · Katıl ile bağlanın'
            : 'Kartlardan Katıl, Düzenle veya Sil; zaman ve bağlantı düzenlemesi için «Düzenle» ile formu açın. «PDF görüntü + ders listesi» önce takvim görüntüsü, sonraki sayfada bu haftanın derslerini metin yazar.'
        }
      >
        {showMobileLessonCalendar ? (
          <ClassLiveStudentMobileCalendar
            weekColumnDates={weekColumnDates}
            weekSessions={privateMobileSessions}
            classSlots={[]}
            teacherCandidates={mergedStaff.map((u) => ({ id: u.id, name: u.name }))}
            formatDateDots={formatDdMmYyyyDotsGrid}
            dowFromIso={dowSlotFromIso}
            todayIso={todayLocalIso()}
            onJoinSession={(s) => {
              const lesson = lessons.find((l) => l.id === s.id);
              if (lesson) void joinLiveLesson(lesson);
            }}
            onCopyGuestLink={(s) => {
              const lesson = lessons.find((l) => l.id === s.id);
              if (lesson) void copyLessonShareLink(lesson);
            }}
          />
        ) : (
        <div ref={liveCalendarPdfRef} className="overflow-x-auto p-2 sm:p-3">
          <table className="w-full min-w-[900px] border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-white">
                <th className="w-14 min-w-[3.5rem] bg-slate-100 px-2 py-3 text-left text-[10px] font-bold uppercase tracking-wide text-slate-500">
                  Saat
                </th>
                {weeklyLessonBuckets.map((slot) => {
                  const isToday = slot.key === todayLocalIso();
                  const dmy = formatDdMmYyyyDotsGrid(slot.key);
                  return (
                    <th
                      key={slot.key}
                      className={`px-2 py-3 text-left align-bottom ${
                        isToday
                          ? 'border-x border-t border-amber-300/90 bg-gradient-to-b from-amber-100 to-amber-50/90 shadow-[inset_0_2px_0_0_rgba(251,191,36,0.65)]'
                          : 'border-t border-slate-100 bg-slate-50/90'
                      }`}
                    >
                      <div className={`text-[11px] font-bold ${isToday ? 'text-amber-950' : 'text-slate-700'}`}>
                        {slot.shortDow}
                      </div>
                      <div
                        className={`mt-0.5 text-[10px] font-semibold tabular-nums ${isToday ? 'text-amber-900/85' : 'text-slate-500'}`}
                      >
                        {dmy}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="bg-white">
              {[...Array.from({ length: 14 }, (_, i) => 10 + i), 0, 1].map((hour) => {
                const label = `${String(hour).padStart(2, '0')}:00`;
                return (
                  <tr key={hour} className="border-t border-slate-100/90 transition-colors hover:bg-slate-50/50">
                    <td className="bg-slate-50 px-2 py-2 text-right font-mono text-[11px] font-semibold tabular-nums text-slate-600">
                      {label}
                    </td>
                    {weeklyLessonBuckets.map((slot) => {
                      const hourItems = slot.items.filter(
                        (x) => Number(String(x.start_time || '00:00').slice(0, 2)) === hour
                      );
                      const colToday = slot.key === todayLocalIso();
                      return (
                        <td
                          key={`${slot.key}-${hour}`}
                          className={`align-top p-1.5 min-h-[52px] ${colToday ? 'bg-amber-50/55' : ''}`}
                        >
                          <div className="flex flex-col gap-1.5">
                            {hourItems.map((lesson) => {
                              const accent = liveSubjectAccent(lesson.title);
                              const canJoin =
                                lesson.status === 'scheduled' &&
                                (Boolean(lessonJoinUrl(lesson)) ||
                                  shouldUsePanelBbbJoin(lesson) ||
                                  lesson.platform === 'bbb');
                              return (
                                <div
                                  key={lesson.id}
                                  className={`rounded-xl border border-y border-r border-slate-200/80 px-2 py-2 shadow-md ${accent.leftBar} ${accent.bg} ${accent.glow}`}
                                >
                                  <div className="flex gap-1.5">
                                    <GripVertical
                                      className="mt-0.5 h-4 w-4 shrink-0 text-slate-400"
                                      aria-hidden
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <p className={`text-[12px] font-bold leading-snug ${accent.title}`}>
                                          {lesson.title}
                                        </p>
                                        {lesson.status === 'scheduled' ? (
                                          <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-emerald-800 ring-1 ring-emerald-400/40">
                                            Planlı
                                          </span>
                                        ) : null}
                                      </div>
                                      <p className="mt-0.5 text-[11px] font-medium text-slate-700">
                                        {studentName(lesson.student_id)}
                                      </p>
                                      <p className="text-[10px] tabular-nums text-slate-500">{lessonTimeRange(lesson)}</p>
                                    </div>
                                  </div>
                                  <div className="mt-2 flex flex-wrap gap-1 calendar-pdf-hide-ui">
                                    {lesson.status === 'scheduled' ? (
                                      <button
                                        type="button"
                                        onClick={() => void copyLessonShareLink(lesson)}
                                        className="inline-flex items-center gap-1 rounded-lg border border-violet-300 bg-white px-2 py-1 text-[10px] font-semibold text-violet-700 shadow-sm hover:bg-violet-50 touch-manipulation"
                                      >
                                        <Copy className="h-3 w-3" aria-hidden />
                                        Davet linki
                                      </button>
                                    ) : null}
                                    {canJoin ? (
                                      <button
                                        type="button"
                                        onClick={() => void joinLiveLesson(lesson)}
                                        className="rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-2 py-1 text-[10px] font-semibold text-white shadow-sm hover:brightness-110"
                                      >
                                        Katıl
                                      </button>
                                    ) : null}
                                    <button
                                      type="button"
                                      onClick={() => openEdit(lesson)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-white px-2 py-1 text-[10px] font-semibold text-indigo-700 shadow-sm hover:bg-indigo-50"
                                    >
                                      <Pencil className="h-3 w-3" />
                                      Düzenle
                                    </button>
                                    {lesson.status === 'scheduled' ? (
                                      <button
                                        type="button"
                                        onClick={() => requestDeleteLesson(lesson)}
                                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2 py-1 text-[10px] font-semibold text-red-700 hover:bg-red-50"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                        Sil
                                      </button>
                                    ) : null}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        )}
      </WeeklyLiveGridShell>
      </>
      ) : null}

      {pendingDeleteLesson ? (
        <AppModal
          open
          onClose={() => (deleteLessonBusy ? undefined : setPendingDeleteLesson(null))}
          panelClassName="max-w-md"
        >
          <AppModalHeader>
            <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
              <Trash2 className="h-5 w-5 text-red-600" />
              Dersi sil
            </h3>
            <button
              type="button"
              className="text-sm text-slate-500 hover:text-slate-800 disabled:opacity-50"
              disabled={deleteLessonBusy}
              onClick={() => setPendingDeleteLesson(null)}
            >
              Kapat
            </button>
          </AppModalHeader>
          <AppModalBody className="space-y-3">
            <p className="text-sm text-slate-700">
              <span className="font-semibold">{pendingDeleteLesson.lesson.title || 'Ders'}</span>
              {' · '}
              {formatDdMmYyyyDotsGrid(pendingDeleteLesson.lesson.date)}
              {' · '}
              {String(pendingDeleteLesson.lesson.start_time || '').slice(0, 5)}
            </p>
            <p className="text-sm text-slate-600">
              Bu ders {pendingDeleteLesson.peerCount} planlı oturumluk tekrarlayan serinin parçası. Ne
              silmek istediğinizi seçin:
            </p>
          </AppModalBody>
          <AppModalFooter>
            <div className="flex w-full flex-col gap-2">
              <button
                type="button"
                disabled={deleteLessonBusy}
                onClick={() => void executeDeleteLesson(pendingDeleteLesson.lesson, 'single')}
                className="min-h-[44px] rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {deleteLessonBusy ? 'Siliniyor…' : 'Sadece bu periyodu sil'}
              </button>
              <button
                type="button"
                disabled={deleteLessonBusy}
                onClick={() => void executeDeleteLesson(pendingDeleteLesson.lesson, 'series')}
                className="min-h-[44px] rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-800 hover:bg-red-50 disabled:opacity-60"
              >
                Tüm planlı oturumları sil ({pendingDeleteLesson.peerCount})
              </button>
              <button
                type="button"
                disabled={deleteLessonBusy}
                onClick={() => setPendingDeleteLesson(null)}
                className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                Vazgeç
              </button>
            </div>
          </AppModalFooter>
        </AppModal>
      ) : null}

      {editingLesson ? (
        <AppModal open onClose={() => setEditingLesson(null)} panelClassName="max-w-lg">
          <AppModalHeader>
            <h2 className="text-lg font-semibold text-slate-800 flex items-center gap-2">
              <Pencil className="w-5 h-5 text-indigo-600" />
              Dersi düzenle
            </h2>
            <button
              type="button"
              onClick={() => setEditingLesson(null)}
              className="text-sm text-slate-500 hover:text-slate-800"
            >
              Kapat
            </button>
          </AppModalHeader>
          <AppModalBody className="space-y-4">
            {editingLesson.status !== 'scheduled' ? (
              <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                Bu ders tamamlanmış veya iptal edilmiş. Tarih ve süre değiştirilemez; başlık ve toplantı bağlantısını
                güncelleyebilirsiniz.
              </p>
            ) : (
              <p className="text-sm text-slate-600">
                Planlanmış ders: tarih, saat, süre, öğretmen ve bağlantıyı değiştirebilirsiniz.
              </p>
            )}
            {editingLesson.series_id && editingSeriesPeerCount > 1 ? (
              <fieldset className="space-y-2 rounded-lg border border-violet-200 bg-violet-50/50 p-3">
                <legend className="px-1 text-sm font-medium text-violet-900">Düzenleme kapsamı</legend>
                <label className="flex cursor-pointer items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="lessonEditScope"
                    checked={editApplyScope === 'single'}
                    onChange={() => setEditApplyScope('single')}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium text-slate-800">Yalnızca bu ders</span>
                    <span className="block text-xs text-slate-500">
                      {new Date(editingLesson.date + 'T12:00:00').toLocaleDateString('tr-TR')} tarihli oturum
                    </span>
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="lessonEditScope"
                    checked={editApplyScope === 'series'}
                    onChange={() => setEditApplyScope('series')}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium text-slate-800">
                      Tüm planlı seri ({editingSeriesPeerCount} ders)
                    </span>
                    <span className="block text-xs text-slate-500">
                      Başlık, saat, süre, öğretmen ve bağlantı tüm planlı oturumlara uygulanır; her dersin tarihi ayrı kalır.
                    </span>
                  </span>
                </label>
              </fieldset>
            ) : null}
            {showEditTeacherPicker ? (
              <label className="block text-sm">
                <span className="text-slate-600">Öğretmen (platform kullanıcısı)</span>
                <select
                  disabled={editingLesson.status !== 'scheduled'}
                  value={editTeacherId}
                  onChange={(e) => setEditTeacherId(e.target.value)}
                  className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 disabled:bg-slate-100"
                >
                  {editTeacherOptions.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                      {u.email ? ` (${u.email})` : ''}
                    </option>
                  ))}
                </select>
                {editingLesson.status !== 'scheduled' ? (
                  <span className="mt-1 block text-xs text-slate-500">
                    Tamamlanmış veya iptal derslerde öğretmen değişmez.
                  </span>
                ) : null}
              </label>
            ) : (
              <p className="text-xs text-slate-500">
                Öğretmen: {mergedStaff.find((u) => u.id === editingLesson.teacher_id)?.name || editingLesson.teacher_id}
              </p>
            )}
            <label className="block text-sm">
              <span className="text-slate-600">Ders adı</span>
              <input
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2"
              />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="block text-sm">
                <span className="text-slate-600">Tarih</span>
                <input
                  type="date"
                  disabled={editingLesson.status !== 'scheduled'}
                  value={editDateStr}
                  onChange={(e) => setEditDateStr(e.target.value)}
                  className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 disabled:bg-slate-100"
                />
              </label>
              <label className="block text-sm">
                <span className="text-slate-600">Başlangıç</span>
                <input
                  type="time"
                  disabled={editingLesson.status !== 'scheduled'}
                  value={editStart.length > 5 ? editStart.slice(0, 5) : editStart}
                  onChange={(e) => setEditStart(e.target.value)}
                  className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 disabled:bg-slate-100"
                />
              </label>
              <label className="block text-sm">
                <span className="text-slate-600">Süre (dk)</span>
                <input
                  type="number"
                  min={15}
                  step={5}
                  disabled={editingLesson.status !== 'scheduled'}
                  value={editDuration}
                  onChange={(e) => setEditDuration(Number(e.target.value))}
                  className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2 disabled:bg-slate-100"
                />
              </label>
            </div>
            <BbbAutoLinkFieldHint
              id="live-lesson-edit-meeting-link"
              value={editMeetingLink}
              onChange={setEditMeetingLink}
            />
          </AppModalBody>
          <AppModalFooter>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:gap-2">
              <button
                type="button"
                onClick={() => setEditingLesson(null)}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-200 text-slate-700"
              >
                Vazgeç
              </button>
              <button
                type="button"
                disabled={editBusy}
                onClick={() => void saveEdit()}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 disabled:opacity-60"
              >
                {editBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                Kaydet
              </button>
            </div>
          </AppModalFooter>
        </AppModal>
      ) : null}

      <div className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-800 flex items-center gap-2">
          Ders listesi
          {loading && <Loader2 className="w-4 h-4 animate-spin text-slate-400" />}
        </h2>
        <p className="text-xs text-slate-500">
          Tekrarlayan seriler tek satırda toplanır; ayrıntı için açın. Takvim yukarıda haftalıktır.
        </p>
        {lessons.length === 0 && !loading && (
          <p className="text-slate-500 text-sm">Henüz planlanmış canlı özel ders yok.</p>
        )}
        <div className="space-y-3">
          {lessonListGroups.groups.map((g) => (
            <details
              key={g.seriesId}
              className="border border-violet-200 rounded-xl bg-violet-50/40 overflow-hidden"
            >
              <summary className="cursor-pointer px-4 py-3 flex flex-wrap items-center justify-between gap-2 list-none [&::-webkit-details-marker]:hidden text-sm">
                <span>
                  <span className="font-semibold text-violet-800">↻ {g.intervalLabel}</span>
                  <span className="text-slate-800"> · {studentName(g.first.student_id)} — {g.first.title}</span>
                  <span className="text-slate-500"> ({g.items.length} ders)</span>
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    void deleteLessonSeries(g.seriesId);
                  }}
                  className="text-xs text-red-600 hover:underline"
                >
                  Seriyi sil
                </button>
              </summary>
              <div className="px-3 pb-3 space-y-2 border-t border-violet-100">
                {g.items.map((lesson) => (
                  <LiveLessonCard
                    key={lesson.id}
                    lesson={lesson}
                    studentName={studentName(lesson.student_id)}
                    joinAsModerator
                    onCopy={() => void copyLessonShareLink(lesson)}
                    onJoin={() => void joinLiveLesson(lesson)}
                    onMarkComplete={
                      lesson.status === 'scheduled'
                        ? () => void patchStatus(lesson.id, 'completed')
                        : undefined
                    }
                    extraActions={
                      <div className="flex flex-col items-end gap-1.5">
                        <div className="flex flex-wrap gap-2 justify-end">
                          <button
                            type="button"
                            onClick={() => openEdit(lesson)}
                            className="text-xs font-medium text-indigo-600 hover:underline"
                          >
                            Düzenle
                          </button>
                          <button
                            type="button"
                            onClick={() => requestDeleteLesson(lesson)}
                            className="text-xs font-medium text-red-600 hover:underline"
                          >
                            Sil
                          </button>
                        </div>
                        {lesson.status === 'scheduled' ? (
                          <button
                            type="button"
                            onClick={() => void patchStatus(lesson.id, 'cancelled')}
                            className="text-xs text-slate-500 hover:underline"
                          >
                            İptal et
                          </button>
                        ) : null}
                      </div>
                    }
                  />
                ))}
              </div>
            </details>
          ))}
          {lessonListGroups.singles.map((lesson) => (
            <LiveLessonCard
              key={lesson.id}
              lesson={lesson}
              studentName={studentName(lesson.student_id)}
              joinAsModerator
              onCopy={() => void copyLessonShareLink(lesson)}
              onJoin={() => void joinLiveLesson(lesson)}
              onMarkComplete={
                lesson.status === 'scheduled'
                  ? () => void patchStatus(lesson.id, 'completed')
                  : undefined
              }
              extraActions={
                <div className="flex flex-col items-end gap-1.5">
                  <div className="flex flex-wrap gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => openEdit(lesson)}
                      className="text-xs font-medium text-indigo-600 hover:underline"
                    >
                      Düzenle
                    </button>
                    <button
                      type="button"
                      onClick={() => requestDeleteLesson(lesson)}
                      className="text-xs font-medium text-red-600 hover:underline"
                    >
                      Sil
                    </button>
                  </div>
                  {lesson.status === 'scheduled' ? (
                    <button
                      type="button"
                      onClick={() => void patchStatus(lesson.id, 'cancelled')}
                      className="text-xs text-slate-500 hover:underline"
                    >
                      İptal et
                    </button>
                  ) : null}
                </div>
              }
            />
          ))}
        </div>
      </div>
    </div>
  );
}
