import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useHomeworkModule } from '../features/homework/useHomeworkModule';
import HomeworkQuickModal from '../features/homework/HomeworkQuickModal';
import HomeworkCheckModal from '../features/homework/HomeworkCheckModal';
import { useAuth } from '../context/AuthContext';
import { useApp } from '../context/AppContext';
import { apiFetch } from '../lib/session';
import type { Student } from '../types';
import { resolveStudentRecordId } from '../lib/coachResolve';
import {
  guestSourceLabel,
  markGuest,
  unmarkGuest,
  type SessionGuest
} from '../lib/classSessionGuestsApi';
import StudentLiveLessonsPanel from '../components/liveLessons/StudentLiveLessonsPanel';
import TeacherReviewModal from '../components/teacher/TeacherReviewModal';
import { WeeklyLiveGridShell } from '../components/liveLessons/WeeklyLiveGridShell';
import { ClassLiveStudentMobileCalendar } from '../components/liveLessons/ClassLiveStudentMobileCalendar';
import { liveSubjectAccent } from '../components/liveLessons/liveSubjectAccent';
import { userHasAnyRole, userRoleTags } from '../config/rolePermissions';
import { useStudentMobileShell } from '../hooks/useStudentMobileShell';
import { isUuid } from '../utils/uuid';
import { resolveStudentInList } from '../lib/classLiveBranchUtils';
import { GripVertical, KeyRound, Loader2, Pencil, PlayCircle, Trash2, FileDown, Bell, MapPin, Star } from 'lucide-react';
import BbbAutoLinkFieldHint from '../components/liveLessons/BbbAutoLinkFieldHint';
import { isBbbJoinUrl, canShowSessionGuestInvite, hasClassSessionRecordingAccess, isBbbPlaybackUrl, needsBbbJoinFlow, displayMeetingLinkForRow, meetingLinkForSave, shouldSkipClassLessonReminder, shouldUsePanelBbbJoin, isExternalMeetingPlatform, lessonJoinUrl } from '../lib/liveLessonUtils';
import { openBbbJoin, openBbbRecording } from '../lib/bbbJoin';
import EduPostLessonHomeworkModal, {
  consumePostLessonHomeworkPrompt,
  markPostLessonHomeworkPrompt
} from '../components/eduPanel/EduPostLessonHomeworkModal';
import ClassLiveClassManager from '../components/liveLessons/ClassLiveClassManager';
import DeletedClassesPanel from '../components/liveLessons/DeletedClassesPanel';
import ProgramManagerPanel from '../components/programs/ProgramManagerPanel';
import { fetchEduPrograms, type EduProgram } from '../lib/eduPrograms';
import { useProgramInstitutionId } from '../hooks/useProgramGroups';
import ClassLivePresenceModal from '../components/liveLessons/ClassLivePresenceModal';
import {
  CLASS_LIVE_PRESENCE_ENABLED,
  type ClassLivePresenceModalKind
} from '../lib/classLivePresence';
import { useClassLivePresence } from '../hooks/useClassLivePresence';
import { classIdsInLivePresenceWindow } from '../lib/classLiveWindow';
import { copyGuestJoinShareText, copyExternalMeetingShareText, tryCopyExternalMeetingFromRow } from '../lib/bbbGuestJoin';
import { toast } from 'sonner';
import { isEtutSubject, startEtutSession } from '../lib/etutSession';
import { primary4567ZoomIfApplicable } from '../lib/primary4567Zoom';
import { useRecordingUnavailableAlert, recordingUnavailableText } from '../hooks/useRecordingUnavailableAlert';
import {
  AppModal,
  AppModalBody,
  AppModalFooter,
  AppModalHeader
} from '../components/ui/AppModal';
import { SolutionLessonStudentActions } from '../components/solutionAppointments/SolutionLessonStudentActions';
import { inferSessionBatchPeers } from '../lib/classSessionBatchPeers';
import { isSolutionLessonSubject } from '../lib/solutionAppointments/utils';
import {
  downloadShareableWeekCalendarPdf,
  type ShareableWeekCard,
  type WeekGridColumn
} from '../lib/pdfLiveWeekGrid';
import { downloadBrandedClassSchedulePng } from '../lib/classScheduleBrandedPng';
import { mergeWeeklyAndSessionSlots } from '../lib/classSchedulePngSlots.js';
import { useCoachLessonsMeetingsLock } from '../lib/coachLessonsLock';
import { CoachLessonsLockBanner } from '../components/coach/CoachLessonsLockBanner';
import { GecmisHaftaUyarisi } from '../components/liveLessons/GecmisHaftaUyarisi';
import ClassLessonTopicCheckpointModal, {
  type TopicCheckpointSessionContext
} from '../components/liveLessons/ClassLessonTopicCheckpointModal';
import {
  ClassLessonTopicCheckpoint,
  fetchCheckpointsForSessions,
  fetchLatestTopicCheckpoint,
  formatCheckpointSummary
} from '../lib/classLessonTopicCheckpointApi';
import {
  filterSameLessonDaySessions
} from '../lib/classLessonConsecutiveSessions';

type ClassRow = {
  id: string;
  name: string;
  class_level?: string | null;
  /** Öğrenci `school` alanıyla eşleşen şube (örn. A) */
  branch?: string | null;
  /** Eğitim programı (edu_programs.id) — Program → Seviye → Şube/Grup */
  program_id?: string | null;
  description?: string | null;
  teacher_ids: string[];
  student_ids: string[];
  student_subjects?: Record<string, string[]>;
};

type SlotRow = {
  id: string;
  class_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  subject: string;
  teacher_id: string;
  /** API: users tablosundan (öğrenci /api/users kullanmadan gösterim için) */
  teacher_name?: string;
  meeting_link: string;
  join_link?: string;
  homework?: string | null;
};
type TeacherOption = { id: string; name: string };
type SessionRow = {
  id: string;
  class_id: string;
  lesson_date: string;
  start_time: string;
  end_time: string;
  subject: string;
  teacher_id: string;
  teacher_name?: string;
  meeting_link: string;
  join_link?: string;
  recording_link?: string | null;
  bbb_meeting_id?: string | null;
  status: string;
  homework?: string | null;
  reminder_sent?: boolean;
  schedule_batch_id?: string | null;
};

function normalizeSessionTime(t: string): string {
  return String(t || '').slice(0, 8);
}

const DAY_LABELS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

function isoFromLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

