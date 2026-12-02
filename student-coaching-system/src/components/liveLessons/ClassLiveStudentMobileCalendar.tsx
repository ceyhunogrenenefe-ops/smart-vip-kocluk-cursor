import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardList, Copy, PlayCircle, Star } from 'lucide-react';
import { liveSubjectAccent } from './liveSubjectAccent';
import { hasClassSessionRecordingAccess } from '../../lib/liveLessonUtils';
import { primary4567ZoomIfApplicable } from '../../lib/primary4567Zoom';
import { cn } from '../../lib/utils';
import { SolutionLessonStudentActions } from '../solutionAppointments/SolutionLessonStudentActions';
import { isSolutionLessonSubject } from '../../lib/solutionAppointments/utils';

type SessionRow = {
  id: string;
  lesson_date: string;
  start_time: string;
  end_time: string;
  subject: string;
  teacher_id: string;
  teacher_name?: string;
  status: string;
  meeting_link?: string;
  join_link?: string;
  recording_link?: string | null;
  bbb_meeting_id?: string | null;
};

type SlotRow = {
  id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  subject: string;
  teacher_id: string;
  teacher_name?: string;
  meeting_link: string;
};

type TeacherOption = { id: string; name: string };

const DAY_SHORT = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

export type ClassLiveStudentMobileCalendarProps = {
  weekColumnDates: string[];
  weekSessions: SessionRow[];
  classSlots: SlotRow[];
  teacherCandidates: TeacherOption[];
  formatDateDots: (iso: string) => string;
  dowFromIso: (iso: string) => number;
  todayIso: string;
  onJoinSession?: (s: SessionRow) => void;
  onWatchSession?: (s: SessionRow) => void;
  /** Öğretmen/koç: WhatsApp davet metnini panoya kopyala */
  onCopyGuestLink?: (s: SessionRow) => void;
  /** Öğretmen/koç: manuel yoklama */
  onOpenAttendance?: (s: SessionRow) => void;
  /** Öğrenci: tamamlanan grup dersi öğretmen değerlendirmesi */
  onReviewTeacher?: (s: SessionRow) => void;
  reviewedSessionIds?: Set<string>;
  studentAppointmentDefaults?: { name?: string; class_level?: string };
  className?: string | null;
  classLevel?: string | null;
};

