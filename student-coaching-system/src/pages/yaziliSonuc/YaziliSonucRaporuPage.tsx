import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileCheck,
  Loader2,
  RefreshCw,
  Users
} from 'lucide-react';
import {
  fetchWrittenExamReport,
  type WrittenExamReport,
  type WerStudent
} from '../../lib/writtenExamReportApi';

/* ───────────── yardımcılar ───────────── */

/** "KİMYA", " kimya " → "Kimya" (aynı dersin farklı yazımları tek satırda toplansın) */
function normSubject(raw: string) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('tr-TR')
    .split(' ')
    .map((w) => (w ? w.charAt(0).toLocaleUpperCase('tr-TR') + w.slice(1) : w))
    .join(' ');
}

function classLabel(level: string | null, branch: string | null) {
  const lv = String(level || '').trim() || 'Sınıfsız';
  const br = String(branch || '').trim().toLocaleUpperCase('tr-TR');
  const base = /^\d+$/.test(lv) ? `${lv}. sınıf` : lv;
  return br ? `${base} / ${br}` : base;
}

/** Sayısal sınıflar önce (4, 5 … 12), sonra metin (LGS, YKS…) */
function classSortKey(level: string | null) {
  const lv = String(level || '').trim();
  if (/^\d+$/.test(lv)) return `0-${lv.padStart(3, '0')}`;
  return lv ? `1-${lv.toLocaleLowerCase('tr-TR')}` : '2';
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const fmt = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(1));

function scoreTone(v: number | null, threshold: number) {
  if (v == null) return 'text-slate-400';
  if (v < threshold) return 'text-rose-600 font-semibold';
  if (v < threshold + 15) return 'text-amber-600 font-semibold';
  return 'text-emerald-700 font-semibold';
}

type StudentStat = {
  st: WerStudent;
  instName: string;
  coachName: string;
  classKey: string;
  classText: string;
  scoreCount: number;
  subjectAvg: Record<string, number>;
  avg: number | null;
  weak: { subject: string; value: number }[];
  level: 'kritik' | 'dikkat' | null;
};

type ClassStat = {
  key: string;
  instId: string;
  instName: string;
  text: string;
  sort: string;
  students: StudentStat[];
  filled: StudentStat[];
  empty: StudentStat[];
  avg: number | null;
  actionCount: number;
  subjectAvg: { subject: string; value: number }[];
};

type Tab = 'eylem' | 'sinif' | 'doldurma';

/* ───────────── sayfa ───────────── */

