// Veli hesapları: süper admin (tüm kurumlar), admin (kendi kurumu), koç (yalnız kendi öğrencileri).
// Kullanıcı adı = veli telefonu; şifre WhatsApp ile gönderilir.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  ShieldOff,
  XCircle
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { formatClassLevelLabel } from '../../types';
import {
  adminListParentAccounts,
  adminSendParentCredentials,
  adminSetParentActive,
  type ParentAccountRow,
  type ParentAccountStudent,
  type ParentAccountsResult,
  type ParentPhoneProblem
} from '../../lib/parentPortalApi';

type StatusFilter = 'all' | 'not_sent' | 'sent' | 'failed' | 'logged_in' | 'not_logged_in';

type Dims = { level: string; branch: string; group: string; coach: string; institution: string };
const EMPTY_DIMS: Dims = { level: '', branch: '', group: '', coach: '', institution: '' };
const NO_BRANCH = '__none__';

/** Toplu gönderimde iki mesaj arası bekleme — WhatsApp hattı spam sayılmasın. */
const BULK_GAP_MS = 6000;

function fmtDateTime(iso: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
}

function statusOf(r: ParentAccountRow): { label: string; cls: string } {
  if (r.has_account && r.is_active === false) return { label: 'Pasif', cls: 'bg-slate-100 text-slate-600' };
  if (r.last_login_at) return { label: 'Giriş yaptı', cls: 'bg-emerald-50 text-emerald-700' };
  if (r.credentials_send_status === 'sent') return { label: 'Gönderildi, giriş yok', cls: 'bg-sky-50 text-sky-700' };
  if (r.credentials_send_status === 'failed') return { label: 'Gönderilemedi', cls: 'bg-red-50 text-red-700' };
  if (r.has_account) return { label: 'Hesap var, gönderilmedi', cls: 'bg-amber-50 text-amber-700' };
  return { label: 'Gönderilmedi', cls: 'bg-amber-50 text-amber-700' };
}

function levelLabel(v: string) {
  return v ? formatClassLevelLabel(v) : '—';
}

function studentMatches(s: ParentAccountStudent & { institution_name?: string }, d: Dims, institution: string) {
  if (d.level && s.class_level !== d.level) return false;
  if (d.branch && (d.branch === NO_BRANCH ? Boolean(s.branch) : s.branch !== d.branch)) return false;
  if (d.group && !s.classes.includes(d.group)) return false;
  if (d.coach && s.coach_name !== d.coach) return false;
  if (d.institution && institution !== d.institution) return false;
  return true;
}

function uniqSorted(values: string[]) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
}

function StudentLine({ s, showCoach }: { s: ParentAccountStudent; showCoach: boolean }) {
  const meta = [
    s.class_level ? levelLabel(s.class_level) : '',
    s.branch ? `${s.branch} şubesi` : '',
    s.classes.join(', '),
    showCoach && s.coach_name ? `Koç: ${s.coach_name}` : ''
  ].filter(Boolean);
  return (
    <div className="leading-tight">
      <p className="font-medium text-slate-800">{s.name}</p>
      {meta.length ? <p className="text-xs text-slate-500">{meta.join(' · ')}</p> : null}
    </div>
  );
}