/** Öğrenci mobil — haftalık grid yerine gün seçimi + ders listesi */
export function ClassLiveStudentMobileCalendar({
  weekColumnDates,
  weekSessions,
  classSlots,
  teacherCandidates,
  formatDateDots,
  dowFromIso,
  todayIso,
  onJoinSession,
  onWatchSession,
  onCopyGuestLink,
  onOpenAttendance,
  onReviewTeacher,
  reviewedSessionIds,
  studentAppointmentDefaults,
  className,
  classLevel
}: ClassLiveStudentMobileCalendarProps) {
  const [dayIdx, setDayIdx] = useState(() => {
    const idx = weekColumnDates.indexOf(todayIso);
    return idx >= 0 ? idx : 0;
  });

  useEffect(() => {
    const idx = weekColumnDates.indexOf(todayIso);
    if (idx >= 0) setDayIdx(idx);
  }, [weekColumnDates, todayIso]);

  const dayIso = weekColumnDates[Math.min(dayIdx, Math.max(weekColumnDates.length - 1, 0))] ?? weekColumnDates[0];

  const sessions = useMemo(
    () =>
      weekSessions
        .filter((s) => s.lesson_date === dayIso && s.status !== 'cancelled')
        .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time))),
    [weekSessions, dayIso]
  );

  const slotFallback = useMemo(() => {
    if (sessions.length > 0) return [] as SessionRow[];
    const dow = dowFromIso(dayIso);
    return classSlots
      .filter((s) => s.day_of_week === dow)
      .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))
      .map(
        (s): SessionRow => ({
          id: `slot-${s.id}`,
          lesson_date: dayIso,
          start_time: s.start_time,
          end_time: s.end_time,
          subject: s.subject,
          teacher_id: s.teacher_id,
          teacher_name: s.teacher_name,
          status: 'scheduled',
          meeting_link: s.meeting_link
        })
      );
  }, [sessions.length, classSlots, dayIso, dowFromIso]);

  const displaySessions = sessions.length ? sessions : slotFallback;
  const fromTemplate = sessions.length === 0 && slotFallback.length > 0;
  const hasAny = displaySessions.length > 0;

  return (
    <div className="space-y-3 p-3 sm:p-4">
      <div className="flex gap-1.5 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {weekColumnDates.map((iso, i) => {
          const isToday = iso === todayIso;
          const active = dayIdx === i;
          return (
            <button
              key={iso}
              type="button"
              onClick={() => setDayIdx(i)}
              className={cn(
                'flex min-w-[3.25rem] shrink-0 flex-col items-center rounded-xl border px-2 py-2 text-center transition-colors touch-manipulation',
                active
                  ? 'border-indigo-500 bg-indigo-600 text-white shadow-md shadow-indigo-900/20'
                  : isToday
                    ? 'border-amber-300 bg-amber-50 text-amber-950'
                    : 'border-slate-200 bg-white text-slate-700 active:bg-slate-50'
              )}
            >
              <span className="text-[10px] font-bold uppercase tracking-wide opacity-90">{DAY_SHORT[i]}</span>
              <span className="text-sm font-bold tabular-nums">{iso.slice(8, 10)}</span>
              <span className="text-[9px] tabular-nums opacity-80">{formatDateDots(iso).slice(3, 5)}</span>
            </button>
          );
        })}
      </div>

      <p className="text-xs font-medium text-slate-600">
        {formatDateDots(dayIso)} · {displaySessions.length} {fromTemplate ? 'planlı ders' : 'oturum'}
      </p>

      {!hasAny ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/80 px-4 py-8 text-center text-sm text-slate-500">
          Bu gün için planlı grup dersi yok.
        </div>
      ) : (
        <ul className="space-y-2.5">
          {displaySessions.map((s) => {
            const teacher = teacherCandidates.find((t) => t.id === s.teacher_id);
            const accent = liveSubjectAccent(s.subject);
            const sessionLink =
              primary4567ZoomIfApplicable({
                subject: s.subject,
                className,
                classLevel,
                storedLink: s.meeting_link || s.join_link
              }) || String(s.join_link || s.meeting_link || '').trim();
            const canJoin = s.status === 'scheduled' && Boolean(sessionLink);
            const canWatch = hasClassSessionRecordingAccess(s);
            const isSolutionLesson = isSolutionLessonSubject(s.subject);
            const teacherLabel = teacher?.name || s.teacher_name || 'Öğretmen';
            const isScheduled = String(s.status || '').toLowerCase() === 'scheduled';
            const isRealSession = !String(s.id).startsWith('slot-');
            const showGuestInvite = Boolean(onCopyGuestLink && isScheduled && isRealSession);
            const showAttendance =
              Boolean(onOpenAttendance && isRealSession) &&
              (s.status === 'scheduled' || s.status === 'completed');
            return (
              <li
                key={s.id}
                className={cn(
                  'rounded-xl border border-slate-200/80 px-3 py-3 shadow-sm',
                  accent.leftBar,
                  accent.bg
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className={cn('text-sm font-bold leading-tight', accent.title)}>{s.subject}</p>
                    <p className="mt-0.5 text-xs text-slate-700">
                      {teacher?.name || s.teacher_name || 'Öğretmen'}
                    </p>
                    <p className="text-xs tabular-nums text-slate-500">
                      {String(s.start_time).slice(0, 5)}–{String(s.end_time).slice(0, 5)}
                    </p>
                  </div>
                  {s.status === 'scheduled' ? (
                    <span
                      className={cn(
                        'shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase',
                        fromTemplate
                          ? 'border border-dashed border-indigo-300 bg-indigo-50 text-indigo-800'
                          : 'bg-emerald-500/15 text-emerald-800'
                      )}
                    >
                      {fromTemplate ? 'Haftalık plan' : 'Planlı'}
                    </span>
                  ) : null}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {showGuestInvite ? (
                    <button
                      type="button"
                      onClick={() => onCopyGuestLink!(s)}
                      title="WhatsApp için kısa davet linki panoya kopyalanır"
                      className="inline-flex items-center gap-1 rounded-lg border border-violet-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-violet-700 touch-manipulation hover:bg-violet-50 active:bg-violet-100"
                    >
                      <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      Davet linki
                    </button>
                  ) : null}
                  {showAttendance ? (
                    <button
                      type="button"
                      onClick={() => onOpenAttendance!(s)}
                      title="Öğrenci katılımını işaretle; devamsızlar için veli WhatsApp"
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 touch-manipulation hover:bg-amber-100 active:bg-amber-200"
                    >
                      <ClipboardList className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      Yoklama
                    </button>
                  ) : null}
                  {isSolutionLesson ? (
                    <SolutionLessonStudentActions
                      session={s}
                      teacherName={teacherLabel}
                      studentDefaults={studentAppointmentDefaults}
                      onJoin={(row) =>
                        onJoinSession
                          ? onJoinSession(row)
                          : window.open(sessionLink, '_blank', 'noopener,noreferrer')
                      }
                      compact
                    />
                  ) : canJoin ? (
                    <button
                      type="button"
                      onClick={() =>
                        onJoinSession
                          ? onJoinSession(s)
                          : window.open(sessionLink, '_blank', 'noopener,noreferrer')
                      }
                      className="rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      Katıl
                    </button>
                  ) : null}
                  {isRealSession &&
                  s.status === 'completed' &&
                  s.teacher_id &&
                  onReviewTeacher &&
                  !(reviewedSessionIds && reviewedSessionIds.has(s.id)) ? (
                    <button
                      type="button"
                      onClick={() => onReviewTeacher(s)}
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-white touch-manipulation hover:bg-amber-600"
                    >
                      <Star className="h-3.5 w-3.5 shrink-0" aria-hidden />
                      Değerlendir
                    </button>
                  ) : isRealSession &&
                    s.status === 'completed' &&
                    reviewedSessionIds?.has(s.id) ? (
                    <span className="rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700">
                      Değerlendirildi
                    </span>
                  ) : null}
                  {canWatch ? (
                    <button
                      type="button"
                      onClick={() =>
                        onWatchSession
                          ? onWatchSession(s)
                          : window.open(sessionLink, '_blank', 'noopener,noreferrer')
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-600 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      <PlayCircle className="h-3.5 w-3.5" aria-hidden />
                      Kaydı izle
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
