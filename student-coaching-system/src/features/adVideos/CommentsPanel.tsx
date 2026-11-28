import { useEffect, useState } from 'react';
import { Loader2, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { adVideosApi, type AdVideoComment } from './api';
import { fmtDateTime } from './format';

/** Yayındaki videoya personel yorumları */
export default function CommentsPanel({ taskId, onCountChange }: { taskId: string; onCountChange?: (n: number) => void }) {
  const [items, setItems] = useState<AdVideoComment[] | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () =>
    adVideosApi
      .comments(taskId)
      .then((r) => {
        setItems(r.comments);
        onCountChange?.(r.comments.length);
      })
      .catch((e) => toast.error(e.message));

  useEffect(() => {
    setItems(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);

  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      await adVideosApi.addComment(taskId, text.trim());
      setText('');
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Yorum gönderilemedi');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <h4 className="text-sm font-semibold text-slate-900">Yorumlar {items ? `(${items.length})` : ''}</h4>
      {!items ? (
        <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
      ) : items.length ? (
        <ul className="space-y-2">
          {items.map((c) => (
            <li key={c.id} className="rounded-xl bg-slate-50 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-800">
                  {c.user_name} <span className="font-normal text-slate-400">· {fmtDateTime(c.created_at)}</span>
                </p>
                {c.can_delete ? (
                  <button
                    type="button"
                    title="Yorumu sil"
                    className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    onClick={() =>
                      void adVideosApi
                        .deleteComment(c.id)
                        .then(load)
                        .catch((e) => toast.error(e.message))
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
              <p className="mt-0.5 whitespace-pre-wrap text-sm text-slate-800">{c.body}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-500">İlk yorumu siz yapın.</p>
      )}
      <div className="flex items-end gap-2">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={2}
          maxLength={2000}
          placeholder="Yorumunuzu yazın"
          className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
        />
        <button
          type="button"
          disabled={busy || !text.trim()}
          onClick={() => void send()}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-sm font-semibold text-white disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Gönder
        </button>
      </div>
    </div>
  );
}
