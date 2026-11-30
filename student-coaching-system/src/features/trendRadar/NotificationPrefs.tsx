import { useEffect, useState } from 'react';
import {
  fetchTrendNotifications,
  fetchTrendPreferences,
  readJson,
  saveTrendPreferences,
  type TrendNotification,
  type TrendPreference
} from './api';
import { formatWhen } from './format';

const KINDS = [
  'new_viral',
  'rising_in_branch',
  'new_account',
  'weekly_report',
  'ai_ideas'
] as const;

const LABELS: Record<(typeof KINDS)[number], string> = {
  new_viral: 'Yeni viral video',
  rising_in_branch: 'Branşta yükselen',
  new_account: 'Yeni hesap',
  weekly_report: 'Haftalık rapor hazır',
  ai_ideas: 'Yeni AI fikirleri'
};

function defaults(): TrendPreference[] {
  return KINDS.map((kind) => ({ kind, inApp: true, webPush: false }));
}

export default function NotificationPrefs() {
  const [preferences, setPreferences] = useState<TrendPreference[]>(defaults);
  const [notes, setNotes] = useState<TrendNotification[] | null>(null);
  const [schemaState, setSchemaState] = useState<string>('ok');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let gone = false;
    Promise.all([fetchTrendPreferences(), fetchTrendNotifications()]).then(async ([prefRes, noteRes]) => {
      const prefJson = await readJson<{ schemaState?: string; preferences: TrendPreference[] | null }>(prefRes);
      const noteJson = await readJson<{ schemaState?: string; notifications: TrendNotification[] | null }>(noteRes);
      if (gone) return;
      const state = prefJson?.schemaState || noteJson?.schemaState || 'ok';
      setSchemaState(state);
      if (prefJson?.preferences) setPreferences(prefJson.preferences);
      setNotes(noteJson?.notifications ?? null);
    });
    return () => {
      gone = true;
    };
  }, []);

  function toggle(kind: string, field: 'inApp' | 'webPush') {
    setPreferences((current) =>
      current.map((row) => (row.kind === kind ? { ...row, [field]: !row[field] } : row))
    );
  }

  async function save() {
    setSaving(true);
    setMessage('');
    const res = await saveTrendPreferences(preferences);
    const json = await readJson<{ stored?: boolean; message?: string; preferences?: TrendPreference[] }>(res);
    setSaving(false);
    if (!res.ok || !json?.stored) {
      setMessage(json?.message || 'Tercih kaydedilemedi.');
      return;
    }
    if (json.preferences) setPreferences(json.preferences);
    setMessage('Tercihler kaydedildi. Web push gönderilmez.');
  }

  const schemaMissing = schemaState === 'not_ready';

  return (
    <section className="rounded-3xl border border-black/10 bg-white p-4">
      <h2 className="text-base font-semibold text-black">Bildirimler</h2>
      <p className="mt-1 text-xs text-slate-500">Uygulama içi. Web push iskeleti anahtarsızdır ve gönderim yapmaz.</p>
      {schemaMissing ? (
        <p className="mt-3 text-sm text-orange-800">Şema bağlı değil. Tercih kaydedilmez.</p>
      ) : null}
      <ul className="mt-3 space-y-2">
        {notes == null && schemaMissing ? <li className="text-sm text-slate-500">Bildirim listesi yok.</li> : null}
        {notes && notes.length === 0 ? <li className="text-sm text-slate-500">Bildirim yok.</li> : null}
        {notes?.map((note) => (
          <li key={note.id} className="rounded-2xl border border-black/10 px-3 py-2">
            <p className="text-sm font-medium text-black">{note.title}</p>
            {note.body ? <p className="text-sm text-slate-600">{note.body}</p> : null}
            <p className="text-xs text-slate-400">{formatWhen(note.createdAt)}</p>
          </li>
        ))}
      </ul>
      <div className="mt-4 space-y-3">
        {preferences.map((row) => (
          <div key={row.kind} className="grid grid-cols-1 gap-2 border-t border-black/5 pt-3 sm:grid-cols-[1fr_auto_auto]">
            <p className="text-sm text-black">{LABELS[row.kind as (typeof KINDS)[number]] || row.kind}</p>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={row.inApp}
                disabled={schemaMissing || saving}
                onChange={() => toggle(row.kind, 'inApp')}
              />
              Uygulama içi
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={row.webPush}
                disabled={schemaMissing || saving}
                onChange={() => toggle(row.kind, 'webPush')}
              />
              Web push
            </label>
          </div>
        ))}
      </div>
      <button
        type="button"
        disabled={schemaMissing || saving}
        onClick={save}
        className="mt-4 rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
      >
        {saving ? 'Kaydediliyor…' : 'Tercihleri kaydet'}
      </button>
      {message ? <p className="mt-2 text-sm text-slate-600">{message}</p> : null}
    </section>
  );
}
