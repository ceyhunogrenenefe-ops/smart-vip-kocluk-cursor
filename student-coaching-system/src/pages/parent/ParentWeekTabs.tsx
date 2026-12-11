// Veli paneli: haftalık ders takvimi ve haftalık çalışma (koç hedefi / plan / gerçekleşen).
// Hesaplama öğrencinin «Analizlerim» ekranıyla aynı fonksiyonlarla yapılır.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { cn } from '../../lib/utils';
import {
  parentGetScheduleWeek,
  parentGetWeeklyStudy,
  type ParentScheduleWeek,
  type ParentWeeklyStudy
} from '../../lib/parentPortalApi';
import { mapWeeklyEntryApiRow, plannerCardDisplayTitle } from '../../lib/weeklyPlannerApi';
import { computeCoachGoalRangeAnalytics, coachSubjectProgressInRange } from '../../lib/coachGoalAnalytics';

const DAY_NAMES = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseYmd(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12);
}

export function mondayOfYmd(s: string): string {
  const d = parseYmd(s);
  const wd = (d.getDay() + 6) % 7; // Pzt=0
  d.setDate(d.getDate() - wd);
  return ymd(d);
}

function addDays(s: string, n: number): string {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

function shortDate(s: string): string {
  return parseYmd(s).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
}

function WeekNav({ weekStart, onChange }: { weekStart: string; onChange: (w: string) => void }) {
  const thisWeek = mondayOfYmd(ymd(new Date()));
  const end = addDays(weekStart, 6);
  return (
    <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-2">
      <button
        type="button"
        onClick={() => onChange(addDays(weekStart, -7))}
        className="rounded-xl p-2 text-slate-600 hover:bg-slate-100"
        aria-label="Önceki hafta"
      >
        <ChevronLeft className="h-5 w-5" />
      </button>
      <div className="text-center">
        <p className="text-sm font-semibold text-slate-800">
          {shortDate(weekStart)} – {shortDate(end)}
        </p>
        {weekStart === thisWeek ? (
          <p className="text-xs text-emerald-700">Bu hafta</p>
        ) : (
          <button type="button" onClick={() => onChange(thisWeek)} className="text-xs text-red-600 underline">
            Bu haftaya dön
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => onChange(addDays(weekStart, 7))}
        className="rounded-xl p-2 text-slate-600 hover:bg-slate-100"
        aria-label="Sonraki hafta"
      >
        <ChevronRight className="h-5 w-5" />
      </button>
    </div>
  );
}

function Spinner() {
  return (
    <div className="flex justify-center py-12">
      <Loader2 className="h-7 w-7 animate-spin text-slate-400" />
    </div>
  );
}

const ATT_LABEL: Record<string, { t: string; c: string }> = {
  present: { t: 'Katıldı', c: 'bg-emerald-50 text-emerald-700' },
  absent: { t: 'Katılmadı', c: 'bg-red-50 text-red-700' },
  late: { t: 'Geç kaldı', c: 'bg-amber-50 text-amber-700' },
  excused: { t: 'İzinli', c: 'bg-sky-50 text-sky-700' }
};

// ── Haftalık ders takvimi ───────────────────────────────────
export function WeekScheduleTab({ studentId }: { studentId: string }) {
  const [weekStart, setWeekStart] = useState(() => mondayOfYmd(ymd(new Date())));
  const [data, setData] = useState<ParentScheduleWeek | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let gone = false;
    setLoading(true);
    parentGetScheduleWeek(studentId, weekStart)
      .then((d) => !gone && setData(d))
      .catch((e: Error) => !gone && toast.error(e.message))
      .finally(() => !gone && setLoading(false));
    return () => {
      gone = true;
    };
  }, [studentId, weekStart]);

  const today = ymd(new Date());
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

  return (
    <div className="space-y-3">
      <WeekNav weekStart={weekStart} onChange={setWeekStart} />
      {loading && !data ? (
        <Spinner />
      ) : (
        <div className={cn('grid gap-2 lg:grid-cols-7', loading && 'opacity-60')}>
          {days.map((day, i) => {
            const lessons = (data?.lessons || []).filter((l) => l.date === day);
            return (
              <div
                key={day}
                className={cn(
                  'rounded-2xl border bg-white p-2',
                  day === today ? 'border-red-300 ring-1 ring-red-200' : 'border-slate-200',
                  !lessons.length && 'hidden lg:block'
                )}
              >
                <p className={cn('mb-1.5 text-xs font-semibold', day === today ? 'text-red-700' : 'text-slate-600')}>
                  {DAY_NAMES[i]} <span className="font-normal text-slate-400">{shortDate(day)}</span>
                </p>
                {lessons.length ? (
                  <ul className="space-y-1.5">
                    {lessons.map((l, j) => {
                      const cancelled = l.status === 'cancelled';
                      const att = l.attendance ? ATT_LABEL[l.attendance] : null;
                      return (
                        <li
                          key={`${day}-${l.start}-${j}`}
                          className={cn('rounded-xl px-2 py-1.5 text-xs', cancelled ? 'bg-slate-50 text-slate-400' : 'bg-red-50/60')}
                        >
                          <p className="font-semibold tabular-nums text-slate-700">
                            {l.start}
                            {l.end ? `–${l.end}` : ''}
                          </p>
                          <p className={cn('font-medium text-slate-900', cancelled && 'line-through text-slate-400')}>
                            {l.subject || 'Ders'}
                          </p>
                          {l.teacher ? <p className="truncate text-slate-500">{l.teacher}</p> : null}
                          {cancelled ? <p className="text-slate-500">İptal</p> : null}
                          {!cancelled && att ? (
                            <span className={cn('mt-1 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-medium', att.c)}>
                              {att.t}
                            </span>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-300">Ders yok</p>
                )}
              </div>
            );
          })}
          {data && !data.lessons.length ? (
            <p className="col-span-full rounded-2xl border border-slate-200 bg-white py-8 text-center text-sm text-slate-500">
              Bu hafta planlı canlı ders yok.
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

// ── Haftalık çalışma: koç hedefi, plan, gerçekleşen ─────────
const STATUS_LABEL: Record<string, { t: string; c: string }> = {
  completed: { t: 'Tamamlandı', c: 'bg-emerald-50 text-emerald-700' },
  partial: { t: 'Kısmen', c: 'bg-amber-50 text-amber-700' },
  missed: { t: 'Yapılmadı', c: 'bg-red-50 text-red-700' },
  planned: { t: 'Planlandı', c: 'bg-slate-100 text-slate-600' }
};

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={cn('mt-0.5 text-2xl font-bold text-slate-900', tone)}>{value}</p>
      {sub ? <p className="text-xs text-slate-500">{sub}</p> : null}
    </div>
  );
}

function unitText(u: string) {
  const s = String(u || '').toLowerCase();
  if (s.includes('dak')) return 'dk';
  if (s.includes('sayfa')) return 'sayfa';
  if (s.includes('paragraf')) return 'paragraf';
  if (s.includes('problem')) return 'problem';
  return 'soru';
}

export function WeeklyStudyTab({ studentId }: { studentId: string }) {
  const [weekStart, setWeekStart] = useState(() => mondayOfYmd(ymd(new Date())));
  const [data, setData] = useState<ParentWeeklyStudy | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    let gone = false;
    setLoading(true);
    parentGetWeeklyStudy(studentId, weekStart)
      .then((d) => !gone && setData(d))
      .catch((e: Error) => !gone && toast.error(e.message))
      .finally(() => !gone && setLoading(false));
    return () => {
      gone = true;
    };
  }, [studentId, weekStart]);
  useEffect(load, [load]);

  const calc = useMemo(() => {
    if (!data) return null;
    const entries = data.entries.map(mapWeeklyEntryApiRow);
    const analytics = computeCoachGoalRangeAnalytics(data.goals, entries, data.from, data.to, data.planner);
    const bySubject = coachSubjectProgressInRange(data.goals, entries, data.from, data.to, data.planner);
    const solved = entries.reduce((a, e) => a + (e.solvedQuestions || 0), 0);
    const correct = entries.reduce((a, e) => a + (e.correctAnswers || 0), 0);
    const wrong = entries.reduce((a, e) => a + (e.wrongAnswers || 0), 0);
    const blank = entries.reduce((a, e) => a + (e.blankAnswers || 0), 0);
    const minutes = entries.reduce((a, e) => a + (e.studyMinutes || 0), 0);
    const target = analytics.questionTarget > 0 ? analytics.questionTarget : entries.reduce((a, e) => a + (e.targetQuestions || 0), 0);
    const done = analytics.questionTarget > 0 ? analytics.questionCompleted : solved;
    return {
      analytics,
      bySubject,
      solved,
      correct,
      wrong,
      blank,
      minutes,
      target,
      done,
      realization: target > 0 ? Math.round((done / target) * 100) : 0,
      success: solved > 0 ? Math.round((correct / solved) * 100) : 0
    };
  }, [data]);

  const plannerByDay = useMemo(() => {
    const m = new Map<string, ParentWeeklyStudy['planner']>();
    for (const p of data?.planner || []) {
      const d = String(p.planner_date).slice(0, 10);
      m.set(d, [...(m.get(d) || []), p]);
    }
    return m;
  }, [data]);

  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const extraBuckets = calc ? [calc.analytics.paragraf, calc.analytics.problem, calc.analytics.sayfa, calc.analytics.dakika].filter((b) => b.target > 0 || b.completed > 0) : [];

  return (
    <div className="space-y-3">
      <WeekNav weekStart={weekStart} onChange={setWeekStart} />
      {loading && !data ? (
        <Spinner />
      ) : !data || !calc ? null : (
        <div className={cn('space-y-3', loading && 'opacity-60')}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Haftalık soru hedefi" value={String(calc.target)} />
            <Stat
              label="Çözülen"
              value={String(calc.done)}
              sub={calc.target > 0 ? `Gerçekleşme %${calc.realization}` : undefined}
              tone={calc.target > 0 ? (calc.realization >= 80 ? 'text-emerald-700' : calc.realization >= 50 ? 'text-amber-700' : 'text-red-700') : undefined}
            />
            <Stat label="Doğru / Yanlış / Boş" value={`${calc.correct} / ${calc.wrong} / ${calc.blank}`} />
            <Stat label="Başarı (doğru oranı)" value={calc.solved ? `%${calc.success}` : '—'} sub={calc.minutes ? `${calc.minutes} dk çalışma` : undefined} />
          </div>

          {extraBuckets.length ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {extraBuckets.map((b) => (
                <Stat key={b.kind} label={b.label} value={`${b.completed} / ${b.target}`} sub={b.target ? `%${b.realizationPct}` : undefined} />
              ))}
            </div>
          ) : null}

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <p className="px-4 pt-3 text-sm font-medium text-slate-700">Ders bazında hedef ve sonuç</p>
            {calc.bySubject.length ? (
              <table className="mt-2 w-full min-w-[520px] text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-1.5 font-medium">Ders</th>
                    <th className="px-2 py-1.5 text-right font-medium">Hedef</th>
                    <th className="px-2 py-1.5 text-right font-medium">Yapılan</th>
                    <th className="px-2 py-1.5 text-right font-medium">%</th>
                    <th className="px-2 py-1.5 text-right font-medium">D</th>
                    <th className="px-2 py-1.5 text-right font-medium">Y</th>
                    <th className="px-4 py-1.5 text-right font-medium">B</th>
                  </tr>
                </thead>
                <tbody>
                  {calc.bySubject.map((r) => (
                    <tr key={`${r.subject}-${r.kind}`} className="border-t border-slate-100">
                      <td className="px-4 py-1.5 font-medium text-slate-800">
                        {r.subject} <span className="text-xs font-normal text-slate-400">({r.unitLabel})</span>
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{r.target}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{r.completed}</td>
                      <td
                        className={cn(
                          'px-2 py-1.5 text-right font-semibold tabular-nums',
                          r.target ? (r.realizationPct >= 80 ? 'text-emerald-700' : r.realizationPct >= 50 ? 'text-amber-700' : 'text-red-700') : 'text-slate-400'
                        )}
                      >
                        {r.target ? `%${r.realizationPct}` : '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{r.correct || '—'}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{r.wrong || '—'}</td>
                      <td className="px-4 py-1.5 text-right tabular-nums">{r.blank || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="px-4 py-6 text-center text-sm text-slate-500">Bu hafta için koç hedefi girilmemiş.</p>
            )}
          </div>

          {data.goals.length ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="mb-2 text-sm font-medium text-slate-700">Koçun verdiği hedefler</p>
              <ul className="divide-y divide-slate-100 text-sm">
                {data.goals.map((g) => (
                  <li key={g.id} className="flex items-center justify-between gap-3 py-1.5">
                    <span className="min-w-0">
                      <span className="font-medium text-slate-800">{g.subject}</span>
                      {g.title && g.title !== g.subject ? <span className="text-slate-500"> · {g.title}</span> : null}
                    </span>
                    <span className="shrink-0 tabular-nums text-slate-700">
                      {Number(g.target_quantity) || 0} {unitText(g.quantity_unit)}
                      {g.goal_start_date && g.goal_end_date ? (
                        <span className="ml-1 text-xs text-slate-400">
                          ({shortDate(String(g.goal_start_date))}–{shortDate(String(g.goal_end_date))})
                        </span>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="mb-2 text-sm font-medium text-slate-700">Haftalık plan</p>
            {data.planner.length ? (
              <div className="space-y-3">
                {days
                  .filter((d) => plannerByDay.get(d)?.length)
                  .map((d) => (
                    <div key={d}>
                      <p className="mb-1 text-xs font-semibold text-slate-500">
                        {DAY_NAMES[days.indexOf(d)]} · {shortDate(d)}
                      </p>
                      <ul className="space-y-1">
                        {(plannerByDay.get(d) || []).map((p) => {
                          const st = STATUS_LABEL[p.status] || STATUS_LABEL.planned;
                          return (
                            <li key={p.id} className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-1.5 text-sm">
                              <span className="min-w-0">
                                {p.start_time ? <span className="mr-2 tabular-nums text-slate-500">{String(p.start_time).slice(0, 5)}</span> : null}
                                <span className="font-medium text-slate-800">{plannerCardDisplayTitle(p.title, p.subject)}</span>
                                {p.subject && plannerCardDisplayTitle(p.title, p.subject) !== p.subject ? (
                                  <span className="text-slate-500"> · {p.subject}</span>
                                ) : null}
                              </span>
                              <span className="flex shrink-0 items-center gap-2">
                                {Number(p.planned_quantity) > 0 ? (
                                  <span className="tabular-nums text-slate-600">
                                    {Number(p.completed_quantity) || 0}/{Number(p.planned_quantity)}
                                  </span>
                                ) : null}
                                <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', st.c)}>{st.t}</span>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
              </div>
            ) : (
              <p className="py-4 text-center text-sm text-slate-500">Bu hafta için plan yok.</p>
            )}
          </div>

          {data.entries.length ? (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
              <p className="px-4 pt-3 text-sm font-medium text-slate-700">Günlük çalışma kayıtları</p>
              <table className="mt-2 w-full min-w-[520px] text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-1.5 font-medium">Gün</th>
                    <th className="px-2 py-1.5 font-medium">Ders / konu</th>
                    <th className="px-2 py-1.5 text-right font-medium">Çözülen</th>
                    <th className="px-4 py-1.5 text-right font-medium">D / Y / B</th>
                  </tr>
                </thead>
                <tbody>
                  {data.entries.map((e) => (
                    <tr key={e.id} className="border-t border-slate-100">
                      <td className="px-4 py-1.5 text-slate-600">{shortDate(String(e.date).slice(0, 10))}</td>
                      <td className="px-2 py-1.5">
                        <span className="font-medium text-slate-800">{e.subject}</span>
                        {e.topic ? <span className="text-slate-500"> · {e.topic}</span> : null}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {e.solved_questions || (e.study_minutes ? `${e.study_minutes} dk` : '—')}
                      </td>
                      <td className="px-4 py-1.5 text-right tabular-nums">
                        {e.correct || 0} / {e.wrong || 0} / {e.blank || 0}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