function parseIsoLocal(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Pazartesi–Pazar haftasında Pazartesi (yerel tarih) */
function mondayIsoContaining(isoAnchor?: string): string {
  const base = isoAnchor ? parseIsoLocal(isoAnchor) : new Date();
  const x = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const jsDay = x.getDay();
  const diff = jsDay === 0 ? -6 : 1 - jsDay;
  x.setDate(x.getDate() + diff);
  return isoFromLocalDate(x);
}

function addDaysIso(iso: string, delta: number): string {
  const d = parseIsoLocal(iso);
  d.setDate(d.getDate() + delta);
  return isoFromLocalDate(d);
}

function formatDdMmYyyyDots(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

/** Pazartesi=1 … Pazar=7 (sunucudaki slot day_of_week ile uyumlu) */
function dowSlotFromIso(iso: string): number {
  const d = parseIsoLocal(iso);
  const day = d.getDay();
  return day === 0 ? 7 : day;
}

const todayIso = () => isoFromLocalDate(new Date());

function clockMinutes(hm: string): number | null {
  const p = String(hm || '').slice(0, 5).split(':');
  const h = Number(p[0]);
  const m = Number(p[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

function liveAttendanceNote(live: { provider?: string; running?: boolean; note?: string } | null): string {
  if (!live) return '';
  const note = String(live.note || '');
  if (note === 'zoom_not_configured' || note === 'zoom_auth_failed') {
    return 'Zoom listesi okunamadı (hesap bağlı değil). Katılımı elle işaretleyin. Mesaj, onaydan sonra gider.';
  }
  if (note === 'zoom_dashboard_unavailable') {
    return 'Zoom canlı listesi bu hesapta açık değil. Katılımı elle işaretleyin. Mesaj, onaydan sonra gider.';
  }
  if (!live.running) {
    if (live.provider === 'zoom') {
      return 'Zoom odası şu an açık görünmüyor. Liste elle doldurulur. Mesaj, onaydan sonra gider.';
    }
    if (live.provider === 'bbb') {
      return 'BigBlueButton odası şu an açık görünmüyor. Liste elle doldurulur. Mesaj, onaydan sonra gider.';
    }
    return 'Canlı oda bulunamadı. Katılımı elle işaretleyin. Mesaj, onaydan sonra gider.';
  }
  const from = live.provider === 'zoom' ? 'Zoom' : 'BigBlueButton';
  return `${from} odasındaki katılım ve kamera dolduruldu. İzinli ve sizin işaretledikleriniz duruyor. Ortak Zoom’da başka sınıf görünürse misafir işaretini kaldırın. Mesaj, onaydan sonra gider.`;
}


/** Etüt dersleri öğretmen seçmeden eklenebilir. */
const etutDersiMi = (ders: string) => /ET[ÜU]T/.test(String(ders || '').toLocaleUpperCase('tr-TR'));

export default function ClassLiveLessons() {
  const { effectiveUser } = useAuth();
  const { students, teacherScopeStudents, institution, activeInstitutionId, coaches } = useApp();
  const [searchParams] = useSearchParams();
  const roleTags = useMemo(() => userRoleTags(effectiveUser), [effectiveUser]);
  const classLessonStudents = useMemo(
    () => (roleTags.includes('teacher') ? teacherScopeStudents : students),
    [roleTags, teacherScopeStudents, students]
  );
  const safeStudents = Array.isArray(classLessonStudents) ? classLessonStudents : [];
  const role = String(effectiveUser?.role || '');
  const actorUserId = String(effectiveUser?.id || '');
  const canManageClasses = userHasAnyRole(effectiveUser, ['admin', 'super_admin', 'coach']);
  /** Grup sınıfı silme yalnız yönetici yetkisinde — koç silemez (11 B vakası) */
  const canDeleteClasses = userHasAnyRole(effectiveUser, ['admin', 'super_admin']);
  const programInstId = useProgramInstitutionId();
  const [eduPrograms, setEduPrograms] = useState<EduProgram[]>([]);
  const [eduProgramsSetupRequired, setEduProgramsSetupRequired] = useState(false);
  const loadEduPrograms = useCallback(async () => {
    if (!canManageClasses) return;
    try {
      const r = await fetchEduPrograms(programInstId || null);
      setEduPrograms(r.programs);
      setEduProgramsSetupRequired(r.setupRequired);
    } catch {
      setEduPrograms([]);
    }
  }, [canManageClasses, programInstId]);
  useEffect(() => {
    void loadEduPrograms();
  }, [loadEduPrograms]);
  const canOpenSchedulePlanner = role === 'admin' || role === 'super_admin';
  const canManageSlots = canManageClasses || role === 'teacher' || userHasAnyRole(effectiveUser, ['teacher']);
  const isTeacherView = userHasAnyRole(effectiveUser, ['teacher']);
  const canViewPaymentSummary = role === 'admin' || role === 'super_admin';

  /**
   * Sınıf üye seçici: koç, /api/students'ta yalnız kendi öğrencilerini görür. Sınıfa
   * diğer öğrencileri ekleyebilmesi (ve düzenlerken listede görünmeyen mevcut üyelerin
   * silinmemesi) için kurumdaki aktif öğrenciler ayrıca yüklenir.
   */
  const needsInstitutionPicker =
    canManageClasses && !userHasAnyRole(effectiveUser, ['admin', 'super_admin']);
  const [pickerExtraStudents, setPickerExtraStudents] = useState<Student[]>([]);
  /**
   * Yönetici dahil herkes için form açılırken de çağrılır: öğrenci listesi oturum başında bir
   * kez yüklendiğinden, sonradan kaydolan öğrenci sayfa yenilenmeden seçicide görünmüyordu.
   */
  const pickerRequestRef = useRef(0);
  const loadPickerStudents = useCallback(async () => {
    if (!canManageClasses) return;
    const requestId = ++pickerRequestRef.current;
    try {
      const qs = new URLSearchParams({ op: 'class-student-candidates' });
      if (programInstId) qs.set('institution_id', programInstId);
      const res = await apiFetch(`/api/class-live-lessons?${qs.toString()}`);
      if (!res.ok) return;
      const j = (await res.json().catch(() => ({}))) as {
        data?: { id: string; name: string; class_level: string | null; school: string | null; institution_id: string | null }[];
      };
      if (requestId !== pickerRequestRef.current) return;
      setPickerExtraStudents(
        (j.data || []).map(
          (r) =>
            ({
              id: r.id,
              name: r.name,
              classLevel: r.class_level ?? '',
              school: r.school ?? '',
              institutionId: r.institution_id ?? undefined
            }) as unknown as Student
        )
      );
    } catch {
      /* liste yüklenemezse mevcut kapsam kullanılır */
    }
  }, [canManageClasses, programInstId]);
  useEffect(() => {
    // Kurum değişince eski kurumun adayları kalmasın
    setPickerExtraStudents([]);
    if (needsInstitutionPicker) void loadPickerStudents();
    return () => {
      pickerRequestRef.current += 1;
    };
  }, [needsInstitutionPicker, loadPickerStudents]);
  const classManagerStudents = useMemo(() => {
    if (!pickerExtraStudents.length) return safeStudents;
    const seen = new Set(safeStudents.map((s) => s.id));
    return [...safeStudents, ...pickerExtraStudents.filter((s) => !seen.has(s.id))];
  }, [safeStudents, pickerExtraStudents]);
  const isStudentView = role.toLowerCase() === 'student';
  const canShareGuestInvite = userHasAnyRole(effectiveUser, ['super_admin', 'admin', 'coach', 'teacher']);
  const studentMobileShell = useStudentMobileShell();
  const [isNarrowViewport, setIsNarrowViewport] = useState(() =>
    typeof window !== 'undefined' ? !window.matchMedia('(min-width: 1024px)').matches : true
  );
  const [isCompactMobile, setIsCompactMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 767px)').matches : false
  );

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsNarrowViewport(!mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsCompactMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const showMobileCalendar =
    isNarrowViewport ||
    (isStudentView && (studentMobileShell || isCompactMobile));

  const resolvedStudentId = useMemo(() => {
    const sid =
      resolveStudentRecordId('student', effectiveUser?.studentId, effectiveUser?.email, safeStudents)?.trim() ||
      effectiveUser?.studentId?.trim() ||
      '';
    return isStudentView ? sid : '';
  }, [isStudentView, effectiveUser?.studentId, effectiveUser?.email, safeStudents]);

  const studentAppointmentDefaults = useMemo(() => {
    if (!resolvedStudentId) return { name: effectiveUser?.name || '', class_level: '' };
    const st = safeStudents.find((x) => x.id === resolvedStudentId);
    return {
      name: st?.name || effectiveUser?.name || '',
      class_level: st?.class_level || st?.school || ''
    };
  }, [resolvedStudentId, safeStudents, effectiveUser?.name]);

  /** Öğrenci: grup takvimi | birebir canlı dersler */
  type StudentScheduleTab = 'group' | 'private';
  const [studentScheduleTab, setStudentScheduleTab] = useState<StudentScheduleTab>('group');
  /** ?tab=private (ör. Junior VIP yalnız birebir ders bulduğunda) → Canlı özel derslerim sekmesi */
  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'private' || t === 'group') setStudentScheduleTab(t);
  }, [searchParams]);

  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [slots, setSlots] = useState<SlotRow[]>([]);
  const [selectedClassId, setSelectedClassId] = useState(() => {
    const cid = String(typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('class_id') || '' : '').trim();
    return cid;
  });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { showRecordingUnavailable, recordingAlertModal } = useRecordingUnavailableAlert();
  const [loading, setLoading] = useState(false);
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [teacherOptions, setTeacherOptions] = useState<TeacherOption[]>([]);

  const [slotDay, setSlotDay] = useState(1);
  const [slotHour, setSlotHour] = useState(10);
  const [slotMinute, setSlotMinute] = useState(0);
  const [slotSubject, setSlotSubject] = useState('');
  const [slotTeacherId, setSlotTeacherId] = useState('');
  const [slotMeetingLink, setSlotMeetingLink] = useState('');

  const [calendarWeekMondayIso, setCalendarWeekMondayIso] = useState(() => {
    const week = String(typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('week') || '' : '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(week)) return mondayIsoContaining(week);
    return mondayIsoContaining();
  });
  const [weekSessions, setWeekSessions] = useState<SessionRow[]>([]);
  const [reviewSession, setReviewSession] = useState<SessionRow | null>(null);
  const [reviewedClassSessionIds, setReviewedClassSessionIds] = useState<Set<string>>(() => new Set());
  const [batchSessionsPool, setBatchSessionsPool] = useState<SessionRow[]>([]);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [checkpointsBySession, setCheckpointsBySession] = useState<Record<string, ClassLessonTopicCheckpoint>>({});
  const [priorCheckpointBySession, setPriorCheckpointBySession] = useState<
    Record<string, ClassLessonTopicCheckpoint | null>
  >({});
  const [topicCheckpointModal, setTopicCheckpointModal] = useState<{
    session: TopicCheckpointSessionContext;
    initial?: ClassLessonTopicCheckpoint | null;
  } | null>(null);
  const [postLessonHwOpen, setPostLessonHwOpen] = useState(false);
  const classCalendarPdfRef = useRef<HTMLDivElement>(null);
  const [classPdfSnapBusy, setClassPdfSnapBusy] = useState(false);
  const [classPngBusy, setClassPngBusy] = useState(false);

  const canViewLivePresence = !isStudentView;
  const [todaySessionsForPresence, setTodaySessionsForPresence] = useState<SessionRow[]>([]);

  const loadTodaySessionsForPresence = useCallback(async () => {
    if (!canViewLivePresence || !classes.length) {
      setTodaySessionsForPresence([]);
      return;
    }
    try {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });
      const qs = new URLSearchParams({ scope: 'sessions', from: today, to: today });
      const rawInst =
        role === 'super_admin' || role === 'admin'
          ? String(activeInstitutionId || institution?.id || '').trim()
          : String(effectiveUser?.institution_id || activeInstitutionId || institution?.id || '').trim();
      if (isUuid(rawInst)) qs.set('institution_id', rawInst);
      const res = await apiFetch(`/api/class-live-lessons?${qs.toString()}`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTodaySessionsForPresence([]);
        return;
      }
      setTodaySessionsForPresence(Array.isArray(j.data) ? (j.data as SessionRow[]) : []);
    } catch {
      setTodaySessionsForPresence([]);
    }
  }, [
    canViewLivePresence,
    classes.length,
    role,
    activeInstitutionId,
    institution?.id,
    effectiveUser?.institution_id
  ]);

  useEffect(() => {
    if (!canViewLivePresence) return;
    void loadTodaySessionsForPresence();
    let cancelled = false;
    let timer: number | undefined;
    const schedule = (ms: number) => {
      timer = window.setTimeout(() => {
        if (cancelled) return;
        if (document.visibilityState === 'visible') {
          void loadTodaySessionsForPresence().finally(() => schedule(300_000));
        } else {
          schedule(60_000);
        }
      }, ms);
    };
    schedule(300_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') void loadTodaySessionsForPresence();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      if (timer != null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [canViewLivePresence, loadTodaySessionsForPresence]);

  const classIdsForPresence = useMemo(
    () => classIdsInLivePresenceWindow(todaySessionsForPresence),
    [todaySessionsForPresence]
  );
  const {
    data: livePresenceData,
    byClassId: livePresenceByClassId,
    loading: livePresenceLoading,
    error: livePresenceError
  } = useClassLivePresence({
    enabled: canViewLivePresence && classIdsForPresence.length > 0,
    classIds: classIdsForPresence
  });

  const [presenceModal, setPresenceModal] = useState<{
    classId: string;
    kind: ClassLivePresenceModalKind;
  } | null>(null);

  const handleClosePresenceModal = useCallback(() => setPresenceModal(null), []);
  const handlePresenceStatClick = useCallback((classId: string, kind: ClassLivePresenceModalKind) => {
    setPresenceModal({ classId, kind });
  }, []);

  const canMarkAttendance = canManageSlots && !isStudentView && Boolean(selectedClassId);
  // Ödev modülü yalnız platform dışı kurumlarda açık
  const { enabled: homeworkModuleEnabled } = useHomeworkModule();
  const [homeworkModalClassId, setHomeworkModalClassId] = useState('');
  const [homeworkCheckClassId, setHomeworkCheckClassId] = useState('');

  useEffect(() => {
    if (!isStudentView || !resolvedStudentId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch('/api/reviews/student');
        const j = await res.json().catch(() => ({}));
        if (!res.ok || cancelled) return;
        const ids = Array.isArray(j.class_session_ids) ? j.class_session_ids.map(String) : [];
        setReviewedClassSessionIds(new Set(ids));
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isStudentView, resolvedStudentId]);

  const canSendLessonReminder = canMarkAttendance;
  const canManageTopicCheckpoint = canManageSlots && !isStudentView;

  const hintLessonReminderError = (note: string) => {
    const n = String(note || '').toLowerCase();
    if (n.includes('template_not_found')) return 'Grup dersi hatırlatma şablonu (class_lesson_reminder) tanımlı değil.';
    if (n.includes('template_inactive') || n.includes('class_lesson_reminders_suspended'))
      return 'Grup dersi hatırlatmaları askıda — yeniden açılana kadar gönderilmez.';
    if (n.includes('meta_whatsapp_not_ready')) return 'Meta WhatsApp yapılandırması eksik.';
    if (n.includes('meta_template_name_required')) return 'Şablonda Meta adı (meta_template_name) boş.';
    if (n.includes('invalid_phone') || n.includes('no_valid_phone')) return 'Öğrenci/veli telefonu geçersiz veya eksik.';
    if (n.includes('132001') || (n.includes('template') && n.includes('not exist')))
      return 'Meta’da class_lesson_reminder şablonu onaylı değil veya senkron değil.';
    return String(note || 'Gönderim başarısız');
  };

  const sendSessionLessonReminder = async (s: SessionRow) => {
    if (reminderBusyId || s.reminder_sent) return;
    const ok = window.confirm(
      `${s.subject} (${String(s.start_time).slice(0, 5)}) için sınıftaki öğrenci ve velilere WhatsApp hatırlatması gönderilsin mi?\n\nOtomatik cron ile aynı şablon kullanılır.`
    );
    if (!ok) return;
    setReminderBusyId(s.id);
    setError(null);
    try {
      const res = await apiFetch('/api/class-live-lessons?op=send-lesson-reminder', {
        method: 'POST',
        body: JSON.stringify({ session_id: s.id })
      });
      const j = await res.json().catch(() => ({}));
      if (j.skipped === 'already_sent') {
        setWeekSessions((prev) => prev.map((row) => (row.id === s.id ? { ...row, reminder_sent: true } : row)));
        return;
      }
      if (!res.ok) {
        setError(hintLessonReminderError(String(j.error || 'send_failed')));
        return;
      }
      const sent = Number(j.sent_count) || 0;
      const failed = Number(j.failed_count) || 0;
      if (j.reminder_sent) {
        setWeekSessions((prev) => prev.map((row) => (row.id === s.id ? { ...row, reminder_sent: true } : row)));
      }
      if (failed > 0 && sent === 0) {
        const details = Array.isArray(j.details) ? j.details : [];
        const firstErr = details.find((d: { error?: string }) => d?.error);
        setError(`Hatırlatma gönderilemedi: ${hintLessonReminderError(String(firstErr?.error || ''))}`);
      } else if (failed > 0) {
        setError(`Hatırlatma kısmen gönderildi (${sent} başarılı, ${failed} hatalı). WhatsApp Merkezi loglarına bakın.`);
      }
      void loadWeekSessions();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Hatırlatma gönderilemedi');
    } finally {
      setReminderBusyId(null);
    }
  };

  const joinClassSession = useCallback(async (s: { id: string; class_id?: string; subject?: string; join_link?: string; meeting_link?: string; lesson_date?: string; homework?: string | null }) => {
    const cls = classes.find((c) => c.id === (s.class_id || selectedClassId)) || null;
    const studentRow = resolvedStudentId ? students.find((st) => st.id === resolvedStudentId) : null;
    const url =
      primary4567ZoomIfApplicable({
        subject: s.subject,
        className: [cls?.name, studentRow?.groupName, studentRow?.school].filter(Boolean).join(' '),
        classLevel: cls?.class_level || studentRow?.classLevel,
        storedLink: s.meeting_link || s.join_link
      }) || lessonJoinUrl(s);
    if (!url && !s.id) {
      setError('Toplantı bağlantısı yok.');
      return;
    }
    const etutCtx =
      isStudentView && resolvedStudentId && isEtutSubject(s.subject)
        ? {
            studentId: resolvedStudentId,
            subject: s.subject || 'Etüt',
            topic: String(s.homework || s.subject || 'Etüt').trim(),
            date: (s.lesson_date || '').slice(0, 10) || undefined,
            classSessionId: s.id,
            source: 'class-live' as const,
            label: s.subject,
          }
        : undefined;
    try {
      // Mobil takvimdeki şablon satırları "slot-<uuid>" kimliği taşır; sunucu bugünün oturumuna eşler
      const isSlotRow = String(s.id || '').startsWith('slot-');
      const joinId = isSlotRow ? String(s.id).slice(5) : s.id;
      const kind = isSlotRow || !s.lesson_date ? 'slot' : 'session';
      if (!isStudentView) {
        markPostLessonHomeworkPrompt();
        // Öğretmen dersi açarken: deneme dersine katılacak öğrencileri uyar (açılışı bekletmez)
        if (s.class_id || selectedClassId) {
          const qs = new URLSearchParams({ scope: 'trial-students', class_id: String(s.class_id || selectedClassId) });
          if (s.subject) qs.set('subject', s.subject);
          if (!isSlotRow) qs.set('session_id', s.id);
          void apiFetch(`/api/class-live-lessons?${qs}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => {
              const names = (Array.isArray(j?.data) ? j.data : [])
                .map((x: { student_name?: string }) => String(x.student_name || '').trim())
                .filter(Boolean);
              if (!names.length) return;
              toast.warning(`🧪 Bu derste deneme dersine katılacak ${names.length} öğrenci var`, {
                description: `${names.join(', ')}. Yoklamada "Deneme dersi" olarak görünürler; katılım durumu koça ve yöneticilere rapor edilir.`,
                duration: 20000
              });
            })
            .catch(() => undefined);
        }
      }
      if (shouldUsePanelBbbJoin(s, url)) {
        await openBbbJoin('class-live-lessons', joinId, { kind, etut: etutCtx, teacherTrialAlert: !isStudentView });
        return;
      }
      if (url && isExternalMeetingPlatform(url)) {
        if (etutCtx) startEtutSession(etutCtx);
        window.open(url, '_blank', 'noopener,noreferrer');
        return;
      }
      if (needsBbbJoinFlow(url)) {
        await openBbbJoin('class-live-lessons', joinId, { kind, etut: etutCtx, teacherTrialAlert: !isStudentView });
      } else if (url) {
        if (etutCtx) startEtutSession(etutCtx);
        window.open(url, '_blank', 'noopener,noreferrer');
      } else {
        setError('Toplantı bağlantısı yok.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [isStudentView, resolvedStudentId, classes, selectedClassId, students]);

  const watchClassSessionRecording = useCallback(
    async (s: {
      id: string;
      join_link?: string;
      meeting_link?: string;
      recording_link?: string | null;
    }) => {
      const cached = String(s.recording_link || '').trim();
      const sessionLink = String(s.join_link || s.meeting_link || '').trim();
      try {
        if (cached && (isBbbPlaybackUrl(cached) || !isBbbJoinUrl(cached))) {
          window.open(cached, '_blank', 'noopener,noreferrer');
          return;
        }
        if (sessionLink && isExternalMeetingPlatform(sessionLink)) {
          showRecordingUnavailable(
            'Bu ders Zoom/Meet üzerinden yapıldı. BBB video kaydı yok; Zoom bulut kaydı açıksa Zoom hesabından izlenebilir.'
          );
          return;
        }
        if (needsBbbJoinFlow(sessionLink) || Boolean(String((s as { bbb_meeting_id?: string }).bbb_meeting_id || '').trim())) {
          await openBbbRecording('class-live-lessons', s.id);
          return;
        }
        if (sessionLink) window.open(sessionLink, '_blank', 'noopener,noreferrer');
        else showRecordingUnavailable('Kayıt bağlantısı yok.');
      } catch (e) {
        showRecordingUnavailable(recordingUnavailableText(e));
      }
    },
    [showRecordingUnavailable]
  );

  const [attendanceSession, setAttendanceSession] = useState<SessionRow | null>(null);
  const [attendanceDraft, setAttendanceDraft] = useState<
    {
      student_id: string;
      student_name?: string;
      status: 'present' | 'absent' | 'late' | 'excused';
      camera_status: 'on' | 'off' | null;
      /** Kullanıcı Yönetimi'nde "Deneme dersi" kaydı */
      is_trial?: boolean;
    }[]
  >([]);
  const [attendanceModalLoading, setAttendanceModalLoading] = useState(false);
  const [attendanceSaving, setAttendanceSaving] = useState(false);
  const [attendanceCameraWarn, setAttendanceCameraWarn] = useState<string | null>(null);
  const [attendanceLiveNote, setAttendanceLiveNote] = useState('');
  const liveAttendanceDismissed = useRef(new Set<string>());
  /** Misafir öğrenciler — yalnız öğretmen/yönetici ekranında görünür */
  const [sessionGuests, setSessionGuests] = useState<SessionGuest[]>([]);
  const [guestBusyId, setGuestBusyId] = useState('');
  const [guestNameDraft, setGuestNameDraft] = useState('');
  const [guestAdding, setGuestAdding] = useState(false);

  const [editingSession, setEditingSession] = useState<SessionRow | null>(null);
  const [editingSlotRow, setEditingSlotRow] = useState<SlotRow | null>(null);
  const [pendingDeleteSession, setPendingDeleteSession] = useState<{
    session: SessionRow;
    peerCount: number;
  } | null>(null);
  const [deleteSessionBusy, setDeleteSessionBusy] = useState(false);
  const [sessionEditScope, setSessionEditScope] = useState<'single' | 'batch'>('single');
  const [sessionEditBusy, setSessionEditBusy] = useState(false);
  const [slotEditBusy, setSlotEditBusy] = useState(false);
  // Hatalar pencere içinde gösterilir; sayfa başındaki uyarı modal açıkken görünmüyordu.
  const [sessionEditError, setSessionEditError] = useState<string | null>(null);
  const [slotEditError, setSlotEditError] = useState<string | null>(null);
  const [esStatus, setEsStatus] = useState<'scheduled' | 'completed' | 'cancelled'>('scheduled');
  const [reminderBusyId, setReminderBusyId] = useState<string | null>(null);
  const [esSubject, setEsSubject] = useState('');
  const [esDate, setEsDate] = useState('');
  const [esStart, setEsStart] = useState('');
  const [esEnd, setEsEnd] = useState('');
  const [esLink, setEsLink] = useState('');
  const [esHomework, setEsHomework] = useState('');
  const [esTeacherId, setEsTeacherId] = useState('');
  const [slDay, setSlDay] = useState(1);
  const [slSubject, setSlSubject] = useState('');
  const [slStart, setSlStart] = useState('');
  const [slEnd, setSlEnd] = useState('');
  const [slLink, setSlLink] = useState('');
  const [slHomework, setSlHomework] = useState('');
  const [slTeacherId, setSlTeacherId] = useState('');

  const [scheduleKind, setScheduleKind] = useState<'sessions' | 'template'>('sessions');
  const [lessonStartDate, setLessonStartDate] = useState(() => isoFromLocalDate(new Date()));
  const [repeatIntervalDays, setRepeatIntervalDays] = useState<0 | 7 | 15>(0);
  const [occurrencesCount, setOccurrencesCount] = useState(8);
  const [slotDurationMinutes, setSlotDurationMinutes] = useState(40);

  const teacherCandidates = useMemo(
    () => teacherOptions,
    [teacherOptions]
  );

  const selectedClass = useMemo(() => classes.find((c) => c.id === selectedClassId) || null, [classes, selectedClassId]);

  const classTeacherOptions = useMemo(() => {
    const ids = new Set(selectedClass?.teacher_ids || []);
    let list = teacherCandidates.filter((t) => ids.has(t.id));
    const ensure = (tid: string | undefined) => {
      const t = String(tid || '').trim();
      if (!t || list.some((x) => x.id === t)) return;
      const found = teacherCandidates.find((x) => x.id === t);
      list = [{ id: t, name: found?.name || `${t.slice(0, 8)}…` }, ...list];
    };
    ensure(editingSession?.teacher_id);
    ensure(editingSlotRow?.teacher_id);
    return list;
  }, [teacherCandidates, selectedClass?.teacher_ids, editingSession?.teacher_id, editingSlotRow?.teacher_id]);

  const classSlots = useMemo(() => slots.filter((s) => s.class_id === selectedClassId), [slots, selectedClassId]);

  const pngExportSlots = useMemo(() => {
    const weekly = classSlots.map((s) => {
      const teacher = teacherCandidates.find((t) => t.id === s.teacher_id);
      return {
        day_of_week: s.day_of_week,
        start_time: String(s.start_time || ''),
        end_time: String(s.end_time || ''),
        subject: String(s.subject || ''),
        teacher_name: teacher?.name || s.teacher_name || null
      };
    });
    const dated = weekSessions
      .filter((s) => s.class_id === selectedClassId && s.status !== 'cancelled')
      .map((s) => {
        const teacher = teacherCandidates.find((t) => t.id === s.teacher_id);
        return {
          lesson_date: String(s.lesson_date || '').slice(0, 10),
          start_time: String(s.start_time || ''),
          end_time: String(s.end_time || ''),
          subject: String(s.subject || ''),
          teacher_name: teacher?.name || s.teacher_name || null,
          status: s.status
        };
      });
    return mergeWeeklyAndSessionSlots(weekly, dated);
  }, [classSlots, weekSessions, selectedClassId, teacherCandidates]);

  const calendarHours = useMemo(() => {
    const hours = new Set<number>();
    for (let h = 8; h <= 23; h++) hours.add(h);
    hours.add(0);
    hours.add(1);
    for (const s of classSlots) {
      const h = Number(String(s.start_time || '').slice(0, 2));
      if (Number.isFinite(h)) hours.add(h);
    }
    for (const s of weekSessions) {
      if (s.class_id !== selectedClassId) continue;
      const h = Number(String(s.start_time || '').slice(0, 2));
      if (Number.isFinite(h)) hours.add(h);
    }
    const hourKey = (h: number) => (h <= 1 ? h + 24 : h);
    return [...hours].sort((a, b) => hourKey(a) - hourKey(b));
  }, [classSlots, weekSessions, selectedClassId]);

  const weekColumnDates = useMemo(() => Array.from({ length: 7 }, (_, i) => addDaysIso(calendarWeekMondayIso, i)), [calendarWeekMondayIso]);

  const weekRangeLabel = useMemo(() => {
    const a = formatDdMmYyyyDots(weekColumnDates[0]);
    const b = formatDdMmYyyyDots(weekColumnDates[6]);
    return `${a} – ${b}`;
  }, [weekColumnDates]);

  const buildShareableWeekExport = useCallback(() => {
    if (!selectedClassId || weekColumnDates.length !== 7) return null;
    const columns: WeekGridColumn[] = weekColumnDates.map((iso, i) => ({
      iso,
      headLine: DAY_LABELS[i] || iso,
      subLine: formatDdMmYyyyDots(iso)
    }));
    const hoursRaw = calendarHours.length ? calendarHours : [17, 18, 19, 20, 21];
    // Paylaşım PDF/PNG: boş sabah satırlarını düşür, dolu saatleri koru
    const hours = hoursRaw.filter((hour) =>
      weekColumnDates.some((colIso) => {
        const hasSession = weekSessions.some(
          (s) =>
            s.class_id === selectedClassId &&
            s.lesson_date === colIso &&
            Number(String(s.start_time).slice(0, 2)) === hour &&
            s.status !== 'cancelled'
        );
        if (hasSession) return true;
        return classSlots.some(
          (s) =>
            s.day_of_week === dowSlotFromIso(colIso) &&
            Number(String(s.start_time).slice(0, 2)) === hour
        );
      })
    );
    const hoursFinal = hours.length ? hours : hoursRaw.filter((h) => h >= 10 && h <= 21);
    const cells: ShareableWeekCard[][][] = hoursFinal.map((hour) =>
      weekColumnDates.map((colIso) => {
        const sessionsHere = weekSessions.filter(
          (s) =>
            s.class_id === selectedClassId &&
            s.lesson_date === colIso &&
            Number(String(s.start_time).slice(0, 2)) === hour &&
            s.status !== 'cancelled'
        );
        const covered = new Set(
          sessionsHere.map((s) => `${s.teacher_id}|${String(s.start_time || '').slice(0, 5)}`)
        );
        const templatesHere = classSlots.filter((s) => {
          if (s.day_of_week !== dowSlotFromIso(colIso)) return false;
          if (Number(String(s.start_time).slice(0, 2)) !== hour) return false;
          const startHm = String(s.start_time || '').slice(0, 5);
          if (covered.has(`${s.teacher_id}|${startHm}`)) return false;
          return true;
        });
        const cards: ShareableWeekCard[] = [
          ...sessionsHere
            .slice()
            .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))
            .map((s) => {
              const teacher = teacherCandidates.find((t) => t.id === s.teacher_id);
              return {
                timeRange: `${String(s.start_time).slice(0, 5)}–${String(s.end_time).slice(0, 5)}`,
                subject: s.subject || 'Ders',
                teacher: teacher?.name || s.teacher_name || undefined,
                kind: 'session' as const
              };
            }),
          ...templatesHere
            .slice()
            .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))
            .map((s) => {
              const teacher = teacherCandidates.find((t) => t.id === s.teacher_id);
              return {
                timeRange: `${String(s.start_time).slice(0, 5)}–${String(s.end_time).slice(0, 5)}`,
                subject: s.subject || 'Şablon',
                teacher: teacher?.name || s.teacher_name || undefined,
                kind: 'template' as const
              };
            })
        ];
        return cards;
      })
    );

    const dateSet = new Set(weekColumnDates);
    const sessionLines = weekSessions
      .filter((s) => s.class_id === selectedClassId && dateSet.has(s.lesson_date))
      .sort(
        (a, b) =>
          a.lesson_date.localeCompare(b.lesson_date) ||
          String(a.start_time).localeCompare(String(b.start_time))
      )
      .map((s) => {
        const teacher = teacherCandidates.find((t) => t.id === s.teacher_id);
        return `${s.lesson_date} ${String(s.start_time).slice(0, 5)}–${String(s.end_time).slice(0, 5)} | ${s.subject} | ${teacher?.name || s.teacher_name || s.teacher_id} | ${s.status}`;
      });
    const templateLines = classSlots
      .filter((s) => s.class_id === selectedClassId)
      .sort(
        (a, b) =>
          a.day_of_week - b.day_of_week || String(a.start_time).localeCompare(String(b.start_time))
      )
      .map((s) => {
        const teacher = teacherCandidates.find((t) => t.id === s.teacher_id);
        return `[Şablon] ${DAY_LABELS[s.day_of_week - 1]} ${String(s.start_time).slice(0, 5)} | ${s.subject} | ${teacher?.name || s.teacher_name || s.teacher_id}`;
      });
    const lessonLines = [
      `— Bu haftanın tarihli oturumları (${sessionLines.length}) —`,
      ...(sessionLines.length ? sessionLines : ['(Bu hafta için oturum yok)']),
      '',
      `— Haftalık şablon satırları (${templateLines.length}) —`,
      ...(templateLines.length ? templateLines : ['(Şablon yok)'])
    ];

    return { columns, hours: hoursFinal, cells, lessonLines };
  }, [
    selectedClassId,
    weekColumnDates,
    calendarHours,
    weekSessions,
    classSlots,
    teacherCandidates
  ]);


  const loadWeekSessions = useCallback(async () => {
    if (!selectedClassId) {
      setWeekSessions([]);
      return;
    }
    setCalendarLoading(true);
    try {
      const from = weekColumnDates[0];
      const to = weekColumnDates[6];
      const qs = new URLSearchParams({
        scope: 'sessions',
        class_id: selectedClassId,
        from,
        to,
        materialize: '1',
        include_cancelled: '1'
      });
      const rawInst =
        role === 'super_admin' || role === 'admin'
          ? String(activeInstitutionId || institution?.id || '').trim()
          : String(effectiveUser?.institution_id || activeInstitutionId || institution?.id || '').trim();
      if (isUuid(rawInst)) qs.set('institution_id', rawInst);
      const res = await apiFetch(`/api/class-live-lessons?${qs.toString()}`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setWeekSessions([]);
        return;
      }
      setWeekSessions(Array.isArray(j.data) ? (j.data as SessionRow[]) : []);
    } catch {
      setWeekSessions([]);
    } finally {
      setCalendarLoading(false);
    }
  }, [
    selectedClassId,
    weekColumnDates,
    role,
    activeInstitutionId,
    institution?.id,
    effectiveUser?.institution_id
  ]);

  const buildTopicSessionContext = useCallback(
    (s: SessionRow): TopicCheckpointSessionContext => {
      const cls = classes.find((c) => c.id === s.class_id);
      return {
        id: s.id,
        class_id: s.class_id,
        subject: s.subject,
        lesson_date: s.lesson_date,
        teacher_id: s.teacher_id,
        class_level: cls?.class_level ?? null,
        class_name: cls?.name ?? null
      };
    },
    [classes]
  );

  const refreshCheckpointsForWeek = useCallback(async (sessions: SessionRow[]) => {
    const ids = sessions.map((s) => s.id).filter(Boolean);
    if (!ids.length) {
      setCheckpointsBySession({});
      return;
    }
    const bySession = await fetchCheckpointsForSessions(ids);
    setCheckpointsBySession(bySession);
  }, []);

  const resolvePriorCheckpointForSession = useCallback(
    (s: SessionRow, bySession: Record<string, ClassLessonTopicCheckpoint>, priorMap: Record<string, ClassLessonTopicCheckpoint | null>) => {
      const sameDay = filterSameLessonDaySessions(s, weekSessions);
      const startMin = Number(String(s.start_time || '').slice(0, 2)) * 60 + Number(String(s.start_time || '').slice(3, 5));
      for (let i = sameDay.length - 1; i >= 0; i -= 1) {
        const peer = sameDay[i];
        if (peer.id === s.id) continue;
        const peerEnd =
          Number(String(peer.end_time || '').slice(0, 2)) * 60 + Number(String(peer.end_time || '').slice(3, 5));
        if (peerEnd <= startMin && bySession[peer.id]) return bySession[peer.id];
      }
      const key = `${s.class_id}|${s.subject}|${s.lesson_date}`;
      return priorMap[key] ?? null;
    },
    [weekSessions]
  );

  useEffect(() => {
    if (!canManageTopicCheckpoint) return;
    void refreshCheckpointsForWeek(weekSessions);
  }, [weekSessions, canManageTopicCheckpoint, refreshCheckpointsForWeek]);

  useEffect(() => {
    if (!canManageTopicCheckpoint || !weekSessions.length) {
      setPriorCheckpointBySession({});
      return;
    }
    let cancelled = false;
    void (async () => {
      const priorMap: Record<string, ClassLessonTopicCheckpoint | null> = {};
      const seen = new Set<string>();
      for (const s of weekSessions) {
        const key = `${s.class_id}|${s.subject}|${s.lesson_date}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const row = await fetchLatestTopicCheckpoint(s.class_id, s.subject, s.lesson_date);
        if (cancelled) return;
        priorMap[key] = row;
      }
      if (!cancelled) setPriorCheckpointBySession(priorMap);
    })();
    return () => {
      cancelled = true;
    };
  }, [weekSessions, canManageTopicCheckpoint]);

  const openTopicCheckpointModal = useCallback(
    (s: SessionRow, initial?: ClassLessonTopicCheckpoint | null) => {
      setTopicCheckpointModal({
        session: buildTopicSessionContext(s),
        initial: initial ?? checkpointsBySession[s.id] ?? null
      });
    },
    [buildTopicSessionContext, checkpointsBySession]
  );

  useEffect(() => {
    if (isStudentView) return;
    if (consumePostLessonHomeworkPrompt()) {
      // Ödev modülü açıksa yönlendirme yerine sade ödev penceresi açılır
      if (homeworkModuleEnabled && selectedClassId) setHomeworkModalClassId(selectedClassId);
      setPostLessonHwOpen(true);
    }
  }, [isStudentView, homeworkModuleEnabled, selectedClassId]);

  const copySessionGuestLink = useCallback(
    async (s: SessionRow) => {
      try {
        const forcedZoom = primary4567ZoomIfApplicable({
          subject: s.subject,
          className: selectedClass?.name,
          classLevel: selectedClass?.class_level,
          storedLink: s.meeting_link || s.join_link
        });
        if (forcedZoom) {
          await copyExternalMeetingShareText({
            url: forcedZoom,
            title: s.subject || 'Etüt',
            lessonDate: s.lesson_date || '',
            lessonTime: String(s.start_time || '').slice(0, 5),
            className: selectedClass?.name || ''
          });
          setNotice(null);
          toast.success('Kopyalandı — Zoom davet metni panoya alındı');
          return;
        }
        const external = await tryCopyExternalMeetingFromRow(s, {
          title: s.subject || 'Etüt',
          className: selectedClass?.name || '',
          classLevel: selectedClass?.class_level
        });
        if (external) {
          setNotice(null);
          toast.success('Kopyalandı — Zoom/Meet davet metni panoya alındı');
          return;
        }

        let sessionId = String(s.id || '').trim();
        if (sessionId.startsWith('slot-')) {
          if (!selectedClassId) throw new Error('Önce bir sınıf seçin.');
          const from = weekColumnDates[0];
          const to = weekColumnDates[6];
          const qs = new URLSearchParams({
            scope: 'sessions',
            class_id: selectedClassId,
            from,
            to,
            materialize: '1'
          });
          const res = await apiFetch(`/api/class-live-lessons?${qs.toString()}`);
          const j = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(String(j.error || 'Oturum oluşturulamadı'));
          const rows = (Array.isArray(j.data) ? j.data : []) as SessionRow[];
          const match = rows.find(
            (row) =>
              row.lesson_date === s.lesson_date &&
              String(row.start_time || '').slice(0, 5) === String(s.start_time || '').slice(0, 5) &&
              row.subject === s.subject
          );
          if (!match?.id) {
            throw new Error('Bu gün için oturum henüz oluşmadı. Yöneticiden tarihli oturum eklemesini isteyin.');
          }
          sessionId = match.id;
          setWeekSessions(rows);
          const matchForcedZoom = primary4567ZoomIfApplicable({
            subject: match.subject,
            className: selectedClass?.name,
            classLevel: selectedClass?.class_level,
            storedLink: match.meeting_link || match.join_link
          });
          if (matchForcedZoom) {
            await copyExternalMeetingShareText({
              url: matchForcedZoom,
              title: match.subject || 'Etüt',
              lessonDate: match.lesson_date || '',
              lessonTime: String(match.start_time || '').slice(0, 5),
              className: selectedClass?.name || ''
            });
            setNotice(null);
            toast.success('Kopyalandı — Zoom davet metni panoya alındı');
            return;
          }
          const matchExternal = await tryCopyExternalMeetingFromRow(match, {
            title: match.subject || 'Etüt',
            className: selectedClass?.name || '',
            classLevel: selectedClass?.class_level
          });
          if (matchExternal) {
            setNotice(null);
            toast.success('Kopyalandı — Zoom/Meet davet metni panoya alındı');
            return;
          }
        }
        await copyGuestJoinShareText('class', sessionId);
        setNotice(null);
        toast.success('Kopyalandı — davet metni panoya alındı');
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setError(msg);
        toast.error(msg);
      }
    },
    [selectedClassId, weekColumnDates, selectedClass?.name, selectedClass?.class_level]
  );

  const loadBatchSessionsPool = useCallback(async () => {
    if (!selectedClassId) {
      setBatchSessionsPool([]);
      return;
    }
    try {
      const qs = new URLSearchParams({ scope: 'sessions', class_id: selectedClassId });
      const res = await apiFetch(`/api/class-live-lessons?${qs.toString()}`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBatchSessionsPool([]);
        return;
      }
      const rows = (Array.isArray(j.data) ? j.data : []) as SessionRow[];
      setBatchSessionsPool(rows.filter((s) => s.status === 'scheduled'));
    } catch {
      setBatchSessionsPool([]);
    }
  }, [selectedClassId]);

  useEffect(() => {
    void loadBatchSessionsPool();
  }, [loadBatchSessionsPool]);

  const sessionEditPeerCount = useMemo(() => {
    if (!editingSession) return 0;
    const pool = batchSessionsPool.length ? batchSessionsPool : weekSessions;
    return inferSessionBatchPeers(editingSession, pool).length;
  }, [editingSession, batchSessionsPool, weekSessions]);

  useEffect(() => {
    void loadWeekSessions();
  }, [loadWeekSessions]);

  useEffect(() => {
    const cid = searchParams.get('class_id')?.trim();
    const week = searchParams.get('week')?.trim();
    if (week && /^\d{4}-\d{2}-\d{2}$/.test(week)) {
      setCalendarWeekMondayIso(mondayIsoContaining(week));
    }
    if (!cid) return;
    setSelectedClassId((cur) => {
      if (!classes.length) return cid;
      return classes.some((c) => c.id === cid) ? cid : cur;
    });
  }, [searchParams, classes]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Admin + süper admin: aktif kurum; diğer roller: JWT kurumu — kurumlar karışmasın
      const rawInstId =
        role === 'super_admin' || role === 'admin'
          ? String(activeInstitutionId || institution?.id || effectiveUser?.institution_id || '').trim()
          : String(effectiveUser?.institution_id || activeInstitutionId || institution?.id || '').trim();
      const instId = isUuid(rawInstId) ? rawInstId : '';
      const classQs = new URLSearchParams({ scope: 'classes' });
      const slotQs = new URLSearchParams({ scope: 'slots' });
      if (instId) {
        classQs.set('institution_id', instId);
        slotQs.set('institution_id', instId);
      }
      const [cRes, sRes] = await Promise.all([
        apiFetch(`/api/class-live-lessons?${classQs.toString()}`),
        apiFetch(`/api/class-live-lessons?${slotQs.toString()}`)
      ]);
      const [cJson, sJson] = await Promise.all([cRes.json().catch(() => ({})), sRes.json().catch(() => ({}))]);
      if (!cRes.ok) throw new Error(String(cJson.error || 'Sınıf listesi alınamadı'));
      if (!sRes.ok) throw new Error(String(sJson.error || 'Ders slotları alınamadı'));
      const loadedClasses = Array.isArray(cJson.data) ? (cJson.data as ClassRow[]) : [];
      const sid = resolvedStudentId.trim();
      const filteredClasses =
        isStudentView && sid
          ? loadedClasses.filter((c) => Array.isArray(c.student_ids) && c.student_ids.includes(sid))
          : loadedClasses;
      const rawSlots = Array.isArray(sJson.data) ? (sJson.data as SlotRow[]) : [];
      const allowed = new Set(filteredClasses.map((c) => c.id));
      const filteredSlots =
        (isStudentView && sid) || isTeacherView
          ? rawSlots.filter((s) => allowed.has(s.class_id))
          : rawSlots;
      setClasses(filteredClasses);
      setSlots(filteredSlots);
      setSelectedClassId((cur) => {
        if (!filteredClasses.length) return '';
        if (cur && filteredClasses.some((c) => c.id === cur)) return cur;
        return filteredClasses[0].id;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Yükleme hatası');
    } finally {
      setLoading(false);
    }
  }, [
    role,
    activeInstitutionId,
    institution?.id,
    effectiveUser?.institution_id,
    isStudentView,
    isTeacherView,
    resolvedStudentId
  ]);

  const loadClassSlots = useCallback(async (classId: string) => {
    const cid = String(classId || '').trim();
    if (!cid) return;
    try {
      const qs = new URLSearchParams({ scope: 'slots', class_id: cid });
      const slotInst =
        role === 'super_admin' || role === 'admin'
          ? String(activeInstitutionId || institution?.id || '').trim()
          : String(effectiveUser?.institution_id || activeInstitutionId || '').trim();
      if (isUuid(slotInst)) qs.set('institution_id', slotInst);
      const res = await apiFetch(`/api/class-live-lessons?${qs.toString()}`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return;
      const rows = Array.isArray(j.data) ? (j.data as SlotRow[]) : [];
      setSlots((prev) => [...prev.filter((s) => s.class_id !== cid), ...rows]);
    } catch {
      /* sessiz */
    }
  }, [role, activeInstitutionId, institution?.id, effectiveUser?.institution_id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (selectedClassId) void loadClassSlots(selectedClassId);
  }, [selectedClassId, loadClassSlots]);

  useEffect(() => {
    if (isStudentView) {
      setTeacherOptions([]);
      return;
    }
    let cancel = false;
    void (async () => {
      try {
        const res = await apiFetch('/api/users');
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(String(j.error || 'Öğretmen listesi alınamadı'));
        const rows = Array.isArray(j.data) ? j.data : [];
        const mapped = rows
          .filter((r) => {
            const roleRaw = String(r.role || '').toLowerCase();
            const roleList = Array.isArray(r.roles) ? r.roles.map((x: unknown) => String(x || '').toLowerCase()) : [];
            return roleRaw === 'teacher' || roleList.includes('teacher');
          })
          .map((r) => ({ id: String(r.id), name: String(r.name || r.email || r.id) }));

        // Öğretmen: listede kendisi yoksa ekle
        if (isTeacherView && actorUserId && !mapped.some((t) => t.id === actorUserId)) {
          mapped.unshift({
            id: actorUserId,
            name: String(effectiveUser?.name || effectiveUser?.email || 'Ben')
          });
        }

        // Ada göre sırala
        mapped.sort((a, b) =>
          String(a.name || '').localeCompare(String(b.name || ''), 'tr', { sensitivity: 'base' })
        );
        if (!cancel) setTeacherOptions(mapped);
      } catch (e) {
        // API başarısız olsa bile öğretmen en azından kendini görsün
        if (!cancel && isTeacherView && actorUserId) {
          setTeacherOptions([
            { id: actorUserId, name: String(effectiveUser?.name || effectiveUser?.email || 'Ben') }
          ]);
        } else if (!cancel) {
          setTeacherOptions([]);
          setError(e instanceof Error ? e.message : 'Öğretmenler yüklenemedi');
        }
      }
    })();
    return () => {
      cancel = true;
    };
  }, [isStudentView, isTeacherView, actorUserId, effectiveUser?.name, effectiveUser?.email]);

  /** Koç/admin ders eklerken tüm öğretmenler; yalnızca öğretmen ise kendisi */
  const canPickAnyTeacher = canManageClasses;
  const effectiveSlotTeacherId = canPickAnyTeacher
    ? String(slotTeacherId || '').trim()
    : isTeacherView
      ? actorUserId
      : String(slotTeacherId || '').trim();

  const addLessonTeacherOptions = useMemo(() => {
    if (canPickAnyTeacher) return teacherCandidates;
    if (isTeacherView) {
      const self = teacherCandidates.find((t) => t.id === actorUserId);
      if (self) return [self];
      if (actorUserId) {
        return [{ id: actorUserId, name: String(effectiveUser?.name || effectiveUser?.email || 'Ben') }];
      }
      return [];
    }
    return teacherCandidates;
  }, [canPickAnyTeacher, isTeacherView, teacherCandidates, actorUserId, effectiveUser?.name, effectiveUser?.email]);

  const handleCreateClass = async (payload: {
    name: string;
    class_level: string;
    branch?: string;
    program_id?: string | null;
    teacher_ids: string[];
    student_ids: string[];
  }): Promise<boolean> => {
    const rawInstId = String(
      role === 'super_admin'
        ? activeInstitutionId || institution?.id || effectiveUser?.institution_id || ''
        : effectiveUser?.institution_id || activeInstitutionId || institution?.id || ''
    ).trim();
    const instId = isUuid(rawInstId) ? rawInstId : '';
    const res = await apiFetch('/api/class-live-lessons?op=create-class', {
      method: 'POST',
      body: JSON.stringify({
        name: payload.name.trim(),
        class_level: payload.class_level,
        branch: payload.branch?.trim() || undefined,
        ...(payload.program_id ? { program_id: payload.program_id } : {}),
        teacher_ids: payload.teacher_ids,
        student_ids: payload.student_ids,
        ...(instId ? { institution_id: instId } : {})
      })
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(String(j.error || 'Sınıf oluşturulamadı'));
      return false;
    }
    setError(null);
    await loadAll();
    return true;
  };

  const handleUpdateClass = async (
    classId: string,
    payload: {
      name: string;
      class_level: string;
      branch: string | null;
      program_id?: string | null;
      teacher_ids: string[];
      student_ids: string[];
      student_subjects?: Record<string, string[]>;
    }
  ): Promise<boolean> => {
    const res = await apiFetch('/api/class-live-lessons?op=update-class-members', {
      method: 'POST',
      body: JSON.stringify({
        class_id: classId,
        name: payload.name.trim(),
        class_level: payload.class_level,
        branch: payload.branch,
        ...(payload.program_id !== undefined ? { program_id: payload.program_id } : {}),
        teacher_ids: payload.teacher_ids,
        student_ids: payload.student_ids,
        student_subjects: payload.student_subjects || {}
      })
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(String(j.error || 'Sınıf güncellenemedi'));
      return false;
    }
    setError(null);
    await loadAll();
    return true;
  };

  const handleDeleteClass = async (classId: string, className: string): Promise<boolean> => {
    const onay = [
      `«${className}» sınıfı öğrencileri, programı, dersleri ve yoklamalarıyla birlikte arşive kaldırılacak.`,
      'Kalıcı silme değildir: "Silinen sınıflar" bölümünden aynen geri alabilirsiniz.',
      'Devam edilsin mi?'
    ].join('\n\n');
    if (!window.confirm(onay)) return false;
    const res = await apiFetch(`/api/class-live-lessons?class_id=${encodeURIComponent(classId)}`, {
      method: 'DELETE'
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(String(j.error || 'Sınıf silinemedi'));
      return false;
    }
    if (selectedClassId === classId) setSelectedClassId('');
    setError(null);
    await loadAll();
    return true;
  };

  const createSlot = async () => {
    if (scheduleBusy) return;
    if (!selectedClassId) {
      toast.error('Önce sınıf seçin.');
      return;
    }
    if (!slotSubject.trim()) {
      toast.error('Ders adı girin.');
      return;
    }
    const teacherId = effectiveSlotTeacherId;
    if (!teacherId && !etutDersiMi(slotSubject)) {
      alert('Öğretmen seçin.');
      return;
    }
    setScheduleBusy(true);
    try {
      const start = `${String(slotHour).padStart(2, '0')}:${String(slotMinute).padStart(2, '0')}`;
      const res = await apiFetch('/api/class-live-lessons?op=create-slot', {
        method: 'POST',
        body: JSON.stringify({
          class_id: selectedClassId,
          day_of_week: slotDay,
          start_time: start,
          duration_minutes: slotDurationMinutes,
          subject: slotSubject.trim(),
          teacher_id: teacherId || undefined,
          meeting_link: slotMeetingLink.trim() || undefined
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errText = [j.error, j.code === 'bbb_create_failed' ? 'BBB sunucusu yanıt vermedi.' : '', j.code === 'subject_meeting_link_required' ? 'BBB API tanımlı değil veya link zorunlu.' : ''].filter(Boolean).join(' ');
        setError(errText || 'Ders şablonu eklenemedi');
        toast.error(errText || 'Ders şablonu eklenemedi');
        return;
      }
      // Ders adı korunur: öğretmen aynı dersi başka gün/saate hemen ekleyebilsin.
      // Eskiden alan boşaldığı için ikinci ekleme sessizce engelleniyor, form kilitli görünüyordu.
      setSlotMeetingLink('');
      setError(null);
      toast.success('Ders şablona eklendi. Gün veya saati değiştirip tekrar ekleyebilirsiniz.');
      await loadAll();
      await loadWeekSessions();
    } finally {
      setScheduleBusy(false);
    }
  };

  const bulkScheduleSessions = async () => {
    if (scheduleBusy) return;
    if (!selectedClassId) {
      toast.error('Önce sınıf seçin.');
      return;
    }
    if (!slotSubject.trim()) {
      toast.error('Ders adı girin.');
      return;
    }
    const teacherId = effectiveSlotTeacherId;
    if (!teacherId && !etutDersiMi(slotSubject)) {
      alert('Öğretmen seçin.');
      return;
    }
    setScheduleBusy(true);
    try {
      const start = `${String(slotHour).padStart(2, '0')}:${String(slotMinute).padStart(2, '0')}`;
      const res = await apiFetch('/api/class-live-lessons?op=bulk-schedule-sessions', {
        method: 'POST',
        body: JSON.stringify({
          class_id: selectedClassId,
          lesson_date: lessonStartDate,
          repeat_interval_days: repeatIntervalDays,
          occurrences: repeatIntervalDays === 0 ? 1 : occurrencesCount,
          start_time: start,
          duration_minutes: slotDurationMinutes,
          subject: slotSubject.trim(),
          teacher_id: teacherId || undefined,
          meeting_link: slotMeetingLink.trim() || undefined,
          // Öğretmen bu saatte başka sınıfta derste ise ortak ders olarak ekle (aynı oda).
          shared_lesson: true
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        const dateHint = j.lesson_date ? ` Tarih: ${j.lesson_date}.` : '';
        const errText = [j.error, j.reason, dateHint, j.code === 'bbb_create_failed' ? 'BBB sunucusu yanıt vermedi.' : '', j.code === 'subject_meeting_link_required' ? 'BBB API (Vercel) tanımlı değil; link girin veya BBB_API_ENDPOINT + BBB_API_SECRET ekleyin.' : ''].filter(Boolean).map(String).join(' — ');
        setError(errText || 'Oturumlar oluşturulamadı');
        // Uyarı sayfanın üstünde kalıp görünmüyordu: ön tarafta pencere olarak göster.
        alert(`Ders eklenemedi.\n\n${errText || 'Oturumlar oluşturulamadı'}`);
        return;
      }
      const n = Array.isArray(j.data) ? j.data.length : 0;
      const skipped = Array.isArray(j.skipped) ? j.skipped : [];
      const sharedWith = Array.isArray(j.shared_with) ? j.shared_with : [];
      setError(null);
      // Ders adı korunur; ardışık oturum oluşturma engellenmesin.
      setSlotMeetingLink('');
      await loadAll();
      await loadWeekSessions();
      await loadBatchSessionsPool();
      const skipNote =
        skipped.length > 0
          ? `\n\n${skipped.length} tarih atlandı:\n${skipped
              .map((s: { lesson_date?: string; reason?: string }) => `• ${s.lesson_date || ''}: ${s.reason || 'Çakışma'}`)
              .join('\n')}\n`
          : '';
      const sharedNote =
        sharedWith.length > 0
          ? `\n\nOrtak ders olarak eklendi (öğretmen bu saatte başka sınıfta derste, aynı canlı ders odası kullanılacak):\n${sharedWith
              .map((s: { lesson_date?: string; class_id?: string }) => {
                const other = classes.find((c) => c.id === s.class_id)?.name || 'diğer sınıf';
                return `• ${s.lesson_date || ''}: ${other} ile ortak`;
              })
              .join('\n')}\n`
          : '';
      alert(`${n} adet tarihli oturum kaydedildi.${sharedNote}${skipNote} Hatırlatma ve tamamlanan ders özeti bu kayıtlara göre çalışır.`);
    } finally {
      setScheduleBusy(false);
    }
  };

  const closeAttendanceModal = () => {
    if (attendanceSession?.id) liveAttendanceDismissed.current.add(attendanceSession.id);
    setAttendanceSession(null);
    setAttendanceDraft([]);
    setAttendanceCameraWarn(null);
    setAttendanceLiveNote('');
    setAttendanceModalLoading(false);
    setSessionGuests([]);
    setGuestNameDraft('');
  };

  const openAttendanceForSession = useCallback(async (s: SessionRow) => {
    setAttendanceSession(s);
    setAttendanceCameraWarn(null);
    setAttendanceModalLoading(true);
    try {
      const res = await apiFetch(
        `/api/class-live-lessons?scope=attendance&session_id=${encodeURIComponent(s.id)}`
      );
      const j = await res.json().catch(() => ({}));
      const existing = Array.isArray(j.data) ? j.data : [];
      const roster = Array.isArray(j.roster) ? j.roster : [];
      const live =
        j.live && typeof j.live === 'object'
          ? (j.live as {
              provider?: string;
              running?: boolean;
              note?: string;
              suggestions?: {
                student_id?: string;
                status?: string;
                camera_status?: 'on' | 'off' | null;
                locked?: boolean;
              }[];
            })
          : null;
      setAttendanceLiveNote(liveAttendanceNote(live));
      const sugById = new Map(
        (Array.isArray(live?.suggestions) ? live.suggestions : [])
          .map((row) => [String(row.student_id || '').trim(), row] as const)
          .filter(([id]) => Boolean(id))
      );
      // Misafirler yoklamayla aynı yanıtta gelir; tespit sunucuda tazelenir
      setSessionGuests(Array.isArray(j.guests) ? (j.guests as SessionGuest[]) : []);
      const statusById = new Map<string, string>(
        existing.map((row: { student_id?: string; status?: string }) => [
          String(row.student_id || '').trim(),
          String(row.status || '').trim()
        ])
      );
      const cameraById = new Map<string, string>(
        existing.map((row: { student_id?: string; camera_status?: string | null }) => [
          String(row.student_id || '').trim(),
          String(row.camera_status || '').trim()
        ])
      );
      const storedStatus = (studentId: string) => {
        const direct = statusById.get(studentId);
        if (direct) return direct;
        const stu = resolveStudentInList(safeStudents, studentId);
        if (stu?.id && statusById.has(stu.id)) return statusById.get(stu.id)!;
        if (stu?.platformUserId && statusById.has(stu.platformUserId)) return statusById.get(stu.platformUserId)!;
        if (stu?.authUserId && statusById.has(stu.authUserId)) return statusById.get(stu.authUserId)!;
        return '';
      };
      const resolveStatus = (studentId: string) => {
        const stored = storedStatus(studentId);
        if (stored === 'excused' || stored === 'late') return stored;
        const sug = sugById.get(studentId);
        if (live?.running && sug && !sug.locked && sug.status) return String(sug.status);
        return stored;
      };
      const resolveCamera = (studentId: string, status: string): 'on' | 'off' | null => {
        if (status === 'absent' || status === 'excused') return null;
        const sug = sugById.get(studentId);
        if (
          live?.running &&
          sug &&
          !sug.locked &&
          (sug.camera_status === 'on' || sug.camera_status === 'off')
        ) {
          return sug.camera_status;
        }
        const raw = cameraById.get(studentId) || '';
        if (raw === 'on' || raw === 'open') return 'on';
        if (raw === 'off' || raw === 'closed') return 'off';
        const stu = resolveStudentInList(safeStudents, studentId);
        const alt =
          (stu?.id && cameraById.get(stu.id)) ||
          (stu?.platformUserId && cameraById.get(stu.platformUserId)) ||
          (stu?.authUserId && cameraById.get(stu.authUserId)) ||
          '';
        if (alt === 'on' || alt === 'open') return 'on';
        if (alt === 'off' || alt === 'closed') return 'off';
        if (live?.running && sug && !sug.locked) return null;
        return 'on';
      };
      const toDraftStatus = (st: string): 'present' | 'absent' | 'late' | 'excused' => {
        if (st === 'absent') return 'absent';
        if (st === 'late') return 'late';
        if (st === 'excused') return 'excused';
        return 'present';
      };
      if (roster.length) {
        setAttendanceDraft(
          roster.map((row: { student_id?: string; student_name?: string; is_trial?: boolean }) => {
            const id = String(row.student_id || '').trim();
            const status = toDraftStatus(resolveStatus(id));
            return {
              student_id: id,
              student_name: String(row.student_name || '').trim() || undefined,
              is_trial: Boolean(row.is_trial),
              status,
              camera_status: resolveCamera(id, status)
            };
          })
        );
        return;
      }
      const clsRow = classes.find((c) => c.id === s.class_id);
      const ids = Array.isArray(clsRow?.student_ids) ? clsRow!.student_ids.map(String).filter(Boolean) : [];
      setAttendanceDraft(
        ids.map((id) => {
          const status = toDraftStatus(resolveStatus(id));
          return {
            student_id: id,
            status,
            camera_status: resolveCamera(id, status)
          };
        })
      );
    } catch {
      setAttendanceDraft([]);
    } finally {
      setAttendanceModalLoading(false);
    }
  }, [classes, safeStudents]);

  useEffect(() => {
    if (!canMarkAttendance || attendanceSession || !selectedClassId) return;
    const now = new Date();
    const today = isoFromLocalDate(now);
    const minutes = now.getHours() * 60 + now.getMinutes();
    const hit = [...weekSessions]
      .filter((s) => s.class_id === selectedClassId && s.lesson_date === today)
      .filter((s) => String(s.status) !== 'cancelled')
      .filter((s) => !liveAttendanceDismissed.current.has(s.id))
      .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))
      .find((s) => {
        const start = clockMinutes(s.start_time);
        const end = clockMinutes(s.end_time);
        if (start == null || end == null || end < start) return false;
        // Ders başlar başlamaz değil: öğrenciler odaya girsin diye 10 dk sonra.
        return minutes >= start + 10 && minutes <= end + 15;
      });
    if (hit) void openAttendanceForSession(hit);
  }, [canMarkAttendance, attendanceSession, selectedClassId, weekSessions, openAttendanceForSession]);

  /**
   * Misafir işlemleri. Kayıt silinmez: "misafir değil" denilince satır
   * dismissed olur, böylece otomatik tespit aynı adı tekrar misafir yapmaz.
   */
  const guestAfterSave = (saved: unknown) => {
    const row = (saved as { data?: SessionGuest })?.data;
    if (!row?.id) return;
    setSessionGuests((prev) => prev.map((g) => (g.id === row.id ? { ...g, ...row } : g)));
  };

  const onayla = async (guest: SessionGuest) => {
    setGuestBusyId(guest.id);
    try {
      guestAfterSave(await markGuest({ guest_id: guest.id, source: 'teacher' }));
      toast.success(`${guest.display_name} misafir olarak işaretlendi`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'İşaretlenemedi');
    } finally {
      setGuestBusyId('');
    }
  };

  const isaretiKaldir = async (guest: SessionGuest) => {
    setGuestBusyId(guest.id);
    try {
      guestAfterSave(await unmarkGuest(guest.id));
      toast.success(`${guest.display_name} için misafir işareti kaldırıldı`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'İşaret kaldırılamadı');
    } finally {
      setGuestBusyId('');
    }
  };

  const misafirEkle = async () => {
    const ad = guestNameDraft.trim();
    if (!ad || !attendanceSession) return;
    setGuestAdding(true);
    try {
      const saved = (await markGuest({
        session_id: attendanceSession.id,
        display_name: ad,
        source: 'teacher'
      })) as { data?: SessionGuest };
      if (saved?.data?.id) {
        setSessionGuests((prev) => {
          const without = prev.filter((g) => g.id !== saved.data!.id);
          return [...without, saved.data!];
        });
      }
      setGuestNameDraft('');
      toast.success('Misafir eklendi');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Misafir eklenemedi');
    } finally {
      setGuestAdding(false);
    }
  };

  /** Kayıtlı öğrencinin adı onaylı bir misafir kaydıyla eşleşiyor mu? */
  const confirmedGuestNames = useMemo(() => {
    const set = new Set<string>();
    for (const g of sessionGuests) {
      if (String(g.status) !== 'confirmed') continue;
      const key = String(g.display_name || '').trim().toLocaleLowerCase('tr');
      if (key) set.add(key);
    }
    return set;
  }, [sessionGuests]);

  const attendanceSummary = useMemo(() => {
    let present = 0;
    let late = 0;
    let absent = 0;
    let excused = 0;
    let cameraOpen = 0;
    let cameraClosed = 0;
    for (const r of attendanceDraft) {
      if (r.status === 'present') present += 1;
      else if (r.status === 'late') late += 1;
      else if (r.status === 'excused') excused += 1;
      else absent += 1;
      if (r.status === 'present' || r.status === 'late') {
        if (r.camera_status === 'on') cameraOpen += 1;
        else if (r.camera_status === 'off') cameraClosed += 1;
      }
    }
    return { total: attendanceDraft.length, present, late, absent, excused, cameraOpen, cameraClosed };
  }, [attendanceDraft]);

  const setDraftStatus = (idx: number, status: 'present' | 'absent' | 'late' | 'excused') => {
    setAttendanceCameraWarn(null);
    setAttendanceDraft((prev) =>
      prev.map((r, i) =>
        i === idx
          ? {
              ...r,
              status,
              camera_status:
                status === 'absent' || status === 'excused'
                  ? null
                  : r.camera_status === 'on' || r.camera_status === 'off'
                    ? r.camera_status
                    : 'on'
            }
          : r
      )
    );
  };

  const setDraftCamera = (idx: number, camera: 'on' | 'off') => {
    setAttendanceCameraWarn(null);
    setAttendanceDraft((prev) =>
      prev.map((r, i) => (i === idx ? { ...r, camera_status: camera } : r))
    );
  };

  const bulkSetStatus = (status: 'present' | 'absent' | 'late' | 'excused') => {
    setAttendanceCameraWarn(null);
    setAttendanceDraft((prev) =>
      prev.map((r) => ({
        ...r,
        status,
        camera_status:
          status === 'absent' || status === 'excused'
            ? null
            : r.camera_status === 'on' || r.camera_status === 'off'
              ? r.camera_status
              : 'on'
      }))
    );
  };

  const bulkCamerasOn = () => {
    setAttendanceCameraWarn(null);
    setAttendanceDraft((prev) =>
      prev.map((r) =>
        r.status === 'present' || r.status === 'late' ? { ...r, camera_status: 'on' as const } : r
      )
    );
  };

  const saveAttendance = async () => {
    if (!attendanceSession || attendanceDraft.length === 0) return;
    // Kamera seçilmemiş katılanlar → varsayılan açık (Kaydet engellenmesin)
    const normalizedDraft = attendanceDraft.map((row) => {
      if (row.status === 'absent' || row.status === 'excused')
        return { ...row, camera_status: null as 'on' | 'off' | null };
      if (row.camera_status === 'on' || row.camera_status === 'off') return row;
      return { ...row, camera_status: 'on' as const };
    });
    const cameraFilled = normalizedDraft.some(
      (row, i) => row.camera_status !== attendanceDraft[i]?.camera_status
    );
    if (cameraFilled) setAttendanceDraft(normalizedDraft);
    setAttendanceSaving(true);
    setAttendanceCameraWarn(null);
    setError(null);
    try {
      const res = await apiFetch('/api/class-live-lessons?op=mark-attendance', {
        method: 'POST',
        body: JSON.stringify({
          session_id: attendanceSession.id,
          attendance: normalizedDraft.map((row) => ({
            student_id: row.student_id,
            student_name: row.student_name,
            status: row.status,
            camera_status: row.status === 'absent' ? 'n_a' : row.camera_status || 'on'
          }))
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (j.error === 'camera_status_required') {
          setAttendanceCameraWarn(String(j.message || 'Kamerası açık/kapalı bilgisi seçilmeyen öğrenciler bulunuyor.'));
          return;
        }
        toast.error(String(j.error || 'Yoklama kaydedilemedi'));
        setError(String(j.error || 'Yoklama kaydedilemedi'));
        return;
      }
      const waRows = Array.isArray(j.absent_whatsapp) ? j.absent_whatsapp : [];
      const lateRows = Array.isArray(j.late_whatsapp) ? j.late_whatsapp : [];
      const camRows = Array.isArray(j.camera_whatsapp) ? j.camera_whatsapp : [];
      const waFailed = [...waRows, ...lateRows, ...camRows].filter(
        (x: { ok?: boolean; skipped?: string }) => x && x.ok === false && x.skipped !== 'auto_whatsapp_absent_disabled' && x.skipped !== 'already_sent'
      );
      const hintWa = (note: string) => {
        const n = String(note || '').toLowerCase();
        if (n.includes('template_not_found') || n === 'template_not_found')
          return 'Devamsızlık şablonu (class_absent_notice_1) kayıtlı değil — silinmiş olabilir. CRM → WhatsApp Şablonları ekranındaki “Yoklama şablonlarını Meta’ya gönder/eşitle” işlemi şablonu geri kurar.';
        if (n.includes('parent_phone_missing')) return 'Öğrenci kartında veli telefonu (E.164) eksik veya geçersiz.';
        if (n.includes('meta_whatsapp_not_ready')) return 'Vercel’de META_WHATSAPP_TOKEN ve META_PHONE_NUMBER_ID tanımlı değil.';
        if (n.includes('meta_template_name_required')) return 'Şablonda Meta şablon adı (meta_template_name) boş.';
        if (n.includes('template_variables_invalid'))
          return 'Meta şablonundaki değişken sayısı/sırası, paneldeki twilio_variable_bindings ile uyuşmuyor.';
        if (n.includes('(#100)') || n.includes('invalid parameter'))
          return 'Meta (#100): dil kodunu (tr / tr_TR) Business ile eşleştirin; panelde "Meta adlandırılmış gövde" açık ve Meta’daki değişken adları sırayla aynı olmalı.';
        if (n.includes('template') && (n.includes('not exist') || n.includes('does not exist') || n.includes('132001')))
          return 'Meta Business’ta class_absent_notice_1 şablonu (dil tr) onaylı mı kontrol edin.';
        return String(note || 'Bilinmeyen hata');
      };
      const warnList = Array.isArray(j.warnings) ? j.warnings.map(String).filter(Boolean) : [];
      const coachWa = j.coach_whatsapp && typeof j.coach_whatsapp === 'object' ? j.coach_whatsapp : null;
      closeAttendanceModal();
      const parts: string[] = [];
      if (waFailed.length) {
        parts.push(
          ...waFailed.map((row: { student_id?: string; note?: string }) => {
            const sid = String(row.student_id || '');
            const stu = resolveStudentInList(safeStudents, sid);
            const draftName = normalizedDraft.find((d) => d.student_id === sid)?.student_name;
            const name = draftName || stu?.name || sid.slice(0, 8);
            return `${name}: ${hintWa(String(row.note || ''))}`;
          })
        );
      }
      parts.push(...warnList);
      if (coachWa?.ok && coachWa?.skipped !== 'already_sent') {
        const coachName = String(coachWa.coach_name || 'Koç');
        parts.unshift(`Koça yoklama raporu gönderildi (${coachName})`);
      } else if (coachWa?.skipped === 'already_sent') {
        /* sessiz — ders için özet daha önce gitti */
      } else if (coachWa && coachWa.ok === false && coachWa.skipped !== 'already_sent') {
        parts.push(`Koç raporu gönderilemedi: ${hintWa(String(coachWa.note || coachWa.warning || ''))}`);
      } else if (coachWa?.skipped && coachWa.skipped !== 'already_sent') {
        parts.push(`Koç raporu: ${String(coachWa.warning || coachWa.skipped)}`);
      }
      const trialRep = j.trial_report && typeof j.trial_report === 'object' ? j.trial_report : null;
      if (trialRep?.ok && Number(trialRep.sent) > 0) {
        parts.unshift(`Deneme dersi raporu ${Number(trialRep.sent)} kişiye gönderildi (koç + yöneticiler)`);
      }
      const camOk = camRows.filter((x: { ok?: boolean; skipped?: string }) => x?.ok && x.skipped !== 'already_sent').length;
      if (camOk) parts.unshift(`${camOk} veliye kamera kapalı bildirimi gönderildi`);
      if (parts.length) {
        toast.success(`Yoklama kaydedildi. ${parts.join(' · ')}`);
      } else {
        toast.success('Yoklama kaydedildi');
      }
      setError(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Yoklama hatası';
      toast.error(msg);
      setError(msg);
    } finally {
      setAttendanceSaving(false);
    }
  };

  const requestDeleteSession = (session: SessionRow) => {
    const pool = batchSessionsPool.length ? batchSessionsPool : weekSessions;
    const peers = inferSessionBatchPeers(session, pool);
    if (peers.length > 1) {
      setPendingDeleteSession({ session, peerCount: peers.length });
      return;
    }
    if (!window.confirm(`Bu tarihli (${formatDdMmYyyyDots(session.lesson_date)}) oturumu silmek istediğinize emin misiniz?`)) {
      return;
    }
    void executeDeleteSession(session, 'single');
  };

  const executeDeleteSession = async (session: SessionRow, scope: 'single' | 'batch') => {
    setDeleteSessionBusy(true);
    setError(null);
    try {
      const qs =
        scope === 'batch'
          ? `session_id=${encodeURIComponent(session.id)}&apply_scope=batch`
          : `session_id=${encodeURIComponent(session.id)}`;
      const res = await apiFetch(`/api/class-live-lessons?${qs}`, {
        method: 'DELETE'
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(String(j.error || 'Oturum silinemedi'));
        return;
      }
      setPendingDeleteSession(null);
      await loadWeekSessions();
      await loadBatchSessionsPool();
    } finally {
      setDeleteSessionBusy(false);
    }
  };

  const deleteSlot = async (id: string) => {
    const slotId = String(id || '')
      .trim()
      .replace(/^slot-/, '');
    if (!slotId) return;
    if (
      !window.confirm(
        'Bu haftalık şablon satırı silinecek (tüm haftalardaki tekrar). Yalnızca seçili günün oturumunu iptal etmek için oturum kartındaki Sil’i kullanın. Devam?'
      )
    ) {
      return;
    }
    const res = await apiFetch(`/api/class-live-lessons?slot_id=${encodeURIComponent(slotId)}`, { method: 'DELETE' });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 404) {
        setSlots((prev) => prev.filter((s) => s.id !== slotId && s.id !== id));
        await loadAll();
        setError('Şablon zaten silinmiş veya güncellenmiş; liste yenilendi.');
        return;
      }
      setError(String(j.error || 'Şablon silinemedi'));
      return;
    }
    setSlots((prev) => prev.filter((s) => s.id !== slotId));
    await loadAll();
    await loadWeekSessions();
  };

  const clearSelectedClassWeeklySchedule = async () => {
    if (!selectedClassId || !canViewPaymentSummary) return;
    if (
      !window.confirm(
        `${selectedClass?.name || 'Sınıf'} ders programı boşaltılsın mı?\n\nHaftalık şablon ve gelecek oturumlar temizlenir.\nÖğrenciler ve öğretmenler sınıfta kalır.`
      )
    ) {
      return;
    }
    setScheduleBusy(true);
    try {
      const res = await apiFetch('/api/class-live-lessons?op=clear-weekly-schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ class_id: selectedClassId })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(String(j.error || j.message || 'Program boşaltılamadı'));
        return;
      }
      toast.success(
        `Program boşaltıldı: ${j.slots_deleted ?? 0} şablon, ${j.sessions_cancelled ?? 0} gelecek oturum. Üyelikler korundu.`
      );
      await loadAll();
      await loadWeekSessions();
    } finally {
      setScheduleBusy(false);
    }
  };

  const openEditSession = (s: SessionRow) => {
    setEditingSession(s);
    setSessionEditScope('single');
    setEsSubject(s.subject);
    setEsDate(s.lesson_date);
    setEsStart(String(s.start_time || '').slice(0, 5));
    setEsEnd(String(s.end_time || '').slice(0, 5));
    setEsLink(displayMeetingLinkForRow(s, 'class', window.location.origin) || s.meeting_link || '');
    setEsHomework(s.homework || '');
    setEsTeacherId(s.teacher_id);
    setEsStatus(
      s.status === 'completed' || s.status === 'cancelled' ? s.status : 'scheduled'
    );
    setSessionEditError(null);
    setError(null);
  };

  /** Gecikme/erken bitiş: başlangıç ve bitişi birlikte kaydırır (dk). */
  const shiftSessionMinutes = (minutes: number) => {
    const shift = (hhmm: string) => {
      const [h, m] = String(hhmm || '00:00').split(':').map((x) => Number(x) || 0);
      let total = h * 60 + m + minutes;
      total = ((total % 1440) + 1440) % 1440;
      return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
    };
    setEsStart((prev) => shift(prev));
    setEsEnd((prev) => shift(prev));
    setSessionEditError(null);
  };

  const saveSessionEdit = async () => {
    if (!editingSession) return;
    setSessionEditBusy(true);
    setSessionEditError(null);
    setError(null);
    try {
      const res = await apiFetch('/api/class-live-lessons', {
        method: 'PATCH',
        body: JSON.stringify({
          id: editingSession.id,
          subject: esSubject.trim(),
          lesson_date: esDate,
          start_time: esStart.length === 5 ? `${esStart}:00` : esStart,
          end_time: esEnd.length === 5 ? `${esEnd}:00` : esEnd,
          meeting_link: meetingLinkForSave(esLink, editingSession, 'class', window.location.origin),
          homework: esHomework.trim() || null,
          status: esStatus,
          ...(sessionEditScope === 'batch' && sessionEditPeerCount > 1 ? { apply_scope: 'batch' } : {}),
          ...(esTeacherId.trim() && esTeacherId.trim() !== editingSession.teacher_id
            ? { teacher_id: esTeacherId.trim() }
            : {})
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          j.code === 'teacher_time_conflict'
            ? `${j.error || 'Çakışma'} — farklı bir saat seçin veya öğretmeni değiştirin.`
            : String(j.error || 'Oturum güncellenemedi');
        setSessionEditError(msg);
        toast.error(msg);
        return;
      }
      toast.success('Ders güncellendi.');
      setEditingSession(null);
      await loadWeekSessions();
      await loadBatchSessionsPool();
      if (Number(j.updated_count) > 1) {
        setNotice(`${j.updated_count} planlı oturum güncellendi.`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Hata');
    } finally {
      setSessionEditBusy(false);
    }
  };

  const openEditSlot = (s: SlotRow) => {
    setEditingSlotRow(s);
    setSlotEditError(null);
    setSlDay(s.day_of_week);
    setSlSubject(s.subject);
    setSlStart(String(s.start_time || '').slice(0, 5));
    setSlEnd(String(s.end_time || '').slice(0, 5));
    setSlLink(s.meeting_link || '');
    setSlHomework(s.homework || '');
    setSlTeacherId(s.teacher_id);
    setError(null);
  };

  const saveSlotEdit = async () => {
    if (!editingSlotRow) return;
    setSlotEditBusy(true);
    setSlotEditError(null);
    setError(null);
    try {
      const res = await apiFetch('/api/class-live-lessons', {
        method: 'PATCH',
        body: JSON.stringify({
          kind: 'slot',
          id: editingSlotRow.id,
          day_of_week: slDay,
          subject: slSubject.trim(),
          start_time: slStart.length === 5 ? `${slStart}:00` : slStart,
          end_time: slEnd.length === 5 ? `${slEnd}:00` : slEnd,
          meeting_link: slLink.trim(),
          homework: slHomework.trim() || null,
          ...(slTeacherId.trim() && slTeacherId.trim() !== editingSlotRow.teacher_id
            ? { teacher_id: slTeacherId.trim() }
            : {})
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          j.code === 'teacher_time_conflict'
            ? `${j.error || 'Çakışma'} — farklı bir saat seçin veya öğretmeni değiştirin.`
            : String(j.error || 'Şablon güncellenemedi');
        setSlotEditError(msg);
        toast.error(msg);
        return;
      }
      toast.success('Haftalık şablon güncellendi.');
      setEditingSlotRow(null);
      await loadAll();
      await loadWeekSessions();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Hata');
    } finally {
      setSlotEditBusy(false);
    }
  };

  const lessonsLock = useCoachLessonsMeetingsLock(effectiveUser, coaches, safeStudents);
  if (lessonsLock.locked && (isStudentView || role === 'coach')) {
    return (
      <div className="p-4">
        <CoachLessonsLockBanner
          coachName={lessonsLock.coachName}
          forStudent={isStudentView}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {isStudentView && (
        <div className="flex flex-wrap gap-2 p-1.5 bg-slate-100 rounded-xl border border-slate-200/80 w-full max-w-xl">
          <button
            type="button"
            onClick={() => setStudentScheduleTab('group')}
            className={`flex-1 min-w-[140px] px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
              studentScheduleTab === 'group'
                ? 'bg-white text-indigo-700 shadow-sm border border-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Canlı derslerim
          </button>
          <button
            type="button"
            onClick={() => setStudentScheduleTab('private')}
            className={`flex-1 min-w-[160px] px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
              studentScheduleTab === 'private'
                ? 'bg-white text-sky-700 shadow-sm border border-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Canlı özel derslerim
          </button>
        </div>
      )}

      {isStudentView && studentScheduleTab === 'private' ? (
        <StudentLiveLessonsPanel />
      ) : (
        <>
      <div className={`rounded-2xl border border-amber-200 bg-gradient-to-r from-amber-50 to-orange-50 p-4 shadow-sm ${showMobileCalendar ? 'p-3' : ''}`}>
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
            <KeyRound className="h-5 w-5" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-amber-950">Canlı derse giriş — hatırlatma</p>
            <p className="mt-2 text-sm leading-relaxed text-amber-950/90">
              Canlı grup veya etüt oturumuna bağlanırken{' '}
              <span className="rounded-md bg-white/80 px-1.5 py-0.5 font-mono font-semibold text-amber-950 shadow-sm">
                Name
              </span>{' '}
              alanına <strong>kendi adınızı</strong>,{' '}
              <span className="rounded-md bg-white/80 px-1.5 py-0.5 font-mono font-semibold text-amber-950 shadow-sm">
                Access Code
              </span>{' '}
              alanına{' '}
              <span className="rounded-md bg-amber-200/80 px-2 py-0.5 font-mono font-bold tracking-wide text-amber-950">
                123456
              </span>{' '}
              yazmayı unutmayın.
            </p>
          </div>
        </div>
      </div>

      <div className={`bg-white rounded-xl border border-slate-200 p-4 ${isStudentView ? 'hidden sm:block' : ''}`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold text-slate-800">
              {isStudentView ? 'Canlı derslerim' : 'Canlı Grup Dersi Yönetimi'}
            </h1>
            <p className="text-sm text-slate-600">
              {isStudentView ? (
                'Atandığınız grup canlı derslerini haftalık görünümde görürsünüz. Bire bir canlı özel dersler için üstteki «Canlı özel derslerim» sekmesini açın.'
              ) : (
                <>
                  Takvimde Pazartesi–Pazar için gerçek tarihler gösterilir. Öğrenci ders kapsamını sınıf kartındaki{' '}
                  <strong>kalem</strong> ile ayarlayın.
                </>
              )}
            </p>
          </div>
          {canOpenSchedulePlanner && !isStudentView ? (
            <div className="flex flex-wrap gap-2 shrink-0">
              <Link
                to="/ders-saatleri-yeni-donem"
                className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm font-medium text-indigo-800 hover:bg-indigo-100"
              >
                Ders saatleri yeni dönem programı
              </Link>
              <Link
                to="/schedule-planner"
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Ders programı planlayıcı
              </Link>
            </div>
          ) : null}
        </div>
      </div>

      {error && <div className="rounded-lg border border-red-100 bg-red-50 text-red-700 px-3 py-2 text-sm">{error}</div>}
      {CLASS_LIVE_PRESENCE_ENABLED && livePresenceError && !isStudentView ? (
        <div className="rounded-lg border border-amber-100 bg-amber-50 text-amber-800 px-3 py-2 text-sm">
          Canlı katılım: {livePresenceError}
        </div>
      ) : null}
      {notice && (
        <div className="rounded-lg border border-emerald-100 bg-emerald-50 text-emerald-800 px-3 py-2 text-sm">
          {notice}
        </div>
      )}
      {loading && <div className="text-sm text-slate-500">Yükleniyor...</div>}

      {canViewPaymentSummary && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold text-indigo-900">Grup dersi ödeme özeti ve öğretmen ödemeleri</p>
            <p className="text-sm text-indigo-800/80 mt-0.5">
              Tahsilat, taksit ve öğretmen birim ücretleri artık Muhasebe panelinde birleştirildi.
            </p>
          </div>
          <Link
            to="/muhasebe?tab=ogretmen"
            className="inline-flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Muhasebe → Öğretmen ödemeleri
          </Link>
        </div>
      )}


      <div
        className={showMobileCalendar && !isStudentView ? 'flex flex-col gap-4' : 'contents'}
      >
      <div className={showMobileCalendar && !isStudentView ? 'order-2' : undefined}>
      {canDeleteClasses ? (
        <div className="mb-3">
          <ProgramManagerPanel
            programs={eduPrograms}
            classes={classes}
            institutionId={programInstId}
            setupRequired={eduProgramsSetupRequired}
            onChanged={() => void loadEduPrograms()}
          />
        </div>
      ) : null}
      <ClassLiveClassManager
        programs={eduPrograms}
        classes={classes}
        selectedClassId={selectedClassId}
        onSelectClass={setSelectedClassId}
        students={classManagerStudents}
        onRefreshStudents={() => void loadPickerStudents()}
        teacherOptions={teacherCandidates}
        canManageClasses={canManageClasses}
        isStudentView={isStudentView}
        onCreateClass={handleCreateClass}
        onUpdateClass={handleUpdateClass}
        onDeleteClass={canDeleteClasses ? handleDeleteClass : undefined}
        livePresenceByClassId={livePresenceData?.classes}
        livePresenceLoading={livePresenceLoading}
        onPresenceStatClick={handlePresenceStatClick}
      />
      {canDeleteClasses ? (
        <div className="mt-3">
          <DeletedClassesPanel onRestored={() => void loadAll()} />
        </div>
      ) : null}
      </div>

      {CLASS_LIVE_PRESENCE_ENABLED ? (
        <ClassLivePresenceModal
          open={Boolean(presenceModal)}
          className={classes.find((c) => c.id === presenceModal?.classId)?.name || 'Sınıf'}
          kind={presenceModal?.kind || 'active'}
          presence={presenceModal ? livePresenceByClassId(presenceModal.classId) || null : null}
          onClose={handleClosePresenceModal}
        />
      ) : null}

      {selectedClass && canManageSlots && homeworkModuleEnabled ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
          <span className="text-sm font-medium text-amber-900">Ödev — {selectedClass.name}</span>
          <button
            type="button"
            onClick={() => setHomeworkModalClassId(selectedClass.id)}
            className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
          >
            Ödev ver
          </button>
          <button
            type="button"
            onClick={() => setHomeworkCheckClassId(selectedClass.id)}
            className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
          >
            Kontrol
          </button>
        </div>
      ) : null}

      {selectedClass && canManageSlots && (
        <div
          className={`bg-white rounded-xl border border-slate-200 p-4 space-y-3${showMobileCalendar && !isStudentView ? ' order-3' : ''}`}
        >
          <h2 className="font-semibold text-slate-800">Ders ekle — {selectedClass.name}</h2>

          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="radio" name="scheduleKind" checked={scheduleKind === 'sessions'} onChange={() => setScheduleKind('sessions')} />
              <span>
                <span className="font-medium text-slate-800">Tarihli oturumlar</span>
                <span className="text-slate-500 block text-xs">Tek sefer / 7 gün ara / 15 gün ara (hatırlatma ve özet bu kayıtlara göre)</span>
              </span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="radio" name="scheduleKind" checked={scheduleKind === 'template'} onChange={() => setScheduleKind('template')} />
              <span>
                <span className="font-medium text-slate-800">Yalnızca haftalık şablon</span>
                <span className="text-slate-500 block text-xs">Her hafta aynı gün-saat (takvimde kesik çizgi ile gösterilir)</span>
              </span>
            </label>
          </div>

          {scheduleKind === 'sessions' && (
            <div className="grid md:grid-cols-4 gap-2">
              <div>
                <label className="block text-xs text-slate-500 mb-0.5">İlk ders tarihi</label>
                <input
                  type="date"
                  value={lessonStartDate}
                  onChange={(e) => setLessonStartDate(e.target.value)}
                  className="w-full border border-slate-200 rounded px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-0.5">Tekrar</label>
                <select
                  value={repeatIntervalDays}
                  onChange={(e) => setRepeatIntervalDays(Number(e.target.value) as 0 | 7 | 15)}
                  className="w-full border border-slate-200 rounded px-3 py-2 text-sm"
                >
                  <option value={0}>Tek sefer (tekrarlama yok)</option>
                  <option value={7}>Haftalık (7 gün)</option>
                  <option value={15}>Her 15 gün</option>
                </select>
              </div>
              <div className={repeatIntervalDays === 0 ? 'opacity-50 pointer-events-none' : ''}>
                <label className="block text-xs text-slate-500 mb-0.5">Oturum sayısı</label>
                <input
                  type="number"
                  min={2}
                  max={52}
                  value={repeatIntervalDays === 0 ? 1 : occurrencesCount}
                  disabled={repeatIntervalDays === 0}
                  onChange={(e) => setOccurrencesCount(Math.min(52, Math.max(2, Number(e.target.value) || 2)))}
                  className="w-full border border-slate-200 rounded px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-0.5">Süre (dk)</label>
                <select
                  value={slotDurationMinutes}
                  onChange={(e) => setSlotDurationMinutes(Number(e.target.value))}
                  className="w-full border border-slate-200 rounded px-3 py-2 text-sm"
                >
                  {[40, 50, 60, 75, 90, 120].map((n) => (
                    <option key={n} value={n}>{n} dk</option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {scheduleKind === 'template' ? (
              <div>
                <label className="block text-xs text-slate-500 mb-0.5">Gün</label>
                <select value={slotDay} onChange={(e) => setSlotDay(Number(e.target.value))} className="w-full border border-slate-200 rounded px-3 py-2 text-sm">
                  {DAY_LABELS.map((d, i) => (
                    <option key={d} value={i + 1}>{d}</option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="sm:col-span-2 lg:col-span-4 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                Saat ve ders bilgilerini aşağıdan seçin; <strong>tarih</strong> yukarıdaki «İlk ders tarihi» alanından gelir.
              </div>
            )}
            <div>
              <label className="block text-xs text-slate-500 mb-0.5">Saat</label>
              <select value={slotHour} onChange={(e) => setSlotHour(Number(e.target.value))} className="w-full border border-slate-200 rounded px-3 py-2 text-sm">
                {Array.from({ length: 13 }, (_, i) => 10 + i).map((h) => (
                  <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-0.5">Dakika</label>
              <select value={slotMinute} onChange={(e) => setSlotMinute(Number(e.target.value))} className="w-full border border-slate-200 rounded px-3 py-2 text-sm">
                {Array.from({ length: 12 }, (_, i) => i * 5).map((m) => (
                  <option key={m} value={m}>{String(m).padStart(2, '0')}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-500 mb-0.5">Ders adı</label>
              <input value={slotSubject} onChange={(e) => setSlotSubject(e.target.value)} placeholder="Örn. Matematik" className="w-full border border-slate-200 rounded px-3 py-2 text-sm" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-500 mb-0.5">Öğretmen</label>
              <select
                value={canPickAnyTeacher ? slotTeacherId : actorUserId}
                onChange={(e) => setSlotTeacherId(e.target.value)}
                className="w-full border border-slate-200 rounded px-3 py-2 text-sm"
                disabled={!canPickAnyTeacher}
              >
                <option value="">{etutDersiMi(slotSubject) ? 'Öğretmen yok (etüt)' : 'Öğretmen seçin'}</option>
                {addLessonTeacherOptions.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>
          </div>
          <BbbAutoLinkFieldHint
            id="class-slot-meeting-link"
            value={slotMeetingLink}
            onChange={setSlotMeetingLink}
          />
          {scheduleKind === 'template' && (
            <div className="max-w-xs">
              <label className="block text-xs text-slate-500 mb-0.5">Şablon süre (dk)</label>
              <select
                value={slotDurationMinutes}
                onChange={(e) => setSlotDurationMinutes(Number(e.target.value))}
                className="w-full border border-slate-200 rounded px-3 py-2 text-sm"
              >
                {[40, 50, 60, 75, 90, 120].map((n) => (
                  <option key={n} value={n}>{n} dk</option>
                ))}
              </select>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {scheduleKind === 'sessions' ? (
              <button
                type="button"
                disabled={scheduleBusy}
                onClick={() => void bulkScheduleSessions()}
                className="px-4 py-2 rounded bg-emerald-600 text-white text-sm disabled:opacity-60 disabled:cursor-wait"
              >
                {scheduleBusy ? 'Oluşturuluyor…' : 'Tarihli oturumları oluştur'}
              </button>
            ) : (
              <button
                type="button"
                disabled={scheduleBusy}
                onClick={() => void createSlot()}
                className="px-4 py-2 rounded bg-teal-600 text-white text-sm disabled:opacity-60 disabled:cursor-wait"
              >
                {scheduleBusy ? 'Kaydediliyor…' : 'Şablonu kaydet'}
              </button>
            )}
          </div>
        </div>
      )}

      <div className={showMobileCalendar && !isStudentView ? 'order-1' : undefined}>
      <WeeklyLiveGridShell
        title={isStudentView ? 'Bu haftanın canlı grup dersleri' : 'Haftalık grup ders takvimi'}
        subtitle={
          showMobileCalendar
            ? isStudentView
              ? 'Gün seçin · Davet linki ile WhatsApp paylaşımı · Katıl ile bağlanın'
              : 'Gün seçin · Yoklama · Davet linki · Katıl'
            : 'Sütunlar Pazartesi → Pazar (yerel hafta). Tarihli oturumlar ve haftalık şablon üzerinden tek ekranda planlayın.'
        }
        weekRangeLabel={weekRangeLabel}
        loading={calendarLoading}
        onPrevWeek={() => setCalendarWeekMondayIso((prev) => addDaysIso(prev, -7))}
        onNextWeek={() => setCalendarWeekMondayIso((prev) => addDaysIso(prev, 7))}
        onThisWeek={() => setCalendarWeekMondayIso(mondayIsoContaining())}
        legend={
          showMobileCalendar ? null : (
          <>
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-semibold text-emerald-50 shadow-sm backdrop-blur-sm">
              <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-sm shadow-emerald-400/60" />
              Tarihli oturum
            </span>
            <span className="inline-flex items-center gap-2 rounded-full border border-indigo-300/40 bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-white backdrop-blur-sm">
              <span className="h-2 w-2 rounded-full border border-dashed border-indigo-200 bg-indigo-400/40" />
              Haftalık şablon
            </span>
          </>
          )
        }
        hint={
          showMobileCalendar
            ? undefined
            : 'Yeşil kartlar gerçek oturumdur. Kesik çizgili kartlar şablondur. «PNG görsel» logo + haftalık tablo indirir (tarihli oturum ve şablon). PDF metin listesi de üretir.'
        }
      >
        {isStudentView && calendarWeekMondayIso < mondayIsoContaining() ? (
          <GecmisHaftaUyarisi onBuHafta={() => setCalendarWeekMondayIso(mondayIsoContaining())} />
        ) : null}
        {!showMobileCalendar ? (
        <>
        <div className="flex flex-wrap items-center justify-end gap-2 border-b border-slate-100 bg-slate-50/80 px-2 py-2 sm:px-3">
          {canViewPaymentSummary && selectedClassId ? (
            <button
              type="button"
              disabled={scheduleBusy}
              onClick={() => void clearSelectedClassWeeklySchedule()}
              className="inline-flex items-center gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-900 shadow-sm hover:bg-rose-100 disabled:opacity-50"
              title="Haftalık şablon + gelecek oturumları boşalt; öğrenci/öğretmen kalır"
            >
              {scheduleBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              Programı boşalt
            </button>
          ) : null}
          <button
            type="button"
            disabled={!selectedClassId || classPngBusy || !pngExportSlots.length}
            onClick={() => {
              void (async () => {
                if (!selectedClassId || !selectedClass) return;
                setClassPngBusy(true);
                try {
                  await downloadBrandedClassSchedulePng({
                    className: selectedClass.name || 'Sınıf',
                    slots: pngExportSlots,
                    logoUrl: institution?.logo?.trim() || null,
                    institutionName: institution?.name ?? null,
                    filename: `${String(selectedClass.name || 'ders-programi')
                      .replace(/[\\/:*?"<>|]+/g, ' ')
                      .trim()} - ders programi.png`
                  });
                  toast.success('PNG indirildi — veli/öğretmenle paylaşabilirsiniz');
                } catch (e) {
                  const msg = e instanceof Error ? e.message : 'PNG oluşturulamadı';
                  window.alert(msg);
                  toast.error(msg);
                } finally {
                  setClassPngBusy(false);
                }
              })();
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-sm hover:bg-slate-50 disabled:cursor-wait disabled:opacity-50"
            title="Ders Program Planlayıcısı stili: logo + haftalık tablo PNG"
          >
            {classPngBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
            PNG görsel
          </button>
          <button
            type="button"
            disabled={!selectedClassId || classPdfSnapBusy}
            onClick={() => {
              void (async () => {
                const built = buildShareableWeekExport();
                if (!built || weekColumnDates.length !== 7) return;
                setClassPdfSnapBusy(true);
                try {
                  await downloadShareableWeekCalendarPdf({
                    columns: built.columns,
                    hours: built.hours,
                    cells: built.cells,
                    calendarTitle: `${selectedClass?.name || 'Sınıf'} haftalık program`,
                    filename: `grup-canli-ders-takvim-${weekColumnDates[0]}_${weekColumnDates[6]}.pdf`,
                    titleLine: `Grup canlı ders takvimi — ${selectedClass?.name || 'Sınıf'}`,
                    subtitleLines: [
                      weekRangeLabel,
                      '1. sayfa: haftalık program görseli. Sonrası: oturum ve şablon listesi.'
                    ],
                    listHeading: 'Ders / oturum listesi (metin)',
                    lessonLines: built.lessonLines,
                    footerNote:
                      'Veli ve öğretmenle paylaşabilirsiniz. Canlı derse katılım için uygulamadaki bağlantıları kullanın.',
                    branding: {
                      institutionName: institution?.name || 'Kurum',
                      logoUrl: institution?.logo?.trim() || null
                    }
                  });
                  toast.success('PDF indirildi');
                } catch (e) {
                  const msg = e instanceof Error ? e.message : 'PDF oluşturulamadı';
                  window.alert(msg);
                  toast.error(msg);
                } finally {
                  setClassPdfSnapBusy(false);
                }
              })();
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-emerald-600/50 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 shadow-sm hover:bg-emerald-50 disabled:cursor-wait disabled:opacity-50"
          >
            {classPdfSnapBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileDown className="h-3.5 w-3.5" />
            )}
            PDF görüntü + ders listesi
          </button>
        </div>
        <div ref={classCalendarPdfRef} className="overflow-x-auto p-2 sm:p-3">
          <table className="w-full min-w-[920px] border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-white">
                <th className="w-14 min-w-[3.5rem] bg-slate-100 px-2 py-3 text-left text-[10px] font-bold uppercase tracking-wide text-slate-500">
                  Saat
                </th>
                {DAY_LABELS.map((d, i) => {
                  const iso = weekColumnDates[i];
                  const isToday = iso === todayIso();
                  return (
                    <th
                      key={d}
                      className={`px-2 py-3 text-left align-bottom ${
                        isToday
                          ? 'border-x border-t border-amber-300/90 bg-gradient-to-b from-amber-100 to-amber-50/90 shadow-[inset_0_2px_0_0_rgba(251,191,36,0.65)]'
                          : 'border-t border-slate-100 bg-slate-50/90'
                      }`}
                    >
                      <div className={`text-[11px] font-bold ${isToday ? 'text-amber-950' : 'text-slate-700'}`}>{d}</div>
                      <div
                        className={`mt-0.5 text-[10px] font-medium tabular-nums ${isToday ? 'text-amber-800/90' : 'text-slate-500'}`}
                      >
                        {formatDdMmYyyyDots(iso)}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="bg-white">
              {calendarHours.map((hour) => (
                <tr key={hour} className="border-t border-slate-100/90 transition-colors hover:bg-slate-50/40">
                  <td className="bg-slate-50 px-2 py-2 text-right font-mono text-[11px] font-semibold tabular-nums text-slate-600">
                    {String(hour).padStart(2, '0')}:00
                  </td>
                  {weekColumnDates.map((colIso) => {
                    const sessionsHere = weekSessions.filter(
                      (s) =>
                        s.class_id === selectedClassId &&
                        s.lesson_date === colIso &&
                        Number(String(s.start_time).slice(0, 2)) === hour &&
                        s.status !== 'cancelled'
                    );
                    // Aynı saat satırında (ör. 17:00 + 17:50 Etüt) yalnızca
                    // tam başlangıç saati eşleşen oturum şablonu gizler; saat
                    // bazlı bloklama 2. dilimi düşürürdü.
                    // İptal edilen oturum da şablonu kapatır; aksi halde ders silinince
                    // haftalık şablon satırı aynı hücrede yeniden belirir ve silinmemiş gibi görünür.
                    const sessionsHereAll = weekSessions.filter(
                      (s) =>
                        s.class_id === selectedClassId &&
                        s.lesson_date === colIso &&
                        Number(String(s.start_time).slice(0, 2)) === hour
                    );
                    const coveredTemplateStarts = new Set(
                      sessionsHereAll.map(
                        (s) => `${s.teacher_id}|${String(s.start_time || '').slice(0, 5)}`
                      )
                    );
                    const templatesHere = classSlots.filter((s) => {
                      if (s.day_of_week !== dowSlotFromIso(colIso)) return false;
                      if (Number(String(s.start_time).slice(0, 2)) !== hour) return false;
                      const startHm = String(s.start_time || '').slice(0, 5);
                      if (coveredTemplateStarts.has(`${s.teacher_id}|${startHm}`)) return false;
                      return true;
                    });
                    const colToday = colIso === todayIso();
                    return (
                      <td
                        key={`${colIso}-${hour}`}
                        className={`align-top p-1.5 min-h-[52px] ${colToday ? 'bg-amber-50/55' : ''}`}
                      >
                        <div className="flex flex-col gap-1.5">
                          {sessionsHere.map((s) => {
                            const teacher = teacherCandidates.find((t) => t.id === s.teacher_id);
                            const accent = liveSubjectAccent(s.subject);
                            const st =
                              s.status === 'completed'
                                ? 'opacity-90 ring-slate-300/60'
                                : s.status === 'cancelled'
                                  ? 'opacity-75 ring-red-200'
                                  : 'ring-emerald-300/50 shadow-md';
                            const cls = classes.find((c) => c.id === s.class_id) || selectedClass;
                            const sessionLink =
                              primary4567ZoomIfApplicable({
                                subject: s.subject,
                                className: cls?.name,
                                classLevel: cls?.class_level,
                                storedLink: s.meeting_link || s.join_link
                              }) || String(s.join_link || s.meeting_link || '').trim();
                            const hasSessionLink = Boolean(sessionLink);
                            const canJoin = s.status === 'scheduled' && hasSessionLink;
                            const canWatchRecording = hasClassSessionRecordingAccess(s);
                            const isSolutionLesson = isSolutionLessonSubject(s.subject);
                            const teacherLabel = teacher?.name || s.teacher_name || s.teacher_id;
                            const priorCp = resolvePriorCheckpointForSession(
                              s,
                              checkpointsBySession,
                              priorCheckpointBySession
                            );
                            const sessionCp = checkpointsBySession[s.id];
                            const canEditTopic =
                              canManageTopicCheckpoint &&
                              (!isTeacherView || s.teacher_id === actorUserId);
                            return (
                              <div
                                key={s.id}
                                className={`rounded-xl border border-y border-r border-slate-200/75 px-2 py-2 shadow-sm ${accent.leftBar} ${accent.bg} ${accent.glow} ${st}`}
                              >
                                <div className="flex gap-1.5">
                                  <GripVertical className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p className={`text-[13px] font-bold leading-tight ${accent.title}`}>{s.subject}</p>
                                      {s.status === 'scheduled' ? (
                                        <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-emerald-800 ring-1 ring-emerald-400/40">
                                          Planlı
                                        </span>
                                      ) : null}
                                      {s.status === 'scheduled' && s.reminder_sent ? (
                                        <span className="rounded-md bg-teal-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-teal-800 ring-1 ring-teal-400/40">
                                          Hatırlatma ✓
                                        </span>
                                      ) : null}
                                      {isSolutionLesson ? (
                                        <span className="rounded-md bg-violet-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-violet-800 ring-1 ring-violet-400/40">
                                          Randevu modu
                                        </span>
                                      ) : null}
                                    </div>
                                    <p className="mt-0.5 text-[11px] font-medium text-slate-800">
                                      {teacher?.name || s.teacher_name || s.teacher_id}
                                    </p>
                                    <p className="text-[10px] tabular-nums text-slate-600">
                                      {String(s.start_time).slice(0, 5)}–{String(s.end_time).slice(0, 5)}
                                    </p>
                                    <p className="text-[10px] font-medium capitalize text-slate-400">{s.status}</p>
                                    {priorCp ? (
                                      <div className="mt-1.5 rounded-lg border border-emerald-200/80 bg-emerald-50/90 px-2 py-1.5">
                                        <p className="text-[9px] font-bold uppercase tracking-wide text-emerald-800">
                                          Nerede Kaldım?
                                        </p>
                                        <p className="text-[10px] font-medium leading-snug text-emerald-950">
                                          {formatCheckpointSummary(priorCp)}
                                        </p>
                                      </div>
                                    ) : null}
                                  </div>
                                </div>
                                <div className="mt-2 flex flex-wrap gap-1 calendar-pdf-hide-ui">
                                  {canShowSessionGuestInvite(s) && canShareGuestInvite ? (
                                    <button
                                      type="button"
                                      title="WhatsApp için kısa davet linki ve ders bilgisi panoya kopyalanır"
                                      onClick={() => void copySessionGuestLink(s)}
                                      className="rounded-lg border border-violet-300 bg-white px-2 py-1 text-[10px] font-semibold text-violet-700 hover:bg-violet-50"
                                    >
                                      Davet linki
                                    </button>
                                  ) : null}
                                  {isStudentView && isSolutionLesson ? (
                                    <SolutionLessonStudentActions
                                      session={s}
                                      teacherName={teacherLabel}
                                      studentDefaults={studentAppointmentDefaults}
                                      onJoin={(row) => void joinClassSession(row)}
                                    />
                                  ) : isSolutionLesson && canJoin ? (
                                    <>
                                      <p className="w-full text-[9px] text-violet-700">
                                        Öğrenci panelinde «Randevu Al» görünür.
                                      </p>
                                      <button
                                        type="button"
                                        onClick={() => void joinClassSession(s)}
                                        className="rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-2 py-1 text-[10px] font-semibold text-white shadow-sm hover:brightness-110"
                                      >
                                        Katıl
                                      </button>
                                    </>
                                  ) : canJoin ? (
                                    <button
                                      type="button"
                                      onClick={() => void joinClassSession(s)}
                                      className="rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-2 py-1 text-[10px] font-semibold text-white shadow-sm hover:brightness-110"
                                    >
                                      Katıl
                                    </button>
                                  ) : null}
                                  {isStudentView &&
                                  s.status === 'completed' &&
                                  s.teacher_id &&
                                  !String(s.id).startsWith('slot-') &&
                                  !reviewedClassSessionIds.has(s.id) ? (
                                    <button
                                      type="button"
                                      onClick={() => setReviewSession(s)}
                                      className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2 py-1 text-[10px] font-semibold text-white hover:bg-amber-600"
                                    >
                                      <Star className="h-3 w-3" />
                                      Değerlendir
                                    </button>
                                  ) : isStudentView &&
                                    s.status === 'completed' &&
                                    reviewedClassSessionIds.has(s.id) ? (
                                    <span className="rounded-lg bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700">
                                      Değerlendirildi
                                    </span>
                                  ) : null}
                                  {canWatchRecording ? (
                                    <button
                                      type="button"
                                      title="Ders kaydı / tekrar izleme bağlantısı"
                                      onClick={() => void watchClassSessionRecording(s)}
                                      className="inline-flex items-center gap-0.5 rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-600 px-2 py-1 text-[10px] font-semibold text-white shadow-sm hover:brightness-110"
                                    >
                                      <PlayCircle className="h-3 w-3 shrink-0" aria-hidden />
                                      Kaydı izle
                                    </button>
                                  ) : null}
                                  {canSendLessonReminder && s.status === 'scheduled' && !s.reminder_sent && !shouldSkipClassLessonReminder(s.subject) ? (
                                    <button
                                      type="button"
                                      disabled={reminderBusyId === s.id}
                                      title="Otomatik cron gitmezse — aynı WhatsApp şablonu ile manuel hatırlatma"
                                      onClick={() => void sendSessionLessonReminder(s)}
                                      className="inline-flex items-center gap-0.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-2 py-1 text-[10px] font-semibold text-white shadow-sm hover:brightness-110 disabled:cursor-wait disabled:opacity-60"
                                    >
                                      {reminderBusyId === s.id ? (
                                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                                      ) : (
                                        <Bell className="h-3 w-3 shrink-0" aria-hidden />
                                      )}
                                      Hatırlat
                                    </button>
                                  ) : null}
                                  {canEditTopic && (s.status === 'scheduled' || s.status === 'completed') ? (
                                    <button
                                      type="button"
                                      title="Konu, kitap ve sayfa kaydı (Nerede Kaldım?)"
                                      onClick={() => openTopicCheckpointModal(s, sessionCp)}
                                      className="inline-flex items-center gap-0.5 rounded-lg border border-emerald-400 bg-white px-2 py-1 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-50"
                                    >
                                      <MapPin className="h-3 w-3 shrink-0" />
                                      {sessionCp ? 'Konu kaydı' : 'Nerede Kaldım?'}
                                    </button>
                                  ) : null}
                                  {canMarkAttendance && (s.status === 'scheduled' || s.status === 'completed') ? (
                                    <button
                                      type="button"
                                      title="Öğrenci katılımını manuel işaretle; devamsızlar için veli WhatsApp"
                                      className="rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 px-2 py-1 text-[10px] font-semibold text-white shadow-sm hover:brightness-110"
                                      onClick={() => void openAttendanceForSession(s)}
                                    >
                                      Yoklama
                                    </button>
                                  ) : null}
                                  {/* Ders bitince tek tık: sade ödev penceresi */}
                                  {homeworkModuleEnabled && s.status === 'completed' ? (
                                    <>
                                      <button
                                        type="button"
                                        title="Bu dersin ardından ödev ver"
                                        onClick={() => setHomeworkModalClassId(s.class_id || selectedClassId)}
                                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-900 hover:bg-amber-100"
                                      >
                                        Ödev Ver
                                      </button>
                                      <button
                                        type="button"
                                        title="Kim yaptı, kim yapmadı"
                                        onClick={() => setHomeworkCheckClassId(s.class_id || selectedClassId)}
                                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50"
                                      >
                                        Kontrol
                                      </button>
                                    </>
                                  ) : null}
                                  {canManageSlots && s.status !== 'cancelled' ? (
                                    <button
                                      type="button"
                                      onClick={() => openEditSession(s)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-white px-2 py-1 text-[10px] font-semibold text-indigo-700 shadow-sm hover:bg-indigo-50"
                                    >
                                      <Pencil className="h-3 w-3" />
                                      Düzenle
                                    </button>
                                  ) : null}
                                  {canManageSlots && s.status !== 'cancelled' ? (
                                    <button
                                      type="button"
                                      onClick={() => requestDeleteSession(s)}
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
                          {templatesHere.map((s) => {
                            const teacher = teacherCandidates.find((t) => t.id === s.teacher_id);
                            const accent = liveSubjectAccent(s.subject);
                            const slotJoinUrl =
                              primary4567ZoomIfApplicable({
                                subject: s.subject,
                                className: selectedClass?.name,
                                classLevel: selectedClass?.class_level,
                                storedLink: s.meeting_link || s.join_link
                              }) || String(s.join_link || s.meeting_link || '').trim();
                            return (
                              <div
                                key={s.id}
                                className="rounded-xl border border-dashed border-indigo-300/80 border-l-[4px] border-l-indigo-400 bg-gradient-to-br from-indigo-50/95 to-white px-2.5 py-2 shadow-sm ring-1 ring-indigo-100/80"
                              >
                                <p className={`text-[12px] font-bold ${accent.title}`}>{s.subject}</p>
                                <p className="text-[10px] font-semibold uppercase tracking-wide text-indigo-600">Şablon</p>
                                <p className="text-[11px] text-slate-600">
                                  {teacher?.name || s.teacher_name || s.teacher_id} · {String(s.start_time).slice(0, 5)}
                                </p>
                                <div className="mt-1.5 flex flex-wrap gap-1 calendar-pdf-hide-ui">
                                  {slotJoinUrl ? (
                                    <button
                                      type="button"
                                      onClick={() => void joinClassSession(s)}
                                      className="rounded-lg bg-indigo-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-indigo-700"
                                    >
                                      Katıl
                                    </button>
                                  ) : null}
                                  {canManageSlots ? (
                                    <button
                                      type="button"
                                      onClick={() => openEditSlot(s)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-white px-2 py-1 text-[10px] font-semibold text-indigo-700 shadow-sm hover:bg-indigo-50"
                                    >
                                      <Pencil className="h-3 w-3" />
                                      Düzenle
                                    </button>
                                  ) : null}
                                  {canManageSlots ? (
                                    <button
                                      type="button"
                                      onClick={() => void deleteSlot(s.id)}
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
              ))}
            </tbody>
          </table>
        </div>
        </>
        ) : (
          <ClassLiveStudentMobileCalendar
            weekColumnDates={weekColumnDates}
            weekSessions={weekSessions.filter(
              (s) => s.class_id === selectedClassId && s.status !== 'cancelled'
            )}
            classSlots={classSlots}
            teacherCandidates={teacherCandidates}
            formatDateDots={formatDdMmYyyyDots}
            dowFromIso={dowSlotFromIso}
            todayIso={todayIso()}
            onJoinSession={(s) => void joinClassSession(s)}
            onWatchSession={(s) => void watchClassSessionRecording(s)}
            onCopyGuestLink={canShareGuestInvite ? (s) => void copySessionGuestLink(s) : undefined}
            onOpenAttendance={canMarkAttendance ? (s) => void openAttendanceForSession(s) : undefined}
            onReviewTeacher={
              isStudentView
                ? (s) => {
                    if (s.status === 'completed' && s.teacher_id && !reviewedClassSessionIds.has(s.id)) {
                      setReviewSession(s);
                    }
                  }
                : undefined
            }
            reviewedSessionIds={isStudentView ? reviewedClassSessionIds : undefined}
            studentAppointmentDefaults={studentAppointmentDefaults}
            className={selectedClass?.name}
            classLevel={selectedClass?.class_level}
          />
        )}
      </WeeklyLiveGridShell>
      </div>
      </div>

      
      <TeacherReviewModal
        open={Boolean(reviewSession)}
        classSessionId={reviewSession?.id || ''}
        teacherName={
          teacherCandidates.find((x) => x.id === reviewSession?.teacher_id)?.name ||
          reviewSession?.teacher_name ||
          undefined
        }
        lessonTitle={reviewSession?.subject}
        onClose={() => setReviewSession(null)}
        onSubmitted={() => {
          if (reviewSession?.id) {
            setReviewedClassSessionIds((prev) => new Set(prev).add(reviewSession.id));
          }
        }}
      />

      {pendingDeleteSession ? (
        <AppModal
          open
          onClose={() => (deleteSessionBusy ? undefined : setPendingDeleteSession(null))}
          panelClassName="max-w-md"
        >
          <AppModalHeader>
            <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
              <Trash2 className="h-5 w-5 text-red-600" />
              Oturumu sil
            </h3>
            <button
              type="button"
              className="text-sm text-slate-500 hover:text-slate-800 disabled:opacity-50"
              disabled={deleteSessionBusy}
              onClick={() => setPendingDeleteSession(null)}
            >
              Kapat
            </button>
          </AppModalHeader>
          <AppModalBody className="space-y-3">
            <p className="text-sm text-slate-700">
              <span className="font-semibold">{pendingDeleteSession.session.subject}</span>
              {' · '}
              {formatDdMmYyyyDots(pendingDeleteSession.session.lesson_date)}
              {' · '}
              {String(pendingDeleteSession.session.start_time || '').slice(0, 5)}
            </p>
            <p className="text-sm text-slate-600">
              Bu ders {pendingDeleteSession.peerCount} planlı periyottan oluşan bir serinin parçası. Ne
              silmek istediğinizi seçin:
            </p>
          </AppModalBody>
          <AppModalFooter>
            <div className="flex w-full flex-col gap-2">
              <button
                type="button"
                disabled={deleteSessionBusy}
                onClick={() => void executeDeleteSession(pendingDeleteSession.session, 'single')}
                className="min-h-[44px] rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {deleteSessionBusy ? 'Siliniyor…' : 'Sadece bu periyodu sil'}
              </button>
              <button
                type="button"
                disabled={deleteSessionBusy}
                onClick={() => void executeDeleteSession(pendingDeleteSession.session, 'batch')}
                className="min-h-[44px] rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-800 hover:bg-red-50 disabled:opacity-60"
              >
                Tüm planlı periyotları sil ({pendingDeleteSession.peerCount})
              </button>
              <button
                type="button"
                disabled={deleteSessionBusy}
                onClick={() => setPendingDeleteSession(null)}
                className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                Vazgeç
              </button>
            </div>
          </AppModalFooter>
        </AppModal>
      ) : null}

      {editingSession ? (
        <AppModal open onClose={() => setEditingSession(null)} panelClassName="max-w-lg">
          <AppModalHeader>
            <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
              <Pencil className="h-5 w-5 text-indigo-600" />
              Oturumu düzenle
            </h3>
            <button
              type="button"
              className="text-sm text-slate-500 hover:text-slate-800"
              onClick={() => setEditingSession(null)}
            >
              Kapat
            </button>
          </AppModalHeader>
          <AppModalBody className="space-y-4">
            {sessionEditPeerCount > 1 ? (
              <fieldset className="space-y-2 rounded-lg border border-violet-200 bg-violet-50/50 p-3">
                <legend className="px-1 text-sm font-medium text-violet-900">Düzenleme kapsamı</legend>
                <label className="flex cursor-pointer items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="sessionEditScope"
                    checked={sessionEditScope === 'single'}
                    onChange={() => setSessionEditScope('single')}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium text-slate-800">Yalnızca bu oturum</span>
                    <span className="block text-xs text-slate-500">
                      {formatDdMmYyyyDots(editingSession.lesson_date)} tarihli ders
                    </span>
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="sessionEditScope"
                    checked={sessionEditScope === 'batch'}
                    onChange={() => setSessionEditScope('batch')}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium text-slate-800">Tüm planlı periyotlar ({sessionEditPeerCount})</span>
                    <span className="block text-xs text-slate-500">
                      Yalnızca aynı gün ve saatteki planlı oturumlara uygulanır (ör. tüm Cuma günleri). Salı/Çarşamba
                      gibi diğer günlere dokunulmaz.
                    </span>
                  </span>
                </label>
              </fieldset>
            ) : null}
            {sessionEditError ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                {sessionEditError}
              </div>
            ) : null}
            <label className="block text-sm">
              <span className="text-slate-600">Ders</span>
              <input
                value={esSubject}
                onChange={(e) => setEsSubject(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"
              />
            </label>
            <label className="block text-sm">
              <span className="text-slate-600">Tarih</span>
              <input
                type="date"
                value={esDate}
                onChange={(e) => setEsDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="text-slate-600">Başlangıç</span>
                <input
                  type="time"
                  value={esStart}
                  onChange={(e) => setEsStart(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"
                />
              </label>
              <label className="block text-sm">
                <span className="text-slate-600">Bitiş</span>
                <input
                  type="time"
                  value={esEnd}
                  onChange={(e) => setEsEnd(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"
                />
              </label>
            </div>
            <div className="rounded-lg bg-slate-50 p-3 ring-1 ring-slate-100">
              <p className="text-xs font-semibold text-slate-600">Gecikme / erken bitiş</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Başlangıç ve bitiş saatini birlikte kaydırır. Kaydet’e basınca çakışma kontrolü yapılır.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {[-15, -10, -5, 5, 10, 15, 20, 30].map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={sessionEditBusy}
                    onClick={() => shiftSessionMinutes(m)}
                    className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-60"
                  >
                    {m > 0 ? `+${m}` : m} dk
                  </button>
                ))}
              </div>
            </div>
            <label className="block text-sm">
              <span className="text-slate-600">Ders durumu</span>
              <select
                value={esStatus}
                onChange={(e) =>
                  setEsStatus(e.target.value as 'scheduled' | 'completed' | 'cancelled')
                }
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                <option value="scheduled">Planlandı</option>
                <option value="completed">Tamamlandı</option>
                <option value="cancelled">İptal edildi</option>
              </select>
              <span className="mt-1 block text-xs text-slate-500">
                İptal edilen ders takvimden kalkar ve şablondan yeniden oluşturulmaz.
              </span>
            </label>
            <label className="block text-sm">
              <span className="text-slate-600">Öğretmen</span>
              <select
                value={esTeacherId}
                onChange={(e) => setEsTeacherId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                {classTeacherOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-xs text-slate-500">
                Liste, sınıfa atanmış öğretmenlerden gelir; yeni öğretmen için önce sınıf atamalarını güncelleyin.
              </span>
            </label>
            <BbbAutoLinkFieldHint
              id="class-session-edit-link"
              value={esLink}
              onChange={setEsLink}
              placeholder="Canlı ders linki veya kayıt URL’si"
            />
            <p className="text-xs text-slate-500 -mt-1">
              Kayıt otomatik gelmezse: BBB yönetiminden oynatma URL’sini kopyalayıp bu alana yapıştırın veya
              «Kaydı izle» ile 5–15 dk sonra tekrar deneyin (derste kayıt başlatılmış olmalı).
            </p>
            <label className="block text-sm">
              <span className="text-slate-600">Ödev (isteğe bağlı)</span>
              <textarea
                value={esHomework}
                onChange={(e) => setEsHomework(e.target.value)}
                rows={2}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </label>
          </AppModalBody>
          <AppModalFooter>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-2">
              <button
                type="button"
                className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-700"
                onClick={() => setEditingSession(null)}
              >
                Vazgeç
              </button>
              <button
                type="button"
                disabled={sessionEditBusy}
                onClick={() => void saveSessionEdit()}
                className="min-h-[44px] rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {sessionEditBusy ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            </div>
          </AppModalFooter>
        </AppModal>
      ) : null}

      {editingSlotRow ? (
        <AppModal open onClose={() => setEditingSlotRow(null)} panelClassName="max-w-lg">
          <AppModalHeader>
            <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
              <Pencil className="h-5 w-5 text-indigo-600" />
              Haftalık şablonu düzenle
            </h3>
            <button
              type="button"
              className="text-sm text-slate-500 hover:text-slate-800"
              onClick={() => setEditingSlotRow(null)}
            >
              Kapat
            </button>
          </AppModalHeader>
          <AppModalBody className="space-y-4">
            <label className="block text-sm">
              <span className="text-slate-600">Gün</span>
              <select
                value={slDay}
                onChange={(e) => setSlDay(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                  <option key={d} value={d}>
                    {DAY_LABELS[d - 1]}
                  </option>
                ))}
              </select>
            </label>
            {slotEditError ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                {slotEditError}
              </div>
            ) : null}
            <label className="block text-sm">
              <span className="text-slate-600">Ders</span>
              <input
                value={slSubject}
                onChange={(e) => setSlSubject(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="text-slate-600">Başlangıç</span>
                <input
                  type="time"
                  value={slStart}
                  onChange={(e) => setSlStart(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"
                />
              </label>
              <label className="block text-sm">
                <span className="text-slate-600">Bitiş</span>
                <input
                  type="time"
                  value={slEnd}
                  onChange={(e) => setSlEnd(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"
                />
              </label>
            </div>
            <label className="block text-sm">
              <span className="text-slate-600">Öğretmen</span>
              <select
                value={slTeacherId}
                onChange={(e) => setSlTeacherId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                {classTeacherOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <BbbAutoLinkFieldHint id="class-slot-edit-link" value={slLink} onChange={setSlLink} />
            <label className="block text-sm">
              <span className="text-slate-600">Ödev (isteğe bağlı)</span>
              <textarea
                value={slHomework}
                onChange={(e) => setSlHomework(e.target.value)}
                rows={2}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </label>
          </AppModalBody>
          <AppModalFooter>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-2">
              <button
                type="button"
                className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-700"
                onClick={() => setEditingSlotRow(null)}
              >
                Vazgeç
              </button>
              <button
                type="button"
                disabled={slotEditBusy}
                onClick={() => void saveSlotEdit()}
                className="min-h-[44px] rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
              >
                {slotEditBusy ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            </div>
          </AppModalFooter>
        </AppModal>
      ) : null}

      {attendanceSession ? (
        <AppModal open onClose={closeAttendanceModal} panelClassName="max-w-lg">
          <AppModalHeader>
            <div>
              <h3 className="font-semibold text-slate-900">Yoklama</h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {attendanceSession.subject} · {formatDdMmYyyyDots(attendanceSession.lesson_date)} ·{' '}
                {String(attendanceSession.start_time).slice(0, 5)}
              </p>
            </div>
            <button
              type="button"
              className="text-sm text-slate-500 hover:text-slate-800 shrink-0"
              onClick={closeAttendanceModal}
            >
              Kapat
            </button>
          </AppModalHeader>
          <AppModalBody className="space-y-3 max-h-[min(60dvh,480px)] overflow-y-auto">
            {attendanceModalLoading ? (
              <p className="text-sm text-slate-500">Yükleniyor…</p>
            ) : attendanceDraft.length === 0 ? (
              <p className="text-sm text-amber-800 bg-amber-50 border border-amber-100 rounded-lg px-3 py-2">
                Bu sınıfa henüz öğrenci atanmamış veya liste boş. Önce sınıf üyelerinden öğrenci ekleyin.
              </p>
            ) : (
              <>
                {attendanceLiveNote ? (
                  <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-950 space-y-2">
                    <p>{attendanceLiveNote}</p>
                    <button
                      type="button"
                      disabled={attendanceModalLoading}
                      onClick={() => attendanceSession && void openAttendanceForSession(attendanceSession)}
                      className="rounded-lg border border-sky-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-sky-900 disabled:opacity-50 touch-manipulation"
                    >
                      Katılımı yenile
                    </button>
                  </div>
                ) : null}
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-3">
                  <span>👥 {attendanceSummary.total} Öğrenci</span>
                  <span>✅ {attendanceSummary.present} Katıldı</span>
                  <span>🕐 {attendanceSummary.late} Geç</span>
                  <span>❌ {attendanceSummary.absent} Katılmadı</span>
                  <span>🟡 {attendanceSummary.excused} İzinli</span>
                  <span>🎥 {attendanceSummary.cameraOpen} Kamera açık</span>
                  <span>🚫 {attendanceSummary.cameraClosed} Kamera kapalı</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => bulkSetStatus('present')}
                    className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 touch-manipulation"
                  >
                    Tümünü Katıldı
                  </button>
                  <button
                    type="button"
                    onClick={() => bulkSetStatus('absent')}
                    className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-800 touch-manipulation"
                  >
                    Tümünü Katılmadı
                  </button>
                  <button
                    type="button"
                    onClick={() => bulkSetStatus('excused')}
                    className="rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-[11px] font-semibold text-violet-800 touch-manipulation"
                  >
                    Tümünü İzinli
                  </button>
                  <button
                    type="button"
                    onClick={() => bulkCamerasOn()}
                    className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] font-semibold text-sky-800 touch-manipulation"
                  >
                    Katılanların kamerasını açık yap
                  </button>
                </div>
                {attendanceDraft.some((r) => r.is_trial) ? (
                  <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                    <p className="font-semibold">🧪 Bu derste deneme dersine katılan öğrenci var</p>
                    <p className="mt-0.5">
                      {attendanceDraft
                        .filter((r) => r.is_trial)
                        .map((r) => r.student_name || resolveStudentInList(safeStudents, r.student_id)?.name || r.student_id)
                        .join(', ')}
                      . Yoklamayı kaydedince katılım durumu öğrencinin koçuna ve yöneticilere rapor olarak gider.
                    </p>
                  </div>
                ) : null}
                {attendanceCameraWarn ? (
                  <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    {attendanceCameraWarn}
                  </p>
                ) : null}
                {attendanceDraft.map((row, idx) => {
                  const stu = resolveStudentInList(safeStudents, row.student_id);
                  const displayName = row.student_name || stu?.name || row.student_id;
                  const showCam = row.status === 'present' || row.status === 'late';
                  return (
                    <div
                      key={row.student_id}
                      className="border border-slate-100 rounded-xl px-3 py-2.5 space-y-2"
                    >
                      <div className="flex items-center gap-1.5 text-sm font-medium text-slate-800">
                        <span className="truncate">{displayName}</span>
                        {row.is_trial ? (
                          <span className="shrink-0 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-800">
                            Deneme dersi
                          </span>
                        ) : null}
                        {/* Bu derste misafir olarak işaretlenmiş kayıtlı öğrenci */}
                        {confirmedGuestNames.has(
                          String(displayName || '').trim().toLocaleLowerCase('tr')
                        ) ? (
                          <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
                            Misafir
                          </span>
                        ) : null}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                        {(
                          [
                            { v: 'present' as const, label: '✅ Katıldı', active: 'bg-emerald-600 text-white border-emerald-600' },
                            { v: 'absent' as const, label: '❌ Katılmadı', active: 'bg-rose-600 text-white border-rose-600' },
                            { v: 'late' as const, label: '🕐 Geç', active: 'bg-amber-600 text-white border-amber-600' },
                            { v: 'excused' as const, label: '🟡 İzinli', active: 'bg-violet-600 text-white border-violet-600' }
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.v}
                            type="button"
                            onClick={() => setDraftStatus(idx, opt.v)}
                            className={`min-h-[40px] rounded-lg border px-1 text-[11px] font-semibold touch-manipulation ${
                              row.status === opt.v ? opt.active : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      {showCam ? (
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setDraftCamera(idx, 'on')}
                            className={`min-h-[40px] rounded-lg border px-2 text-[11px] font-semibold touch-manipulation ${
                              row.camera_status === 'on'
                                ? 'bg-sky-600 text-white border-sky-600'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            🎥 Kamera açık
                          </button>
                          <button
                            type="button"
                            onClick={() => setDraftCamera(idx, 'off')}
                            className={`min-h-[40px] rounded-lg border px-2 text-[11px] font-semibold touch-manipulation ${
                              row.camera_status === 'off'
                                ? 'bg-slate-700 text-white border-slate-700'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            🚫 Kamera kapalı
                          </button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}

                {/*
                  Misafir öğrenciler — yalnız öğretmenin manuel işaretledikleri.
                  Davet linkiyle derse girenler otomatik burada listelenmez.
                */}
                <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-3 py-2.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-amber-900">
                      Misafir öğrenciler
                      {sessionGuests.filter((g) => String(g.status) === 'confirmed').length ? (
                        <span className="ml-1.5 rounded bg-amber-200 px-1.5 py-0.5 text-[10px] text-amber-950">
                          {sessionGuests.filter((g) => String(g.status) === 'confirmed').length}
                        </span>
                      ) : null}
                    </p>
                  </div>

                  {sessionGuests.filter((g) => String(g.status) !== 'dismissed').length === 0 ? (
                    <p className="text-[11px] text-amber-900/80">
                      Derse listenin dışından katılan görünmüyor. Varsa aşağıdan adını yazıp
                      ekleyebilirsiniz.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {sessionGuests
                        .filter((g) => String(g.status) !== 'dismissed')
                        .map((g) => {
                          const onayli = String(g.status) === 'confirmed';
                          const busy = guestBusyId === g.id;
                          return (
                            <div
                              key={g.id}
                              className="rounded-lg bg-white px-2.5 py-2 ring-1 ring-amber-100"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-sm font-medium text-slate-800">
                                  {g.display_name}
                                </span>
                                {onayli ? (
                                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
                                    Misafir
                                  </span>
                                ) : (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                                    ⚠ Muhtemel Misafir
                                  </span>
                                )}
                                {g.is_first_visit ? (
                                  <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-900">
                                    İlk kez
                                  </span>
                                ) : (
                                  <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-900">
                                    {g.total_guest_visits}. misafir ders
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 text-[10px] text-slate-500">
                                {guestSourceLabel(String(g.source))}
                                {g.minutes_present != null ? ` · ${g.minutes_present} dk derste` : ''}
                                {g.student_name ? ` · Öğrenci: ${g.student_name}` : ''}
                              </p>
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {!onayli ? (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void onayla(g)}
                                    className="min-h-[36px] rounded-lg bg-amber-600 px-2.5 text-[11px] font-semibold text-white disabled:opacity-50 touch-manipulation"
                                  >
                                    Misafir Olarak Onayla
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void isaretiKaldir(g)}
                                  className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 disabled:opacity-50 touch-manipulation"
                                >
                                  Misafir işaretini kaldır
                                </button>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  )}

                  <div className="flex gap-1.5">
                    <input
                      value={guestNameDraft}
                      onChange={(e) => setGuestNameDraft(e.target.value)}
                      placeholder="Misafir adı soyadı"
                      className="min-h-[36px] min-w-0 flex-1 rounded-lg border border-amber-200 bg-white px-2 text-xs"
                    />
                    <button
                      type="button"
                      disabled={!guestNameDraft.trim() || guestAdding}
                      onClick={() => void misafirEkle()}
                      className="min-h-[36px] shrink-0 rounded-lg border border-amber-300 bg-white px-2.5 text-[11px] font-semibold text-amber-900 disabled:opacity-50 touch-manipulation"
                    >
                      Misafir olarak işaretle
                    </button>
                  </div>
                </div>
              </>
            )}
          </AppModalBody>
          <AppModalFooter className="gap-2">
            <button
              type="button"
              className="min-h-[44px] flex-1 rounded-lg border border-slate-200 text-sm font-medium touch-manipulation"
              onClick={closeAttendanceModal}
            >
              İptal
            </button>
            <button
              type="button"
              disabled={attendanceModalLoading || attendanceDraft.length === 0 || attendanceSaving}
              className="min-h-[44px] flex-1 rounded-lg bg-amber-600 text-white text-sm font-semibold disabled:opacity-50 touch-manipulation"
              onClick={() => void saveAttendance()}
            >
              {attendanceSaving ? 'Kaydediliyor…' : 'Onayla ve mesaj gönder'}
            </button>
          </AppModalFooter>
        </AppModal>
      ) : null}
      {topicCheckpointModal ? (
        <ClassLessonTopicCheckpointModal
          open
          session={topicCheckpointModal.session}
          initialCheckpoint={topicCheckpointModal.initial}
          onClose={() => setTopicCheckpointModal(null)}
          onSaved={(row) => {
            if (row.class_session_id) {
              setCheckpointsBySession((prev) => ({ ...prev, [String(row.class_session_id)]: row }));
            }
            void refreshCheckpointsForWeek(weekSessions);
          }}
        />
      ) : null}
      <EduPostLessonHomeworkModal
        open={postLessonHwOpen && !homeworkModuleEnabled}
        onClose={() => setPostLessonHwOpen(false)}
      />
        </>
      )}
      {recordingAlertModal}
      {homeworkModuleEnabled ? (
        <>
          <HomeworkQuickModal
            open={Boolean(homeworkModalClassId)}
            classId={homeworkModalClassId}
            className={classes.find((c) => c.id === homeworkModalClassId)?.name || null}
            classLevel={classes.find((c) => c.id === homeworkModalClassId)?.class_level || null}
            onClose={() => setHomeworkModalClassId('')}
          />
          <HomeworkCheckModal
            open={Boolean(homeworkCheckClassId)}
            classId={homeworkCheckClassId}
            className={classes.find((c) => c.id === homeworkCheckClassId)?.name || null}
            onClose={() => setHomeworkCheckClassId('')}
          />
        </>
      ) : null}
    </div>
  );
}
