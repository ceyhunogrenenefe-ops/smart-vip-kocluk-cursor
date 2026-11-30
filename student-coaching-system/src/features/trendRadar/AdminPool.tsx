import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  AD_BRANCH_SLUG,
  assignTeacherBranches,
  fetchTrendAccounts,
  fetchTrendBranches,
  fetchTrendTeachers,
  patchTrendAccount,
  readJson,
  submitManualAccount,
  submitManualPost,
  type TrendAccount,
  type TrendAccountsPayload,
  type TrendBranch,
  type TrendGroupCount
} from './api';
import { formatCount, formatWhen, fromDatetimeLocal, platformLabel, toDatetimeLocal } from './format';

const inputClass = 'mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm';

type FormState = {
  id: string;
  name: string;
  platform: string;
  profileUrl: string;
  username: string;
  followers: string;
  subcategory: string;
  country: string;
  language: string;
  lastPostAt: string;
  description: string;
  highPerforming: 'unset' | 'yes' | 'no';
  isActive: boolean;
  branches: string[];
};

const EMPTY: FormState = {
  id: '',
  name: '',
  platform: 'instagram',
  profileUrl: '',
  username: '',
  followers: '',
  subcategory: '',
  country: '',
  language: '',
  lastPostAt: '',
  description: '',
  highPerforming: 'unset',
  isActive: true,
  branches: []
};

function Notice({ children }: { children: string }) {
  return <p className="rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-950">{children}</p>;
}

function capLabel(group: TrendGroupCount | undefined) {
  if (!group || typeof group.active !== 'number') return 'Sayı yok';
  if (group.cap == null) return `${group.active} aktif`;
  return `${group.active} / ${group.cap} aktif`;
}

function highValue(value: FormState['highPerforming']) {
  if (value === 'yes') return true;
  if (value === 'no') return false;
  return null;
}

