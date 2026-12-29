import { useEffect, useMemo, useState } from 'react';
import { BellOff, ListChecks, Loader2, Megaphone, Plus, Send, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  crmAdminAdTeacherBacklog,
  crmAdminAdTeacherRoutes,
  type CrmAdTeacherBacklog,
  type CrmAdTeacherListKind,
  type CrmAdTeacherRoute,
  type CrmAdTeacherRoutesData
} from '../../lib/crmInboxApi';

const MATCH_LABEL: Record<CrmAdTeacherRoute['match_type'], string> = {
  ad_id: 'Reklam',
  headline: 'Reklam başlığı içerir',
  web: 'Web formu sayfası içerir'
};

const STATUS_TEXT: Record<string, { text: string; cls: string }> = {
  sent: { text: 'gönderildi', cls: 'bg-emerald-50 text-emerald-700' },
  failed: { text: 'gönderilemedi', cls: 'bg-rose-50 text-rose-700' },
  pending: { text: 'bekliyor', cls: 'bg-slate-100 text-slate-600' }
};

const CHANNEL_TR: Record<string, string> = { whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook' };

type Draft = {
  match_type: CrmAdTeacherRoute['match_type'];
  match_value: string;
  label: string;
  teacher_user_id: string;
  notify_whatsapp: boolean;
  assign_to_teacher: boolean;
};

const EMPTY: Draft = {
  match_type: 'ad_id',
  match_value: '',
  label: '',
  teacher_user_id: '',
  notify_whatsapp: true,
  assign_to_teacher: true
};

/** Yönetici: belirli reklamdan gelen adayı ilgili öğretmene WhatsApp ile bildir (isteğe bağlı CRM ataması) */
export default function CrmAdTeacherRoutesPanel() {
  const [data, setData] = useState<CrmAdTeacherRoutesData | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [backlog, setBacklog] = useState<{
    route: CrmAdTeacherRoute;
    data: CrmAdTeacherBacklog;
    kind: CrmAdTeacherListKind;
  } | null>(null);

  const run = async (key: string, body?: Record<string, unknown>, okMsg?: string) => {
    setBusy(key);
    try {
      const r = await crmAdminAdTeacherRoutes(body);
      setData(r.data);
      if (okMsg) toast.success(okMsg);
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'İşlem başarısız');
      return false;
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    void run('load');
  }, []);

  const teacher = useMemo(
    () => data?.teachers.find((t) => t.id === draft.teacher_user_id) || null,
    [data, draft.teacher_user_id]
  );
  const adById = useMemo(() => new Map((data?.ads || []).map((a) => [a.ad_id, a])), [data]);

  if (!data) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm xl:col-span-2">
        <p className="flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Reklam → öğretmen ayarları yükleniyor…
        </p>
      </section>
    );
  }

  const onSave = async () => {
    const ad = draft.match_type === 'ad_id' ? adById.get(draft.match_value) : undefined;
    const ok = await run(
      'save',
      {
        action: 'save',
        route: {
          ...draft,
          label: draft.label.trim() || ad?.headline || '',
          assign_to_teacher: draft.assign_to_teacher && Boolean(teacher?.has_crm)
        }
      },
      'Kural kaydedildi'
    );
    if (ok) setDraft(EMPTY);
  };

  const toggle = (r: CrmAdTeacherRoute, patch: Partial<CrmAdTeacherRoute>) =>
    void run(`t-${r.id}`, { action: 'save', route: { ...r, ...patch } }, 'Güncellendi');

  const remove = (r: CrmAdTeacherRoute) => {
    if (!window.confirm('Bu kural silinsin mi? Daha önce gönderilen mesajlar etkilenmez.')) return;
    void run(`d-${r.id}`, { action: 'delete', id: r.id }, 'Kural silindi');
  };

  const openBacklog = async (r: CrmAdTeacherRoute, kind: CrmAdTeacherListKind) => {
    setBusy(`${kind}-${r.id}`);
    try {
      const res = await crmAdminAdTeacherBacklog(r.id, false, kind);
      if (kind === 'missed' && !res.data.backlog.count) {
        toast.success('Bildirilmemiş aday yok');
        return;
      }
      setBacklog({ route: r, data: res.data.backlog, kind });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Liste hazırlanamadı');
    } finally {
      setBusy(null);
    }
  };

  const sendBacklog = async () => {
    if (!backlog) return;
    setBusy('backlog-send');
    try {
      const res = await crmAdminAdTeacherBacklog(backlog.route.id, true, backlog.kind);
      toast.success(`${res.data.backlog.count} kişilik liste ${res.data.backlog.teacher_name || 'öğretmene'} gönderildi`);
      setBacklog(null);
      await run('load');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Gönderilemedi');
    } finally {
      setBusy(null);
    }
  };

  const routeTitle = (r: CrmAdTeacherRoute) => {
    if (r.match_type === 'ad_id') {
      const ad = adById.get(r.match_value);
      return r.label || ad?.headline || `Reklam ${r.match_value}`;
    }
    return `${MATCH_LABEL[r.match_type]}: “${r.match_value}”`;
  };

  const canSave = Boolean(draft.match_value.trim() && draft.teacher_user_id) && busy == null;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm xl:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
            <Megaphone className="h-5 w-5 text-indigo-600" /> Reklam → öğretmen yönlendirmesi
          </h3>
          <p className="mt-1 max-w-3xl text-xs text-slate-500">
            Seçtiğiniz reklamdan yeni bir aday gelince ilgili öğretmene WhatsApp'tan aday bilgisiyle mesaj gider ve
            "öğrenciyle hemen iletişim kurup CRM'e bilgiyi girmesi" istenir. "Yalnız bu öğretmene düşsün" seçiliyse aday
            CRM'de doğrudan o öğretmene geçer; diğer temsilciler görmez, yöneticiler görür. Kural yalnız kaydettiğiniz andan sonra gelen adaylara
            uygulanır. Gece 23:00–08:00 arası gelen aday sabah 08:00'de bildirilir. Mesaj süper admin QR hattından gider.
          </p>
        </div>
        <span
          className={`rounded-lg border px-2 py-0.5 text-xs font-medium ${
            data.gateway_connected
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          WhatsApp hattı: {!data.gateway_connected
            ? 'bağlı değil — mesaj gitmez'
            : data.gateway_backup
              ? 'bağlı (aynı numaranın yedek oturumu)'
              : 'bağlı'}
        </span>
      </div>

      {/* Yeni kural */}
      <div className="mt-4 rounded-xl border border-slate-200 p-3">
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Yeni kural</h4>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-xs text-slate-600">
            Neye göre?
            <select
              value={draft.match_type}
              onChange={(e) =>
                setDraft({ ...draft, match_type: e.target.value as Draft['match_type'], match_value: '' })
              }
              className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
            >
              <option value="ad_id">Listeden reklam seç (Meta / WhatsApp / Instagram)</option>
              <option value="headline">Reklam başlığı şu kelimeyi içersin</option>
              <option value="web">Web formu sayfası / kampanyası şunu içersin (Google)</option>
            </select>
          </label>

          {draft.match_type === 'ad_id' ? (
            <label className="text-xs text-slate-600">
              Reklam (son 60 günde aday getirenler)
              <select
                value={draft.match_value}
                onChange={(e) => setDraft({ ...draft, match_value: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
              >
                <option value="">— Reklam seçin —</option>
                {data.ads.map((a) => (
                  <option key={a.ad_id} value={a.ad_id}>
                    {(a.headline || 'Başlıksız reklam').slice(0, 60)} · {a.count} aday ·{' '}
                    {a.channels.map((c) => CHANNEL_TR[c] || c).join('/')} · …{a.ad_id.slice(-6)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="text-xs text-slate-600">
              {draft.match_type === 'headline' ? 'Başlıkta geçen metin' : 'Sayfa adresinde / kampanyada geçen metin'}
              <input
                value={draft.match_value}
                onChange={(e) => setDraft({ ...draft, match_value: e.target.value })}
                placeholder={
                  draft.match_type === 'headline' ? 'ör. Matematikte Birebir' : 'ör. gad_campaignid=24574963358 ya da ozel-ders.html'
                }
                className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
              />
            </label>
          )}

          <label className="text-xs text-slate-600">
            Öğretmen
            <select
              value={draft.teacher_user_id}
              onChange={(e) => setDraft({ ...draft, teacher_user_id: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
            >
              <option value="">— Öğretmen seçin —</option>
              {data.teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {!t.has_phone ? ' (telefon yok)' : ''}
                  {!t.has_crm ? ' (CRM erişimi yok)' : ''}
                </option>
              ))}
            </select>
            {teacher && !teacher.has_phone ? (
              <span className="mt-1 block text-[11px] text-rose-600">
                Bu öğretmenin telefonu kayıtlı değil; WhatsApp mesajı gidemez.
              </span>
            ) : null}
          </label>

          <label className="text-xs text-slate-600">
            Mesajda görünecek reklam adı (isteğe bağlı)
            <input
              value={draft.label}
              onChange={(e) => setDraft({ ...draft, label: e.target.value })}
              placeholder="ör. Merve Hoca matematik reklamı"
              className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
            />
          </label>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-4 text-sm text-slate-700">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.notify_whatsapp}
              onChange={(e) => setDraft({ ...draft, notify_whatsapp: e.target.checked })}
            />
            Öğretmene WhatsApp mesajı gönder
          </label>
          <label
            className={`flex items-center gap-2 ${teacher && !teacher.has_crm ? 'opacity-50' : ''}`}
            title={teacher && !teacher.has_crm ? 'Öğretmenin CRM erişimi yok; atama yapılamaz' : undefined}
          >
            <input
              type="checkbox"
              checked={draft.assign_to_teacher}
              disabled={Boolean(teacher && !teacher.has_crm)}
              onChange={(e) => setDraft({ ...draft, assign_to_teacher: e.target.checked })}
            />
            Yalnız bu öğretmene düşsün (diğer temsilciler görmez)
          </label>
          <button
            type="button"
            disabled={!canSave}
            onClick={() => void onSave()}
            className="ml-auto inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {busy === 'save' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            Kuralı kaydet
          </button>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Kurallar</h4>
          {data.routes.length === 0 ? (
            <p className="text-sm text-slate-500">Henüz kural yok. Reklam ve öğretmen seçip kaydedin.</p>
          ) : (
            <div className="space-y-1.5">
              {data.routes.map((r) => (
                <div
                  key={r.id}
                  className={`rounded-lg border px-2 py-1.5 text-sm ${r.is_active ? 'border-slate-200' : 'border-slate-100 opacity-60'}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-800">{routeTitle(r)}</p>
                      <p className="text-xs text-slate-500">
                        → {r.teacher_name || 'Öğretmen bulunamadı'}
                        {r.notify_whatsapp ? ' · WhatsApp' : ''}
                        {r.assign_to_teacher ? ' · Yalnız bu öğretmen görür' : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        disabled={busy != null}
                        onClick={() => void openBacklog(r, 'backlog')}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 px-2 py-0.5 text-xs text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                        title="Bu kural kurulmadan önce bu reklamdan gelen adayların listesini öğretmene gönderir"
                      >
                        {busy === `backlog-${r.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ListChecks className="h-3.5 w-3.5" />}
                        Geçmiş adayları gönder
                      </button>
                      <button
                        type="button"
                        disabled={busy != null}
                        onClick={() => void openBacklog(r, 'missed')}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-200 px-2 py-0.5 text-xs text-amber-700 hover:bg-amber-50 disabled:opacity-50"
                        title="WhatsApp hattı kopukken öğretmene bildirilemeyen adayları tek mesajda gönderir"
                      >
                        {busy === `missed-${r.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BellOff className="h-3.5 w-3.5" />}
                        Kaçanları gönder
                      </button>
                      <label className="flex items-center gap-1 text-xs text-slate-600">
                        <input
                          type="checkbox"
                          checked={r.is_active}
                          disabled={busy != null}
                          onChange={(e) => toggle(r, { is_active: e.target.checked })}
                        />
                        Açık
                      </label>
                      <button
                        type="button"
                        disabled={busy != null}
                        onClick={() => remove(r)}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        title="Sil"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Öğretmenlere giden son mesajlar</h4>
          {data.log.length === 0 ? (
            <p className="text-sm text-slate-500">Henüz gönderim yok.</p>
          ) : (
            <div className="max-h-64 space-y-1 overflow-y-auto">
              {data.log.map((l) => {
                const st = STATUS_TEXT[l.status] || STATUS_TEXT.pending;
                return (
                  <div key={l.id} className="rounded-lg border border-slate-100 px-2 py-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-800">{l.teacher_name || 'Öğretmen'}</span>
                      <span className={`rounded px-1.5 py-px ${st.cls}`}>{st.text}</span>
                    </div>
                    <p className="truncate text-slate-500">{l.summary}</p>
                    {l.error ? <p className="truncate text-rose-600">{l.error}</p> : null}
                    <p className="text-[10px] text-slate-400">{new Date(l.created_at).toLocaleString('tr-TR')}</p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      {backlog ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl bg-white shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-4">
              <div>
                <h4 className="font-semibold text-slate-900">
                  {backlog.data.teacher_name || 'Öğretmen'} — {backlog.kind === 'missed' ? 'bildirilemeyen adaylar' : 'geçmiş aday listesi'}
                </h4>
                <p className="mt-1 text-xs text-slate-500">
                  Listede {backlog.data.count} kişi var.
                  {backlog.data.skipped_closed ? ` Kesin kayıt / olumsuz ${backlog.data.skipped_closed} kişi çıkarıldı.` : ''}
                  {backlog.data.skipped_no_phone ? ` Numarası gizli ${backlog.data.skipped_no_phone} kişi listeye girmedi.` : ''}
                  {backlog.data.skipped_taken_over
                    ? ` Başka temsilciye geçmiş ${backlog.data.skipped_taken_over} kişi listeye girmedi.`
                    : ''}{' '}
                  Tek bir WhatsApp mesajı olarak gider; CRM'deki atamalar değişmez.
                </p>
              </div>
              <button type="button" onClick={() => setBacklog(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="flex-1 overflow-y-auto whitespace-pre-wrap p-4 font-sans text-xs text-slate-700">
              {backlog.data.text || ''}
            </pre>
            <div className="flex items-center justify-end gap-2 border-t border-slate-100 p-3">
              {!backlog.data.teacher_has_phone ? (
                <span className="mr-auto text-xs text-rose-600">Öğretmenin telefonu kayıtlı değil.</span>
              ) : null}
              <button
                type="button"
                onClick={() => setBacklog(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
              >
                Vazgeç
              </button>
              <button
                type="button"
                disabled={busy != null || !backlog.data.count || !backlog.data.teacher_has_phone}
                onClick={() => void sendBacklog()}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {busy === 'backlog-send' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                WhatsApp'tan gönder
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
