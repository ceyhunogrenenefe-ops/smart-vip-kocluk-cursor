import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Kanban,
  List,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Upload,
  Download,
  Filter,
  Settings2,
  GripVertical,
  Phone
} from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import {
  rtListLeads,
  rtGetDashboard,
  rtCreateLead,
  rtCreateTask,
  rtCheckDuplicates,
  rtExport,
  rtImportPreview,
  rtImportCommit,
  rtBulk,
  rtListCoaches,
  rtLookupPhone,
  rtUpdateLead,
  rtDeleteLead,
  rtStaffPerformance,
  type RegLead,
  type RegDashboard,
  type RegCoach,
  type RegAgentLoad
} from '../../lib/registrationTrackingApi';
import {
  GRADE_PROGRAMS,
  GRADE_LABEL,
  STAGE_LABELS,
  KANBAN_STAGES,
  CRM_PIPELINE_COLUMNS,
  CRM_QUICK_FILTERS,
  INCOMING_STAGES,
  TRIAL_STAGES,
  loadCrmFilterPrefs,
  saveCrmFilterPrefs,
  defaultCrmFilterPrefs,
  visibleCrmQuickFilters,
  type CrmFilterPrefs
} from '../../lib/registrationTrackingConfig';
import RegLeadCard from './registrationTracking/RegLeadCard';
import CrmFilterBar, { type CrmTimePreset } from '../crm/CrmFilterBar';
import { istanbulYmd, pipelineDateRange, readPipelineRangePreset } from '../crm/crmDateRange';
import { useAuth } from '../../context/AuthContext';
import RegLeadDrawer from './registrationTracking/RegLeadDrawer';
import CrmKanbanBoard from './registrationTracking/CrmKanbanBoard';
import { CrmOriginTabs, parseCrmOrigin } from '../../components/crm/CrmOriginFilter';

type ViewMode = 'kanban' | 'list';

type Props = {
  isManager: boolean;
  /** Karttan temsilci degistirme — temsilcide de acik; silme yoneticide kalir */
  canAssign?: boolean;
  institutionId: string | null;
};

function useDebouncedValue<T>(value: T, ms = 350) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

