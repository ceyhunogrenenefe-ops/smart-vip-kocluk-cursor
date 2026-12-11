// Yönetim: veli hesapları. Kullanıcı adı = veli telefonu; şifre WhatsApp ile gönderilir.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Loader2, RefreshCw, Search, Send, ShieldOff, ShieldCheck, XCircle } from 'lucide-react';
import { cn } from '../../lib/utils';
import {
  adminListParentAccounts,
  adminSendParentCredentials,
  adminSetParentActive,
  type ParentAccountRow
} from '../../lib/parentPortalApi';

type Filter = 'all' | 'not_sent' | 'sent' | 'failed' | 'logged_in';

/** Toplu gönderimde iki mesaj arası bekleme — WhatsApp hattı spam sayılmasın. */
const BULK_GAP_MS = 6000;

function fmtDateTime(iso: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' });
}

function statusOf(r: ParentAccountRow): { label: string; cls: string } {
  if (r.has_account && r.is_active === false) return { label: 'Pasif', cls: 'bg-slate-100 text-slate-600' };
  if (r.last_login_at) return { label: 'Giriş yaptı', cls: 'bg-emerald-50 text-emerald-700' };
  if (r.credentials_send_status === 'sent') return { label: 'Gönderildi', cls: 'bg-sky-50 text-sky-700' };
  if (r.credentials_send_status === 'failed') return { label: 'Gönderilemedi', cls: 'bg-red-50 text-red-700' };
  if (r.has_account) return { label: 'Hesap var, gönderilmedi', cls: 'bg-amber-50 text-amber-700' };
  return { label: 'Gönderilmedi', cls: 'bg-amber-50 text-amber-700' };
}

export default function ParentAccountsPage() {
  const [rows, setRows] = useState<ParentAccountRow[] | null>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [bulk, setBulk] = useState<{ done: number; total: number; ok: number; fail: number } | null>(null);
  const stopRef = useRef(false);

  const load = useCallback(() => {
    adminListParentAccounts()
      .then(setRows)
      .catch((e: Error) => {
        toast.error(e.message);
        setRows([]);
      });
  }, []);
  useEffect(load, [load]);

  const filtered = useMemo(() => {
    const term = q.trim().toLocaleLowerCase('tr-TR');
    const digits = q.replace(/\D/g, '');
    return (rows || []).filter((r) => {
      if (filter === 'not_sent' && (r.credentials_send_status === 'sent' || r.last_login_at)) return false;
      if (filter === 'sent' && r.credentials_send_status !== 'sent') return false;
      if (filter === 'failed' && r.credentials_send_status !== 'failed') return false;
      if (filter === 'logged_in' && !r.last_login_at) return false;
      if (!term) return true;
      if (digits && r.phone_key.includes(digits.slice(-10))) return true;
      const hay = `${r.parent_name} ${r.students.map((s) => s.name).join(' ')}`.toLocaleLowerCase('tr-TR');
      return hay.includes(term);
    });
  }, [rows, q, filter]);

  const counts = useMemo(() => {
    const list = rows || [];
    return {
      all: list.length,
      not_sent: list.filter((r) => r.credentials_send_status !== 'sent' && !r.last_login_at).length,
      sent: list.filter((r) => r.credentials_send_status === 'sent').length,
      failed: list.filter((r) => r.credentials_send_status === 'failed').length,
      logged_in: list.filter((r) => r.last_login_at).length
    };
  }, [rows]);

  const patchRow = (key: string, patch: Partial<ParentAccountRow>) =>
    setRows((prev) => (prev ? prev.map((r) => (r.phone_key === key ? { ...r, ...patch } : r)) : prev));

  const sendOne = async (r: ParentAccountRow, reset = false): Promise<boolean> => {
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
      return res.ok;
    } catch (e) {
      patchRow(r.phone_key, {
        credentials_send_status: 'failed',
        credentials_send_error: e instanceof Error ? e.message : 'Gönderilemedi'
      });
      return false;
    } finally {
      setBusy((b) => ({ ...b, [r.phone_key]: false }));
    }
  };

  const sendSingle = async (r: ParentAccountRow, reset = false) => {
    const ok = await sendOne(r, reset);
    if (ok) toast.success(`${r.phone} numarasına gönderildi.`);
    else toast.error(`${r.phone}: gönderilemedi.`);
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
    const targets = filtered.filter(
      (r) => r.credentials_send_status !== 'sent' && !r.last_login_at && r.is_active !== false
    );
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
      const success = await sendOne(targets[i]);
      if (success) ok += 1;
      else fail += 1;
      setBulk({ done: i + 1, total: targets.length, ok, fail });
      if (i < targets.length - 1 && !stopRef.current) {
        await new Promise((r) => setTimeout(r, BULK_GAP_MS));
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
            Kullanıcı adı velinin telefon numarasıdır. "Gönder" hesabı açar (yoksa) ve kullanıcı adı ile geçici şifreyi
            WhatsApp'tan iletir; veli ilk girişte kendi şifresini belirler. Kardeşler aynı telefondaysa tek hesapta toplanır.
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

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Veli, öğrenci adı veya telefon ara"
            className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3 text-sm"
          />
        </div>
        {(
          [
            ['all', 'Tümü'],
            ['not_sent', 'Gönderilmedi'],
            ['sent', 'Gönderildi'],
            ['failed', 'Hatalı'],
            ['logged_in', 'Giriş yaptı']
          ] as [Filter, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setFilter(k)}
            className={cn(
              'rounded-full px-3 py-1.5 text-sm ring-1',
              filter === k ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'
            )}
          >
            {label} ({counts[k]})
          </button>
        ))}
      </div>

      {rows === null ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">Veli / Kullanıcı adı</th>
                <th className="px-3 py-2 font-medium">Öğrenci(ler)</th>
                <th className="px-3 py-2 font-medium">Durum</th>
                <th className="px-3 py-2 text-right font-medium">İşlem</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                const st = statusOf(r);
                return (
                  <tr key={r.phone_key} className="border-t border-slate-100 align-top">
                    <td className="px-3 py-2.5">
                      <p className="font-medium text-slate-800">{r.parent_name || 'Veli (adı yok)'}</p>
                      <p className="font-mono text-xs text-slate-500">{r.phone}</p>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {r.students.map((s) => s.name).join(', ')}
                      {r.institution_name ? <p className="text-xs text-slate-400">{r.institution_name}</p> : null}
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
                                if (window.confirm(`${r.phone} için yeni şifre oluşturulup WhatsApp'tan gönderilsin mi? Eski şifre geçersiz olur.`)) {
                                  void sendSingle(r, true);
                                }
                              }}
                              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            >
                              Şifre sıfırla
                            </button>
                            <button
                              type="button"
                              onClick={() => void toggleActive(r)}
                              title={r.is_active === false ? 'Aktif yap' : 'Pasif yap'}
                              className="rounded-lg border border-slate-200 px-2 py-1.5 text-slate-600 hover:bg-slate-50"
                            >
                              {r.is_active === false ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldOff className="h-3.5 w-3.5" />}
                            </button>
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
