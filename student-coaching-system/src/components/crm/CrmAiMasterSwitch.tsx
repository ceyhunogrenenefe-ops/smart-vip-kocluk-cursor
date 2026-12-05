import { useCallback, useEffect, useState } from 'react';
import { Bot, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { aiGetSettings, aiSaveSettings, type AiSettingsResponse } from '../../lib/crmAiAssistantApi';

/**
 * Gelen kutusunda AI asistanın tek tıkla aç / kapa düğmesi (yalnız yönetici).
 * Yanında asistanın ŞU AN gerçekten yazıp yazmadığı ve nedeni görünür.
 * Ayarları okuyamayan (yönetici olmayan) kullanıcıda hiç görünmez.
 */
export default function CrmAiMasterSwitch() {
  const [res, setRes] = useState<AiSettingsResponse | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    aiGetSettings()
      .then((r) => (r?.data?.table_missing ? setRes(null) : setRes(r)))
      .catch(() => setRes(null));
  }, []);

  useEffect(() => {
    load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
  }, [load]);

  if (!res) return null;
  const on = res.data.is_active === true;
  const st = res.status_now;

  let status = on ? 'Açık' : 'Kapalı';
  if (on && st) {
    if (st.replying) status = 'Şu an yanıtlıyor';
    else if (!st.in_schedule) status = 'Açık · çalışma saati dışında, susuyor';
    else if (st.on_shift) status = 'Açık · temsilci vardiyada, susuyor';
  }

  const toggle = async () => {
    setBusy(true);
    try {
      await aiSaveSettings({ is_active: !on });
      toast.success(!on ? 'AI asistan açıldı' : 'AI asistan kapatıldı — hiçbir otomatik yanıt gitmez');
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Kaydedilemedi');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center gap-2 rounded-lg border border-violet-200 bg-white px-2 py-1.5 text-xs">
      <Bot className="h-4 w-4 shrink-0 text-violet-700" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-slate-900">AI asistan</div>
        <div className={`truncate ${st?.replying ? 'text-emerald-700' : 'text-slate-500'}`} title={status}>
          {status}
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={on ? 'AI asistanı kapat' : 'AI asistanı aç'}
        disabled={busy}
        onClick={() => void toggle()}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:opacity-50 ${
          on ? 'bg-emerald-500' : 'bg-slate-300'
        }`}
      >
        {busy ? (
          <Loader2 className="mx-auto h-3.5 w-3.5 animate-spin text-white" />
        ) : (
          <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
        )}
      </button>
    </div>
  );
}