export default function RegistrationTrackingPanel({ isManager, canAssign, institutionId }: Props) {
  const [params, setParams] = useSearchParams();
  // Süzgeç yazımları react-router'ın eski anlık görüntüsüne düşmesin diye son sorguyu ref'te tut.
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const setParamsRef = useRef(setParams);
  setParamsRef.current = setParams;
  const patchQuery = (mutate: (n: URLSearchParams) => void, mode: 'push' | 'replace' = 'replace') => {
    const n = new URLSearchParams(paramsRef.current);
    mutate(n);
    paramsRef.current = n;
    setParamsRef.current(n, { replace: mode === 'replace' });
  };
  const { effectiveUser } = useAuth();
  const myUserId = effectiveUser?.id ? String(effectiveUser.id) : '';
  const rawView = params.get('rt_view');
  const viewMode: ViewMode = rawView === 'list' ? 'list' : 'kanban'; // excel kaldırıldı
  const quickFilter = params.get('rt_quick') || '';

  const [loading, setLoading] = useState(true);
  const [leads, setLeads] = useState<RegLead[]>([]);
  const [dash, setDash] = useState<RegDashboard | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const drawerId = params.get('rt_lead');
  const [showCreate, setShowCreate] = useState(false);
  const [showInboundCall, setShowInboundCall] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [search, setSearch] = useState(params.get('rt_search') || '');
  const debouncedSearch = useDebouncedValue(search);
  const includeLost = params.get('rt_lost') === '1';
  const coachId = params.get('rt_coach') || '';
  /** Kaynak: PDF·Yorum / Reklam / Normal mesaj / Form-Diğer */
  const origin = parseCrmOrigin(params.get('rt_origin'), true);
  const dateFrom = params.get('rt_from') || '';
  const dateTo = params.get('rt_to') || '';
  const rangePreset = readPipelineRangePreset(params.get('rt_range'), Boolean(dateFrom || dateTo));
  const activeRange = useMemo(
    () => (rangePreset === 'custom' ? pipelineDateRange('custom', dateFrom, dateTo) : pipelineDateRange(rangePreset)),
    [rangePreset, dateFrom, dateTo]
  );
  const [coaches, setCoaches] = useState<RegCoach[]>([]);
  const [coachesReady, setCoachesReady] = useState(false);
  const [agentLoads, setAgentLoads] = useState<RegAgentLoad[]>([]);
  const [filterPrefs, setFilterPrefs] = useState<CrmFilterPrefs>(() =>
    typeof window !== 'undefined' ? loadCrmFilterPrefs() : defaultCrmFilterPrefs()
  );
  const [showFilterEditor, setShowFilterEditor] = useState(false);
  const visibleFilters = useMemo(() => visibleCrmQuickFilters(filterPrefs), [filterPrefs]);


  const setViewMode = (v: ViewMode) => {
    patchQuery((n) => {
      if (v === 'kanban') n.delete('rt_view');
      else n.set('rt_view', v);
    });
  };

  const setQuickFilter = (q: string) => {
    patchQuery((n) => {
      if (!q) n.delete('rt_quick');
      else n.set('rt_quick', q);
    });
  };

  const setDateRange = (preset: CrmTimePreset, from = '', to = '') => {
    patchQuery((n) => {
      if (preset === 'all') {
        n.delete('rt_range');
        n.delete('rt_from');
        n.delete('rt_to');
        return;
      }
      n.set('rt_range', preset);
      if (preset === 'custom') {
        const today = istanbulYmd();
        const start = (from || dateFrom || today).slice(0, 10);
        const end = (to || dateTo || start).slice(0, 10);
        const ordered = start <= end ? { from: start, to: end } : { from: end, to: start };
        n.set('rt_from', ordered.from);
        n.set('rt_to', ordered.to);
        return;
      }
      n.delete('rt_from');
      n.delete('rt_to');
    });
  };

  const buildQuery = useCallback(() => {
    const wantLost = quickFilter === 'lost' || quickFilter === 'all' || includeLost;
    const q: Record<string, string> = {
      page: '1',
      page_size: '500',
      include_lost: wantLost ? '1' : '0'
    };
    if (debouncedSearch) q.search = debouncedSearch;
    if (quickFilter === 'overdue') q.overdue = '1';
    if (quickFilter === 'today') {
      const d = new Date();
      const ymd = d.toISOString().slice(0, 10);
      q.next_action_from = `${ymd}T00:00:00.000Z`;
      q.next_action_to = `${ymd}T23:59:59.999Z`;
    }
    if (quickFilter === 'payment') q.payment_pending = '1';
    if (quickFilter === 'confirmed') q.primary_status = 'confirmed';
    if (quickFilter === 'lost') q.primary_status = 'lost';
    if (quickFilter === 'incoming') q.stage_in = INCOMING_STAGES.join(',');
    if (quickFilter === 'trial') q.stage_in = TRIAL_STAGES.join(',');
    if (quickFilter === 'tracking') q.primary_status = 'tracking';
    if (quickFilter === '') {
      q.include_lost = '1';
    }
    if (coachId) q.coach_id = coachId;
    if (origin) q.origin = origin;
    if (activeRange) {
      q.date_from = activeRange.from;
      q.date_to = activeRange.to;
    }
    return q;
  }, [debouncedSearch, includeLost, quickFilter, coachId, origin, activeRange]);

  const reload = useCallback(async () => {
    if (!institutionId && !isManager) return;
    setLoading(true);
    try {
      const query = buildQuery();
      const [listRes, dashRes] = await Promise.all([rtListLeads(query), rtGetDashboard(query)]);
      setLeads(listRes.items || []);
      setDash(dashRes.data);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Veri yüklenemedi';
      if (/table_missing|henüz kurulmadı/i.test(msg)) {
        toast.error('CRM tabloları henüz kurulmadı. SQL migration çalıştırın.');
      } else {
        toast.error(msg);
      }
    } finally {
      setLoading(false);
    }
  }, [buildQuery, institutionId, isManager]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Soft poll: yeni lead'ler sayfa yenilemeden + ses
  const knownLeadIdsRef = useRef<Set<string>>(new Set());
  const leadsPrimedRef = useRef(false);
  useEffect(() => {
    for (const l of leads) knownLeadIdsRef.current.add(l.id);
    if (leads.length > 0) leadsPrimedRef.current = true;
  }, [leads]);

  useEffect(() => {
    if (!institutionId && !isManager) return;
    const silent = async () => {
      try {
        const query = buildQuery();
        const listRes = await rtListLeads(query);
        const items = listRes.items || [];
        /**
         * Pipeline kendi zilini çalmaz: yeni mesaj sesi CRM kabuğunda
         * (CrmLiveOpsHost) tek yerden çalar. Burada kart listeye girip
         * çıktıkça (500 kartlık pencere, tarih süzgeci) zil her 6 sn'de
         * çalıyordu.
         */
        for (const item of items) knownLeadIdsRef.current.add(item.id);
        leadsPrimedRef.current = true;
        setLeads(items);
      } catch {
        /* ignore soft poll errors */
      }
    };
    const id = window.setInterval(() => void silent(), 6_000);
    return () => window.clearInterval(id);
  }, [buildQuery, institutionId, isManager]);

  useEffect(() => {
    let cancelled = false;
    setCoachesReady(false);
    rtListCoaches()
      .then((r) => {
        if (!cancelled) setCoaches(r.data || []);
      })
      .catch(() => {
        if (!cancelled) setCoaches([]);
      })
      .finally(() => {
        if (!cancelled) setCoachesReady(true);
      });
    rtStaffPerformance()
      .then((r) => {
        if (!cancelled) setAgentLoads(r.data?.agents || []);
      })
      .catch(() => {
        if (!cancelled) setAgentLoads([]);
      });
    return () => {
      cancelled = true;
    };
  }, [institutionId]);

  const agentLoadMap = useMemo(() => {
    const m: Record<string, number> = {};
    for (const a of agentLoads) {
      if (a.id && a.id !== '_unassigned') m[a.id] = a.tracking ?? 0;
    }
    return m;
  }, [agentLoads]);

  const activeCoachIds = useMemo(() => new Set(coaches.map((c) => c.id)), [coaches]);
  const assigneeNames = useMemo(() => {
    const m: Record<string, string> = {};
    for (const a of agentLoads) {
      if (a.id && a.name) m[a.id] = a.name;
    }
    for (const c of coaches) m[c.id] = c.name;
    return m;
  }, [agentLoads, coaches]);
  /** Çipler yalnız etkin CRM temsilcisi + Atanmamış. Eski / CRM dışı kişi burada görünmez. */
  const chipLoads = useMemo(() => {
    if (!coachesReady) return [];
    return agentLoads.filter((a) => a.id === '_unassigned' || activeCoachIds.has(a.id));
  }, [agentLoads, activeCoachIds, coachesReady]);

  useEffect(() => {
    if (!coachesReady) return;
    if (!coachId || coachId === '_unassigned' || (myUserId && coachId === myUserId)) return;
    if (activeCoachIds.has(coachId)) return;
    patchQuery((n) => {
      n.delete('rt_coach');
    });
  }, [coachesReady, coachId, myUserId, activeCoachIds]);

  const assignLead = async (leadId: string, assignedUserId: string | null) => {
    const snapshot = leads;
    setLeads((cur) => cur.map((l) => (l.id === leadId ? { ...l, assigned_user_id: assignedUserId } : l)));
    try {
      await rtUpdateLead(leadId, { assigned_user_id: assignedUserId });
      toast.success(assignedUserId ? 'Temsilci atandı' : 'Atama kaldırıldı');
      const perf = await rtStaffPerformance().catch(() => null);
      if (perf?.data?.agents) setAgentLoads(perf.data.agents);
    } catch (e) {
      setLeads(snapshot);
      toast.error(e instanceof Error ? e.message : 'Atanamadı');
    }
  };

  const deleteLead = async (lead: RegLead) => {
    const name = lead.full_name || `${lead.first_name} ${lead.last_name}`;
    if (!window.confirm(`“${name}” kartı silinsin mi? Gereksiz gelen mesaj kartlarını buradan temizleyebilirsiniz.`)) {
      return;
    }
    const snapshot = leads;
    setLeads((cur) => cur.filter((l) => l.id !== lead.id));
    try {
      await rtDeleteLead(lead.id);
      toast.success('Kart silindi');
      if (drawerId === lead.id) closeDrawer();
      const perf = await rtStaffPerformance().catch(() => null);
      if (perf?.data?.agents) setAgentLoads(perf.data.agents);
    } catch (e) {
      setLeads(snapshot);
      toast.error(e instanceof Error ? e.message : 'Silinemedi');
    }
  };

  const urlSearch = params.get('rt_search') || '';
  useEffect(() => {
    if (urlSearch === debouncedSearch) return;
    const n = new URLSearchParams(paramsRef.current);
    if (debouncedSearch) n.set('rt_search', debouncedSearch);
    else n.delete('rt_search');
    paramsRef.current = n;
    setParamsRef.current(n, { replace: true });
  }, [debouncedSearch, urlSearch]);

  const confirmedByGrade = useMemo(() => {
    const map = new Map<string, RegLead[]>();
    for (const g of GRADE_PROGRAMS) map.set(g.code, []);
    for (const l of leads) {
      if (l.primary_status !== 'confirmed') continue;
      const arr = map.get(l.grade_program) || [];
      arr.push(l);
      map.set(l.grade_program, arr);
    }
    return map;
  }, [leads]);

  const trackingByGrade = useMemo(() => {
    const map = new Map<string, RegLead[]>();
    for (const g of GRADE_PROGRAMS) map.set(g.code, []);
    for (const l of leads) {
      if (l.primary_status !== 'tracking') continue;
      const arr = map.get(l.grade_program) || [];
      arr.push(l);
      map.set(l.grade_program, arr);
    }
    return map;
  }, [leads]);

  const openDrawer = (id: string) => {
    patchQuery((n) => {
      n.set('rt_lead', id);
    }, 'push');
  };

  const closeDrawer = () => {
    patchQuery((n) => {
      n.delete('rt_lead');
    }, 'replace');
  };

  const handleExport = async () => {
    try {
      const { rows } = await rtExport(buildQuery());
      const ws = XLSX.utils.json_to_sheet(
        rows.map((r) => ({
          'Öğrenci': r.full_name,
          'Veli': r.parent_full_name,
          'Telefon': r.phone,
          'Program': GRADE_LABEL[r.grade_program] || r.grade_program,
          'Durum': r.primary_status,
          'Aşama': STAGE_LABELS[r.stage],
          'Sonraki işlem': r.next_action_at
        }))
      );
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'CRM');
      XLSX.writeFile(wb, `crm-${new Date().toISOString().slice(0, 10)}.xlsx`);
      toast.success('Excel indirildi');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Dışa aktarılamadı');
    }
  };

  const handleDragStart = (lead: RegLead) => (e: React.DragEvent) => {
    e.dataTransfer.setData('lead_id', lead.id);
    e.dataTransfer.setData('from_status', lead.primary_status);
  };

  const handleDropConfirmed = (e: React.DragEvent) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('lead_id');
    const from = e.dataTransfer.getData('from_status');
    if (id && from === 'tracking') {
      openDrawer(id);
      toast.info('Kesin kayıt için modal açıldı');
    }
  };

  const copyCrmLink = async () => {
    try {
      const url = `${window.location.origin}/crm`;
      await navigator.clipboard.writeText(url);
      toast.success('CRM linki kopyalandı');
    } catch {
      toast.error('Link kopyalanamadı');
    }
  };

  return (
    <div className="space-y-4">
      {/* Dashboard */}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5 lg:grid-cols-10">
        {[
          { label: 'Takipte', value: dash?.total_tracking, tone: 'text-violet-700' },
          { label: 'Kesin kayıt', value: dash?.total_confirmed, tone: 'text-emerald-700' },
          { label: 'Bu hafta aday', value: dash?.new_this_week, tone: 'text-sky-700' },
          { label: 'Haftalık kesin', value: dash?.confirmed_this_week, tone: 'text-emerald-600' },
          { label: 'Aylık kesin', value: dash?.confirmed_this_month, tone: 'text-emerald-600' },
          { label: 'Ödeme bekleyen', value: dash?.payment_pending, tone: 'text-violet-700' },
          { label: 'Bugün aranacak', value: dash?.call_today, tone: 'text-indigo-700' },
          { label: 'Gecikmiş', value: dash?.overdue, tone: 'text-red-700' },
          { label: 'Olumsuz', value: dash?.lost_count, tone: 'text-slate-600' },
          { label: 'Dönüşüm %', value: dash?.conversion_rate, tone: 'text-amber-700' }
        ].map((c) => (
          <div
            key={c.label}
            className="rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-800"
          >
            <div className="text-[10px] text-slate-500 leading-tight">{c.label}</div>
            <div className={`text-xl font-semibold ${c.tone}`}>{c.value ?? '—'}</div>
          </div>
        ))}
      </div>

      <CrmFilterBar
        preset={rangePreset}
        from={rangePreset === 'custom' ? dateFrom : activeRange?.from || ''}
        to={rangePreset === 'custom' ? dateTo : activeRange?.to || ''}
        agentId=""
        agents={[]}
        includeAll
        showAgent={false}
        hint="kayıt tarihine göre"
        onPreset={(preset) => setDateRange(preset)}
        onFrom={(v) => setDateRange('custom', v, dateTo)}
        onTo={(v) => setDateRange('custom', dateFrom, v)}
        onAgent={() => undefined}
      />

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-500">Kaynak</span>
        <CrmOriginTabs
          includeOther
          className="w-full max-w-xl"
          value={origin}
          onChange={(v) =>
            patchQuery((n) => {
              if (v) n.set('rt_origin', v);
              else n.delete('rt_origin');
            })
          }
        />
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <input
            className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm dark:border-slate-600 dark:bg-slate-800"
            placeholder="Öğrenci, veli, telefon ara…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-600">
          {([ ['kanban', Kanban, 'Kanban'], ['list', List, 'Liste'] ] as const).map(([mode, Icon, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-medium ${
                viewMode === mode ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50' : 'text-slate-600'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {visibleFilters.map((f) => (
            <button
              key={f.key || 'tracking'}
              type="button"
              onClick={() => setQuickFilter(f.key)}
              className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                quickFilter === f.key
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setShowFilterEditor(true)}
            className="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300"
            title="Üst filtreleri kendine göre düzenle"
          >
            <Settings2 className="h-3.5 w-3.5" /> Filtreleri düzenle
          </button>
        </div>

        <select
          className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-800"
          value={coachId}
          onChange={(e) =>
            patchQuery((n) => {
              if (e.target.value) n.set('rt_coach', e.target.value);
              else n.delete('rt_coach');
            })
          }
        >
          <option value="">Temsilci / koç: Tümü</option>
          {myUserId ? <option value={myUserId}>Benim adaylarım</option> : null}
          <option value="_unassigned">Atanmamış</option>
          {coaches.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {agentLoadMap[c.id] != null ? ` (${agentLoadMap[c.id]} takip)` : ''}
            </option>
          ))}
        </select>
        <button type="button" onClick={reload} className="rounded-lg border p-2 hover:bg-slate-50 dark:border-slate-600">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>

        <button
          type="button"
          onClick={() => void copyCrmLink()}
          className="rounded-lg border px-3 py-2 text-sm"
          title="Doğrudan CRM erişim linkini kopyala"
        >
          CRM Linki
        </button>

        {isManager && (
          <>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white"
            >
              <Plus className="h-4 w-4" /> Yeni aday
            </button>
            <button
              type="button"
              onClick={() => setShowInboundCall(true)}
              title="Bizi doğrudan arayan kişiyi kaydet"
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white"
            >
              <Phone className="h-4 w-4" /> Arayan kişi
            </button>
            <button type="button" onClick={() => setShowImport(true)} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm">
              <Upload className="h-4 w-4" /> Excel'den Aktar
            </button>
            <button type="button" onClick={handleExport} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm">
              <Download className="h-4 w-4" /> Dışa Aktar
            </button>
          </>
        )}
      </div>

      {loading && (
        <div className="flex justify-center py-16">
          <Loader2 className="h-10 w-10 animate-spin text-indigo-600" />
        </div>
      )}

      {!loading && chipLoads.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {chipLoads.slice(0, 12).map((a) => (
            <span
              key={a.id}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
                a.id === '_unassigned'
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
            >
              {a.name}: {a.tracking} takip
              {a.confirmed ? ` · ${a.confirmed} kayıt` : ''}
            </span>
          ))}
        </div>
      )}

      {!loading && viewMode === 'kanban' && (
        <CrmKanbanBoard
          leads={leads}
          onOpen={openDrawer}
          onLeadsChange={setLeads}
          agents={coaches}
          assigneeNames={assigneeNames}
          agentLoad={agentLoadMap}
          canAssign={canAssign}
          canDelete={isManager}
          onAssign={assignLead}
          onDelete={deleteLead}
        />
      )}
      {!loading && viewMode === 'list' && (
        <ListView
          leads={leads}
          selected={selected}
          onSelect={(id, checked) => {
            setSelected((s) => {
              const n = new Set(s);
              if (checked) n.add(id);
              else n.delete(id);
              return n;
            });
          }}
          onOpen={openDrawer}
        />
      )}

      {drawerId && (
        <RegLeadDrawer
          leadId={drawerId}
          isManager={isManager}
          agents={coaches}
          assigneeNames={assigneeNames}
          agentLoad={agentLoadMap}
          onClose={closeDrawer}
          onUpdated={reload}
          onDeleted={(id) => {
            setLeads((cur) => cur.filter((l) => l.id !== id));
            closeDrawer();
          }}
        />
      )}

      {showFilterEditor && (
        <CrmFilterEditorModal
          prefs={filterPrefs}
          onClose={() => setShowFilterEditor(false)}
          onSave={(next) => setFilterPrefs(next)}
        />
      )}

      {showCreate && (
        <CreateLeadModal
          coaches={coaches}
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false);
            reload();
          }}
        />
      )}

      {showInboundCall && (
        <CreateLeadModal
          inboundCall
          coaches={coaches}
          onClose={() => setShowInboundCall(false)}
          onCreated={() => {
            setShowInboundCall(false);
            reload();
          }}
        />
      )}

      {showImport && (
        <ImportWizard
          onClose={() => setShowImport(false)}
          onDone={() => {
            setShowImport(false);
            reload();
          }}
        />
      )}
    </div>
  );
}