function Select({
  label,
  value,
  onChange,
  options
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label className="flex min-w-[140px] flex-1 flex-col gap-1 text-xs text-slate-500 sm:flex-none">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          'rounded-xl border px-3 py-2 text-sm text-slate-800',
          value ? 'border-slate-900 bg-slate-50' : 'border-slate-200 bg-white'
        )}
      >
        <option value="">Tümü</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function ParentAccountsPage() {
  const [result, setResult] = useState<ParentAccountsResult | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [dims, setDims] = useState<Dims>(EMPTY_DIMS);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [bulk, setBulk] = useState<{ done: number; total: number; ok: number; fail: number } | null>(null);
  const [showProblems, setShowProblems] = useState(false);
  const stopRef = useRef(false);

  const rows = result?.rows ?? null;
  const viewer = result?.viewer ?? 'admin';
  const isCoach = viewer === 'coach';
  const isSuper = viewer === 'super_admin';

  const load = useCallback(() => {
    adminListParentAccounts()
      .then(setResult)
      .catch((e: Error) => {
        toast.error(e.message);
        setResult({ rows: [], problems: [], viewer: 'admin' });
      });
  }, []);
  useEffect(load, [load]);

  const setDim = (k: keyof Dims, v: string) => setDims((d) => ({ ...d, [k]: v }));

  // Seçenekler: tüm öğrencilerden (eksik telefonlular dahil)
  const allStudents = useMemo(() => {
    const list: (ParentAccountStudent & { institution_name: string })[] = [];
    for (const r of rows || []) for (const s of r.students) list.push({ ...s, institution_name: r.institution_name });
    for (const p of result?.problems || []) list.push(p);
    return list;
  }, [rows, result?.problems]);

  const options = useMemo(
    () => ({
      level: uniqSorted(allStudents.map((s) => s.class_level)).map((v) => ({ value: v, label: levelLabel(v) })),
      branch: [
        ...uniqSorted(allStudents.map((s) => s.branch)).map((v) => ({ value: v, label: `${v} şubesi` })),
        ...(allStudents.some((s) => !s.branch) ? [{ value: NO_BRANCH, label: 'Şubesi girilmemiş' }] : [])
      ],
      group: uniqSorted(allStudents.flatMap((s) => s.classes)).map((v) => ({ value: v, label: v })),
      coach: uniqSorted(allStudents.map((s) => s.coach_name)).map((v) => ({ value: v, label: v })),
      institution: uniqSorted(allStudents.map((s) => s.institution_name)).map((v) => ({ value: v, label: v }))
    }),
    [allStudents]
  );

  const dimsActive = Object.values(dims).some(Boolean);

  /** Boyut filtresine (sınıf/şube/grup/koç/kurum) ve aramaya uyan veliler — durum filtresinden önce. */
  const dimFiltered = useMemo(() => {
    const term = q.trim().toLocaleLowerCase('tr-TR');
    const digits = q.replace(/\D/g, '').replace(/^0+/, '');
    return (rows || [])
      .map((r) => {
        const matching = dimsActive ? r.students.filter((s) => studentMatches(s, dims, r.institution_name)) : r.students;
        return { r, matching };
      })
      .filter(({ r, matching }) => {
        if (!matching.length) return false;
        if (!term) return true;
        if (digits.length >= 4 && r.phone_key.includes(digits)) return true;
        const hay = `${r.parent_name} ${r.students.map((s) => s.name).join(' ')}`.toLocaleLowerCase('tr-TR');
        return hay.includes(term);
      });
  }, [rows, q, dims, dimsActive]);

  const counts = useMemo(() => {
    const list = dimFiltered.map((x) => x.r);
    return {
      all: list.length,
      not_sent: list.filter((r) => r.credentials_send_status !== 'sent' && !r.last_login_at).length,
      sent: list.filter((r) => r.credentials_send_status === 'sent').length,
      failed: list.filter((r) => r.credentials_send_status === 'failed').length,
      logged_in: list.filter((r) => r.last_login_at).length,
      not_logged_in: list.filter((r) => !r.last_login_at).length
    };
  }, [dimFiltered]);

  const filtered = useMemo(
    () =>
      dimFiltered.filter(({ r }) => {
        if (status === 'not_sent') return r.credentials_send_status !== 'sent' && !r.last_login_at;
        if (status === 'sent') return r.credentials_send_status === 'sent';
        if (status === 'failed') return r.credentials_send_status === 'failed';
        if (status === 'logged_in') return Boolean(r.last_login_at);
        if (status === 'not_logged_in') return !r.last_login_at;
        return true;
      }),
    [dimFiltered, status]
  );

  const problems = useMemo(() => {
    const term = q.trim().toLocaleLowerCase('tr-TR');
    return (result?.problems || []).filter((p: ParentPhoneProblem) => {
      if (dimsActive && !studentMatches(p, dims, p.institution_name)) return false;
      if (term && !`${p.name} ${p.parent_name}`.toLocaleLowerCase('tr-TR').includes(term)) return false;
      return true;
    });
  }, [result?.problems, dims, dimsActive, q]);

  // Arama bir öğrenciyi yalnız "telefon eksik/hatalı" listesinde buluyorsa listeyi aç
  useEffect(() => {
    if (q.trim() && !filtered.length && problems.length) setShowProblems(true);
  }, [q, filtered.length, problems.length]);

  const patchRow = (key: string, patch: Partial<ParentAccountRow>) =>
    setResult((prev) =>
      prev ? { ...prev, rows: prev.rows.map((r) => (r.phone_key === key ? { ...r, ...patch } : r)) } : prev
    );

  const sendOne = async (r: ParentAccountRow, reset = false): Promise<{ ok: boolean; via: string | null; error: string | null }> => {
    setBusy((b) => ({ ...b, [r.phone_key]: true }));
    try {
      const res = await adminSendParentCredentials(r.phone_key, reset);
      patchRow(r.phone_key, {
        has_account: true,
        is_active: r.is_active ?? true,
        must_change_password: true,
        credentials_send_status: res.ok ? 'sent' : 'failed',
        credentials_send_error: res.ok ? null : res.error,
        credentials_sent_at: res.ok ? new Date().toISOString() : r.credentials_sent_at
      });
      return {
        ok: res.ok,
        via: res.via_coach || (res.via_super_admin ? 'süper admin (koç hattı bağlı değil)' : null),
        error: res.error
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Gönderilemedi';
      patchRow(r.phone_key, {
        credentials_send_status: 'failed',
        credentials_send_error: msg
      });
      return { ok: false, via: null, error: msg };
    } finally {
      setBusy((b) => ({ ...b, [r.phone_key]: false }));
    }
  };

  const sendSingle = async (r: ParentAccountRow, reset = false) => {
    const res = await sendOne(r, reset);
    if (res.ok) toast.success(`${r.phone} numarasına gönderildi${res.via ? ` (${res.via} hattından)` : ''}.`);
    else toast.error(`${r.phone}: ${res.error || 'gönderilemedi.'}`);
  };

  const toggleActive = async (r: ParentAccountRow) => {
    const next = r.is_active === false;
    try {
      await adminSetParentActive(r.phone_key, next);
      patchRow(r.phone_key, { is_active: next });
      toast.success(next ? 'Hesap aktif.' : 'Hesap pasif — veli giriş yapamaz.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Değiştirilemedi.');
    }
  };

  const sendBulk = async () => {
    const targets = filtered
      .map((x) => x.r)
      .filter((r) => r.credentials_send_status !== 'sent' && !r.last_login_at && r.is_active !== false);
    if (!targets.length) {
      toast.info('Listede gönderilmemiş veli yok.');
      return;
    }
    const mins = Math.ceil((targets.length * BULK_GAP_MS) / 60000);
    const okToGo = window.confirm(
      `${targets.length} veliye WhatsApp ile kullanıcı adı ve şifre gönderilecek (yaklaşık ${mins} dakika). ` +
        'Gönderim bitene kadar bu sayfayı kapatmayın. Devam edilsin mi?'
    );
    if (!okToGo) return;
    stopRef.current = false;
    let ok = 0;
    let fail = 0;
    setBulk({ done: 0, total: targets.length, ok, fail });
    for (let i = 0; i < targets.length; i += 1) {
      if (stopRef.current) break;
      const success = (await sendOne(targets[i])).ok;
      if (success) ok += 1;
      else fail += 1;
      setBulk({ done: i + 1, total: targets.length, ok, fail });
      if (i < targets.length - 1 && !stopRef.current) {
        await new Promise((res) => setTimeout(res, BULK_GAP_MS));
      }
    }
    toast.success(`Toplu gönderim bitti: ${ok} gönderildi, ${fail} gönderilemedi.`);
    setBulk(null);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-3 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Veli Hesapları</h1>
          <p className="max-w-2xl text-sm text-slate-600">
            {isCoach ? 'Kendi öğrencilerinizin velileri. ' : ''}
            Kullanıcı adı velinin telefon numarasıdır. "Gönder" hesabı açar (yoksa) ve kullanıcı adı ile geçici şifreyi
            öğrencinin koçunun WhatsApp hattından iletir; veli ilk girişte kendi şifresini belirler. Kardeşler aynı
            telefondaysa tek hesapta toplanır.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-4 w-4" /> Yenile
          </button>
          {bulk ? (
            <button
              type="button"
              onClick={() => {
                stopRef.current = true;
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2 text-sm font-semibold text-white"
            >
              Durdur ({bulk.done}/{bulk.total})
            </button>
          ) : (
            <button
              type="button"
              onClick={sendBulk}
              disabled={!rows?.length}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              <Send className="h-4 w-4" /> Listedeki gönderilmemişlere gönder
            </button>
          )}
        </div>
      </div>

      {bulk ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          Gönderiliyor: {bulk.done}/{bulk.total} · {bulk.ok} başarılı · {bulk.fail} başarısız. Sayfayı kapatmayın.
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-emerald-100">
            <div className="h-full bg-emerald-600" style={{ width: `${(bulk.done / Math.max(1, bulk.total)) * 100}%` }} />
          </div>
        </div>
      ) : null}

      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Veli, öğrenci adı veya telefon ara"
            className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3 text-sm"
          />
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {isSuper && options.institution.length > 1 ? (
            <Select label="Kurum" value={dims.institution} onChange={(v) => setDim('institution', v)} options={options.institution} />
          ) : null}
          <Select label="Sınıf" value={dims.level} onChange={(v) => setDim('level', v)} options={options.level} />
          <Select label="Şube" value={dims.branch} onChange={(v) => setDim('branch', v)} options={options.branch} />
          <Select label="Grup sınıfı" value={dims.group} onChange={(v) => setDim('group', v)} options={options.group} />
          {!isCoach ? (
            <Select label="Koç" value={dims.coach} onChange={(v) => setDim('coach', v)} options={options.coach} />
          ) : null}
          {dimsActive ? (
            <button
              type="button"
              onClick={() => setDims(EMPTY_DIMS)}
              className="rounded-xl px-3 py-2 text-sm text-slate-600 underline hover:text-slate-900"
            >
              Filtreleri temizle
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['all', 'Tümü'],
              ['logged_in', 'Giriş yaptı'],
              ['not_logged_in', 'Giriş yapmadı'],
              ['not_sent', 'Gönderilmedi'],
              ['sent', 'Gönderildi'],
              ['failed', 'Hatalı']
            ] as [StatusFilter, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setStatus(k)}
              className={cn(
                'rounded-full px-3 py-1.5 text-sm ring-1',
                status === k ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'
              )}
            >
              {label} ({counts[k]})
            </button>
          ))}
        </div>
      </div>

      {problems.length ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50">
          <button
            type="button"
            onClick={() => setShowProblems((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm font-medium text-amber-900"
          >
            <span className="inline-flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" />
              Veli telefonu eksik veya hatalı olduğu için listede olmayan öğrenciler: {problems.length}
            </span>
            {showProblems ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {showProblems ? (
            <div className="overflow-x-auto border-t border-amber-200 bg-white">
              <p className="px-4 pt-3 text-xs text-slate-600">
                Öğrenci kartında veli telefonunu düzeltince veli bu listeden çıkıp yukarıdaki listeye gelir. Yurt dışı
                numaralar ülke koduyla yazılmalı (ör. +49 176 …).
              </p>
              <table className="w-full min-w-[640px] text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-2 font-medium">Öğrenci</th>
                    <th className="px-4 py-2 font-medium">Veli</th>
                    <th className="px-4 py-2 font-medium">Kayıtlı veli telefonu</th>
                  </tr>
                </thead>
                <tbody>
                  {problems.map((p) => (
                    <tr key={p.id} className="border-t border-slate-100 align-top">
                      <td className="px-4 py-2">
                        <StudentLine s={p} showCoach={!isCoach} />
                      </td>
                      <td className="px-4 py-2 text-slate-700">{p.parent_name || '—'}</td>
                      <td className="px-4 py-2">
                        {p.reason === 'missing' ? (
                          <span className="text-amber-700">Girilmemiş</span>
                        ) : (
                          <span>
                            <span className="font-mono text-red-700">{p.parent_phone_raw}</span>
                            <span className="ml-1 text-xs text-slate-500">(geçersiz)</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}

      {rows === null ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">Veli / Kullanıcı adı</th>
                <th className="px-3 py-2 font-medium">Öğrenci(ler) · sınıf · şube · grup{isCoach ? '' : ' · koç'}</th>
                <th className="px-3 py-2 font-medium">Durum</th>
                <th className="px-3 py-2 text-right font-medium">İşlem</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(({ r, matching }) => {
                const st = statusOf(r);
                const shown = dimsActive ? matching : r.students;
                return (
                  <tr key={r.phone_key} className="border-t border-slate-100 align-top">
                    <td className="px-3 py-2.5">
                      <p className="font-medium text-slate-800">{r.parent_name || 'Veli (adı yok)'}</p>
                      <p className="font-mono text-xs text-slate-500">{r.phone}</p>
                      {isSuper && r.institution_name ? <p className="text-xs text-slate-400">{r.institution_name}</p> : null}
                    </td>
                    <td className="space-y-1.5 px-3 py-2.5">
                      {shown.map((s) => (
                        <StudentLine key={s.id} s={s} showCoach={!isCoach} />
                      ))}
                      {dimsActive && r.students.length > shown.length ? (
                        <p className="text-xs text-slate-400">+{r.students.length - shown.length} kardeş (filtre dışı)</p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium', st.cls)}>
                        {st.label === 'Giriş yaptı' ? <CheckCircle2 className="h-3 w-3" /> : null}
                        {st.label === 'Gönderilemedi' ? <XCircle className="h-3 w-3" /> : null}
                        {st.label}
                      </span>
                      {r.last_login_at ? (
                        <p className="mt-0.5 text-xs text-slate-400">Son giriş {fmtDateTime(r.last_login_at)}</p>
                      ) : r.credentials_sent_at ? (
                        <p className="mt-0.5 text-xs text-slate-400">Gönderim {fmtDateTime(r.credentials_sent_at)}</p>
                      ) : null}
                      {r.credentials_send_status === 'failed' && r.credentials_send_error ? (
                        <p className="mt-0.5 max-w-[260px] text-xs text-red-600">{r.credentials_send_error}</p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={busy[r.phone_key] || Boolean(bulk) || r.is_active === false}
                          onClick={() => void sendSingle(r)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {busy[r.phone_key] ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                          {r.credentials_send_status === 'sent' || r.last_login_at ? 'Tekrar gönder' : 'Gönder'}
                        </button>
                        {r.has_account ? (
                          <>
                            <button
                              type="button"
                              disabled={busy[r.phone_key] || Boolean(bulk) || r.is_active === false}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `${r.phone} için yeni şifre oluşturulup WhatsApp'tan gönderilsin mi? Eski şifre geçersiz olur.`
                                  )
                                ) {
                                  void sendSingle(r, true);
                                }
                              }}
                              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            >
                              Şifre sıfırla
                            </button>
                            {!isCoach ? (
                              <button
                                type="button"
                                onClick={() => void toggleActive(r)}
                                title={r.is_active === false ? 'Aktif yap' : 'Pasif yap'}
                                className="rounded-lg border border-slate-200 px-2 py-1.5 text-slate-600 hover:bg-slate-50"
                              >
                                {r.is_active === false ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldOff className="h-3.5 w-3.5" />}
                              </button>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!filtered.length ? (
                <tr>
                  <td colSpan={4} className="px-3 py-10 text-center text-slate-500">
                    Kayıt yok.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