export default function AdminPool() {
  const [payload, setPayload] = useState<TrendAccountsPayload | null>(null);
  const [branches, setBranches] = useState<TrendBranch[] | null>(null);
  const [teachers, setTeachers] = useState<{ id: string; name: string }[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [formNote, setFormNote] = useState<string | null>(null);
  const [teacherId, setTeacherId] = useState('');
  const [teacherBranches, setTeacherBranches] = useState<string[]>([]);
  const [postAccountId, setPostAccountId] = useState('');

  async function reload() {
    setLoading(true);
    try {
      const [accountRes, branchRes, teacherRes] = await Promise.all([
        fetchTrendAccounts(),
        fetchTrendBranches(),
        fetchTrendTeachers()
      ]);
      const accounts = await readJson<TrendAccountsPayload>(accountRes);
      const branchBody = await readJson<{ branches: TrendBranch[] | null }>(branchRes);
      const teacherBody = await readJson<{ teachers: { id: string; name: string }[] | null }>(teacherRes);
      if (!accountRes.ok || !accounts) {
        setError('Havuz okunamadı. Liste üretilmedi.');
        setPayload(null);
      } else {
        setPayload(accounts);
        setError(null);
      }
      setBranches(branchBody?.branches ?? null);
      setTeachers(teacherBody?.teachers ?? null);
    } catch {
      setError('Havuz okunamadı. Liste üretilmedi.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  const schoolGroups = useMemo(() => {
    const map = new Map<string, TrendBranch[]>();
    for (const branch of branches || []) {
      if (branch.kind === 'ad_creative') continue;
      const key = branch.groupName || 'Diğer';
      map.set(key, [...(map.get(key) || []), branch]);
    }
    return [...map.entries()];
  }, [branches]);

  const adBranches = (branches || []).filter((branch) => branch.kind === 'ad_creative');

  function toggleBranch(slug: string) {
    setForm((current) => ({
      ...current,
      branches: current.branches.includes(slug)
        ? current.branches.filter((item) => item !== slug)
        : [...current.branches, slug]
    }));
  }

  function edit(account: TrendAccount) {
    setFormNote(null);
    setForm({
      id: account.id,
      name: account.name,
      platform: account.platform || 'instagram',
      profileUrl: account.profileUrl,
      username: account.username || '',
      followers: account.followers == null ? '' : String(account.followers),
      subcategory: account.subcategory || '',
      country: account.country || '',
      language: account.language || '',
      lastPostAt: toDatetimeLocal(account.lastPostAt),
      description: account.description || '',
      highPerforming: account.highPerforming == null ? 'unset' : account.highPerforming ? 'yes' : 'no',
      isActive: account.isActive,
      branches: account.branchSlugs
    });
  }

  async function onSave(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFormNote(null);
    const body = {
      name: form.name,
      platform: form.platform,
      profileUrl: form.profileUrl,
      username: form.username,
      followers: form.followers.trim() === '' ? null : Number(form.followers),
      branches: form.branches,
      subcategory: form.subcategory,
      country: form.country,
      language: form.language,
      lastPostAt: fromDatetimeLocal(form.lastPostAt),
      description: form.description,
      highPerforming: highValue(form.highPerforming),
      isActive: form.isActive,
      dataOrigin: 'manual'
    };
    try {
      const res = form.id
        ? await patchTrendAccount({ id: form.id, ...body })
        : await submitManualAccount(body);
      const json = await readJson<{ message?: string }>(res);
      if (!res.ok) {
        setFormNote(json?.message || 'Kayıt yazılmadı.');
        return;
      }
      setFormNote(form.id ? 'Hesap güncellendi. Canlı metrik çekilmedi.' : 'Hesap kaydedildi. Canlı metrik çekilmedi.');
      setForm(EMPTY);
      await reload();
    } catch {
      setFormNote('Kayıt yazılmadı.');
    } finally {
      setSaving(false);
    }
  }

  async function setActive(account: TrendAccount, isActive: boolean) {
    setFormNote(null);
    const res = await patchTrendAccount({ id: account.id, isActive });
    const json = await readJson<{ message?: string }>(res);
    setFormNote(res.ok ? (isActive ? 'Hesap yeniden açıldı.' : 'Hesap pasife alındı.') : json?.message || 'Değişiklik yazılmadı.');
    if (res.ok) await reload();
  }

  async function onAssign(event: FormEvent) {
    event.preventDefault();
    setFormNote(null);
    const res = await assignTeacherBranches({ userId: teacherId, branchSlugs: teacherBranches });
    const json = await readJson<{ message?: string }>(res);
    setFormNote(res.ok ? 'Öğretmen branşları kaydedildi.' : json?.message || 'Branş ataması yazılmadı.');
  }

  async function onPost(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const optional = (key: string) => {
      const text = String(data.get(key) || '').trim();
      return text === '' ? null : Number(text);
    };
    const res = await submitManualPost({
      accountId: postAccountId,
      url: String(data.get('url') || ''),
      title: String(data.get('title') || ''),
      publishedAt: fromDatetimeLocal(String(data.get('publishedAt') || '')),
      thumbnailUrl: String(data.get('thumbnailUrl') || ''),
      contentType: String(data.get('contentType') || 'video'),
      views: optional('views'),
      likes: optional('likes'),
      comments: optional('comments'),
      shares: optional('shares')
    });
    const json = await readJson<{ message?: string }>(res);
    setFormNote(res.ok ? 'Video kaydedildi. Boş metrikler null bırakıldı.' : json?.message || 'Video yazılmadı.');
    if (res.ok) event.currentTarget.reset();
  }

  const accounts = payload?.accounts;
  const schemaMissing = payload?.schemaState === 'not_ready';
  const active = (accounts || []).filter((account) => account.isActive);
  const inactive = (accounts || []).filter((account) => !account.isActive);

  function column(title: string, group: 'A' | 'B' | 'C' | 'ungrouped') {
    const rows = active.filter((account) => (group === 'ungrouped' ? account.followerGroup == null : account.followerGroup === group));
    return (
      <section className="rounded-2xl border border-black/10 bg-white p-4">
        <h3 className="text-sm font-semibold text-black">{title}</h3>
        <p className="mt-1 text-xs text-slate-500">{capLabel(payload?.groups?.[group])}</p>
        <div className="mt-3 space-y-3">
          {rows.length ? rows.map((account) => <AccountCard key={account.id} account={account} onEdit={edit} onActive={setActive} />) : (
            <p className="text-sm text-slate-500">Bu grupta aktif hesap yok.</p>
          )}
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {loading ? <p className="text-sm text-slate-500">Havuz okunuyor…</p> : null}
      {error ? <Notice>{error}</Notice> : null}
      {schemaMissing ? <Notice>Trend Radar tabloları henüz bağlı değil. Hesap listesi boş bırakıldı. Kayıt yazılamaz.</Notice> : null}
      {payload?.schemaState === 'unavailable' ? <Notice>Havuz okunamadı. Örnek hesap üretilmedi.</Notice> : null}
      {payload?.groupsError ? <Notice>Grup sayıları okunamadı. Tavan doluluğu gösterilmedi.</Notice> : null}

      {accounts ? (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {column('A · 500 bin ve üzeri', 'A')}
          {column('B · 50 bin – 499.999', 'B')}
          {column('C · 50 bin altı', 'C')}
          {column('Grupsuz · takipçi yazılmamış', 'ungrouped')}
        </div>
      ) : null}

      {inactive.length ? (
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-black">Pasif hesaplar</h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {inactive.map((account) => (
              <AccountCard key={account.id} account={account} onEdit={edit} onActive={setActive} />
            ))}
          </div>
        </section>
      ) : null}

      <form className="grid gap-3 rounded-2xl border border-black/10 bg-white p-4 sm:grid-cols-2" onSubmit={onSave}>
        <h2 className="text-base font-semibold text-black sm:col-span-2">{form.id ? 'Hesabı düzenle' : 'Elle hesap'}</h2>
        <p className="text-sm text-slate-500 sm:col-span-2">
          Takipçi boşsa grup yazılmaz. Yüksek performans takipçi sayısından çıkmaz. Reklam videosu okul dersi değildir.
        </p>
        <label className="text-sm text-slate-700">
          Ad
          <input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">
          Platform
          <select value={form.platform} onChange={(event) => setForm({ ...form, platform: event.target.value })} className={inputClass}>
            <option value="instagram">Instagram</option>
            <option value="tiktok">TikTok</option>
            <option value="youtube">YouTube</option>
          </select>
        </label>
        <label className="text-sm text-slate-700 sm:col-span-2">
          Profil adresi
          <input required type="url" value={form.profileUrl} onChange={(event) => setForm({ ...form, profileUrl: event.target.value })} placeholder="https://" className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">
          Kullanıcı adı
          <input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">
          Takipçi
          <input inputMode="numeric" value={form.followers} onChange={(event) => setForm({ ...form, followers: event.target.value })} className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">
          Ülke
          <input value={form.country} onChange={(event) => setForm({ ...form, country: event.target.value })} className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">
          Dil
          <input value={form.language} onChange={(event) => setForm({ ...form, language: event.target.value })} className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">
          Son paylaşım
          <input type="datetime-local" value={form.lastPostAt} onChange={(event) => setForm({ ...form, lastPostAt: event.target.value })} className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">
          Yüksek performans
          <select value={form.highPerforming} onChange={(event) => setForm({ ...form, highPerforming: event.target.value as FormState['highPerforming'] })} className={inputClass}>
            <option value="unset">İşaret yok</option>
            <option value="yes">Yüksek performans</option>
            <option value="no">Değil</option>
          </select>
        </label>
        <label className="text-sm text-slate-700 sm:col-span-2">
          {form.branches.some((slug) => adBranches.some((branch) => branch.slug === slug) || slug === AD_BRANCH_SLUG) ? 'Sektör' : 'Alt kategori'}
          <input value={form.subcategory} onChange={(event) => setForm({ ...form, subcategory: event.target.value })} className={inputClass} />
        </label>
        <label className="text-sm text-slate-700 sm:col-span-2">
          Açıklama
          <textarea rows={3} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} className={inputClass} />
        </label>
        <div className="space-y-3 sm:col-span-2">
          <p className="text-sm font-semibold text-black">Reklam videosu</p>
          <p className="text-xs text-slate-500">Okul dersi listesinde durmaz. Bir hesap hem derse hem reklama bağlanabilir.</p>
          {adBranches.length ? (
            adBranches.map((branch) => (
              <label key={branch.slug} className="flex min-h-11 items-center gap-2 text-sm text-slate-800">
                <input type="checkbox" checked={form.branches.includes(branch.slug)} onChange={() => toggleBranch(branch.slug)} className="h-4 w-4 accent-orange-500" />
                Reklam videosu
              </label>
            ))
          ) : (
            <p className="text-sm text-slate-500">Reklam branşı listesi yok.</p>
          )}
        </div>
        <div className="space-y-3 sm:col-span-2">
          <p className="text-sm font-semibold text-black">Branşlar</p>
          {branches == null ? <p className="text-sm text-slate-500">Branş listesi okunamadı.</p> : null}
          {branches && !schoolGroups.length ? <p className="text-sm text-slate-500">Okul branşı yok.</p> : null}
          {schoolGroups.map(([name, items]) => (
            <div key={name}>
              <p className="text-xs font-semibold tracking-wide text-slate-500">{name}</p>
              <div className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2">
                {items.map((branch) => (
                  <label key={branch.slug} className="flex min-h-11 items-center gap-2 text-sm text-slate-800">
                    <input type="checkbox" checked={form.branches.includes(branch.slug)} onChange={() => toggleBranch(branch.slug)} className="h-4 w-4 accent-orange-500" />
                    {branch.name}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm text-slate-700 sm:col-span-2">
          <input type="checkbox" checked={form.isActive} onChange={(event) => setForm({ ...form, isActive: event.target.checked })} className="h-4 w-4 accent-orange-500" />
          Aktif
        </label>
        {formNote ? <p className="text-sm text-orange-900 sm:col-span-2">{formNote}</p> : null}
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <button type="submit" disabled={saving || schemaMissing} className="min-h-11 rounded-xl bg-orange-500 px-4 text-sm font-semibold text-white disabled:opacity-60">
            {saving ? 'Kaydediliyor…' : form.id ? 'Değişikliği kaydet' : 'Hesabı kaydet'}
          </button>
          {form.id ? (
            <button type="button" onClick={() => setForm(EMPTY)} className="min-h-11 rounded-xl border border-black/10 px-4 text-sm">
              Yeni hesap
            </button>
          ) : null}
        </div>
      </form>

      <form className="grid gap-3 rounded-2xl border border-black/10 bg-white p-4" onSubmit={onPost}>
        <h2 className="text-base font-semibold text-black">Elle video</h2>
        <p className="text-sm text-slate-500">Boş bırakılan görüntüleme, beğeni, yorum ve paylaşım null yazılır. Sıfır, ölçülmüş sıfırdır.</p>
        <label className="text-sm text-slate-700">
          Hesap
          <select required value={postAccountId} onChange={(event) => setPostAccountId(event.target.value)} className={inputClass}>
            <option value="">Seçin</option>
            {(accounts || []).map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-slate-700">
          Video adresi
          <input name="url" type="url" required placeholder="https://" className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">
          Başlık
          <input name="title" className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">
          Yayın tarihi
          <input name="publishedAt" type="datetime-local" className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">
          Küçük resim adresi
          <input name="thumbnailUrl" type="url" placeholder="https://" className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">
          Tür
          <select name="contentType" className={inputClass}>
            <option value="video">Video</option>
            <option value="reel">Reels</option>
            <option value="short">Shorts</option>
            <option value="ad">Reklam videosu</option>
            <option value="image">Görsel</option>
            <option value="live">Canlı</option>
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm text-slate-700">Görüntüleme<input name="views" inputMode="numeric" className={inputClass} /></label>
          <label className="text-sm text-slate-700">Beğeni<input name="likes" inputMode="numeric" className={inputClass} /></label>
          <label className="text-sm text-slate-700">Yorum<input name="comments" inputMode="numeric" className={inputClass} /></label>
          <label className="text-sm text-slate-700">Paylaşım<input name="shares" inputMode="numeric" className={inputClass} /></label>
        </div>
        <button type="submit" disabled={schemaMissing || !accounts?.length} className="min-h-11 rounded-xl bg-black px-4 text-sm font-semibold text-white disabled:opacity-60">
          Videoyu kaydet
        </button>
      </form>

      <form className="grid gap-3 rounded-2xl border border-black/10 bg-white p-4" onSubmit={onAssign}>
        <h2 className="text-base font-semibold text-black">Öğretmen branşı</h2>
        <p className="text-sm text-slate-500">Öğretmen yalnız burada bağlanan branşların hesaplarını görür. Atama yoksa panosu boş kalır.</p>
        {teachers == null ? <p className="text-sm text-slate-500">Öğretmen listesi okunamadı. Kullanıcı kimliğini yazabilirsiniz.</p> : null}
        <label className="text-sm text-slate-700">
          Öğretmen
          <select value={teacherId} onChange={(event) => setTeacherId(event.target.value)} className={inputClass}>
            <option value="">Listeden seçin</option>
            {(teachers || []).map((teacher) => (
              <option key={teacher.id} value={teacher.id}>
                {teacher.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-slate-700">
          veya kullanıcı kimliği
          <input value={teacherId} onChange={(event) => setTeacherId(event.target.value)} className={inputClass} />
        </label>
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
          {(branches || []).map((branch) => (
            <label key={branch.slug} className="flex min-h-11 items-center gap-2 text-sm text-slate-800">
              <input
                type="checkbox"
                checked={teacherBranches.includes(branch.slug)}
                onChange={() =>
                  setTeacherBranches((current) =>
                    current.includes(branch.slug) ? current.filter((slug) => slug !== branch.slug) : [...current, branch.slug]
                  )
                }
                className="h-4 w-4 accent-orange-500"
              />
              {branch.kind === 'ad_creative' ? 'Reklam videosu' : branch.name}
            </label>
          ))}
        </div>
        <button type="submit" disabled={schemaMissing || !teacherId} className="min-h-11 rounded-xl bg-orange-500 px-4 text-sm font-semibold text-white disabled:opacity-60">
          Branşları kaydet
        </button>
      </form>
    </div>
  );
}

function AccountCard({
  account,
  onEdit,
  onActive
}: {
  account: TrendAccount;
  onEdit: (account: TrendAccount) => void;
  onActive: (account: TrendAccount, isActive: boolean) => void;
}) {
  return (
    <article className="rounded-2xl border border-black/10 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold text-black">{account.name}</h3>
        {account.isAd ? <span className="rounded-full bg-black px-2 py-0.5 text-xs text-orange-400">Reklam videosu</span> : null}
      </div>
      <p className="mt-1 text-sm text-slate-700">
        {platformLabel(account.platform)} · Takipçi: {formatCount(account.followers)}
        {account.followerGroup ? ` · ${account.followerGroup}` : ' · grup yok'}
      </p>
      <p className="mt-1 text-xs text-slate-500">
        {(account.branches || []).map((branch) => (branch.kind === 'ad_creative' ? 'Reklam videosu' : branch.name)).join(', ') || 'Branş yok'}
      </p>
      <p className="mt-1 text-xs text-slate-500">Güncelleme: {formatWhen(account.updatedAt)}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" onClick={() => onEdit(account)} className="min-h-11 rounded-xl border border-black/10 px-3 text-sm">
          Düzenle
        </button>
        <button type="button" onClick={() => onActive(account, !account.isActive)} className="min-h-11 rounded-xl border border-orange-500 px-3 text-sm text-orange-800">
          {account.isActive ? 'Pasife al' : 'Yeniden aç'}
        </button>
      </div>
    </article>
  );
}
