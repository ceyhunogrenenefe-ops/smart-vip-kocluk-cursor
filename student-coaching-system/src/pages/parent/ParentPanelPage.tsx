// Veli paneli: devamsızlık, deneme sonuçları, yazılı notları (veli de girebilir),
// ders programı ve yönetime istek / soru.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { VELI_SIFRE_TAMAM } from '../../components/karsilama/GirisPencereleri';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  BookMarked,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  FileCheck,
  KeyRound,
  Loader2,
  MessageSquareText,
  ShoppingBag,
  Target,
  TrendingUp,
  UserX
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { isIosApp } from '../../lib/nativeApp';
import { formatClassLevelLabel } from '../../types';
import SoruDeposuPage from '../soruDeposu/SoruDeposuPage';
import { WeekScheduleTab, WeeklyStudyTab } from './ParentWeekTabs';
import {
  parentGetMe,
  parentGetOverview,
  parentGetRequests,
  parentChangePassword,
  parentUpsertWritten,
  parentCreateRequest,
  parentOpenExamReport,
  PARENT_REQUEST_CATEGORY_LABELS,
  PARENT_REQUEST_STATUS_LABELS,
  type ParentMe,
  type ParentOverview,
  type ParentRequest
} from '../../lib/parentPortalApi';

type TabKey = 'ozet' | 'devamsizlik' | 'program' | 'calisma' | 'denemeler' | 'yazililar' | 'sorular' | 'istek';

const TABS: { key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'ozet', label: 'Özet', icon: TrendingUp },
  { key: 'program', label: 'Ders Programı', icon: CalendarDays },
  { key: 'calisma', label: 'Haftalık Çalışma', icon: Target },
  { key: 'devamsizlik', label: 'Devamsızlık', icon: UserX },
  { key: 'denemeler', label: 'Denemeler', icon: ClipboardList },
  { key: 'yazililar', label: 'Yazılılar', icon: FileCheck },
  { key: 'sorular', label: 'Soru Deposu', icon: BookMarked },
  { key: 'istek', label: 'İstek / Soru', icon: MessageSquareText }
];

const EXAM_SLOTS = [
  { semester: 1, examType: '1. Yazılı', label: '1. Dönem 1. Yazılı' },
  { semester: 1, examType: '2. Yazılı', label: '1. Dönem 2. Yazılı' },
  { semester: 2, examType: '1. Yazılı', label: '2. Dönem 1. Yazılı' },
  { semester: 2, examType: '2. Yazılı', label: '2. Dönem 2. Yazılı' }
] as const;

function fmtDate(iso: string | null | undefined, withWeekday = false): string {
  if (!iso) return '—';
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
    ...(withWeekday ? { weekday: 'long' as const } : { year: 'numeric' as const })
  });
}

function fmtNet(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  return Number(n).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
}

const STATUS_STYLE: Record<string, string> = {
  present: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  absent: 'bg-red-50 text-red-700 ring-red-200',
  late: 'bg-amber-50 text-amber-700 ring-amber-200',
  excused: 'bg-sky-50 text-sky-700 ring-sky-200'
};

function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5', className)}>{children}</div>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-8 text-center text-sm text-slate-500">{children}</p>;
}

