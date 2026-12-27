import { useState } from 'react';
import { GraduationCap, Loader2 } from 'lucide-react';
import { crmPublishTeacherVideo, crmTeacherVideoTarget } from '../../lib/crmInboxApi';

/** Öğretmenin gönderdiği tanıtım videosunu, kim olduğu gösterilip onaylandıktan sonra sitedeki profiline koyar. */
export default function CrmTeacherVideoButton({ messageId, btn }: { messageId: string; btn: string }) {
  const [target, setTarget] = useState<{ profile_id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      await work();
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : 'İşlem yapılamadı', ok: false });
    } finally {
      setBusy(false);
    }
  };
  const ask = () => run(async () => setTarget((await crmTeacherVideoTarget(messageId)).data));
  const publish = (t: { profile_id: string; name: string }) =>
    run(async () => {
      await crmPublishTeacherVideo(messageId, t.profile_id);
      setTarget(null);
      setNote({ text: `${t.name} profiline kondu. Sitede birkaç dakika içinde görünür.`, ok: true });
    });

  const icon = busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GraduationCap className="h-3.5 w-3.5" />;
  return (
    <div className="space-y-1">
      {target ? (
        <div className="rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
          <p>
            Video, <b>{target.name}</b> profilinde tanıtım videosu olacak. Sitede herkes izleyebilir.
          </p>
          <div className="mt-1 flex gap-1">
            <button type="button" disabled={busy} onClick={() => void publish(target)} className={btn}>
              {icon} Yayınla
            </button>
            <button type="button" disabled={busy} onClick={() => setTarget(null)} className={btn}>
              Vazgeç
            </button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={busy} onClick={() => void ask()} className={btn}>
          {icon} Öğretmen profiline koy
        </button>
      )}
      {note ? <p className={`text-[11px] ${note.ok ? 'text-emerald-700' : 'text-rose-600'}`}>{note.text}</p> : null}
    </div>
  );
}
