// Yönetim: veli panelinden gelen istek / soru / öneri / şikâyetler.
import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, RefreshCw, Send } from 'lucide-react';
import { cn } from '../../lib/utils';
import {
  adminListParentRequests,
  adminUpdateParentRequest,
  PARENT_REQUEST_CATEGORY_LABELS,
  PARENT_REQUEST_STATUS_LABELS,
  type ParentRequest,
  type ParentRequestAdminRow
} from '../../lib/parentPortalApi';

const STATUS_FILTERS: { key: '' | ParentRequest['status']; label: string }[] = [
  { key: '', label: 'Tümü' },
  { key: 'new', label: 'Yeni' },
  { key: 'in_progress', label: 'İnceleniyor' },
  { key: 'answered', label: 'Cevaplandı' },
  { key: 'closed', label: 'Kapandı' }
];

function RequestCard({ r, onChanged }: { r: ParentRequestAdminRow; onChanged: (row: ParentRequestAdminRow) => void }) {
  const [reply, setReply] = useState(r.admin_reply || '');
  const [notify, setNotify] = useState(true);
  const [saving, setSaving] = useState(false);

  const save = async (patch: { status?: ParentRequest['status']; reply?: string }) => {
    setSaving(true);
    try {
      const res = await adminUpdateParentRequest({ id: r.id, ...patch, notify: patch.reply ? notify : false });
      onChanged({ ...r, ...res.data });
      if (res.notify) {
        if (res.notify.ok) toast.success('Cevap kaydedildi ve veliye WhatsApp ile bildirildi.');
        else toast.warning(`Cevap kaydedildi; WhatsApp bildirimi gitmedi: ${res.notify.error || ''}`);
      } else {
        toast.success('Kaydedildi.');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>
          <span className="font-semibold text-slate-700">{PARENT_REQUEST_CATEGORY_LABELS[r.category] || r.category}</span>
          {' · '}
          {new Date(r.created_at).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' })}
        </span>
        <select
          value={r.status}
          disabled={saving}
          onChange={(e) => void save({ status: e.target.value as ParentRequest['status'] })}
          className="rounded-lg border border-slate-200 px-2 py-1 text-xs"
        >
          {(Object.keys(PARENT_REQUEST_STATUS_LABELS) as ParentRequest['status'][]).map((s) => (
            <option key={s} value={s}>
              {PARENT_REQUEST_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </div>
      <p className="text-sm text-slate-700">
        <span className="font-medium">{r.parent_name || 'Veli'}</span>
        {r.parent_phone ? <span className="font-mono text-xs text-slate-500"> · {r.parent_phone}</span> : null}
        {r.student_name ? (
          <span className="text-slate-500">
            {' '}
            · Öğrenci: {r.student_name}
            {r.student_class ? ` (${r.student_class})` : ''}
          </span>
        ) : null}
      </p>
      <p className="whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-sm text-slate-800">{r.message}</p>
      <textarea
        value={reply}
        onChange={(e) => setReply(e.target.value)}
        rows={3}
        placeholder="Cevabınız (veli panelde görür)"
        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs text-slate-600">
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          Cevabı veliye WhatsApp ile de bildir
        </label>
        <div className="flex items-center gap-2">
          {r.replied_at ? (
            <span className="text-xs text-slate-400">
              Son cevap {r.replied_by_name ? `${r.replied_by_name}, ` : ''}
              {new Date(r.replied_at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}
            </span>
          ) : null}
          <button
            type="button"
            disabled={saving || !reply.trim() || reply.trim() === (r.admin_reply || '').trim()}
            onClick={() => void save({ reply: reply.trim() })}
            className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-3 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Cevapla
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ParentRequestsAdminPage() {
  const [status, setStatus] = useState<'' | ParentRequest['status']>('new');
  const [rows, setRows] = useState<ParentRequestAdminRow[] | null>(null);

  const load = useCallback(() => {
    setRows(null);
    adminListParentRequests(status)
      .then(setRows)
      .catch((e: Error) => {
        toast.error(e.message);
        setRows([]);
      });
  }, [status]);
  useEffect(load, [load]);

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-3 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Veli Talepleri</h1>
          <p className="text-sm text-slate-600">Veli panelindeki "İstek / Soru" bölümünden gelen mesajlar.</p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4" /> Yenile
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.key || 'all'}
            type="button"
            onClick={() => setStatus(f.key)}
            className={cn(
              'rounded-full px-3 py-1.5 text-sm ring-1',
              status === f.key ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50'
            )}
          >
            {f.label}
          </button>
        ))}
      </div>
      {rows === null ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
        </div>
      ) : rows.length === 0 ? (
        <p className="py-12 text-center text-sm text-slate-500">Bu durumda talep yok.</p>
      ) : (
        <div className="space-y-3">
          {rows.map((r) => (
            <RequestCard
              key={r.id}
              r={r}
              onChanged={(row) => setRows((prev) => (prev ? prev.map((x) => (x.id === row.id ? row : x)) : prev))}
            />
          ))}
        </div>
      )}
    </div>
  );
}
