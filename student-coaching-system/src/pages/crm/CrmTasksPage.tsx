import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Bell, Bot, CheckCircle2, Clock, Loader2, Phone, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  rtCompleteTask,
  rtListCoaches,
  rtListOpsTasks,
  rtSnoozeTask,
  type CrmOpsTask,
  type RegCoach
} from '../../lib/registrationTrackingApi';
import CrmFilterBar, { type CrmTimePreset } from './CrmFilterBar';
import { CRM_OPS_DEMO_COACHES, CRM_OPS_DEMO_TASKS } from './crmOpsDemo';

function todayYmd() {
  return new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
}

function fmt(iso?: string | null) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('tr-TR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return iso;
  }
}

/** Arama için sadeleştirir: küçük harf, Türkçe harfler düz (Şule → sule). */
function foldSearch(value?: string | null) {
  return String(value || '')
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function taskMatches(t: CrmOpsTask, needle: string) {
  if (!needle) return true;
  const hay = foldSearch(`${t.lead_name} ${t.title} ${t.description || ''}`);
  if (needle.split(' ').every((w) => hay.includes(w))) return true;
  const digits = needle.replace(/\D/g, '');
  if (digits.length >= 3) {
    const phone = String(t.lead_phone || '').replace(/\D/g, '');
    if (phone.includes(digits) || phone.includes(digits.replace(/^0/, ''))) return true;
  }
  return false;
}

const TASK_PRESETS: CrmTimePreset[] = ['today', 'yesterday', 'last_7_days', 'this_week', 'this_month', 'custom'];
const TASK_BUCKETS = ['all', 'pending', 'overdue', 'done'] as const;
type TaskBucket = (typeof TASK_BUCKETS)[number];

function readTaskPreset(raw: string | null): CrmTimePreset {
  return TASK_PRESETS.includes(raw as CrmTimePreset) ? (raw as CrmTimePreset) : 'this_week';
}

export default function CrmTasksPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const preset = readTaskPreset(params.get('preset'));
  const from = params.get('from') || todayYmd();
  const to = params.get('to') || todayYmd();
  const agentId = params.get('agent') || '';
  const bucketRaw = params.get('bucket');
  const bucket: TaskBucket = TASK_BUCKETS.includes(bucketRaw as TaskBucket) ? (bucketRaw as TaskBucket) : 'all';
  const onlyAi = params.get('source') === 'ai';
  const [search, setSearch] = useState('');
  const needle = foldSearch(search);
  const writeFilters = (
    next: Partial<{ preset: CrmTimePreset; from: string; to: string; agentId: string; bucket: TaskBucket; onlyAi: boolean }>
  ) => {
    const presetNext = next.preset ?? preset;
    const fromNext = next.from ?? from;
    const toNext = next.to ?? to;
    const agentNext = next.agentId !== undefined ? next.agentId : agentId;
    const bucketNext = next.bucket ?? bucket;
    const aiNext = next.onlyAi ?? onlyAi;
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.set('preset', presetNext);
        if (presetNext === 'custom') {
          n.set('from', fromNext.slice(0, 10));
          n.set('to', toNext.slice(0, 10));
        } else {
          n.delete('from');
          n.delete('to');
        }
        if (agentNext) n.set('agent', agentNext);
        else n.delete('agent');
        if (bucketNext === 'all') n.delete('bucket');
        else n.set('bucket', bucketNext);
        if (aiNext) n.set('source', 'ai');
        else n.delete('source');
        return n;
      },
      { replace: true }
    );
  };
  const setPreset = (value: CrmTimePreset) => writeFilters({ preset: value });
  const setFrom = (value: string) => writeFilters({ preset: 'custom', from: value });
  const setTo = (value: string) => writeFilters({ preset: 'custom', to: value });
  const setAgentId = (value: string) => writeFilters({ agentId: value });
  const setBucket = (value: TaskBucket) => writeFilters({ bucket: value });
  const setOnlyAi = (value: boolean) => writeFilters({ onlyAi: value });
  const [items, setItems] = useState<CrmOpsTask[]>([]);
  const [coaches, setCoaches] = useState<RegCoach[]>(CRM_OPS_DEMO_COACHES);
  const [demo, setDemo] = useState(false);
  const [loading, setLoading] = useState(true);

  const query = useMemo(() => {
    const q: Record<string, string> = { preset, bucket };
    if (preset === 'custom') {
      q.date_from = from;
      q.date_to = to;
    }
    if (agentId) q.assigned_user_id = agentId;
    if (onlyAi) q.source = 'ai';
    return q;
  }, [preset, from, to, agentId, bucket, onlyAi]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [res, coachRes] = await Promise.all([
        rtListOpsTasks(query),
        rtListCoaches().catch(() => ({ data: [] as RegCoach[] }))
      ]);
      const live = res.data?.items || [];
      // AI süzgecinde boş liste gerçek sonuçtur; örnek liste gösterme
      const useDemo = !live.length && !onlyAi;
      setDemo(useDemo);
      setItems(useDemo ? CRM_OPS_DEMO_TASKS : live);
      setCoaches(coachRes.data?.length ? coachRes.data : CRM_OPS_DEMO_COACHES);
    } catch {
      setDemo(!onlyAi);
      setItems(onlyAi ? [] : CRM_OPS_DEMO_TASKS);
      setCoaches(CRM_OPS_DEMO_COACHES);
    } finally {
      setLoading(false);
    }
  }, [query, onlyAi]);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = items.filter((t) => {
    if (onlyAi && !t.is_ai) return false;
    if (!taskMatches(t, needle)) return false;
    if (bucket === 'done') return t.status === 'completed';
    if (bucket === 'overdue') return t.status === 'overdue';
    if (bucket === 'pending') return t.status === 'pending' || t.status === 'in_progress';
    return true;
  });

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'İşlem başarısız');
    }
  };

  return (
    <div className="space-y-4 pb-10">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-700">CRM · Takip</p>
        <h2 className="mt-1 font-serif text-2xl font-semibold">Görevler</h2>
        <p className="mt-1 text-sm text-slate-600">
          Günün bekleyen, geciken ve tamamlanan arama / takip alarmları. Atanan temsilciye görev saatinden{' '}
          <strong>5 dakika önce</strong> panel bildirimi ve WhatsApp hatırlatması gider.
        </p>
      </div>

      <CrmFilterBar
        preset={preset}
        from={from}
        to={to}
        agentId={agentId}
        agents={coaches}
        onPreset={setPreset}
        onFrom={setFrom}
        onTo={setTo}
        onAgent={setAgentId}
      />

      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="İsim veya telefon ara…"
          aria-label="Görevlerde isim veya telefon ara"
          className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-9 text-sm outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100"
        />
        {search ? (
          <button
            type="button"
            onClick={() => setSearch('')}
            aria-label="Aramayı temizle"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ['all', 'Tümü'],
            ['pending', 'Bekleyen'],
            ['overdue', 'Geciken'],
            ['done', 'Tamamlanan']
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setBucket(id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              bucket === id ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
        <span className="mx-1 w-px self-stretch bg-slate-200" aria-hidden="true" />
        <button
          type="button"
          onClick={() => setOnlyAi(!onlyAi)}
          aria-pressed={onlyAi}
          className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold ${
            onlyAi ? 'bg-violet-600 text-white' : 'bg-white text-violet-700 ring-1 ring-violet-200'
          }`}
        >
          <Bot className="h-3.5 w-3.5" /> AI asistan randevuları
        </button>
      </div>

      {demo && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Canlı görev yok — örnek takip listesi (Zeynep Kaya, Ahmet Yılmaz).
        </p>
      )}

      {loading ? (
        <div className="flex justify-center py-12 text-slate-500">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : (
        <div className="space-y-2">
          {visible.map((t) => (
            <div
              key={t.id}
              className={`rounded-2xl border bg-white p-4 shadow-sm ${
                t.status === 'overdue'
                  ? 'border-red-200'
                  : t.status === 'completed'
                    ? 'border-emerald-100'
                    : 'border-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-slate-900">
                    {t.lead_name}
                    {t.is_ai ? (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 ring-1 ring-violet-200">
                        <Bot className="h-3 w-3" /> AI randevu
                      </span>
                    ) : null}
                  </p>
                  <p className="text-xs text-slate-500">{t.lead_phone || 'Telefon yok'}</p>
                  <p className="mt-1 text-sm text-slate-700">{t.title}</p>
                  {t.description ? <p className="mt-0.5 text-xs text-slate-500">{t.description}</p> : null}
                  <p className="mt-2 inline-flex items-center gap-1 text-xs text-slate-500">
                    {t.status === 'completed' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    ) : t.status === 'overdue' ? (
                      <Bell className="h-3.5 w-3.5 text-red-600" />
                    ) : (
                      <Clock className="h-3.5 w-3.5" />
                    )}
                    {fmt(t.due_at)}
                  </p>
                </div>
                {t.status !== 'completed' && (
                  <div className="flex flex-wrap gap-1.5">
                    {t.lead_phone && (
                      <a
                        href={`tel:${t.lead_phone.replace(/\s/g, '')}`}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white"
                      >
                        <Phone className="h-3 w-3" /> Şimdi ara
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => navigate(`/crm?rt_lead=${t.lead_id}`)}
                      className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white"
                    >
                      Mesaj gönder
                    </button>
                    <button
                      type="button"
                      onClick={() => act(() => rtSnoozeTask(t.id, 5), '5 dk ertelendi')}
                      className="rounded-lg bg-amber-100 px-2.5 py-1.5 text-xs font-semibold text-amber-900"
                    >
                      5 dk ertele
                    </button>
                    <button
                      type="button"
                      onClick={() => act(() => rtCompleteTask({ task_id: t.id, result: 'Tamamlandı' }), 'Tamamlandı')}
                      className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700"
                    >
                      Tamamlandı
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
          {!visible.length && (
            <p className="py-10 text-center text-sm text-slate-500">
              {needle
                ? `"${search.trim()}" ile eşleşen görev yok.`
                : onlyAi
                  ? 'Bu filtrede AI asistanın oluşturduğu randevu yok.'
                  : 'Bu filtrede görev yok.'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