function ExcelView({
  confirmedByGrade,
  trackingByGrade,
  selected,
  onSelect,
  onOpen,
  onDragStart,
  onDropConfirmed
}: {
  confirmedByGrade: Map<string, RegLead[]>;
  trackingByGrade: Map<string, RegLead[]>;
  selected: Set<string>;
  onSelect: (id: string, checked: boolean) => void;
  onOpen: (id: string) => void;
  onDragStart: (lead: RegLead) => (e: React.DragEvent) => void;
  onDropConfirmed: (e: React.DragEvent) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
      <SectionBlock
        title="KESİN KAYIT"
        tone="bg-emerald-600 text-white"
        onDrop={onDropConfirmed}
      >
        <GradeColumns
          getLeads={(code) => confirmedByGrade.get(code) || []}
          selected={selected}
          onSelect={onSelect}
          onOpen={onOpen}
          draggable={false}
        />
      </SectionBlock>
      <SectionBlock title="TAKİP" tone="bg-violet-600 text-white">
        <GradeColumns
          getLeads={(code) => trackingByGrade.get(code) || []}
          selected={selected}
          onSelect={onSelect}
          onOpen={onOpen}
          draggable
          onDragStart={onDragStart}
        />
      </SectionBlock>
    </div>
  );
}

function SectionBlock({
  title,
  tone,
  children,
  onDrop
}: {
  title: string;
  tone: string;
  children: React.ReactNode;
  onDrop?: (e: React.DragEvent) => void;
}) {
  return (
    <div>
      <div
        className={`sticky left-0 z-10 px-4 py-2 text-sm font-bold tracking-wide ${tone}`}
        onDragOver={onDrop ? (e) => e.preventDefault() : undefined}
        onDrop={onDrop}
      >
        {title}
      </div>
      <div className="min-w-max p-3">{children}</div>
    </div>
  );
}