// ── Şifre değiştirme (ilk girişte zorunlu) ─────────────────
function PasswordModal({ forced, onDone, onClose }: { forced: boolean; onDone: () => void; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (next !== again) {
      setErr('Yeni şifreler aynı değil.');
      return;
    }
    setSaving(true);
    try {
      await parentChangePassword(current, next);
      toast.success('Şifreniz değiştirildi.');
      onDone();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Şifre değiştirilemedi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/60 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5 shadow-xl">
        <div className="flex items-center gap-2 text-slate-800">
          <KeyRound className="h-5 w-5 text-red-600" />
          <h2 className="text-lg font-semibold">{forced ? 'Kendi şifrenizi belirleyin' : 'Şifre değiştir'}</h2>
        </div>
        {forced ? (
          <p className="text-sm text-slate-600">
            Size WhatsApp ile gönderilen geçici şifreyi aşağıya yazın ve kendi şifrenizi belirleyin.
          </p>
        ) : null}
        <label className="block text-sm">
          <span className="text-slate-600">{forced ? 'Geçici şifre' : 'Mevcut şifre'}</span>
          <input
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            required
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-red-500"
          />
        </label>
        <label className="block text-sm">
          <span className="text-slate-600">Yeni şifre (en az 6 karakter)</span>
          <input
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            required
            minLength={6}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-red-500"
          />
        </label>
        <label className="block text-sm">
          <span className="text-slate-600">Yeni şifre (tekrar)</span>
          <input
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
            required
            minLength={6}
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-red-500"
          />
        </label>
        {err ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p> : null}
        <div className="flex gap-2 pt-1">
          {!forced ? (
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Vazgeç
            </button>
          ) : null}
          <button
            type="submit"
            disabled={saving}
            className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
          >
            {saving ? 'Kaydediliyor…' : 'Kaydet'}
          </button>
        </div>
      </form>
    </div>
  );
}

// ── Sekmeler ───────────────────────────────────────────────
function SummaryTab({ data, onGo }: { data: ParentOverview; onGo: (t: TabKey) => void }) {
  const a = data.attendance.summary;
  const lastExam = data.exams[0];
  const nextLesson = data.schedule[0];
  const writtenCount = data.written.scores.length;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Card>
        <button type="button" onClick={() => onGo('devamsizlik')} className="w-full text-left">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Devamsızlık</p>
          <p className="mt-1 text-3xl font-bold text-slate-900">{a.absent}</p>
          <p className="text-sm text-slate-600">
            derse katılmadı · {a.late} geç · {a.excused} izinli · {a.present} katıldı
          </p>
        </button>
      </Card>
      <Card>
        <button type="button" onClick={() => onGo('denemeler')} className="w-full text-left">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Son deneme</p>
          {lastExam ? (
            <>
              <p className="mt-1 text-3xl font-bold text-slate-900">{fmtNet(lastExam.net)} net</p>
              <p className="truncate text-sm text-slate-600">
                {lastExam.name} · {fmtDate(lastExam.date)}
              </p>
            </>
          ) : (
            <p className="mt-1 text-sm text-slate-600">Henüz deneme sonucu yok.</p>
          )}
        </button>
      </Card>
      <Card>
        <button type="button" onClick={() => onGo('program')} className="w-full text-left">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Sıradaki ders</p>
          {nextLesson ? (
            <>
              <p className="mt-1 text-lg font-semibold text-slate-900">{nextLesson.subject || 'Ders'}</p>
              <p className="text-sm text-slate-600">
                {fmtDate(nextLesson.date, true)} · {nextLesson.start}
                {nextLesson.teacher ? ` · ${nextLesson.teacher}` : ''}
              </p>
            </>
          ) : (
            <p className="mt-1 text-sm text-slate-600">Önümüzdeki 2 haftada planlı ders yok.</p>
          )}
        </button>
      </Card>
      <Card>
        <button type="button" onClick={() => onGo('yazililar')} className="w-full text-left">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Okul yazılıları</p>
          <p className="mt-1 text-3xl font-bold text-slate-900">{writtenCount}</p>
          <p className="text-sm text-slate-600">not girildi · siz de girebilirsiniz</p>
        </button>
      </Card>
    </div>
  );
}