export default function YaziliSonucRaporuPage() {
  const [report, setReport] = useState<WrittenExamReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [inst, setInst] = useState('all');
  const [level, setLevel] = useState('all');
  const [branch, setBranch] = useState('all');
  const [semester, setSemester] = useState<'all' | '1' | '2'>('all');
  const [exam, setExam] = useState<'all' | '1. Yazılı' | '2. Yazılı'>('all');
  const [subject, setSubject] = useState('all');
  const [threshold, setThreshold] = useState(50);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<Tab>('eylem');
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setReport(await fetchWrittenExamReport());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Yüklenemedi');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const instName = useMemo(
    () => Object.fromEntries((report?.institutions || []).map((i) => [String(i.id), i.name || 'Kurum'])),
    [report]
  );
  const coachName = useMemo(
    () => Object.fromEntries((report?.coaches || []).map((c) => [String(c.id), c.name || ''])),
    [report]
  );

  /* filtre seçenekleri */
  const instOptions = useMemo(() => {
    const used = new Set((report?.students || []).map((s) => String(s.institution_id || '')));
    return (report?.institutions || []).filter((i) => used.has(String(i.id)));
  }, [report]);

  const studentsInInst = useMemo(
    () => (report?.students || []).filter((s) => inst === 'all' || String(s.institution_id) === inst),
    [report, inst]
  );

  const levelOptions = useMemo(() => {
    const set = new Set(studentsInInst.map((s) => String(s.class_level || '').trim()).filter(Boolean));
    return [...set].sort((a, b) => classSortKey(a).localeCompare(classSortKey(b)));
  }, [studentsInInst]);

  const branchOptions = useMemo(() => {
    const set = new Set(
      studentsInInst
        .filter((s) => level === 'all' || String(s.class_level || '').trim() === level)
        .map((s) => String(s.school || '').trim().toLocaleUpperCase('tr-TR'))
        .filter(Boolean)
    );
    return [...set].sort((a, b) => a.localeCompare(b, 'tr'));
  }, [studentsInInst, level]);

  const subjectOptions = useMemo(() => {
    const set = new Set((report?.scores || []).map((w) => normSubject(w.subject)).filter(Boolean));
    return [...set].sort((a, b) => a.localeCompare(b, 'tr'));
  }, [report]);

  /* öğrenci bazında istatistik */
  const stats = useMemo<StudentStat[]>(() => {
    if (!report) return [];
    const q = search.trim().toLocaleLowerCase('tr-TR');
    const students = studentsInInst.filter((s) => {
      if (level !== 'all' && String(s.class_level || '').trim() !== level) return false;
      if (branch !== 'all' && String(s.school || '').trim().toLocaleUpperCase('tr-TR') !== branch) return false;
      if (q && !String(s.name || '').toLocaleLowerCase('tr-TR').includes(q)) return false;
      return true;
    });
    const ids = new Set(students.map((s) => String(s.id)));
    const byStudent = new Map<string, Record<string, number[]>>();
    for (const w of report.scores) {
      const sid = String(w.student_id);
      if (!ids.has(sid)) continue;
      if (semester !== 'all' && String(w.semester) !== semester) continue;
      if (exam !== 'all' && String(w.exam_type).trim() !== exam) continue;
      const subj = normSubject(w.subject);
      if (subject !== 'all' && subj !== subject) continue;
      const v = Number(w.score);
      if (!Number.isFinite(v)) continue;
      const m = byStudent.get(sid) || {};
      (m[subj] ||= []).push(v);
      byStudent.set(sid, m);
    }
    return students.map((st) => {
      const raw = byStudent.get(String(st.id)) || {};
      const subjectAvg: Record<string, number> = {};
      let scoreCount = 0;
      for (const [k, vs] of Object.entries(raw)) {
        subjectAvg[k] = avg(vs)!;
        scoreCount += vs.length;
      }
      const a = avg(Object.values(subjectAvg));
      const weak = Object.entries(subjectAvg)
        .filter(([, v]) => v < threshold)
        .map(([s, v]) => ({ subject: s, value: v }))
        .sort((x, y) => x.value - y.value);
      const lvl: StudentStat['level'] =
        a != null && (a < threshold || weak.length >= 3) ? 'kritik' : weak.length ? 'dikkat' : null;
      const iid = String(st.institution_id || '');
      const lv = String(st.class_level || '').trim();
      const br = String(st.school || '').trim().toLocaleUpperCase('tr-TR');
      return {
        st,
        instName: instName[iid] || 'Kurumsuz',
        coachName: st.coach_id ? coachName[String(st.coach_id)] || '' : '',
        classKey: `${iid}|${lv}|${br}`,
        classText: classLabel(lv, br),
        scoreCount,
        subjectAvg,
        avg: a,
        weak,
        level: lvl
      };
    });
  }, [report, studentsInInst, level, branch, search, semester, exam, subject, threshold, instName, coachName]);

  /* sınıf bazında */
  const classes = useMemo<ClassStat[]>(() => {
    const map = new Map<string, StudentStat[]>();
    for (const s of stats) {
      const arr = map.get(s.classKey) || [];
      arr.push(s);
      map.set(s.classKey, arr);
    }
    const out: ClassStat[] = [];
    for (const [key, list] of map) {
      const [iid, lv] = key.split('|');
      const filled = list.filter((s) => s.scoreCount > 0);
      const subjAgg: Record<string, number[]> = {};
      for (const s of filled) for (const [k, v] of Object.entries(s.subjectAvg)) (subjAgg[k] ||= []).push(v);
      out.push({
        key,
        instId: iid,
        instName: list[0].instName,
        text: list[0].classText,
        sort: `${list[0].instName}|${classSortKey(lv)}|${key.split('|')[2]}`,
        students: list,
        filled: filled.sort((a, b) => (a.avg ?? 999) - (b.avg ?? 999)),
        empty: list.filter((s) => s.scoreCount === 0).sort((a, b) => a.st.name.localeCompare(b.st.name, 'tr')),
        avg: avg(filled.map((s) => s.avg!).filter((v) => v != null)),
        actionCount: list.filter((s) => s.level).length,
        subjectAvg: Object.entries(subjAgg)
          .map(([s, vs]) => ({ subject: s, value: avg(vs)! }))
          .sort((a, b) => a.value - b.value)
      });
    }
    return out.sort((a, b) => a.sort.localeCompare(b.sort, 'tr'));
  }, [stats]);

  const byInstitution = useMemo(() => {
    const map = new Map<string, ClassStat[]>();
    for (const c of classes) {
      const arr = map.get(c.instId) || [];
      arr.push(c);
      map.set(c.instId, arr);
    }
    return [...map.entries()].map(([id, cs]) => {
      const all = cs.flatMap((c) => c.students);
      const filled = all.filter((s) => s.scoreCount > 0);
      return {
        id,
        name: cs[0].instName,
        classes: cs,
        total: all.length,
        filled: filled.length,
        avg: avg(filled.map((s) => s.avg!).filter((v) => v != null)),
        action: all.filter((s) => s.level).length
      };
    });
  }, [classes]);

  const actionList = useMemo(
    () =>
      stats
        .filter((s) => s.level)
        .sort(
          (a, b) =>
            (a.level === 'kritik' ? 0 : 1) - (b.level === 'kritik' ? 0 : 1) ||
            b.weak.length - a.weak.length ||
            (a.avg ?? 999) - (b.avg ?? 999)
        ),
    [stats]
  );

  const totals = useMemo(() => {
    const filled = stats.filter((s) => s.scoreCount > 0);
    return {
      students: stats.length,
      filled: filled.length,
      avg: avg(filled.map((s) => s.avg!).filter((v) => v != null)),
      critical: actionList.filter((s) => s.level === 'kritik').length,
      action: actionList.length
    };
  }, [stats, actionList]);

  const exportCsv = () => {
    const rows = [
      ['Durum', 'Öğrenci', 'Kurum', 'Sınıf', 'Koç', 'Ortalama', 'Zayıf ders sayısı', 'Zayıf dersler'],
      ...actionList.map((s) => [
        s.level === 'kritik' ? 'Kritik' : 'Dikkat',
        s.st.name,
        s.instName,
        s.classText,
        s.coachName,
        fmt(s.avg),
        String(s.weak.length),
        s.weak.map((w) => `${w.subject} ${w.value.toFixed(0)}`).join(' · ')
      ])
    ];
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `yazili-eylem-listesi-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const sel = 'rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm';
  const studentLink = (s: StudentStat) => (
    <Link to={`/written-exam?student=${encodeURIComponent(s.st.id)}`} className="font-medium text-slate-900 hover:text-indigo-700 hover:underline">
      {s.st.name}
    </Link>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-2xl bg-gradient-to-r from-[#173b70] to-indigo-700 p-6 text-white">
        <div>
          <h1 className="text-2xl font-bold">Yazılı Sonuç Raporu</h1>
          <p className="mt-1 max-w-2xl text-sm text-indigo-100">
            Kurum kurum, sınıf sınıf yazılı ortalamaları; zayıf notu olan ve eylem gereken öğrenciler; hangi sınıfta kimin not girdiği.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-2 text-sm font-semibold hover:bg-white/25"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Yenile
        </button>
      </div>

      {/* Filtreler */}
      <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        {report?.can_pick_institution && instOptions.length > 1 ? (
          <label className="text-xs text-slate-500">
            Kurum
            <select className={`${sel} mt-1 block`} value={inst} onChange={(e) => { setInst(e.target.value); setLevel('all'); setBranch('all'); }}>
              <option value="all">Tüm kurumlar</option>
              {instOptions.map((i) => (
                <option key={i.id} value={i.id}>{i.name}</option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="text-xs text-slate-500">
          Sınıf
          <select className={`${sel} mt-1 block`} value={level} onChange={(e) => { setLevel(e.target.value); setBranch('all'); }}>
            <option value="all">Tüm sınıflar</option>
            {levelOptions.map((l) => (
              <option key={l} value={l}>{classLabel(l, null)}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Şube
          <select className={`${sel} mt-1 block`} value={branch} onChange={(e) => setBranch(e.target.value)}>
            <option value="all">Tüm şubeler</option>
            {branchOptions.map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Dönem
          <select className={`${sel} mt-1 block`} value={semester} onChange={(e) => setSemester(e.target.value as typeof semester)}>
            <option value="all">Her iki dönem</option>
            <option value="1">1. dönem</option>
            <option value="2">2. dönem</option>
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Yazılı
          <select className={`${sel} mt-1 block`} value={exam} onChange={(e) => setExam(e.target.value as typeof exam)}>
            <option value="all">Tüm yazılılar</option>
            <option value="1. Yazılı">1. Yazılı</option>
            <option value="2. Yazılı">2. Yazılı</option>
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Ders
          <select className={`${sel} mt-1 block`} value={subject} onChange={(e) => setSubject(e.target.value)}>
            <option value="all">Tüm dersler</option>
            {subjectOptions.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-500">
          Zayıf sınırı
          <input
            type="number"
            min={0}
            max={100}
            className={`${sel} mt-1 block w-20`}
            value={threshold}
            onChange={(e) => setThreshold(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
          />
        </label>
        <label className="min-w-[180px] flex-1 text-xs text-slate-500">
          Öğrenci ara
          <input className={`${sel} mt-1 block w-full`} placeholder="Ad…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{error}</div>
      ) : null}

      {loading && !report ? (
        <div className="flex items-center justify-center gap-2 p-10 text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" /> Yükleniyor…
        </div>
      ) : report ? (
        <>
          {/* Özet */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi icon={<Users className="h-5 w-5 text-indigo-600" />} label="Öğrenci" value={String(totals.students)} />
            <Kpi
              icon={<CheckCircle2 className="h-5 w-5 text-emerald-600" />}
              label="Not giren"
              value={`${totals.filled} / ${totals.students}`}
              sub={totals.students ? `%${Math.round((totals.filled / totals.students) * 100)} doldurdu` : ''}
            />
            <Kpi icon={<BarChart3 className="h-5 w-5 text-sky-600" />} label="Genel ortalama" value={fmt(totals.avg)} />
            <Kpi
              icon={<AlertTriangle className="h-5 w-5 text-rose-600" />}
              label="Eylem gereken"
              value={String(totals.action)}
              sub={totals.critical ? `${totals.critical} kritik` : ''}
              danger={totals.action > 0}
            />
          </div>

          {/* Sekmeler */}
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['eylem', `Eylem gerekenler (${totals.action})`],
                ['sinif', 'Kurum & sınıf ortalamaları'],
                ['doldurma', 'Kim doldurdu?']
              ] as [Tab, string][]
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`rounded-full px-4 py-2 text-sm font-semibold ${
                  tab === k ? 'bg-indigo-600 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                }`}
              >
                {l}
              </button>
            ))}
          </div>

          {tab === 'eylem' ? (
            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-4">
                <p className="text-sm text-slate-600">
                  <span className="font-semibold text-rose-600">Kritik:</span> ortalaması {threshold}'nin altında ya da 3+ zayıf dersi olan.{' '}
                  <span className="font-semibold text-amber-600">Dikkat:</span> en az bir dersi {threshold}'nin altında.
                </p>
                {actionList.length ? (
                  <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm hover:bg-slate-50">
                    <Download className="h-4 w-4" /> Excel'e aktar
                  </button>
                ) : null}
              </div>
              {actionList.length === 0 ? (
                <p className="p-8 text-center text-sm text-slate-500">Bu filtrede zayıf notu olan öğrenci yok.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                      <tr>
                        <th className="px-4 py-2">Durum</th>
                        <th className="px-4 py-2">Öğrenci</th>
                        <th className="px-4 py-2">Sınıf</th>
                        <th className="px-4 py-2">Koç</th>
                        <th className="px-4 py-2 text-right">Ort.</th>
                        <th className="px-4 py-2">Zayıf dersler</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {actionList.map((s) => (
                        <tr key={s.st.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2">
                            <span
                              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                                s.level === 'kritik' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {s.level === 'kritik' ? 'Kritik' : 'Dikkat'}
                            </span>
                          </td>
                          <td className="px-4 py-2">{studentLink(s)}</td>
                          <td className="px-4 py-2 text-slate-600">
                            {s.classText}
                            {report.can_pick_institution && inst === 'all' ? (
                              <span className="block text-xs text-slate-400">{s.instName}</span>
                            ) : null}
                          </td>
                          <td className="px-4 py-2 text-slate-600">{s.coachName || <span className="text-slate-400">Koçsuz</span>}</td>
                          <td className={`px-4 py-2 text-right ${scoreTone(s.avg, threshold)}`}>{fmt(s.avg)}</td>
                          <td className="px-4 py-2">
                            <div className="flex flex-wrap gap-1">
                              {s.weak.map((w) => (
                                <span key={w.subject} className="rounded bg-rose-50 px-1.5 py-0.5 text-xs text-rose-700 ring-1 ring-rose-100">
                                  {w.subject} <b>{w.value.toFixed(0)}</b>
                                </span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}

          {tab === 'sinif' ? (
            <div className="space-y-4">
              {byInstitution.length === 0 ? <Empty /> : null}
              {byInstitution.map((g) => (
                <div key={g.id} className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/60 p-4">
                    <h3 className="font-semibold text-slate-900">{g.name}</h3>
                    <div className="flex flex-wrap gap-4 text-sm text-slate-600">
                      <span>Ortalama <b className={scoreTone(g.avg, threshold)}>{fmt(g.avg)}</b></span>
                      <span>Not giren <b>{g.filled}/{g.total}</b></span>
                      <span>Eylem gereken <b className={g.action ? 'text-rose-600' : ''}>{g.action}</b></span>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-sm">
                      <thead className="text-left text-xs uppercase text-slate-500">
                        <tr>
                          <th className="px-4 py-2">Sınıf / şube</th>
                          <th className="px-4 py-2 text-right">Öğrenci</th>
                          <th className="px-4 py-2 text-right">Not giren</th>
                          <th className="px-4 py-2 text-right">Ortalama</th>
                          <th className="px-4 py-2 text-right">Eylem</th>
                          <th className="px-4 py-2">En düşük dersler</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {g.classes.map((c) => (
                          <tr key={c.key} className="hover:bg-slate-50">
                            <td className="px-4 py-2 font-medium text-slate-900">{c.text}</td>
                            <td className="px-4 py-2 text-right">{c.students.length}</td>
                            <td className="px-4 py-2 text-right">
                              {c.filled.length}
                              <span className="ml-1 text-xs text-slate-400">
                                (%{Math.round((c.filled.length / Math.max(1, c.students.length)) * 100)})
                              </span>
                            </td>
                            <td className={`px-4 py-2 text-right ${scoreTone(c.avg, threshold)}`}>{fmt(c.avg)}</td>
                            <td className={`px-4 py-2 text-right ${c.actionCount ? 'font-semibold text-rose-600' : 'text-slate-400'}`}>
                              {c.actionCount}
                            </td>
                            <td className="px-4 py-2">
                              <div className="flex flex-wrap gap-1">
                                {c.subjectAvg.slice(0, 3).map((x) => (
                                  <span key={x.subject} className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">
                                    {x.subject} <b className={scoreTone(x.value, threshold)}>{x.value.toFixed(0)}</b>
                                  </span>
                                ))}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {tab === 'doldurma' ? (
            <div className="space-y-2">
              {classes.length === 0 ? <Empty /> : null}
              {classes.map((c) => {
                const isOpen = Boolean(open[c.key]);
                const rate = Math.round((c.filled.length / Math.max(1, c.students.length)) * 100);
                return (
                  <div key={c.key} className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                    <button
                      type="button"
                      onClick={() => setOpen((p) => ({ ...p, [c.key]: !p[c.key] }))}
                      className="flex w-full items-center gap-3 p-4 text-left"
                    >
                      {isOpen ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-slate-900">
                          {c.text}
                          {report.can_pick_institution && inst === 'all' ? (
                            <span className="ml-2 text-xs font-normal text-slate-400">{c.instName}</span>
                          ) : null}
                        </p>
                        <div className="mt-1.5 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full ${rate >= 80 ? 'bg-emerald-500' : rate >= 40 ? 'bg-amber-500' : 'bg-rose-500'}`}
                            style={{ width: `${rate}%` }}
                          />
                        </div>
                      </div>
                      <span className="text-sm text-slate-600">
                        <b>{c.filled.length}</b>/{c.students.length} doldurdu
                      </span>
                    </button>
                    {isOpen ? (
                      <div className="grid gap-4 border-t border-slate-100 p-4 md:grid-cols-2">
                        <div>
                          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase text-emerald-700">
                            <FileCheck className="h-3.5 w-3.5" /> Not girenler ({c.filled.length})
                          </p>
                          <ul className="space-y-1 text-sm">
                            {c.filled.map((s) => (
                              <li key={s.st.id} className="flex items-center justify-between gap-2">
                                {studentLink(s)}
                                <span className="text-xs text-slate-500">
                                  {s.scoreCount} not · ort. <b className={scoreTone(s.avg, threshold)}>{fmt(s.avg)}</b>
                                </span>
                              </li>
                            ))}
                            {c.filled.length === 0 ? <li className="text-slate-400">Henüz kimse not girmedi.</li> : null}
                          </ul>
                        </div>
                        <div>
                          <p className="mb-2 text-xs font-semibold uppercase text-rose-700">Not girmeyenler ({c.empty.length})</p>
                          <ul className="space-y-1 text-sm">
                            {c.empty.map((s) => (
                              <li key={s.st.id} className="flex items-center justify-between gap-2">
                                {studentLink(s)}
                                <span className="text-xs text-slate-400">{s.coachName || 'Koçsuz'}</span>
                              </li>
                            ))}
                            {c.empty.length === 0 ? <li className="text-emerald-600">Herkes doldurmuş.</li> : null}
                          </ul>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function Kpi({ icon, label, value, sub, danger }: { icon: ReactNode; label: string; value: string; sub?: string; danger?: boolean }) {
  return (
    <div className={`rounded-2xl border bg-white p-4 shadow-sm ${danger ? 'border-rose-200' : 'border-slate-200'}`}>
      <div className="flex items-center gap-2 text-xs font-medium uppercase text-slate-500">
        {icon} {label}
      </div>
      <p className={`mt-2 text-2xl font-bold ${danger ? 'text-rose-600' : 'text-slate-900'}`}>{value}</p>
      {sub ? <p className="text-xs text-slate-500">{sub}</p> : null}
    </div>
  );
}

function Empty() {
  return <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">Bu filtrede öğrenci yok.</p>;
}