function GradeColumns({
  getLeads,
  selected,
  onSelect,
  onOpen,
  draggable,
  onDragStart
}: {
  getLeads: (code: string) => RegLead[];
  selected: Set<string>;
  onSelect: (id: string, checked: boolean) => void;
  onOpen: (id: string) => void;
  draggable?: boolean;
  onDragStart?: (lead: RegLead) => (e: React.DragEvent) => void;
}) {
  return (
    <div className="flex gap-3">
      {GRADE_PROGRAMS.map((g) => {
        const items = getLeads(g.code);
        return (
          <div key={g.code} className="w-52 shrink-0">
            <div className="sticky top-0 z-[5] mb-2 rounded-lg bg-slate-100 px-2 py-1.5 text-xs font-semibold dark:bg-slate-800">
              {g.label}
              <span className="ml-1 rounded-full bg-white px-1.5 py-0.5 text-[10px] dark:bg-slate-900">
                {items.length}
              </span>
            </div>
            <div className="space-y-2 min-h-[80px]">
              {items.length === 0 && (
                <p className="text-center text-[10px] text-slate-400 py-4">Boş</p>
              )}
              {items.map((l) => (
                <RegLeadCard
                  key={l.id}
                  lead={l}
                  selected={selected.has(l.id)}
                  onSelect={onSelect}
                  onClick={() => onOpen(l.id)}
                  draggable={draggable}
                  onDragStart={onDragStart?.(l)}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function KanbanView({ leads, onOpen }: { leads: RegLead[]; onOpen: (id: string) => void }) {
  return (
    <div className="flex gap-3 overflow-x-auto pb-4">
      {CRM_PIPELINE_COLUMNS.map((column) => {
        const stageSet = new Set(column.stages);
        const col = leads.filter((l) => stageSet.has(l.stage));
        return (
          <div
            key={column.id}
            className="w-72 shrink-0 rounded-xl border border-slate-200 bg-slate-50/50 p-2 dark:border-slate-700 dark:bg-slate-800/50"
          >
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200">
                {column.label}
              </span>
              <span className="text-[10px] text-slate-400">{col.length}</span>
            </div>
            <div className="max-h-[70vh] space-y-2 overflow-y-auto">
              {col.length === 0 && (
                <p className="py-6 text-center text-[10px] text-slate-400">Lead yok</p>
              )}
              {col.map((l) => (
                <RegLeadCard key={l.id} lead={l} onClick={() => onOpen(l.id)} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ListView({
  leads,
  selected,
  onSelect,
  onOpen
}: {
  leads: RegLead[];
  selected: Set<string>;
  onSelect: (id: string, checked: boolean) => void;
  onOpen: (id: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 dark:bg-slate-800">
          <tr>
            <th className="p-2 w-8" />
            <th className="p-2 text-left">Öğrenci</th>
            <th className="p-2 text-left">Program</th>
            <th className="p-2 text-left">Durum</th>
            <th className="p-2 text-left">Aşama</th>
            <th className="p-2 text-left">Sıcaklık</th>
            <th className="p-2 text-left">Sonraki işlem</th>
          </tr>
        </thead>
        <tbody>
          {leads.map((l) => (
            <tr
              key={l.id}
              className="border-t border-slate-100 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800/50 cursor-pointer"
              onClick={() => onOpen(l.id)}
            >
              <td className="p-2" onClick={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  checked={selected.has(l.id)}
                  onChange={(e) => onSelect(l.id, e.target.checked)}
                />
              </td>
              <td className="p-2 font-medium">{l.full_name}</td>
              <td className="p-2">{GRADE_LABEL[l.grade_program]}</td>
              <td className="p-2">{l.primary_status}</td>
              <td className="p-2">{STAGE_LABELS[l.stage]}</td>
              <td className="p-2">{l.temperature}</td>
              <td className="p-2 text-xs">{l.next_action_at?.slice(0, 16) || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {leads.length === 0 && (
        <p className="p-8 text-center text-slate-500">Kayıt adayı bulunamadı.</p>
      )}
    </div>
  );
}

function CreateLeadModal({
  coaches,
  onClose,
  onCreated,
  inboundCall = false
}: {
  coaches: RegCoach[];
  onClose: () => void;
  onCreated: () => void;
  /** Bizi doğrudan arayan kişi: kaynak ve durum önceden dolu gelir */
  inboundCall?: boolean;
}) {
  const [form, setForm] = useState({
    full_name: '',
    parent_full_name: '',
    phone: '',
    grade_program: 'lgs',
    temperature: 'warm',
    source: inboundCall ? 'telefon_arayan' : '',
    notes: '',
    primary_status: (inboundCall ? 'tracking' : '') as '' | 'tracking' | 'confirmed',
    assigned_user_id: ''
  });
  // Takip araması: kart açılırken hemen planlanabilsin
  const [followUpAt, setFollowUpAt] = useState('');
  const [dupes, setDupes] = useState<RegLead[]>([]);
  const [busy, setBusy] = useState(false);
  const [coachHint, setCoachHint] = useState('');

  const checkDup = async () => {
    try {
      const { duplicates } = await rtCheckDuplicates(form);
      setDupes(duplicates || []);
      if (duplicates?.length) toast.warning(`${duplicates.length} benzer kayıt bulundu`);
    } catch {
      /* ignore */
    }
  };

  const lookupPhone = async () => {
    const phone = form.phone.trim();
    if (!phone) {
      setCoachHint('');
      return;
    }
    try {
      const { data } = await rtLookupPhone(phone);
      if (data?.coach?.id) {
        // Temsilci OTOMATİK atanmaz; yalnız öneri olarak gösterilir.
        // Kartın kime ait olduğu bilinçli seçilsin.
        setForm((f) => ({
          ...f,
          parent_full_name: f.parent_full_name || data.parent_full_name || ''
        }));
        setCoachHint(`Bu telefon sistemde kayıtlı — ilgili koç: ${data.coach.name}`);
      } else {
        setCoachHint('Bu telefonla eşleşen koç bulunamadı');
      }
    } catch {
      setCoachHint('');
    }
    await checkDup();
  };

  const submit = async (force = false) => {
    if (!form.full_name.trim()) {
      toast.error('Öğrenci adı zorunlu');
      return;
    }
    if (!form.primary_status) {
      toast.error('Kesin kayıt mı takip mi seçin');
      return;
    }
    if (!form.assigned_user_id) {
      toast.error('Sorumlu temsilci seçin');
      return;
    }
    if (dupes.length && !force) {
      toast.error('Mükerrer kayıt uyarısı — "Yine de oluştur" ile devam edin');
      return;
    }
    setBusy(true);
    try {
      const created = await rtCreateLead({
        ...form,
        full_name: form.full_name,
        assigned_user_id: form.assigned_user_id
      });

      // Takip araması istendiyse kart ile birlikte görev de açılır; ayrı ekrana
      // gitmek gerekmesin diye burada yapılır
      const leadId = (created?.data as { id?: string } | undefined)?.id;
      if (followUpAt && leadId) {
        try {
          await rtCreateTask({
            lead_id: leadId,
            assigned_to: form.assigned_user_id,
            title: `Takip araması — ${form.full_name.trim()}`,
            description: form.notes || null,
            task_type: 'call',
            due_at: new Date(followUpAt).toISOString()
          });
        } catch {
          toast.warning('Kart açıldı ama takip araması kurulamadı');
        }
      }

      toast.success(
        form.primary_status === 'confirmed'
          ? 'Kesin kayıt eklendi'
          : inboundCall
            ? 'Arayan kişi kaydedildi'
            : 'Takip adayı oluşturuldu'
      );
      onCreated();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Oluşturulamadı');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-xl bg-white p-5 dark:bg-slate-900">
        <h3 className="text-lg font-semibold">
          {inboundCall ? '📞 Bizi Arayan Kişiyi Kaydet' : 'Yeni Kayıt Adayı'}
        </h3>
        {inboundCall ? (
          <p className="mt-0.5 text-xs text-slate-500">
            Web sitesinden numaramızı bulup arayan kişiyi buradan kaydedin; notu ve takip aramasını
            aynı ekranda bırakabilirsiniz.
          </p>
        ) : null}
        <div className="mt-3 space-y-2 text-sm">
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">Kayıt türü *</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setForm({ ...form, primary_status: 'confirmed' })}
                className={`rounded-lg border px-3 py-2 text-sm font-semibold ${
                  form.primary_status === 'confirmed'
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 dark:border-slate-600'
                }`}
              >
                Kesin kayıt
              </button>
              <button
                type="button"
                onClick={() => setForm({ ...form, primary_status: 'tracking' })}
                className={`rounded-lg border px-3 py-2 text-sm font-semibold ${
                  form.primary_status === 'tracking'
                    ? 'border-violet-600 bg-violet-50 text-violet-800'
                    : 'border-slate-200 dark:border-slate-600'
                }`}
              >
                Takip
              </button>
            </div>
          </div>
          <input
            placeholder="Öğrenci adı soyadı *"
            className="w-full rounded border px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
            value={form.full_name}
            onChange={(e) => setForm({ ...form, full_name: e.target.value })}
            onBlur={checkDup}
          />
          <input
            placeholder="Veli adı soyadı"
            className="w-full rounded border px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
            value={form.parent_full_name}
            onChange={(e) => setForm({ ...form, parent_full_name: e.target.value })}
          />
          <input
            placeholder="Veli telefonu"
            className="w-full rounded border px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            onBlur={lookupPhone}
          />
          {coachHint && <p className="text-xs text-indigo-700 dark:text-indigo-300">{coachHint}</p>}
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">Sorumlu temsilci *</p>
            <select
              className={`w-full rounded border px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800 ${
                form.assigned_user_id ? '' : 'border-amber-400 bg-amber-50 dark:bg-amber-950/20'
              }`}
              value={form.assigned_user_id}
              onChange={(e) => setForm({ ...form, assigned_user_id: e.target.value })}
            >
              <option value="">Temsilci seçin (zorunlu)</option>
              {coaches.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Kartın kime ait olduğu baştan belli olsun diye zorunludur; otomatik atanmaz.
            </p>
          </div>
          <select
            className="w-full rounded border px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
            value={form.grade_program}
            onChange={(e) => setForm({ ...form, grade_program: e.target.value })}
          >
            {GRADE_PROGRAMS.map((g) => (
              <option key={g.code} value={g.code}>
                {g.label}
              </option>
            ))}
          </select>
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">
              {inboundCall ? 'Görüşme notu' : 'Not'}
            </p>
            <textarea
              rows={3}
              className="w-full rounded border px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
              placeholder={
                inboundCall
                  ? 'Ne sordu, ne konuşuldu, nereden ulaştı…'
                  : 'İsteğe bağlı'
              }
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">Takip araması (isteğe bağlı)</p>
            <input
              type="datetime-local"
              className="w-full rounded border px-2 py-1.5 dark:border-slate-600 dark:bg-slate-800"
              value={followUpAt}
              onChange={(e) => setFollowUpAt(e.target.value)}
            />
            <p className="mt-0.5 text-[11px] text-slate-500">
              Tarih seçerseniz seçilen temsilciye bu kart için arama görevi açılır.
            </p>
          </div>
        </div>
        {dupes.length > 0 && (
          <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs dark:bg-amber-950/30">
            <p className="font-semibold text-amber-900">Benzer kayıtlar:</p>
            <ul className="mt-1 list-disc pl-4">
              {dupes.map((d) => (
                <li key={d.id}>
                  {d.full_name} — {GRADE_LABEL[d.grade_program]} ({d.primary_status})
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border px-4 py-2 text-sm">
            İptal
          </button>
          {dupes.length > 0 && (
            <button type="button" disabled={busy} onClick={() => submit(true)} className="rounded-lg border px-4 py-2 text-sm">
              Yine de oluştur
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => submit(false)} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm text-white">
            Oluştur
          </button>
        </div>
      </div>
    </div>
  );
}

function ImportWizard({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [step, setStep] = useState(1);
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [preview, setPreview] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);

  const parseFile = async (file: File) => {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];

    // Yatay Excel düzeni algılama (KESİN KAYIT / TAKİP)
    const matrix = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, defval: '' }) as string[][];
    const parsed: Array<Record<string, unknown>> = [];
    let section: 'confirmed' | 'tracking' = 'tracking';

    for (const row of matrix) {
      const first = String(row[0] || '').trim().toLocaleUpperCase('tr-TR');
      if (first.includes('KESİN') || first.includes('KESIN')) {
        section = 'confirmed';
        continue;
      }
      if (first.includes('TAKİP') || first.includes('TAKIP')) {
        section = 'tracking';
        continue;
      }

      // Başlık satırı: sınıf isimleri
      const headerLike = row.some((c) =>
        /sınıf|lgs|yks|yös|özel/i.test(String(c))
      );
      if (headerLike && row[0] === '') continue;

      for (let col = 0; col < row.length; col++) {
        const cell = String(row[col] || '').trim();
        if (!cell || cell.length < 2) continue;
        const gradeHeader = matrix.find((r) => /sınıf|lgs|yks|yös|özel/i.test(String(r[col] || '')));
        const gradeLabel = gradeHeader ? String(gradeHeader[col]) : '';
        if (!gradeLabel && col === 0) continue;
        parsed.push({
          student_name: cell,
          grade_program: gradeLabel || 'lgs',
          primary_status: section === 'confirmed' ? 'confirmed' : 'tracking',
          source: 'excel_import'
        });
      }
    }

    if (parsed.length === 0) {
      // Standart satır bazlı
      const std = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
      setRows(std);
    } else {
      setRows(parsed);
    }
    setStep(2);
  };

  const runPreview = async () => {
    setBusy(true);
    try {
      const { data } = await rtImportPreview({ rows, file_name: 'upload.xlsx', import_type: 'excel_horizontal' });
      setPreview(data);
      setStep(3);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Ön izleme başarısız');
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (!preview?.import_log_id) return;
    setBusy(true);
    try {
      const result = await rtImportCommit({
        import_log_id: preview.import_log_id,
        skip_duplicates: true
      });
      toast.success(`Aktarım: ${JSON.stringify(result.data || result)}`);
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Aktarım başarısız');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 dark:bg-slate-900">
        <h3 className="text-lg font-semibold">Excel'den Aktar</h3>
        <p className="text-xs text-slate-500">Adım {step}/3</p>

        {step === 1 && (
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            className="mt-4 w-full text-sm"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) parseFile(f);
            }}
          />
        )}

        {step === 2 && (
          <div className="mt-4">
            <p className="text-sm">{rows.length} satır/hücre okundu.</p>
            <button type="button" disabled={busy} onClick={runPreview} className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-sm text-white">
              Ön izleme
            </button>
          </div>
        )}

        {step === 3 && preview && (
          <div className="mt-4 text-sm">
            <pre className="max-h-48 overflow-auto rounded bg-slate-100 p-2 text-xs dark:bg-slate-800">
              {JSON.stringify(preview.summary, null, 2)}
            </pre>
            <button type="button" disabled={busy} onClick={commit} className="mt-3 rounded-lg bg-emerald-600 px-4 py-2 text-sm text-white">
              Onayla ve aktar
            </button>
          </div>
        )}

        <button type="button" onClick={onClose} className="mt-4 text-sm text-slate-500 hover:underline">
          Kapat
        </button>
      </div>
    </div>
  );
}

function CrmFilterEditorModal({
  prefs,
  onClose,
  onSave
}: {
  prefs: CrmFilterPrefs;
  onClose: () => void;
  onSave: (next: CrmFilterPrefs) => void;
}) {
  const [draft, setDraft] = useState<CrmFilterPrefs>(prefs);

  const move = (key: string, dir: -1 | 1) => {
    setDraft((prev) => {
      const order = [...prev.order];
      const i = order.indexOf(key);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= order.length) return prev;
      [order[i], order[j]] = [order[j], order[i]];
      return { ...prev, order };
    });
  };

  const toggleHidden = (key: string) => {
    setDraft((prev) => {
      const hidden = prev.hidden.includes(key)
        ? prev.hidden.filter((k) => k !== key)
        : [...prev.hidden, key];
      return { ...prev, hidden };
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-700 dark:bg-slate-900">
        <h3 className="text-base font-semibold text-slate-900 dark:text-white">CRM üst filtreleri</h3>
        <p className="mt-1 text-xs text-slate-500">
          Sırayı değiştirin, istemediğiniz filtreleri gizleyin. Ayarlar bu tarayıcıda saklanır.
        </p>
        <ul className="mt-3 max-h-80 space-y-1 overflow-y-auto">
          {draft.order.map((key) => {
            const f = CRM_QUICK_FILTERS.find((x) => x.key === key);
            if (!f) return null;
            const hidden = draft.hidden.includes(key);
            return (
              <li
                key={key || 'tracking'}
                className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-sm ${
                  hidden
                    ? 'border-slate-100 bg-slate-50 opacity-60 dark:border-slate-800 dark:bg-slate-800/40'
                    : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800'
                }`}
              >
                <GripVertical className="h-4 w-4 shrink-0 text-slate-400" />
                <span className="min-w-0 flex-1 truncate font-medium">{f.label}</span>
                <button type="button" className="text-xs text-slate-500 hover:text-slate-800" onClick={() => move(key, -1)}>
                  ↑
                </button>
                <button type="button" className="text-xs text-slate-500 hover:text-slate-800" onClick={() => move(key, 1)}>
                  ↓
                </button>
                <button
                  type="button"
                  className="rounded-full px-2 py-0.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50"
                  onClick={() => toggleHidden(key)}
                >
                  {hidden ? 'Göster' : 'Gizle'}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100" onClick={onClose}>
            Vazgeç
          </button>
          <button
            type="button"
            className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100"
            onClick={() => setDraft(defaultCrmFilterPrefs())}
          >
            Sıfırla
          </button>
          <button
            type="button"
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700"
            onClick={() => {
              saveCrmFilterPrefs(draft);
              onSave(draft);
              onClose();
            }}
          >
            Kaydet
          </button>
        </div>
      </div>
    </div>
  );
}