function AttendanceTab({ data }: { data: ParentOverview }) {
  const [onlyMissing, setOnlyMissing] = useState(true);
  const items = onlyMissing
    ? data.attendance.items.filter((i) => i.status !== 'present')
    : data.attendance.items;
  const s = data.attendance.summary;
  return (
    <Card>
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          ['Katıldı', s.present, 'text-emerald-700'],
          ['Katılmadı', s.absent, 'text-red-700'],
          ['Geç kaldı', s.late, 'text-amber-700'],
          ['İzinli', s.excused, 'text-sky-700']
        ].map(([label, n, cls]) => (
          <div key={String(label)} className="rounded-xl bg-slate-50 p-3 text-center">
            <p className={cn('text-2xl font-bold', String(cls))}>{n}</p>
            <p className="text-xs text-slate-600">{label}</p>
          </div>
        ))}
      </div>
      <label className="mb-2 flex items-center gap-2 text-sm text-slate-600">
        <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
        Yalnız katılmadığı / geç kaldığı / izinli dersler
      </label>
      {items.length === 0 ? (
        <Empty>{onlyMissing ? 'Devamsızlık kaydı yok. 👏' : 'Henüz yoklama kaydı yok.'}</Empty>
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map((it, i) => (
            <li key={`${it.date}-${it.time}-${i}`} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate font-medium text-slate-800">{it.subject || 'Ders'}</p>
                <p className="text-xs text-slate-500">
                  {fmtDate(it.date, true)} · {it.time}
                </p>
              </div>
              <span
                className={cn(
                  'shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ring-1',
                  STATUS_STYLE[it.status] || 'bg-slate-50 text-slate-700 ring-slate-200'
                )}
              >
                {it.status_label.replace(/^\S+\s/, '')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ExamsTab({ data, studentId }: { data: ParentOverview; studentId: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const openReport = async (examId: string, kind: 'karne' | 'hata') => {
    // Açılır pencere engellenmesin: pencereyi tıklama anında aç, adres gelince yönlendir
    const win = window.open('', '_blank');
    setBusy(`${examId}-${kind}`);
    try {
      const url = await parentOpenExamReport({ student_id: studentId, exam_result_id: examId, kind });
      if (win) win.location.href = url;
      else window.location.href = url;
    } catch (e) {
      win?.close();
      toast.error(e instanceof Error ? e.message : 'Karne açılamadı.');
    } finally {
      setBusy(null);
    }
  };

  if (!data.exams.length) return <Card><Empty>Henüz deneme sonucu yok.</Empty></Card>;
  const chrono = [...data.exams].filter((e) => e.net !== null).reverse().slice(-12);
  const max = Math.max(1, ...chrono.map((e) => Number(e.net) || 0));
  return (
    <div className="space-y-3">
      {chrono.length > 1 ? (
        <Card>
          <p className="mb-3 text-sm font-medium text-slate-700">Net gidişatı (son {chrono.length} deneme)</p>
          <div className="flex h-32 items-end gap-1.5">
            {chrono.map((e) => (
              <div key={e.id} className="flex flex-1 flex-col items-center justify-end gap-1" title={`${e.name}: ${fmtNet(e.net)} net`}>
                <span className="text-[10px] text-slate-500">{fmtNet(e.net)}</span>
                <div
                  className="w-full rounded-t-md bg-red-500/80"
                  style={{ height: `${Math.max(4, ((Number(e.net) || 0) / max) * 100)}%` }}
                />
              </div>
            ))}
          </div>
        </Card>
      ) : null}
      <Card className="p-0 sm:p-0">
        <ul className="divide-y divide-slate-100">
          {data.exams.map((e) => (
            <li key={e.id} className="px-4 py-3 sm:px-5">
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 text-left"
                onClick={() => setOpen(open === e.id ? null : e.id)}
                disabled={!e.subjects.length}
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-800">{e.name}</p>
                  <p className="text-xs text-slate-500">
                    {fmtDate(e.date)}
                    {e.type ? ` · ${e.type}` : ''}
                    {e.correct !== null ? ` · ${e.correct} D / ${e.wrong ?? 0} Y / ${e.blank ?? 0} B` : ''}
                  </p>
                </div>
                <span className="shrink-0 text-lg font-bold text-slate-900">{fmtNet(e.net)}</span>
              </button>
              {e.has_karne ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => void openReport(e.id, 'karne')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                  >
                    {busy === `${e.id}-karne` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileCheck className="h-3.5 w-3.5" />}
                    Karne (PDF)
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => void openReport(e.id, 'hata')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                  >
                    {busy === `${e.id}-hata` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    Hata karnesi
                  </button>
                </div>
              ) : null}
              {open === e.id && e.subjects.length ? (
                <table className="mt-2 w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-500">
                      <th className="py-1 font-medium">Ders</th>
                      <th className="py-1 text-right font-medium">D</th>
                      <th className="py-1 text-right font-medium">Y</th>
                      <th className="py-1 text-right font-medium">B</th>
                      <th className="py-1 text-right font-medium">Net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {e.subjects.map((s) => (
                      <tr key={s.name} className="border-t border-slate-100">
                        <td className="py-1">{s.name}</td>
                        <td className="py-1 text-right">{s.correct}</td>
                        <td className="py-1 text-right">{s.wrong}</td>
                        <td className="py-1 text-right">{s.blank}</td>
                        <td className="py-1 text-right font-semibold">{fmtNet(s.net)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function WrittenTab({ data, studentId, onSaved }: { data: ParentOverview; studentId: string; onSaved: () => void }) {
  const [subject, setSubject] = useState(data.written.subjects[0] || '');
  const [slot, setSlot] = useState(0);
  const [score, setScore] = useState('');
  const [saving, setSaving] = useState(false);

  const cell = (subj: string, semester: number, examType: string) =>
    data.written.scores.find((s) => s.subject === subj && s.semester === semester && s.exam_type === examType);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(score);
    if (!subject) return toast.error('Ders seçin.');
    if (!Number.isInteger(n) || n < 0 || n > 100) return toast.error('Not 0 ile 100 arasında tam sayı olmalı.');
    setSaving(true);
    try {
      await parentUpsertWritten({
        student_id: studentId,
        subject,
        semester: EXAM_SLOTS[slot].semester,
        exam_type: EXAM_SLOTS[slot].examType,
        score: n
      });
      toast.success('Not kaydedildi.');
      setScore('');
      onSaved();
    } catch (e2) {
      toast.error(e2 instanceof Error ? e2.message : 'Kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <Card>
        <p className="mb-3 text-sm font-medium text-slate-700">Yazılı notu ekle / düzelt</p>
        <form onSubmit={save} className="grid gap-2 sm:grid-cols-[1fr_1fr_110px_auto]">
          <select
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
          >
            {data.written.subjects.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            value={slot}
            onChange={(e) => setSlot(Number(e.target.value))}
            className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
          >
            {EXAM_SLOTS.map((s, i) => (
              <option key={s.label} value={i}>
                {s.label}
              </option>
            ))}
          </select>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            placeholder="Not"
            value={score}
            onChange={(e) => setScore(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
          />
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
          >
            {saving ? 'Kaydediliyor…' : 'Kaydet'}
          </button>
        </form>
        <p className="mt-2 text-xs text-slate-500">Girdiğiniz notları koçunuz da görür. Aynı yazılıya yeniden not girerseniz eskisi güncellenir.</p>
      </Card>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th className="py-2 font-medium">Ders</th>
              {EXAM_SLOTS.map((s) => (
                <th key={s.label} className="py-2 text-center font-medium">
                  {s.label.replace(' Dönem ', '.D ').replace(' Yazılı', '.Y')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.written.subjects.map((subj) => (
              <tr key={subj} className="border-t border-slate-100">
                <td className="py-2 font-medium text-slate-800">{subj}</td>
                {EXAM_SLOTS.map((s) => {
                  const c = cell(subj, s.semester, s.examType);
                  return (
                    <td key={s.label} className="py-2 text-center">
                      {c ? (
                        <span
                          className={cn('font-semibold', c.score < 50 ? 'text-red-600' : 'text-slate-900')}
                          title={c.entered_by_role === 'parent' ? 'Veli girdi' : undefined}
                        >
                          {c.score}
                          {c.entered_by_role === 'parent' ? <sup className="ml-0.5 text-[9px] text-slate-400">V</sup> : null}
                        </span>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-slate-400">V: veli tarafından girilen not</p>
      </Card>
    </div>
  );
}

function RequestsTab({ studentId }: { studentId: string }) {
  const [list, setList] = useState<ParentRequest[] | null>(null);
  const [category, setCategory] = useState<ParentRequest['category']>('istek');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback(() => {
    parentGetRequests()
      .then(setList)
      .catch((e: Error) => {
        toast.error(e.message);
        setList([]);
      });
  }, []);
  useEffect(load, [load]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    setSending(true);
    try {
      await parentCreateRequest({ student_id: studentId, category, message: message.trim() });
      toast.success('Mesajınız yönetime iletildi.');
      setMessage('');
      load();
    } catch (e2) {
      toast.error(e2 instanceof Error ? e2.message : 'Gönderilemedi.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-3">
      <Card>
        <p className="mb-1 text-sm font-medium text-slate-700">Yönetime yazın</p>
        <p className="mb-3 text-xs text-slate-500">İsteğiniz, sorunuz ya da öneriniz yönetim tarafından değerlendirilir; cevap burada ve WhatsApp'ta görünür.</p>
        <form onSubmit={send} className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {(Object.keys(PARENT_REQUEST_CATEGORY_LABELS) as ParentRequest['category'][]).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                className={cn(
                  'rounded-full px-3 py-1.5 text-sm ring-1',
                  category === c ? 'bg-red-600 text-white ring-red-600' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'
                )}
              >
                {PARENT_REQUEST_CATEGORY_LABELS[c]}
              </button>
            ))}
          </div>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={4}
            maxLength={4000}
            placeholder="Mesajınızı yazın…"
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
          />
          <button
            type="submit"
            disabled={sending || !message.trim()}
            className="rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
          >
            {sending ? 'Gönderiliyor…' : 'Gönder'}
          </button>
        </form>
      </Card>
      <Card className="p-0 sm:p-0">
        {list === null ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-slate-400" />
          </div>
        ) : list.length === 0 ? (
          <Empty>Henüz mesajınız yok.</Empty>
        ) : (
          <ul className="divide-y divide-slate-100">
            {list.map((r) => (
              <li key={r.id} className="space-y-1.5 px-4 py-3 sm:px-5">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    {PARENT_REQUEST_CATEGORY_LABELS[r.category] || r.category} ·{' '}
                    {new Date(r.created_at).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' })}
                  </span>
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 font-medium',
                      r.status === 'answered' ? 'bg-emerald-50 text-emerald-700' : r.status === 'closed' ? 'bg-slate-100 text-slate-600' : 'bg-amber-50 text-amber-700'
                    )}
                  >
                    {PARENT_REQUEST_STATUS_LABELS[r.status] || r.status}
                  </span>
                </div>
                <p className="whitespace-pre-wrap text-sm text-slate-800">{r.message}</p>
                {r.admin_reply ? (
                  <div className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
                    <p className="mb-0.5 flex items-center gap-1 text-xs font-semibold">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Yönetimin cevabı
                    </p>
                    <p className="whitespace-pre-wrap">{r.admin_reply}</p>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

// ── Sayfa ──────────────────────────────────────────────────
export default function ParentPanelPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'ozet') as TabKey;
  const setTab = (t: TabKey) => {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    setParams(next, { replace: true });
  };

  const [me, setMe] = useState<ParentMe | null>(null);
  const [meErr, setMeErr] = useState('');
  const [childId, setChildId] = useState('');
  const [overview, setOverview] = useState<ParentOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);

  useEffect(() => {
    parentGetMe()
      .then((m) => {
        setMe(m);
        setChildId((prev) => prev || m.children[0]?.id || '');
        if (m.must_change_password) setPwOpen(true);
      })
      .catch((e: Error) => setMeErr(e.message));
  }, []);

  const loadOverview = useCallback(() => {
    if (!childId) return;
    setLoading(true);
    parentGetOverview(childId)
      .then(setOverview)
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setLoading(false));
  }, [childId]);
  useEffect(loadOverview, [loadOverview]);

  const child = me?.children.find((c) => c.id === childId);

  if (meErr) {
    return (
      <div className="mx-auto max-w-lg p-6">
        <Card>
          <p className="text-sm text-red-700">{meErr}</p>
        </Card>
      </div>
    );
  }
  if (!me) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-3 pb-24 sm:p-6">
      {pwOpen ? (
        <PasswordModal
          forced={me.must_change_password}
          onDone={() => {
            setMe({ ...me, must_change_password: false });
            setPwOpen(false);
            window.dispatchEvent(new Event(VELI_SIFRE_TAMAM));
          }}
          onClose={() => setPwOpen(false)}
        />
      ) : null}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Merhaba{me.parent.name && me.parent.name !== 'Veli' ? `, ${me.parent.name}` : ''}</h1>
          <p className="text-sm text-slate-500">
            {child ? [child.name, child.class_level ? formatClassLevelLabel(child.class_level) : '', child.institution_name].filter(Boolean).join(' · ') : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!isIosApp() ? (
            <Link
              to="/kitap-magazasi"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <ShoppingBag className="h-4 w-4 text-orange-600" /> Kitap Mağazası
            </Link>
          ) : null}
          <button
            type="button"
            onClick={() => setPwOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <KeyRound className="h-4 w-4" /> Şifre
          </button>
        </div>
      </div>

      {me.children.length > 1 ? (
        <div className="flex flex-wrap gap-2">
          {me.children.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setChildId(c.id)}
              className={cn(
                'rounded-full px-4 py-2 text-sm font-medium ring-1',
                c.id === childId ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'
              )}
            >
              {c.name}
            </button>
          ))}
        </div>
      ) : null}

      <div className="-mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0">
        <div className="flex w-max gap-1 rounded-2xl bg-slate-100 p-1">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={cn(
                'inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium',
                tab === t.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              )}
            >
              <t.icon className="h-4 w-4" />
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'istek' ? (
        <RequestsTab studentId={childId} />
      ) : tab === 'program' && childId ? (
        <WeekScheduleTab key={childId} studentId={childId} />
      ) : tab === 'calisma' && childId ? (
        <WeeklyStudyTab key={childId} studentId={childId} />
      ) : tab === 'sorular' && childId ? (
        <SoruDeposuPage key={childId} studentId={childId} gomulu />
      ) : loading && !overview ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
        </div>
      ) : overview && overview.student_id === childId ? (
        <>
          {tab === 'ozet' ? <SummaryTab data={overview} onGo={setTab} /> : null}
          {tab === 'devamsizlik' ? <AttendanceTab data={overview} /> : null}
          {tab === 'denemeler' ? <ExamsTab data={overview} studentId={childId} /> : null}
          {tab === 'yazililar' ? <WrittenTab key={childId} data={overview} studentId={childId} onSaved={loadOverview} /> : null}
        </>
      ) : loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
        </div>
      ) : null}
    </div>
  );
}
