import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CLASS_LEVELS, type Student } from '../types';
import { VELI_KAYIT_PROGRAM_SECENEKLERI } from '../lib/veliKayitConstants';
import {
  VELI_KAYIT_KULLANICI_DOC_HREF,
  VELI_KAYIT_KVKK_DOC_HREF,
  VELI_KAYIT_SATIS_ONBILGI_DOC_HREF,
  absoluteVeliLegalDocUrl,
  resolveKvkkDocUrl,
  resolveOptionalDocUrl,
  resolveSatisDocUrl
} from '../lib/veliKayitLegalLinks';
import { buildVeliImzaPublicUrl, formatVeliKayitShareMessage } from '../lib/veliKayitShareMessage';
import { useAuth } from '../context/AuthContext';
import { useApp } from '../context/AppContext';
import { apiFetch } from '../lib/session';
import { branchMatches, normalizeStudentBranchKey, STANDARD_BRANCH_LETTERS } from '../lib/userStats';
import { composeProgramAciklama, splitProgramAciklama } from '../lib/programAciklama';
import { isMaarifVeliProgram, resolveSinifFromVeliKayit } from '../lib/veliKayitClassLevel';
import {
  createParentSignClassPreset,
  createParentSignContract,
  createStudentUserFromParentSign,
  updateParentSignContract,
  patchParentSignKayitOnly,
  sendTaksitOdemeHatirlatma,
  deleteParentSignClassPreset,
  deleteParentSignContract,
  listInstitutionsForPicker,
  listParentSignClassPresets,
  listParentSignContracts,
  listParentSignFillCandidates,
  fetchParentSignInstitutionLegal,
  saveParentSignInstitutionLegal,
  splitAdSoyad,
  suggestHoursAndFeeFromSinif,
  updateParentSignClassPreset,
  type DersSatiri,
  type InstitutionPickRow,
  type ParentSignClassPresetRow,
  type ParentSignContractRow,
  type SozlesmeTuruKey,
  type StudentFillRow,
  type UserStudentFillRow,
  PARA_BIRIMI_OPTIONS,
  formatParaBirimiLabel,
  formatUcretWithCurrency,
  type ParaBirimi,
  fetchSozlesmeKapsama,
  type SozlesmeKapsama
} from '../lib/parentSignApi';
import { listPaymentAccounts, type PaymentAccount } from '../lib/studentPaymentTrackerApi';
import {
  applyTaksitVadeEdit,
  classifyTaksit,
  defaultTaksitVadeleri,
  effectiveVadeYmd,
  resizeTaksitVadeleri,
  resizeTaksitTutarlari,
  shiftYmdByMonths,
  splitTaksitTutarlari,
  taksitVadeleriMonthly,
  todayYmdLocal,
  type TaksitKartMuhasebe
} from '../lib/taksitMuhasebe';
import { rolesForProtectedRoute, userHasAnyRole } from '../config/rolePermissions';
import {
  ODEME_SEKLI_OPTIONS,
  odemeSekliBadgeClass,
  odemeSekliFromKayitJson,
  odemeSekliLabel,
  odemeTercihiVeliFromKayitJson,
  odemeTercihiVeliLabel,
  suggestOdemeSekliFromVeliTercihi,
  type OdemeSekli
} from '../lib/odemeSekli';
import { downloadParentSignContractPdf } from '../lib/parentSignPdfDownload';
import { faturaDurumu, listSozlesmeFaturalari, type SozlesmeFatura } from '../lib/sozlesmeFaturaApi';
import SozlesmeFaturaModal, { FaturaEtiketi } from '../components/muhasebe/SozlesmeFaturaModal';
import {
  Copy,
  Loader2,
  Link2,
  MessageCircle,
  CheckCircle2,
  Clock,
  Download,
  FileSignature,
  Trash2,
  Pencil,
  Plus,
  Sparkles,
  UserCog,
  ChevronDown,
  ChevronUp
} from 'lucide-react';

function todayPlus(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Liste / UI: imzalı kabul (status veya signed_at) */
function parentContractRowSigned(r: ParentSignContractRow): boolean {
  if (r.signed_at != null && String(r.signed_at).trim() !== '') return true;
  return String(r.status || '').toLowerCase().trim() === 'signed';
}

function kayitFormPhase(r: ParentSignContractRow): string {
  const j = r.kayit_formu_json;
  if (j && typeof j === 'object') {
    return String((j as Record<string, unknown>).phase || '').trim();
  }
  return '';
}

function muhasebeOzetFromRow(r: ParentSignContractRow): string {
  const j = r.kayit_formu_json;
  if (j && typeof j === 'object') {
    return String((j as Record<string, unknown>).muhasebe_ozet || '').trim();
  }
  return '';
}

function kayitJsonRecord(r: ParentSignContractRow): Record<string, unknown> {
  const j = r.kayit_formu_json;
  return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : {};
}

function epostaFromKayitJson(r: ParentSignContractRow): string {
  return String(kayitJsonRecord(r).eposta || '')
    .trim()
    .toLowerCase();
}

function platformUserIdFromKayit(r: ParentSignContractRow): string {
  const v = kayitJsonRecord(r).platform_user_id;
  return typeof v === 'string' ? v.trim() : '';
}

function linkedStudentUserId(r: ParentSignContractRow): string {
  const col = r.ogrenci_user_id != null ? String(r.ogrenci_user_id).trim() : '';
  if (col) return col;
  return platformUserIdFromKayit(r);
}

type TaksitKart = TaksitKartMuhasebe;

function taksitKartlariFromRow(r: ParentSignContractRow): TaksitKart[] {
  const raw = kayitJsonRecord(r).taksit_kartlari;
  if (!Array.isArray(raw)) return [];
  const out: TaksitKart[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    out.push({
      no: typeof o.no === 'number' ? o.no : Number(o.no) || undefined,
      tutar_tl: typeof o.tutar_tl === 'number' ? o.tutar_tl : Number(o.tutar_tl) || undefined,
      odendi: Boolean(o.odendi),
      odeme_notu: o.odeme_notu != null ? String(o.odeme_notu) : '',
      vade_tarihi: o.vade_tarihi != null ? String(o.vade_tarihi).slice(0, 10) : undefined,
      odendi_tarihi: o.odendi_tarihi != null ? String(o.odendi_tarihi).slice(0, 10) : undefined,
      odeme_hesap_id: o.odeme_hesap_id != null ? String(o.odeme_hesap_id) : null
    });
  }
  return out;
}

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

function seedVadelerFromCards(cards: TaksitKart[], count: number): string[] {
  const n = Math.max(1, Math.min(48, Math.round(count) || 1));
  const today = todayYmdLocal();
  const seed = Array.from({ length: n }, (_, i) => {
    const c = cards[i];
    const v = c ? String(c.vade_tarihi || '').trim().slice(0, 10) : '';
    if (YMD_RE.test(v)) return v;
    return shiftYmdByMonths(today, i) || today;
  });
  return resizeTaksitVadeleri(seed, n);
}

type PriceSetupDraft = {
  ucret: number;
  paraBirimi: ParaBirimi;
  taksitSayisi: number;
  vadeler: string[];
  tutarlar: number[];
  odemeSekli: OdemeSekli;
  kkTahsilEdildi: boolean;
};

function defaultPriceSetupDraft(r: ParentSignContractRow): PriceSetupDraft {
  const kj = kayitJsonRecord(r);
  const veliSuggest = suggestOdemeSekliFromVeliTercihi(odemeTercihiVeliFromKayitJson(kj));
  const odemeSekli = kj.odeme_sekli ? odemeSekliFromKayitJson(kj) : veliSuggest.odemeSekli;
  const kkTahsilEdildi = veliSuggest.kkTahsilEdildi;
  const suggested = suggestHoursAndFeeFromSinif(r.sinif);
  let n = Math.max(1, Math.min(48, Math.round(Number(r.taksit_sayisi) || 1)));
  if (odemeSekli === 'kredi_karti_tek') n = 1;
  const ucret = Number(r.ucret) > 0 ? Number(r.ucret) : suggested.fee;
  const rawPb = String(r.para_birimi || 'TRY').trim().toUpperCase();
  const paraBirimi = (PARA_BIRIMI_OPTIONS.some((o) => o.value === rawPb) ? rawPb : 'TRY') as ParaBirimi;
  const cards = taksitKartlariFromRow(r);
  const base = { odemeSekli, kkTahsilEdildi };
  if (n <= 1) {
    return { ucret, paraBirimi, taksitSayisi: n, vadeler: [], tutarlar: [], ...base };
  }
  if (cards.length > 0) {
    return {
      ucret,
      paraBirimi,
      taksitSayisi: n,
      vadeler: seedVadelerFromCards(cards, n),
      tutarlar: resizeTaksitTutarlari(
        cards.map((c) => Number(c.tutar_tl) || 0),
        ucret,
        n
      ),
      ...base
    };
  }
  return {
    ucret,
    paraBirimi,
    taksitSayisi: n,
    vadeler: defaultTaksitVadeleri(n),
    tutarlar: splitTaksitTutarlari(ucret, n),
    ...base
  };
}

function TaksitPlanEditor(props: {
  taksitSayisi: number;
  ucret: number;
  paraBirimi: ParaBirimi;
  vadeler: string[];
  tutarlar: number[];
  onVadelerChange: (next: string[]) => void;
  onTutarlarChange: (next: number[]) => void;
  onResetMonthly: () => void;
  onResetEqualSplit: () => void;
  compact?: boolean;
}) {
  const n = Math.max(1, Math.min(48, Math.round(props.taksitSayisi) || 1));
  if (n <= 1) return null;
  const tutarToplam = props.tutarlar.reduce((s, t) => s + (Number.isFinite(t) ? t : 0), 0);
  const ucretRounded = Math.round(Number(props.ucret) || 0);
  const toplamUyusmuyor = ucretRounded > 0 && tutarToplam !== ucretRounded;
  const boxCls = props.compact
    ? 'rounded-lg border border-violet-200 bg-violet-50/50 p-2 dark:border-violet-900 dark:bg-violet-950/20'
    : 'sm:col-span-2 rounded-xl border border-dashed border-blue-200 bg-blue-50/40 p-3 dark:border-blue-900 dark:bg-blue-950/20';
  return (
    <div className={boxCls}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Taksit planı (vade + tutar)</span>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="text-[11px] font-semibold text-blue-700 hover:underline dark:text-blue-300"
            onClick={props.onResetEqualSplit}
          >
            Ücretten eşit böl
          </button>
          <button
            type="button"
            className="text-[11px] font-semibold text-blue-700 hover:underline dark:text-blue-300"
            onClick={props.onResetMonthly}
          >
            Vadeleri aylık yenile
          </button>
        </div>
      </div>
      {toplamUyusmuyor ? (
        <p className="text-[10px] text-amber-800 dark:text-amber-200 mb-2">
          Taksit toplamı ({formatUcretWithCurrency(tutarToplam, props.paraBirimi)}) ücretten (
          {formatUcretWithCurrency(ucretRounded, props.paraBirimi)}) farklı — kayıtta bu tutarlar aynen kullanılır.
        </p>
      ) : null}
      <ul className="space-y-1.5">
        {props.vadeler.map((vade, idx) => (
          <li key={idx} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="w-16 font-semibold text-slate-600 dark:text-slate-300">{idx + 1}. taksit</span>
            <input
              type="date"
              className="rounded-lg border border-slate-200 px-2 py-1 text-xs dark:bg-slate-950 dark:border-slate-600"
              value={vade}
              onChange={(e) => {
                props.onVadelerChange(applyTaksitVadeEdit(props.vadeler, idx, e.target.value));
              }}
            />
            <input
              type="number"
              min={0}
              className="w-24 rounded-lg border border-slate-200 px-2 py-1 text-xs dark:bg-slate-950 dark:border-slate-600"
              value={props.tutarlar[idx] ?? 0}
              onChange={(e) => {
                const next = [...props.tutarlar];
                next[idx] = Math.max(0, Math.round(Number(e.target.value) || 0));
                props.onTutarlarChange(next);
              }}
            />
            <span className="text-slate-500">{formatParaBirimiLabel(props.paraBirimi)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** İmzalı kayıt + e-posta: `/user-management` modalını veli/öğrenci bilgileriyle doldurmak için bağlantı. */
function buildVeliSignedUserManagementPrefillUrl(r: ParentSignContractRow, origin: string): string | null {
  if (!parentContractRowSigned(r)) return null;
  if (linkedStudentUserId(r)) return null;
  const email = epostaFromKayitJson(r);
  if (!email || !email.includes('@')) return null;
  const kj = kayitJsonRecord(r);
  const q = new URLSearchParams();
  q.set('veli_hesap', '1');
  q.set('email', email);
  q.set('ad', String(r.ogrenci_ad || '').trim());
  q.set('soyad', String(r.ogrenci_soyad || '').trim());
  const ogTel = String(kj.ogrenci_tel || '')
    .replace(/\D/g, '');
  if (ogTel.length >= 10) q.set('tel', ogTel);
  const veliLine = `${String(r.veli_ad || '').trim()} ${String(r.veli_soyad || '').trim()}`.trim();
  if (veliLine) q.set('veli_adsoyad', veliLine);
  const veliTel = String(kj.veli_tel || r.telefon || '')
    .replace(/\D/g, '');
  if (veliTel.length >= 10) q.set('veli_tel', veliTel);
  const sinif = String(r.sinif || '').trim();
  if (sinif) q.set('sinif', sinif);
  const okul = String(kj.okul_adi || '').trim();
  if (okul) q.set('okul', okul);
  const dogum = String(kj.dogum_tarihi || '')
    .trim()
    .slice(0, 10);
  if (dogum) q.set('dogum', dogum);
  const inst = String(r.institution_id || '').trim();
  if (inst) q.set('kurum_id', inst);
  const cno = String(r.contract_number || '').trim();
  if (cno) q.set('sozlesme', cno);
  const tc = String(kj.tc_kimlik || '')
    .replace(/\D/g, '');
  if (tc.length === 11) q.set('tc', tc);
  const program = String(r.program_adi || '').trim();
  if (program) q.set('program', program);
  const adres = String(r.adres || '').trim();
  if (adres) q.set('adres', adres.slice(0, 400));
  const base = origin.replace(/\/+$/, '');
  return `${base}/user-management?${q.toString()}`;
}

function kayitRowStatusBadge(r: ParentSignContractRow) {
  if (parentContractRowSigned(r)) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[11px] font-semibold dark:bg-emerald-900/40 dark:text-emerald-200">
        <CheckCircle2 className="w-3 h-3" /> İmzalı
      </span>
    );
  }
  if (kayitFormPhase(r) === 'needs_form') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 text-sky-900 px-2 py-0.5 text-[11px] font-semibold dark:bg-sky-900/40 dark:text-sky-100">
        <Clock className="w-3 h-3" /> Kayıt formu
      </span>
    );
  }
  if (kayitFormPhase(r) === 'awaiting_admin_price') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 text-violet-900 px-2 py-0.5 text-[11px] font-semibold dark:bg-violet-900/40 dark:text-violet-100">
        <Clock className="w-3 h-3" /> Ücret bekliyor
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-900 px-2 py-0.5 text-[11px] font-semibold dark:bg-amber-900/30 dark:text-amber-100">
      <Clock className="w-3 h-3" /> Bekliyor
    </span>
  );
}

/**
 * Sinif alani serbest metin ve dagınık: "10", "10 sınıf", "5. Sınıf",
 * "YÖS" ve "YOS" ayrı ayrı kaydedilmiş. Ham değerlerle açılır liste
 * yapılırsa aynı sınıf birkaç satıra bölünür ve filtre işe yaramaz.
 * Bu yüzden gruplama için ortak bir anahtar üretiliyor; kaydın kendi
 * metni değiştirilmiyor.
 */
export function sinifAnahtari(ham: string | null | undefined): string {
  const t = String(ham || '').trim();
  if (!t) return '';
  const kucuk = t.toLocaleLowerCase('tr-TR');
  const rakam = /^(\d{1,2})/.exec(kucuk);
  if (rakam) {
    const n = Number(rakam[1]);
    if (n >= 1 && n <= 12) return `${n}. Sınıf`;
  }
  if (kucuk.includes('lgs')) return 'LGS';
  if (kucuk.includes('yös') || kucuk.includes('yos')) return 'YÖS';
  if (kucuk.includes('mezun')) return 'Mezun';
  return t;
}

/** Sınıf listesini sayısal sınıflar önce gelecek şekilde sıralar. */
function sinifSirala(a: string, b: string): number {
  const na = /^(\d{1,2})\./.exec(a);
  const nb = /^(\d{1,2})\./.exec(b);
  if (na && nb) return Number(na[1]) - Number(nb[1]);
  if (na) return -1;
  if (nb) return 1;
  return a.localeCompare(b, 'tr');
}

/** Arama: Türkçe karakterleri ve büyük/küçük farkını yok sayar. */
function aramaNormal(x: string | null | undefined): string {
  return String(x || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'i')
    .trim();
}

/** Grup sınıfı kaydı — şube, sınıf seviyesine bağlı mevcut kayıttan gelir. */
type SinifSubeKaydi = {
  class_level?: string | null;
  branch?: string | null;
  student_ids?: string[];
};

/**
 * Serbest metinden şube. Yalnızca kısa şube kodu (A, 10-A, 9/B).
 * Okul adı gibi uzun metin şube değildir.
 */
function subeAnahtari(ham: string | null | undefined): string {
  const raw = String(ham || '').trim();
  if (!raw) return '';
  const key = normalizeStudentBranchKey(raw);
  if (/^[A-F]$/.test(key) && (raw.length <= 8 || key.length === 1)) return key;
  if (raw.length <= 8 && !/\s/.test(raw)) return raw.toLocaleUpperCase('tr-TR');
  return '';
}

/** classes.branch alanı — sistemde kayıtlı şube metni olduğu gibi kalır. */
function sinifKaydiSubesi(branch: string | null | undefined): string {
  const t = String(branch || '').trim();
  if (!t) return '';
  const letter = normalizeStudentBranchKey(t);
  if (/^[A-F]$/.test(letter) && t.length <= 8) return letter;
  return t;
}

function ogrenciSubesi(school: string | null | undefined, bilinen: string[]): string {
  const direct = subeAnahtari(school);
  if (direct) return direct;
  const raw = String(school || '').trim();
  if (!raw) return '';
  const hit = bilinen.find(
    (b) =>
      branchMatches(raw, b) ||
      raw.toLocaleUpperCase('tr-TR') === String(b).trim().toLocaleUpperCase('tr-TR')
  );
  return hit || '';
}

function subeSirala(a: string, b: string): number {
  const ia = (STANDARD_BRANCH_LETTERS as readonly string[]).indexOf(a);
  const ib = (STANDARD_BRANCH_LETTERS as readonly string[]).indexOf(b);
  if (ia >= 0 && ib >= 0) return ia - ib;
  if (ia >= 0) return -1;
  if (ib >= 0) return 1;
  return a.localeCompare(b, 'tr');
}

function ogrenciKaydiBul(r: ParentSignContractRow, students: Student[]): Student | undefined {
  const sid = String(r.student_id || '').trim();
  const uid = linkedStudentUserId(r);
  if (sid || uid) {
    const byId = students.find((s) => {
      const ids = [s.id, s.platformUserId, s.authUserId].map((x) => String(x || '').trim());
      return (sid && ids.includes(sid)) || (uid && ids.includes(uid));
    });
    if (byId) return byId;
  }
  const ad = aramaNormal(`${r.ogrenci_ad || ''} ${r.ogrenci_soyad || ''}`);
  if (ad.length < 3) return undefined;
  const hits = students.filter((s) => aramaNormal(s.name) === ad);
  if (hits.length === 1) return hits[0];
  const sinif = sinifAnahtari(r.sinif);
  const byClass = hits.filter((s) => sinifAnahtari(String(s.classLevel ?? '')) === sinif);
  return byClass.length === 1 ? byClass[0] : undefined;
}

/** Kaydın şubesi: grup sınıfı üyeliği, öğrenci şubesi, sonra sınıf metnindeki kod. */
function kayitSubesi(
  r: ParentSignContractRow,
  students: Student[],
  sinifKayitlari: SinifSubeKaydi[]
): string {
  const st = ogrenciKaydiBul(r, students);
  const sid = String(r.student_id || st?.id || '').trim();
  const sinifKey = sinifAnahtari(r.sinif);
  if (sid) {
    const uyeler = sinifKayitlari.filter(
      (c) => (c.student_ids || []).map(String).includes(sid) && sinifKaydiSubesi(c.branch)
    );
    const ayni = uyeler.filter(
      (c) => !sinifKey || sinifAnahtari(String(c.class_level || '')) === sinifKey
    );
    const pick = ayni[0] || (uyeler.length === 1 ? uyeler[0] : undefined);
    if (pick) return sinifKaydiSubesi(pick.branch);
  }
  const bilinen = sinifKayitlari.map((c) => sinifKaydiSubesi(c.branch)).filter(Boolean);
  if (st) {
    const fromSchool = ogrenciSubesi(st.school, bilinen);
    if (fromSchool) return fromSchool;
  }
  return subeAnahtari(r.sinif);
}

export default function ParentSignFlowPage() {
  const [searchParams] = useSearchParams();


  const { effectiveUser } = useAuth();
  const { activeInstitutionId, institution, students } = useApp();
  const isSuper = effectiveUser?.role === 'super_admin';
  const isInstitutionAdmin = isSuper || effectiveUser?.role === 'admin';
  const [rows, setRows] = useState<ParentSignContractRow[]>([]);
  /** Tum hesaplar (pasifler dahil) — yalnizca eski odemelerin hesap adini gostermek icin. */
  const [tumHesaplar, setTumHesaplar] = useState<PaymentAccount[]>([]);
  /** Secilebilir hesaplar: pasif yapilan hesaplar veli onay/imzada secilemez. */
  const odemeHesaplari = useMemo(() => tumHesaplar.filter((a) => a.active !== false), [tumHesaplar]);
  /**
   * Odendi isaretlemesi window.prompt ile sadece tarih soruyordu; hesap
   * secilmedigi icin backend varsayilan hesaba yaziyordu ve "hangi bankaya
   * odendi" kaydedilmemis oluyordu. Modal her ikisini birlikte alir.
   */
  const [odemeModali, setOdemeModali] = useState<{
    row: ParentSignContractRow;
    index: number;
    etiket: string;
    tutar: string;
  } | null>(null);
  const [odemeTarihi, setOdemeTarihi] = useState(todayYmdLocal());
  const [odemeHesapId, setOdemeHesapId] = useState('');
  /** İmza sonrası taksit planı düzenleme penceresi */
  const [planModali, setPlanModali] = useState<{
    row: ParentSignContractRow;
    satirlar: { tutar: string; vade: string; odendi: boolean; odendiTarihi: string }[];
    not: string;
  } | null>(null);
  const [planKaydediliyor, setPlanKaydediliyor] = useState(false);
  const [kapsama, setKapsama] = useState<SozlesmeKapsama | null>(null);
  const [kapsamaYukleniyor, setKapsamaYukleniyor] = useState(false);
  const [kapsamaAcik, setKapsamaAcik] = useState(false);
  const [filtreSinif, setFiltreSinif] = useState('');
  const [filtreSube, setFiltreSube] = useState('');
  const [filtreDurum, setFiltreDurum] = useState('');
  const [filtreArama, setFiltreArama] = useState('');
  const [filtreFatura, setFiltreFatura] = useState('');
  /** null: yüklenmedi / yetki yok — etiket ve filtre gösterilmez ("kesilmedi" sanılmasın). */
  const [faturalar, setFaturalar] = useState<SozlesmeFatura[] | null>(null);
  const [faturaRow, setFaturaRow] = useState<ParentSignContractRow | null>(null);
  const faturaMap = useMemo(() => {
    const m = new Map<string, SozlesmeFatura[]>();
    for (const f of faturalar || []) m.set(f.contract_id, [...(m.get(f.contract_id) || []), f]);
    return m;
  }, [faturalar]);
  /** Grup sınıfları — şube listesi bu kayıtlardan ve öğrenci şubelerinden gelir. */
  const [sinifKayitlari, setSinifKayitlari] = useState<SinifSubeKaydi[]>([]);
  const [sinifKayitlariHazir, setSinifKayitlariHazir] = useState(false);

  /** Açılır listedeki sınıflar — kayıtlardan türetilir, sabit liste değil. */
  const sinifSecenekleri = useMemo(() => {
    const sayac = new Map<string, number>();
    for (const r of rows) {
      const k = sinifAnahtari(r.sinif);
      if (!k) continue;
      sayac.set(k, (sayac.get(k) || 0) + 1);
    }
    return [...sayac.entries()]
      .sort((a, b) => sinifSirala(a[0], b[0]))
      .map(([ad, adet]) => ({ ad, adet }));
  }, [rows]);

  /**
   * Şube seçenekleri mevcut kayıtlardan gelir.
   * Sınıf seçiliyse yalnız o sınıfa bağlı şubeler kalır.
   */
  const subeSecenekleri = useMemo(() => {
    const havuz = new Map<string, number>();
    const ekle = (sube: string) => {
      const ad = String(sube || '').trim();
      if (!ad || havuz.has(ad)) return;
      havuz.set(ad, 0);
    };
    for (const c of sinifKayitlari) {
      const sube = sinifKaydiSubesi(c.branch);
      const key = sinifAnahtari(String(c.class_level || ''));
      if (!sube) continue;
      if (filtreSinif && key !== filtreSinif) continue;
      ekle(sube);
    }
    const bilinen = sinifKayitlari.map((c) => sinifKaydiSubesi(c.branch)).filter(Boolean);
    for (const s of students) {
      const sube = ogrenciSubesi(s.school, bilinen);
      const key = sinifAnahtari(String(s.classLevel ?? ''));
      if (!sube) continue;
      if (filtreSinif && key !== filtreSinif) continue;
      ekle(sube);
    }
    for (const r of rows) {
      if (filtreSinif && sinifAnahtari(r.sinif) !== filtreSinif) continue;
      const sube = kayitSubesi(r, students, sinifKayitlari);
      if (!sube) continue;
      havuz.set(sube, (havuz.get(sube) || 0) + 1);
    }
    return [...havuz.entries()]
      .sort((a, b) => subeSirala(a[0], b[0]))
      .map(([ad, adet]) => ({ ad, adet }));
  }, [sinifKayitlari, students, rows, filtreSinif]);

  const filtrelenmisRows = useMemo(() => {
    const ara = aramaNormal(filtreArama);
    return rows.filter((r) => {
      if (filtreSinif && sinifAnahtari(r.sinif) !== filtreSinif) return false;
      if (filtreSube && kayitSubesi(r, students, sinifKayitlari) !== filtreSube) return false;
      if (filtreDurum && String(r.status || '') !== filtreDurum) return false;
      if (filtreFatura) {
        if (!parentContractRowSigned(r)) return false;
        const kesildi = faturaDurumu(r, faturaMap.get(r.id) || []) === 'kesildi';
        if (kesildi !== (filtreFatura === 'kesildi')) return false;
      }
      if (!ara) return true;
      const alanlar = [
        r.ogrenci_ad,
        r.ogrenci_soyad,
        r.veli_ad,
        r.veli_soyad,
        r.telefon,
        r.contract_number,
        r.sinif,
      ];
      return alanlar.some((x) => aramaNormal(x).includes(ara));
    });
  }, [rows, filtreSinif, filtreSube, filtreDurum, filtreArama, filtreFatura, faturaMap, students, sinifKayitlari]);

  const filtreAktif = Boolean(filtreSinif || filtreSube || filtreDurum || filtreFatura || filtreArama.trim());
  const [presets, setPresets] = useState<ParentSignClassPresetRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingPresets, setLoadingPresets] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const [institutionId, setInstitutionId] = useState('');
  const [institutionOptions, setInstitutionOptions] = useState<InstitutionPickRow[]>([]);
  const [loadingInstitutions, setLoadingInstitutions] = useState(false);
  /** Kullanıcı yönetimi rotası yalnızca admin / süper_admin; koç bağlantıya tıklayınca yetkisiz yönlendirme yaşanmasın. */
  const canOpenUserManagement = userHasAnyRole(effectiveUser, rolesForProtectedRoute('/user-management'));
  const effectiveInstitutionId = useMemo(() => {
    if (isSuper) {
      const fromPicker = institutionId.trim();
      if (fromPicker) return fromPicker;
      return String(activeInstitutionId || '').trim();
    }
    return String(activeInstitutionId || effectiveUser?.institution_id || '').trim();
  }, [isSuper, institutionId, activeInstitutionId, effectiveUser?.institution_id]);

  useEffect(() => {
    const inst = String(effectiveInstitutionId || '').trim();
    if (!inst) {
      setSinifKayitlari([]);
      setSinifKayitlariHazir(true);
      return;
    }
    let cancelled = false;
    setSinifKayitlariHazir(false);
    const qs = new URLSearchParams({ scope: 'classes', institution_id: inst });
    void apiFetch(`/api/class-live-lessons?${qs.toString()}`)
      .then(async (res) => {
        const j = (await res.json().catch(() => ({}))) as { data?: SinifSubeKaydi[] };
        if (!res.ok) return [];
        return Array.isArray(j.data) ? j.data : [];
      })
      .then((data) => {
        if (cancelled) return;
        setSinifKayitlari(
          data.map((c) => ({
            class_level: c.class_level ?? null,
            branch: c.branch ?? null,
            student_ids: Array.isArray(c.student_ids) ? c.student_ids.map(String) : []
          }))
        );
      })
      .catch(() => {
        if (!cancelled) setSinifKayitlari([]);
      })
      .finally(() => {
        if (!cancelled) setSinifKayitlariHazir(true);
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveInstitutionId]);

  useEffect(() => {
    if (!filtreSube || !sinifKayitlariHazir) return;
    if (!subeSecenekleri.some((s) => s.ad === filtreSube)) setFiltreSube('');
  }, [filtreSube, sinifKayitlariHazir, subeSecenekleri]);

  const headerKurumAdi = useMemo(() => {
    if (isSuper && institutionId.trim()) {
      const row = institutionOptions.find((o) => o.id === institutionId.trim());
      if (row?.name) return row.name;
    }
    return institution?.name?.trim() || '';
  }, [isSuper, institutionId, institutionOptions, institution?.name]);

  const [ogrenciAd, setOgrenciAd] = useState('');
  const [ogrenciSoyad, setOgrenciSoyad] = useState('');
  const [veliAd, setVeliAd] = useState('');
  const [veliSoyad, setVeliSoyad] = useState('');
  const [telefon, setTelefon] = useState('');
  const [adres, setAdres] = useState('');
  const [sinif, setSinif] = useState('');
  const [selectedPresetIds, setSelectedPresetIds] = useState<string[]>([]);
  const [veliProgramCustom, setVeliProgramCustom] = useState('');
  /** Öğrenciye özel program notu: sadece sayısal dersler, farklı başlangıç tarihi vb. */
  const [programAciklama, setProgramAciklama] = useState('');
  const [priceDrafts, setPriceDrafts] = useState<Record<string, PriceSetupDraft>>({});
  const [lastCreatedLink, setLastCreatedLink] = useState<string | null>(null);
  const [baslangic, setBaslangic] = useState(todayPlus(0));
  const [bitis, setBitis] = useState(todayPlus(365));

  const [presetSinif, setPresetSinif] = useState('');
  const [presetProgram, setPresetProgram] = useState('');
  const [presetProgramIcerikUrl, setPresetProgramIcerikUrl] = useState('');
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [legalSectionOpen, setLegalSectionOpen] = useState(false);
  const [presetsSectionOpen, setPresetsSectionOpen] = useState(false);
  const [expandedKayitId, setExpandedKayitId] = useState<string | null>(null);

  const [fillStudents, setFillStudents] = useState<StudentFillRow[]>([]);
  const [fillUserStudents, setFillUserStudents] = useState<UserStudentFillRow[]>([]);
  const [loadingFillStudents, setLoadingFillStudents] = useState(false);
  /** '' | s:studentRowId | u:userId */
  const [fillPick, setFillPick] = useState('');
  /** Veli linkinde önce kayıt formu; kapalıysa doğrudan e-sözleşme + imza */
  const [ogrenciOnceKayitFormu, setOgrenciOnceKayitFormu] = useState(true);
  const [ucret, setUcret] = useState<number>(25000);
  const [paraBirimi, setParaBirimi] = useState<ParaBirimi>('TRY');
  const [taksitSayisi, setTaksitSayisi] = useState<number>(1);
  /** Veli pesin odediyse taksitler kalan tutara bolunur */
  const [pesinat, setPesinat] = useState<number>(0);
  const [taksitVadeleri, setTaksitVadeleri] = useState<string[]>([]);
  const [taksitTutarlari, setTaksitTutarlari] = useState<number[]>([]);

  const [editOpen, setEditOpen] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editOgrenciAd, setEditOgrenciAd] = useState('');
  const [editOgrenciSoyad, setEditOgrenciSoyad] = useState('');
  const [editVeliAd, setEditVeliAd] = useState('');
  const [editVeliSoyad, setEditVeliSoyad] = useState('');
  const [editTelefon, setEditTelefon] = useState('');
  const [editAdres, setEditAdres] = useState('');
  const [editSinif, setEditSinif] = useState('');
  const [editProgramAdi, setEditProgramAdi] = useState('');
  const [editProgramAciklama, setEditProgramAciklama] = useState('');
  const [editAciklamaBase, setEditAciklamaBase] = useState('');
  const [editBaslangic, setEditBaslangic] = useState('');
  const [editBitis, setEditBitis] = useState('');
  const [editHaftalikDersSaati, setEditHaftalikDersSaati] = useState(0);
  const [editUcret, setEditUcret] = useState(0);
  const [editParaBirimi, setEditParaBirimi] = useState<ParaBirimi>('TRY');
  const [editTaksitSayisi, setEditTaksitSayisi] = useState(1);
  const [editPesinat, setEditPesinat] = useState(0);
  const [editTaksitVadeleri, setEditTaksitVadeleri] = useState<string[]>([]);
  const [editTaksitTutarlari, setEditTaksitTutarlari] = useState<number[]>([]);
  /** Doğrudan HTML düzenleme (koç/admin/süper admin; yalnız imza öncesi) */
  const [editCustomHtmlMode, setEditCustomHtmlMode] = useState(false);
  const [editMergedHtml, setEditMergedHtml] = useState('');

  const [pdfRowId, setPdfRowId] = useState<string | null>(null);
  /** `contractId:suffix` — taksit / hesap oluşturma */
  const [parentSignRowBusy, setParentSignRowBusy] = useState<string | null>(null);

  const [legalKvkkUrl, setLegalKvkkUrl] = useState('');
  const [legalSatisUrl, setLegalSatisUrl] = useState('');
  const [legalLoading, setLegalLoading] = useState(false);
  const [legalSaving, setLegalSaving] = useState(false);

  const kvkkDocHref = useMemo(
    () => resolveKvkkDocUrl(legalKvkkUrl),
    [legalKvkkUrl]
  );
  const satisDocHref = useMemo(
    () => resolveSatisDocUrl(legalSatisUrl),
    [legalSatisUrl]
  );

  useEffect(() => {
    if (ogrenciOnceKayitFormu) return;
    const n = Math.max(1, Math.min(48, Math.round(taksitSayisi) || 1));
    if (n <= 1) {
      setTaksitVadeleri([]);
      setTaksitTutarlari([]);
      return;
    }
    setTaksitVadeleri((prev) => resizeTaksitVadeleri(prev, n));
    setTaksitTutarlari((prev) => resizeTaksitTutarlari(prev, ucret, n));
  }, [ogrenciOnceKayitFormu, taksitSayisi, ucret]);

  useEffect(() => {
    if (!editOpen) return;
    const n = Math.max(1, Math.min(48, Math.round(editTaksitSayisi) || 1));
    if (n <= 1) {
      setEditTaksitVadeleri([]);
      setEditTaksitTutarlari([]);
      return;
    }
    setEditTaksitVadeleri((prev) => resizeTaksitVadeleri(prev, n));
    setEditTaksitTutarlari((prev) => resizeTaksitTutarlari(prev, editUcret, n));
  }, [editOpen, editTaksitSayisi, editUcret]);

  useEffect(() => {
    setPriceDrafts((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const r of rows) {
        if (kayitFormPhase(r) !== 'awaiting_admin_price') continue;
        if (!next[r.id]) {
          next[r.id] = defaultPriceSetupDraft(r);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [rows]);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    try {
      setRows(await listParentSignContracts());
    } catch (e) {
      if (!opts?.silent) setMsg(e instanceof Error ? e.message : 'Liste yüklenemedi');
    } finally {
      if (!opts?.silent) setLoading(false);
    }
    if (!isInstitutionAdmin) return;
    try {
      setFaturalar(await listSozlesmeFaturalari());
    } catch (e) {
      if (!opts?.silent) setMsg(`Fatura bilgileri yüklenemedi: ${e instanceof Error ? e.message : ''}`);
    }
  }, [isInstitutionAdmin]);

  const loadPresets = useCallback(async () => {
    if (!effectiveInstitutionId) {
      setPresets([]);
      return;
    }
    setLoadingPresets(true);
    try {
      setPresets(await listParentSignClassPresets(effectiveInstitutionId));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Şablonlar yüklenemedi');
      setPresets([]);
    } finally {
      setLoadingPresets(false);
    }
  }, [effectiveInstitutionId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Veli formu gönderince liste kendiliğinden güncellensin (manuel yenileme gerekmez). */
  useEffect(() => {
    const needsPoll = rows.some((r) => {
      const ph = kayitFormPhase(r);
      return ph === 'needs_form' || ph === 'awaiting_admin_price';
    });
    if (!needsPoll) return;
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void load({ silent: true });
    };
    const id = window.setInterval(tick, 12000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load({ silent: true });
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [rows, load]);

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  const loadInstitutionLegal = useCallback(async () => {
    if (!isInstitutionAdmin || !effectiveInstitutionId) {
      setLegalKvkkUrl('');
      setLegalSatisUrl('');
      return;
    }
    setLegalLoading(true);
    try {
      const row = await fetchParentSignInstitutionLegal(effectiveInstitutionId);
      setLegalKvkkUrl(row.kvkk_doc_url || '');
      setLegalSatisUrl(row.satis_doc_url || '');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Metin linkleri yüklenemedi');
    } finally {
      setLegalLoading(false);
    }
  }, [isInstitutionAdmin, effectiveInstitutionId]);

  useEffect(() => {
    void loadInstitutionLegal();
  }, [loadInstitutionLegal]);

  const saveInstitutionLegalLinks = async () => {
    if (!effectiveInstitutionId) {
      setMsg('Kurum seçin.');
      return;
    }
    setLegalSaving(true);
    setMsg(null);
    try {
      await saveParentSignInstitutionLegal({
        institution_id: effectiveInstitutionId,
        kvkk_doc_url: legalKvkkUrl.trim(),
        satis_doc_url: legalSatisUrl.trim()
      });
      setMsg('KVKK ve satış metni linkleri kaydedildi — veli kayıt formunda bu adresler kullanılır.');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Linkler kaydedilemedi');
    } finally {
      setLegalSaving(false);
    }
  };

  useEffect(() => {
    const pid = searchParams.get('preset')?.trim();
    if (!pid || !presets.length) return;
    const p = presets.find((x) => x.id === pid);
    if (!p) return;
    setSelectedPresetIds((prev) => (prev.includes(pid) ? prev : [pid]));
    setSinif((prev) => {
      if (prev.trim()) return prev;
      if (isMaarifVeliProgram(p.program_adi)) return 'TYT-Maarif';
      return p.sinif;
    });
  }, [presets, searchParams]);

  const copyText = async (text: string, okMsg?: string) => {
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      setMsg(okMsg || 'Panoya kopyalandı.');
    } catch {
      setMsg('Kopyalanamadı — metni elle seçin.');
    }
  };

  const loadFillStudents = useCallback(async () => {
    if (!effectiveInstitutionId) {
      setFillStudents([]);
      setFillUserStudents([]);
      return;
    }
    setLoadingFillStudents(true);
    try {
      const pack = await listParentSignFillCandidates(effectiveInstitutionId);
      setFillStudents(pack.students);
      setFillUserStudents(pack.user_students);
    } catch {
      setFillStudents([]);
      setFillUserStudents([]);
    } finally {
      setLoadingFillStudents(false);
    }
  }, [effectiveInstitutionId]);

  useEffect(() => {
    void loadFillStudents();
  }, [loadFillStudents]);

  useEffect(() => {
    setFillPick('');
  }, [effectiveInstitutionId]);

  useEffect(() => {
    if (!isSuper) {
      setInstitutionOptions([]);
      return;
    }
    let cancelled = false;
    setLoadingInstitutions(true);
    void listInstitutionsForPicker()
      .then((list) => {
        if (!cancelled) setInstitutionOptions(list);
      })
      .catch(() => {
        if (!cancelled) setInstitutionOptions([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingInstitutions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isSuper]);

  /** Süper yönetici: üst çubuktaki aktif kurum, sayfadaki kurum seçimi boşken otomatik dolar */
  useEffect(() => {
    if (!isSuper || !activeInstitutionId) return;
    if (institutionId.trim()) return;
    if (!institutionOptions.some((o) => o.id === activeInstitutionId)) return;
    setInstitutionId(activeInstitutionId);
  }, [isSuper, activeInstitutionId, institutionId, institutionOptions]);

  const togglePresetSelection = (id: string) => {
    setSelectedPresetIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      const added = presets.find((p) => p.id === id);
      if (added && !prev.includes(id)) {
        if (isMaarifVeliProgram(added.program_adi)) setSinif('TYT-Maarif');
        else setSinif((s) => (s.trim() ? s : added.sinif));
      }
      return next;
    });
  };

  const resolvedProgramAdi = () => {
    const fromPresets = selectedPresetIds
      .map((id) => presets.find((p) => p.id === id)?.program_adi?.trim())
      .filter((n): n is string => Boolean(n));
    const custom = veliProgramCustom.trim();
    const names = [...fromPresets];
    if (custom && !names.includes(custom)) names.push(custom);
    return names.join(' + ');
  };

  const submit = async () => {
    setMsg(null);
    if (!effectiveInstitutionId) {
      setMsg(
        isSuper
          ? 'Kurum seçin: Ayarlar’daki aktif kurumu değiştirin veya aşağıdan kurum seçin.'
          : 'Aktif kurum bulunamadı. Ayarlar’dan kurum seçin veya hesabınıza kurum atanmasını isteyin.'
      );
      return;
    }
    const program_adi = resolvedProgramAdi();
    if (!program_adi) {
      setMsg('Program adı seçin veya yazın.');
      return;
    }
    const sinifOut =
      resolveSinifFromVeliKayit(program_adi, sinif.trim()) || sinif.trim();
    if (!ogrenciOnceKayitFormu) {
      if (!ogrenciAd.trim() || !ogrenciSoyad.trim() || !veliAd.trim() || !veliSoyad.trim() || !telefon.trim()) {
        setMsg(
          'Öğrenci, veli ve telefon alanları zorunludur — ya da «Önce veli kayıt formunu doldursun» seçeneğini işaretleyin.'
        );
        return;
      }
      if (!sinifOut) {
        setMsg('Sınıf seçin.');
        return;
      }
      if (!(Number(ucret) > 0)) {
        setMsg('Doğrudan e-imza için ücret girin.');
        return;
      }
    } else if (!sinifOut) {
      setMsg('Sınıf seçin (veli formunda varsayılan olarak gösterilir).');
      return;
    }
    try {
      const primaryPresetId = selectedPresetIds[0]?.trim() || '';
      const suggested = suggestHoursAndFeeFromSinif(sinifOut);
      const body = {
        ogrenci_ad: ogrenciAd.trim(),
        ogrenci_soyad: ogrenciSoyad.trim(),
        veli_ad: veliAd.trim(),
        veli_soyad: veliSoyad.trim(),
        telefon: telefon.trim(),
        adres: adres.trim(),
        sinif: sinifOut,
        program_adi,
        ...(programAciklama.trim()
          ? { sablon_ek_detay_snapshot: composeProgramAciklama('', programAciklama) }
          : {}),
        baslangic_tarihi: baslangic,
        bitis_tarihi: bitis,
        haftalik_ders_saati: ogrenciOnceKayitFormu ? 0 : suggested.hours,
        ucret: ogrenciOnceKayitFormu ? 0 : ucret,
        para_birimi: ogrenciOnceKayitFormu ? ('TRY' as ParaBirimi) : paraBirimi,
        taksit_sayisi: ogrenciOnceKayitFormu ? 1 : taksitSayisi,
        pesinat: ogrenciOnceKayitFormu ? 0 : Math.max(0, Math.min(pesinat, ucret)),
        sozlesme_turu: 'satis_sozlesmesi' as SozlesmeTuruKey,
        ...(primaryPresetId ? { preset_id: primaryPresetId } : {}),
        ...(fillPick.startsWith('s:') ? { student_id: fillPick.slice(2) } : {}),
        ...(fillPick.startsWith('u:') ? { ogrenci_user_id: fillPick.slice(2) } : {}),
        ...(ogrenciOnceKayitFormu ? { registration_student_form: true } : {}),
        ...(!ogrenciOnceKayitFormu && taksitSayisi > 1 && taksitVadeleri.length > 0
          ? { taksit_vadeleri: taksitVadeleri }
          : {}),
        ...(!ogrenciOnceKayitFormu && taksitSayisi > 1 && taksitTutarlari.length > 0
          ? { taksit_tutarlari: taksitTutarlari }
          : {}),
        institution_id: effectiveInstitutionId
      };
      const created = await createParentSignContract(body);
      const url = buildVeliImzaPublicUrl(created.signing_token);
      setLastCreatedLink(url || null);
      setProgramAciklama('');
      if (url) {
        const shareText = formatVeliKayitShareMessage({
          kurumAdi: headerKurumAdi || institution?.name?.trim() || 'Kurum',
          url,
          kayitFormuMu: ogrenciOnceKayitFormu,
          ogrenciAdi: `${ogrenciAd.trim()} ${ogrenciSoyad.trim()}`.trim()
        });
        // Önce düz URL — veli giriş yapmadan açar; mesaj metni de panoya (WhatsApp için).
        await copyText(
          shareText,
          ogrenciOnceKayitFormu
            ? 'Kayıt formu linki panoya kopyalandı. Veli giriş yapmadan açar.'
            : 'Veli e-imza linki panoya kopyalandı. Veli giriş yapmadan açar.'
        );
      } else {
        setMsg('Kayıt oluşturuldu; link için Kayıtlar listesindeki Link düğmesini kullanın.');
      }
      void load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Kayıt oluşturulamadı');
    }
  };

  const savePreset = async () => {
    setMsg(null);
    if (!effectiveInstitutionId) {
      setMsg(
        isSuper
          ? 'Şablon kaydetmek için kurum gerekli: Ayarlar’dan aktif kurum seçin veya üstteki kurum listesinden seçin.'
          : 'Kurum bilgisi eksik. Ayarlar’dan aktif kurum seçin.'
      );
      return;
    }
    const sinifT = presetSinif.trim();
    const progT = presetProgram.trim();
    if (!sinifT || !progT) {
      setMsg('Şablon için sınıf ve program adı zorunlu.');
      return;
    }
    try {
      const base = {
        sinif: sinifT,
        program_adi: progT,
        ders_satirlari: [] as DersSatiri[],
        sozlesme_turu: 'satis_sozlesmesi' as SozlesmeTuruKey,
        sozlesme_ozel_baslik: '',
        sablon_ek_detay: '',
        program_icerik_url: presetProgramIcerikUrl.trim()
      };
      if (editingPresetId) {
        await updateParentSignClassPreset({ id: editingPresetId, ...base });
        setMsg('Şablon güncellendi.');
      } else {
        await createParentSignClassPreset({
          ...base,
          ...(effectiveInstitutionId ? { institution_id: effectiveInstitutionId } : {})
        });
        setMsg('Şablon eklendi.');
      }
      setEditingPresetId(null);
      setPresetSinif('');
      setPresetProgram('');
      setPresetProgramIcerikUrl('');
      void loadPresets();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Şablon kaydedilemedi');
    }
  };

  const startEditPreset = (p: ParentSignClassPresetRow) => {
    setEditingPresetId(p.id);
    setPresetSinif(p.sinif);
    setPresetProgram(p.program_adi);
    setPresetProgramIcerikUrl(p.program_icerik_url || '');
    setPresetsSectionOpen(true);
  };

  const cancelEditPreset = () => {
    setEditingPresetId(null);
    setPresetSinif('');
    setPresetProgram('');
    setPresetProgramIcerikUrl('');
  };

  const presetProgramIcerikHref = useMemo(
    () => resolveOptionalDocUrl(presetProgramIcerikUrl),
    [presetProgramIcerikUrl]
  );

  const removeContractRow = async (id: string) => {
    if (!window.confirm('Bu sözleşme kaydını silmek istediğinize emin misiniz?')) return;
    setMsg(null);
    try {
      await deleteParentSignContract(id);
      void load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Silinemedi');
    }
  };

  const removePreset = async (id: string) => {
    if (!window.confirm('Bu şablonu silmek istiyor musunuz?')) return;
    setMsg(null);
    try {
      await deleteParentSignClassPreset(id);
      void loadPresets();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Silinemedi');
    }
  };

  const fullLink = (r: ParentSignContractRow) => buildVeliImzaPublicUrl(r.signing_token);

  const kurumAdiForContract = (r: ParentSignContractRow) => {
    const fromRow = institutionOptions.find((o) => o.id === r.institution_id)?.name?.trim();
    return fromRow || headerKurumAdi || institution?.name?.trim() || 'Kurum';
  };

  const shareMessageForContract = (r: ParentSignContractRow) =>
    formatVeliKayitShareMessage({
      kurumAdi: kurumAdiForContract(r),
      url: fullLink(r),
      kayitFormuMu: kayitFormPhase(r) === 'needs_form' && !parentContractRowSigned(r),
      ogrenciAdi: `${r.ogrenci_ad || ''} ${r.ogrenci_soyad || ''}`.trim()
    });

  useEffect(() => {
    let iptal = false;
    void (async () => {
      if (!effectiveInstitutionId) {
        if (!iptal) setTumHesaplar([]);
        return;
      }
      try {
        const acc = await listPaymentAccounts(effectiveInstitutionId, undefined, { includeInactive: true });
        if (!iptal) setTumHesaplar(acc.data || []);
      } catch {
        if (!iptal) setTumHesaplar([]);
      }
    })();
    return () => {
      iptal = true;
    };
  }, [effectiveInstitutionId]);

  const hesapEtiketi = useCallback(
    (hesapId?: string | null): string => {
      const id = String(hesapId || '').trim();
      if (!id) return '';
      const h = tumHesaplar.find((x) => x.id === id);
      if (!h) return '';
      const ad = String(h.bank_name || h.label || '').trim() || h.label || '';
      return h.active === false ? `${ad} (pasif)` : ad;
    },
    [tumHesaplar]
  );

  const kapsamaYukle = useCallback(async () => {
    if (!effectiveInstitutionId) {
      setKapsama(null);
      return;
    }
    setKapsamaYukleniyor(true);
    try {
      setKapsama(await fetchSozlesmeKapsama(effectiveInstitutionId));
    } catch {
      setKapsama(null);
    } finally {
      setKapsamaYukleniyor(false);
    }
  }, [effectiveInstitutionId]);

  useEffect(() => {
    void kapsamaYukle();
  }, [kapsamaYukle]);

  /** Odeme sekli krediyse kart hesabini, degilse bankayi onerir. */
  const onerilenHesapId = useCallback(
    (r: ParentSignContractRow): string => {
      const sekli = String(odemeSekliFromKayitJson(kayitJsonRecord(r)) || '');
      const kartMi = sekli.startsWith('kredi_karti');
      const kartlar = odemeHesaplari.filter((a) => a.account_type === 'credit_card');
      const bankalar = odemeHesaplari.filter((a) => (a.account_type || 'bank') === 'bank');
      if (kartMi && kartlar[0]?.id) return kartlar[0].id;
      if (bankalar[0]?.id) return bankalar[0].id;
      return odemeHesaplari[0]?.id || '';
    },
    [odemeHesaplari]
  );

  const odemeModaliniKapat = () => {
    setOdemeModali(null);
    setOdemeHesapId('');
  };

  /** Modaldaki onay: tarih + hesabi birlikte yazar ve senkronu zorlar. */
  const odemeyiOnayla = async () => {
    if (!odemeModali) return;
    const temiz = String(odemeTarihi).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(temiz)) {
      setMsg('Geçerli bir ödeme tarihi girin (YYYY-MM-DD)');
      return;
    }
    if (!odemeHesapId) {
      setMsg('Ödemenin girdiği banka veya kredi kartı hesabını seçin.');
      return;
    }
    if (!odemeHesaplari.some((h) => h.id === odemeHesapId)) {
      setMsg('Bu hesap pasif. Lütfen aktif bir banka veya kredi kartı hesabı seçin.');
      return;
    }
    const { row, index } = odemeModali;
    setParentSignRowBusy(`${row.id}:t${index}`);
    setMsg(null);
    try {
      await patchParentSignKayitOnly({
        id: row.id,
        taksit_odeme_update: {
          index,
          odendi: true,
          odendi_tarihi: temiz,
          payment_account_id: odemeHesapId,
          force_sync: true
        }
      });
      odemeModaliniKapat();
      await load();
      setMsg(
        `Ödendi · ${temiz} · ${hesapEtiketi(odemeHesapId) || 'hesap'} — öğrenci ödemelerine aktarıldı.`
      );
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Taksit güncellenemedi');
    } finally {
      setParentSignRowBusy(null);
    }
  };

  const taksitPlaniniAc = (r: ParentSignContractRow) => {
    const kartlar = taksitKartlariFromRow(r);
    setPlanModali({
      row: r,
      satirlar: kartlar.map((k, i) => ({
        tutar: k.tutar_tl != null && Number.isFinite(k.tutar_tl) ? String(k.tutar_tl) : '',
        vade: effectiveVadeYmd(k, r.baslangic_tarihi, i),
        odendi: Boolean(k.odendi),
        odendiTarihi: String(k.odendi_tarihi || '')
      })),
      not: ''
    });
    setMsg(null);
  };

  const planSatiriDegistir = (i: number, patch: Partial<{ tutar: string; vade: string }>) =>
    setPlanModali((m) =>
      m ? { ...m, satirlar: m.satirlar.map((s, j) => (j === i ? { ...s, ...patch } : s)) } : m
    );

  const planaTaksitEkle = () =>
    setPlanModali((m) => {
      if (!m || m.satirlar.length >= 48) return m;
      const son = m.satirlar[m.satirlar.length - 1];
      let vade = todayYmdLocal();
      if (son?.vade && /^\d{4}-\d{2}-\d{2}$/.test(son.vade)) {
        const d = new Date(`${son.vade}T12:00:00`);
        d.setMonth(d.getMonth() + 1);
        vade = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }
      return { ...m, satirlar: [...m.satirlar, { tutar: son && !son.odendi ? son.tutar : '', vade, odendi: false, odendiTarihi: '' }] };
    });

  const plandanTaksitSil = (i: number) =>
    setPlanModali((m) => (m && !m.satirlar[i]?.odendi ? { ...m, satirlar: m.satirlar.filter((_, j) => j !== i) } : m));

  const taksitPlaniniKaydet = async () => {
    if (!planModali) return;
    const { row, satirlar, not } = planModali;
    if (!satirlar.length) {
      setMsg('En az bir taksit olmalı.');
      return;
    }
    for (let i = 0; i < satirlar.length; i++) {
      const s = satirlar[i];
      if (s.odendi) continue;
      if (!(Number(String(s.tutar).replace(',', '.')) > 0)) {
        setMsg(`${i + 1}. taksit: tutar 0’dan büyük olmalı.`);
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s.vade)) {
        setMsg(`${i + 1}. taksit: vade tarihi seçin.`);
        return;
      }
    }
    setPlanKaydediliyor(true);
    setMsg(null);
    try {
      await patchParentSignKayitOnly({
        id: row.id,
        taksit_plan_update: satirlar.map((s) => ({
          tutar_tl: Number(String(s.tutar).replace(',', '.')),
          vade_tarihi: s.vade
        })),
        taksit_plan_notu: not
      });
      setPlanModali(null);
      await load();
      setMsg('Taksit planı güncellendi. İmzalı sözleşme metni değişmedi; değişiklik kayda geçti.');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Taksit planı kaydedilemedi');
    } finally {
      setPlanKaydediliyor(false);
    }
  };

  const toggleTaksitOdeme = async (r: ParentSignContractRow, index: number, odendi: boolean) => {
    if (odendi) {
      // Tarih ve hesap birlikte alinir; hesapsiz isaretleme bankayi kaybediyordu
      const kart = taksitKartlariFromRow(r)[index];
      setOdemeTarihi(todayYmdLocal());
      // Kayitli hesap sonradan pasif yapildiysa onu on-secme; aktif bir hesap oner.
      const kayitli = String(kart?.odeme_hesap_id || '').trim();
      const kayitliAktif = kayitli && odemeHesaplari.some((h) => h.id === kayitli);
      setOdemeHesapId(kayitliAktif ? kayitli : onerilenHesapId(r));
      setOdemeModali({
        row: r,
        index,
        etiket: `${r.ogrenci_ad || ''} ${r.ogrenci_soyad || ''}`.trim() || '—',
        tutar:
          kart?.tutar_tl != null && Number.isFinite(kart.tutar_tl)
            ? formatUcretWithCurrency(kart.tutar_tl, r.para_birimi)
            : '—'
      });
      setMsg(null);
      return;
    }
    setParentSignRowBusy(`${r.id}:t${index}`);
    setMsg(null);
    try {
      await patchParentSignKayitOnly({ id: r.id, taksit_odeme_update: { index, odendi: false } });
      void load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Taksit güncellenemedi');
    } finally {
      setParentSignRowBusy(null);
    }
  };

  const hatirlatTaksit = async (r: ParentSignContractRow, index: number) => {
    const kart = taksitKartlariFromRow(r)[index];
    if (!kart || kart.odendi) return;
    const tutar =
      kart.tutar_tl != null && Number.isFinite(kart.tutar_tl)
        ? formatUcretWithCurrency(kart.tutar_tl, r.para_birimi)
        : '';
    const veli = `${r.veli_ad || ''} ${r.veli_soyad || ''}`.trim() || 'veli';
    const no = kart.no ?? index + 1;
    const onay = window.confirm(
      tutar
        ? `${veli} velisine ${no}. taksit için ${tutar} tutarlı ödeme hatırlatması WhatsApp ile gitsin mi?`
        : `${veli} velisine ${no}. taksit ödeme hatırlatması WhatsApp ile gitsin mi?`
    );
    if (!onay) return;
    setParentSignRowBusy(`${r.id}:h${index}`);
    setMsg(null);
    try {
      const out = await sendTaksitOdemeHatirlatma(r.id, index);
      setMsg(
        out.tutar
          ? `Veliye ödeme hatırlatması gitti. Tutar: ${out.tutar}.`
          : 'Veliye ödeme hatırlatması gitti.'
      );
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Hatırlatma gönderilemedi');
    } finally {
      setParentSignRowBusy(null);
    }
  };

  const patchPriceDraft = (id: string, patch: Partial<PriceSetupDraft>) => {
    setPriceDrafts((prev) => {
      const cur = prev[id];
      if (!cur) return prev;
      const merged = { ...cur, ...patch };
      const n = Math.max(1, Math.min(48, Math.round(merged.taksitSayisi) || 1));
      if (patch.odemeSekli === 'kredi_karti_tek') {
        merged.taksitSayisi = 1;
        merged.vadeler = [];
        merged.tutarlar = [];
      }
      const n2 = Math.max(1, Math.min(48, Math.round(merged.taksitSayisi) || 1));
      if (patch.taksitSayisi != null || patch.ucret != null || patch.odemeSekli != null) {
        if (n2 <= 1) {
          merged.vadeler = [];
          merged.tutarlar = [];
        } else {
          merged.vadeler = resizeTaksitVadeleri(merged.vadeler, n2);
          merged.tutarlar = resizeTaksitTutarlari(merged.tutarlar, merged.ucret, n2);
        }
      }
      return { ...prev, [id]: merged };
    });
  };

  const saveAwaitingAdminPrice = async (r: ParentSignContractRow) => {
    const d = priceDrafts[r.id];
    if (!d || !(Number(d.ucret) > 0)) {
      setMsg('Ücret 0’dan büyük olmalıdır.');
      return;
    }
    setParentSignRowBusy(`${r.id}:price`);
    setMsg(null);
    try {
      await updateParentSignContract({
        id: r.id,
        ogrenci_ad: String(r.ogrenci_ad || '').trim(),
        ogrenci_soyad: String(r.ogrenci_soyad || '').trim(),
        veli_ad: String(r.veli_ad || '').trim(),
        veli_soyad: String(r.veli_soyad || '').trim(),
        telefon: String(r.telefon || '').trim(),
        adres: String(r.adres || '').trim(),
        sinif: String(r.sinif || '').trim(),
        program_adi: String(r.program_adi || '').trim(),
        baslangic_tarihi: String(r.baslangic_tarihi || '').slice(0, 10),
        bitis_tarihi: String(r.bitis_tarihi || '').slice(0, 10),
        ucret: d.ucret,
        para_birimi: d.paraBirimi,
        taksit_sayisi: d.odemeSekli === 'kredi_karti_tek' ? 1 : d.taksitSayisi,
        odeme_sekli: d.odemeSekli,
        kk_tahsil_edildi: d.odemeSekli === 'kredi_karti_tek' ? d.kkTahsilEdildi : false,
        ...(d.taksitSayisi > 1 && d.odemeSekli !== 'kredi_karti_tek' && d.vadeler.length > 0
          ? { taksit_vadeleri: d.vadeler }
          : {}),
        ...(d.taksitSayisi > 1 && d.odemeSekli !== 'kredi_karti_tek' && d.tutarlar.length > 0
          ? { taksit_tutarlari: d.tutarlar }
          : {})
      });
      setPriceDrafts((prev) => {
        const next = { ...prev };
        delete next[r.id];
        return next;
      });
      setMsg('Ücret ve taksit planı kaydedildi; veliye imza linki Meta WhatsApp ile gönderildi.');
      void load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Kaydedilemedi');
    } finally {
      setParentSignRowBusy(null);
    }
  };

  const updateTaksitVade = async (r: ParentSignContractRow, index: number, vade_tarihi: string) => {
    if (!YMD_RE.test(vade_tarihi)) return;
    setParentSignRowBusy(`${r.id}:v${index}`);
    setMsg(null);
    try {
      const cards = taksitKartlariFromRow(r);
      if (index === 0 && cards.length > 1) {
        const vadeler = taksitVadeleriMonthly(vade_tarihi, cards.length);
        for (let i = 0; i < vadeler.length; i++) {
          await patchParentSignKayitOnly({ id: r.id, taksit_vade_update: { index: i, vade_tarihi: vadeler[i] } });
        }
      } else {
        await patchParentSignKayitOnly({ id: r.id, taksit_vade_update: { index, vade_tarihi } });
      }
      void load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Vade güncellenemedi');
    } finally {
      setParentSignRowBusy(null);
    }
  };

  const createStudentAccountFromRow = async (r: ParentSignContractRow) => {
    const email = epostaFromKayitJson(r);
    if (!email || !email.includes('@')) {
      setMsg('Kayıt formunda geçerli e-posta yok; veli formunu kontrol edin.');
      return;
    }
    const inst = String(r.institution_id || '').trim();
    if (!inst) {
      setMsg('Kurum bilgisi eksik.');
      return;
    }
    setParentSignRowBusy(`${r.id}:acc`);
    setMsg(null);
    try {
      const fullName = `${String(r.ogrenci_ad || '').trim()} ${String(r.ogrenci_soyad || '').trim()}`.trim() || 'Öğrenci';
      const kj = kayitJsonRecord(r);
      const ogTel = String(kj.ogrenci_tel || r.telefon || '').replace(/\D/g, '');
      const { passwordPlain } = await createStudentUserFromParentSign({
        contractId: r.id,
        institution_id: inst,
        studentName: fullName,
        email,
        phone: ogTel.length >= 10 ? ogTel : r.telefon != null ? String(r.telefon).trim() : null
      });
      setMsg(
        `Öğrenci hesabı ve öğrenci kartı oluşturuldu (tüm kayıt bilgileri aktarıldı). Kullanıcı yönetiminden düzenleyebilirsiniz. Geçici şifre: ${passwordPlain}`
      );
      void load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Hesap oluşturulamadı');
    } finally {
      setParentSignRowBusy(null);
    }
  };

  const openEditContract = (r: ParentSignContractRow) => {
    if (parentContractRowSigned(r)) return;
    setEditId(r.id);
    setEditOgrenciAd(String(r.ogrenci_ad || ''));
    setEditOgrenciSoyad(String(r.ogrenci_soyad || ''));
    setEditVeliAd(String(r.veli_ad || ''));
    setEditVeliSoyad(String(r.veli_soyad || ''));
    setEditTelefon(String(r.telefon || ''));
    setEditAdres(String(r.adres || ''));
    setEditSinif(String(r.sinif || ''));
    setEditProgramAdi(String(r.program_adi || ''));
    {
      const parts = splitProgramAciklama(r.sablon_ek_detay_snapshot);
      setEditAciklamaBase(parts.base);
      setEditProgramAciklama(parts.aciklama);
    }
    setEditBaslangic(String(r.baslangic_tarihi || '').slice(0, 10));
    setEditBitis(String(r.bitis_tarihi || '').slice(0, 10));
    setEditHaftalikDersSaati(Number(r.haftalik_ders_saati) || 0);
    setEditUcret(Number(r.ucret) || 0);
    setEditPesinat(Number(r.pesinat) || 0);
    setEditParaBirimi((String(r.para_birimi || 'TRY').toUpperCase() as ParaBirimi) || 'TRY');
    setEditTaksitSayisi(Number(r.taksit_sayisi) || 1);
    const editTaksitN = Math.max(1, Math.min(48, Math.round(Number(r.taksit_sayisi) || 1)));
    const editCards = taksitKartlariFromRow(r);
    if (editTaksitN > 1) {
      if (editCards.length > 0) {
        setEditTaksitVadeleri(seedVadelerFromCards(editCards, editTaksitN));
        setEditTaksitTutarlari(
          resizeTaksitTutarlari(
            editCards.map((c) => Number(c.tutar_tl) || 0),
            Number(r.ucret) || 0,
            editTaksitN
          )
        );
      } else {
        setEditTaksitVadeleri(defaultTaksitVadeleri(editTaksitN));
        setEditTaksitTutarlari(splitTaksitTutarlari(Number(r.ucret) || 0, editTaksitN));
      }
    } else {
      setEditTaksitVadeleri([]);
      setEditTaksitTutarlari([]);
    }
    setEditCustomHtmlMode(false);
    setEditMergedHtml(String(r.merged_html || ''));
    setEditOpen(true);
  };

  const closeEditContract = () => {
    setEditOpen(false);
    setEditId(null);
    setEditSaving(false);
    setEditCustomHtmlMode(false);
    setEditMergedHtml('');
  };

  const saveEditContract = async () => {
    if (!editId) return;
    if (editCustomHtmlMode && editMergedHtml.trim().length < 30) {
      setMsg('Özel HTML modunda sözleşme metni en az 30 karakter olmalıdır.');
      return;
    }
    setEditSaving(true);
    setMsg(null);
    try {
      await updateParentSignContract({
        id: editId,
        ogrenci_ad: editOgrenciAd.trim(),
        ogrenci_soyad: editOgrenciSoyad.trim(),
        veli_ad: editVeliAd.trim(),
        veli_soyad: editVeliSoyad.trim(),
        telefon: editTelefon.trim(),
        adres: editAdres.trim(),
        sinif: editSinif.trim(),
        program_adi: editProgramAdi.trim(),
        sablon_ek_detay_snapshot: composeProgramAciklama(editAciklamaBase, editProgramAciklama),
        baslangic_tarihi: editBaslangic,
        bitis_tarihi: editBitis,
        haftalik_ders_saati: editHaftalikDersSaati,
        ucret: editUcret,
        para_birimi: editParaBirimi,
        taksit_sayisi: editTaksitSayisi,
        pesinat: Math.max(0, Math.min(editPesinat, editUcret)),
        sozlesme_turu: 'satis_sozlesmesi',
        ...(editCustomHtmlMode ? { custom_merged_html: editMergedHtml.trim() } : {}),
        ...(editTaksitSayisi > 1 && editTaksitVadeleri.length > 0 ? { taksit_vadeleri: editTaksitVadeleri } : {}),
        ...(editTaksitSayisi > 1 && editTaksitTutarlari.length > 0 ? { taksit_tutarlari: editTaksitTutarlari } : {})
      });
      setMsg(
        editCustomHtmlMode
          ? 'Kayıt ve özel sözleşme HTML’i güncellendi; veli linki aynı kaldı.'
          : 'Kayıt güncellendi; belge şablondan yenilendi; veli linki aynı kaldı.'
      );
      closeEditContract();
      void load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Güncellenemedi');
    } finally {
      setEditSaving(false);
    }
  };

  const downloadListContractPdf = async (r: ParentSignContractRow) => {
    if (!r.merged_html?.trim()) {
      setMsg('Bu kayıtta belge HTML bulunamadı; sayfayı yenileyip tekrar deneyin.');
      return;
    }
    setPdfRowId(r.id);
    setMsg(null);
    try {
      await downloadParentSignContractPdf({
        html: r.merged_html,
        signaturePng: r.signature_png_base64,
        contractNo: r.contract_number
      });
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'PDF oluşturulamadı');
    } finally {
      setPdfRowId(null);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-blue-50/50 dark:from-slate-950 dark:via-slate-900 pb-16">
      <div className="border-b border-slate-200 bg-white/90 dark:bg-slate-900/90 backdrop-blur">
        <div className="max-w-4xl mx-auto px-4 py-6">
          <p className="text-xs font-bold uppercase tracking-widest text-red-600">
            {headerKurumAdi || 'Kurum'}
          </p>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2 mt-1">
            <FileSignature className="w-8 h-8 text-blue-700" />
            Veli onayı & e-imza
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 max-w-2xl">
            <strong className="text-slate-800 dark:text-slate-200">Siz (kurum)</strong> bu sayfadasınız: menüde{' '}
            <strong className="text-slate-800 dark:text-slate-200">Veli onayı &amp; e-imza</strong> veya adres çubuğunda{' '}
            <code className="rounded bg-slate-100 px-1 text-xs dark:bg-slate-800">/veli-onay</code>.{' '}
            <strong className="text-slate-800 dark:text-slate-200">Veliye göndereceğiniz link</strong> ayrıdır: kayıt
            oluşturduktan sonra otomatik panoya kopyalanır ve aşağıdaki <em>Kayıtlar</em> listesinde <strong>Link</strong>{' '}
            düğmesiyle tekrar kopyalanır; veli tarayıcıda{' '}
            <code className="rounded bg-slate-100 px-1 text-xs dark:bg-slate-800">
              https://www.dersonlinevipkocluk.com/veli-imza/uzun-kod
            </code>{' '}
            adresini <strong>giriş yapmadan</strong> açar. <strong>Mesaj</strong> düğmesi kurum adı + link metnini
            kopyalar. Panel adresi <code className="rounded bg-slate-100 px-1 text-xs dark:bg-slate-800">/veli-onay</code>{' '}
            veliye gönderilmez. İşaretli kayıtlarda veli önce <strong>kayıt formunu</strong> gönderir; kurum ücreti girince aynı linkte{' '}
            <strong>e-sözleşmeyi imzalar</strong>. İşaretsiz kayıtlarda veli doğrudan sözleşmeyi görür ve imzalar.
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-500 mt-2 max-w-2xl border-l-2 border-blue-200 pl-3">
            <strong>Kurum</strong> süper yöneticide bu sayfadaki liste veya <strong>Ayarlar → aktif kurum</strong> ile
            belirlenir; koç ve yöneticide üst çubuktaki <strong>aktif kurum</strong> kullanılır. Şablonlar ve yeni veli
            kaydı seçilen kuruma yazılır (mevcut şablon satırları değişmez).
          </p>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 mt-8 space-y-8">
        {msg ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
            {msg}
          </div>
        ) : null}

        {isSuper ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
            <label className="text-sm font-semibold text-slate-800 dark:text-slate-100">Kurum (süper yönetici)</label>
            <p className="text-xs text-slate-500 mt-0.5 mb-2">
              Veli kayıtları ve şablonlar bu seçime veya Ayarlar’daki aktif kuruma göre yüklenir. Boş bırakırsanız aktif
              kurum kullanılır.
            </p>
            {loadingInstitutions ? (
              <Loader2 className="w-5 h-5 animate-spin text-blue-600 mt-2" />
            ) : (
              <select
                className="mt-1 w-full max-w-xl rounded-lg border border-slate-200 px-3 py-2.5 text-sm dark:bg-slate-950 dark:border-slate-600"
                value={institutionId}
                onChange={(e) => setInstitutionId(e.target.value)}
              >
                <option value="">— Kurum seçin —</option>
                {institutionOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
            {!loadingInstitutions && institutionOptions.length === 0 ? (
              <p className="mt-2 text-xs text-amber-800 dark:text-amber-200">
                Kurum listesi boş veya yüklenemedi. Supabase&apos;de <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">institutions</code>{' '}
                tablosunda kayıt olduğundan emin olun.
              </p>
            ) : null}
          </section>
        ) : null}

        {isInstitutionAdmin ? (
        <section className="rounded-2xl border border-violet-200 bg-white shadow-sm dark:border-violet-900 dark:bg-slate-900 overflow-hidden">
          <button
            type="button"
            className="w-full flex items-center justify-between gap-3 p-5 text-left hover:bg-violet-50/50 dark:hover:bg-violet-950/20"
            onClick={() => setLegalSectionOpen((o) => !o)}
          >
            <div>
              <h2 className="text-lg font-semibold text-slate-800 dark:text-slate-100">KVKK ve satış metni linkleri</h2>
              <p className="text-xs text-slate-500 mt-0.5">Kurum varsayılanı — veli kayıt formundaki mavi bağlantılar</p>
            </div>
            {legalSectionOpen ? (
              <ChevronUp className="w-5 h-5 shrink-0 text-violet-700" />
            ) : (
              <ChevronDown className="w-5 h-5 shrink-0 text-violet-700" />
            )}
          </button>
          {legalSectionOpen ? (
          <div className="px-5 pb-5 border-t border-violet-100 dark:border-violet-900/50">
          <p className="text-xs text-slate-500 mb-4 mt-4">
            Harici PDF veya web sayfası için tam adres yapıştırın. Boş bırakırsanız Online VIP Dershane resmi
            satış / kullanıcı sözleşmesi sayfaları kullanılır (
            <a
              href={VELI_KAYIT_SATIS_ONBILGI_DOC_HREF}
              target="_blank"
              rel="noopener noreferrer"
              className="underline"
            >
              satış
            </a>
            {' · '}
            <a
              href={VELI_KAYIT_KULLANICI_DOC_HREF}
              target="_blank"
              rel="noopener noreferrer"
              className="underline"
            >
              kullanıcı
            </a>
            ). Eski /sayfa/… linkleri otomatik düzeltilir.
          </p>
          {!effectiveInstitutionId ? (
            <p className="text-sm text-slate-500">Önce kurum seçin.</p>
          ) : legalLoading ? (
            <Loader2 className="w-6 h-6 animate-spin text-violet-600" />
          ) : (
            <div className="space-y-3">
              <div>
                <label className="text-xs text-slate-500">KVKK metni linki</label>
                <input
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono dark:bg-slate-950 dark:border-slate-600"
                  value={legalKvkkUrl}
                  onChange={(e) => setLegalKvkkUrl(e.target.value)}
                  placeholder={`Boş = ${VELI_KAYIT_KVKK_DOC_HREF}`}
                />
                <p className="mt-0.5 text-[10px] text-slate-400">
                  Velide açılacak: {kvkkDocHref}
                </p>
              </div>
              <div>
                <label className="text-xs text-slate-500">Satış sözleşmesi linki</label>
                <input
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono dark:bg-slate-950 dark:border-slate-600"
                  value={legalSatisUrl}
                  onChange={(e) => setLegalSatisUrl(e.target.value)}
                  placeholder={`Boş = ${VELI_KAYIT_SATIS_ONBILGI_DOC_HREF}`}
                />
                <p className="mt-0.5 text-[10px] text-slate-400">
                  Velide açılacak: {satisDocHref}
                </p>
                <p className="mt-1 text-[10px] text-slate-500">
                  Kullanıcı sözleşmesi (veli formunda otomatik):{' '}
                  <a
                    href={VELI_KAYIT_KULLANICI_DOC_HREF}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline"
                  >
                    {VELI_KAYIT_KULLANICI_DOC_HREF}
                  </a>
                </p>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={legalSaving}
                  onClick={() => void saveInstitutionLegalLinks()}
                  className="inline-flex items-center gap-2 rounded-xl bg-violet-700 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-600 disabled:opacity-60"
                >
                  {legalSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  Linkleri kaydet
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void copyText(
                      absoluteVeliLegalDocUrl(legalSatisUrl, VELI_KAYIT_SATIS_ONBILGI_DOC_HREF),
                      'Satış linki kopyalandı.'
                    )
                  }
                  className="inline-flex items-center gap-2 rounded-xl border border-violet-300 bg-violet-50 px-4 py-2 text-sm font-semibold text-violet-900 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-100"
                >
                  <Copy className="w-4 h-4" />
                  Satış linkini kopyala
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void copyText(
                      absoluteVeliLegalDocUrl(legalKvkkUrl, VELI_KAYIT_KVKK_DOC_HREF),
                      'KVKK linki kopyalandı.'
                    )
                  }
                  className="inline-flex items-center gap-2 rounded-xl border border-violet-300 bg-violet-50 px-4 py-2 text-sm font-semibold text-violet-900 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-100"
                >
                  <Copy className="w-4 h-4" />
                  KVKK linkini kopyala
                </button>
                <a
                  href={satisDocHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-semibold text-violet-800 underline dark:text-violet-200"
                >
                  Satış metnini önizle
                </a>
                <a
                  href={kvkkDocHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-semibold text-violet-800 underline dark:text-violet-200"
                >
                  KVKK metnini önizle
                </a>
              </div>
            </div>
          )}
          </div>
          ) : null}
        </section>
        ) : null}

        {isInstitutionAdmin ? (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900 overflow-hidden">
          <button
            type="button"
            className="w-full flex items-center justify-between gap-3 p-5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50"
            onClick={() => setPresetsSectionOpen((o) => !o)}
          >
            <div>
              <h2 className="text-lg font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-amber-600" />
                Sınıf &amp; sözleşme şablonları
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {presets.length} şablon · program içeriği linki
              </p>
            </div>
            {presetsSectionOpen ? (
              <ChevronUp className="w-5 h-5 shrink-0 text-slate-600" />
            ) : (
              <ChevronDown className="w-5 h-5 shrink-0 text-slate-600" />
            )}
          </button>
          {presetsSectionOpen ? (
          <div className="px-5 pb-5 border-t border-slate-100 dark:border-slate-700">
          <p className="text-xs text-slate-500 mb-4 mt-4">
            Sitede zaten yayınladığınız program içeriğinin adresini yapıştırın. Veli kayıt formunda programı
            incelemek isteyen veli bu linke tıklar. KVKK ve satış metinleri üstteki kurum ayarından gelir.
          </p>
          {!effectiveInstitutionId ? (
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {isSuper
                ? 'Şablon eklemek veya listelemek için sayfanın üstündeki Kurum listesinden bir kurum seçin.'
                : 'Kullanıcınıza kurum atanmamış; yöneticiden kurum bağlantısı isteyin.'}
            </p>
          ) : loadingPresets ? (
            <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
          ) : (
            <>
              <div className="rounded-xl border border-slate-100 dark:border-slate-700 overflow-hidden mb-4">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-800/80 text-left text-xs text-slate-500 uppercase tracking-wide">
                      <th className="px-3 py-2 font-semibold">Sınıf</th>
                      <th className="px-3 py-2 font-semibold">Program</th>
                      <th className="px-3 py-2 font-semibold min-w-[120px]">Program içeriği</th>
                      <th className="px-3 py-2 w-28" />
                    </tr>
                  </thead>
                  <tbody>
                    {presets.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-6 text-center text-slate-500">
                          Henüz şablon yok. Aşağıdan ekleyin.
                        </td>
                      </tr>
                    ) : (
                      presets.map((p) => (
                        <tr key={p.id} className="border-t border-slate-100 dark:border-slate-700">
                          <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-100">{p.sinif}</td>
                          <td className="px-3 py-2 text-slate-700 dark:text-slate-300">{p.program_adi}</td>
                          <td className="px-3 py-2">
                            {resolveOptionalDocUrl(p.program_icerik_url) ? (
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
                                onClick={() =>
                                  void copyText(
                                    absoluteVeliLegalDocUrl(
                                      p.program_icerik_url || '',
                                      resolveOptionalDocUrl(p.program_icerik_url) || ''
                                    ),
                                    'Program içeriği linki kopyalandı.'
                                  )
                                }
                              >
                                <Copy className="w-3 h-3" />
                                Kopyala
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex gap-1 justify-end">
                              <button
                                type="button"
                                className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Düzenle"
                                onClick={() => startEditPreset(p)}
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                                title="Sil"
                                onClick={() => void removePreset(p.id)}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 items-end">
                <div>
                  <label className="text-xs text-slate-500">Sınıf</label>
                  <select
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                    value={presetSinif}
                    onChange={(e) => setPresetSinif(e.target.value)}
                  >
                    <option value="">— Seçin —</option>
                    {CLASS_LEVELS.map((lvl) => (
                      <option key={String(lvl.value)} value={String(lvl.value)}>
                        {lvl.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-slate-500">Program adı</label>
                  <input
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                    value={presetProgram}
                    onChange={(e) => setPresetProgram(e.target.value)}
                    placeholder="ör. LGS Hazırlık Paketi"
                    list="veli-preset-program-suggestions"
                  />
                  <datalist id="veli-preset-program-suggestions">
                    {VELI_KAYIT_PROGRAM_SECENEKLERI.map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                </div>
              </div>
              <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50/40 p-3 dark:border-blue-900/50 dark:bg-blue-950/20">
                <label className="text-xs text-slate-500">Program içeriği linki</label>
                <input
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono dark:bg-slate-950 dark:border-slate-600"
                  value={presetProgramIcerikUrl}
                  onChange={(e) => setPresetProgramIcerikUrl(e.target.value)}
                  placeholder="ör. https://siteniz.com/programlar/lgs veya /programlar/lgs"
                />
                <p className="mt-1 text-[10px] text-slate-400">
                  Veli kayıt formunda gösterilir. Boş bırakırsanız link çıkmaz.
                  {presetProgramIcerikHref ? (
                    <>
                      {' '}
                      Önizle:{' '}
                      <a
                        href={presetProgramIcerikHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-700 underline dark:text-blue-300"
                      >
                        {presetProgramIcerikHref}
                      </a>
                    </>
                  ) : null}
                </p>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void savePreset()}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-800 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-white"
                >
                  {editingPresetId ? <Pencil className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  {editingPresetId ? 'Şablonu güncelle' : 'Şablon ekle'}
                </button>
                {editingPresetId ? (
                  <button type="button" onClick={cancelEditPreset} className="text-sm text-slate-600 underline">
                    İptal
                  </button>
                ) : null}
              </div>
            </>
          )}
          </div>
          ) : null}
        </section>
        ) : null}

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <h2 className="text-lg font-semibold text-slate-800 dark:text-slate-100 mb-2">Yeni kayıt</h2>
          <p className="text-xs text-slate-500 mb-4">
            Veli linki oluşturun. Kayıt formu modunda veli bilgilerini gönderir; ücreti siz{' '}
            <strong>Kayıtlar</strong> listesinde girip imzaya açarsınız. Doğrudan imza modunda ücreti burada girersiniz.
          </p>

          <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50/90 p-3 dark:border-blue-900 dark:bg-blue-950/40">
            <label className="flex items-start gap-2 text-sm text-slate-800 dark:text-slate-100 cursor-pointer">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 shrink-0 rounded border-slate-400"
                checked={ogrenciOnceKayitFormu}
                onChange={(e) => setOgrenciOnceKayitFormu(e.target.checked)}
              />
              <span>
                <strong>Önce veli kayıt formunu doldursun</strong> — veli linkinde öğrenci/veli bilgileri, program,
                KVKK ve satış onayı istenir. Veli gönderdikten sonra kayıt kurumda görünür; listeden ücret ve taksiti
                girip <strong>Kaydet ve veliye imzaya aç</strong> ile e-sözleşme açılır (aynı link). Öğrenci/veli adını
                burada boş bırakabilirsiniz. İşareti kaldırırsanız veli doğrudan sözleşmeyi görür ve imzalar; ücreti
                aşağıda girmeniz gerekir.
              </span>
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="text-xs text-slate-500">Sınıf</label>
              <select
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                value={sinif}
                onChange={(e) => setSinif(e.target.value)}
              >
                <option value="">— Seçin —</option>
                {CLASS_LEVELS.map((lvl) => (
                  <option key={String(lvl.value)} value={String(lvl.value)}>
                    {lvl.label}
                  </option>
                ))}
              </select>
            </div>

            {presets.length > 0 ? (
              <div className="sm:col-span-2">
                <label className="text-xs text-slate-500">Programlar (şablondan, birden fazla seçilebilir)</label>
                <div className="mt-2 flex flex-wrap gap-2">
                  {presets.map((p) => {
                    const checked = selectedPresetIds.includes(p.id);
                    return (
                      <label
                        key={p.id}
                        className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs cursor-pointer ${
                          checked
                            ? 'border-blue-400 bg-blue-50 text-blue-900 dark:border-blue-700 dark:bg-blue-950/40 dark:text-blue-100'
                            : 'border-slate-200 bg-white text-slate-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 rounded"
                          checked={checked}
                          onChange={() => togglePresetSelection(p.id)}
                        />
                        <span>
                          {p.sinif} — {p.program_adi}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="sm:col-span-2">
              <label className="text-xs text-slate-500">Ek program adı (isteğe bağlı)</label>
              <input
                className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                value={veliProgramCustom}
                onChange={(e) => {
                  const v = e.target.value;
                  setVeliProgramCustom(v);
                  if (isMaarifVeliProgram(v)) setSinif('TYT-Maarif');
                }}
                placeholder="Şablonda yoksa tek satır program adı"
                list="veli-kayit-program-suggestions"
              />
              <datalist id="veli-kayit-program-suggestions">
                {VELI_KAYIT_PROGRAM_SECENEKLERI.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
              {resolvedProgramAdi() ? (
                <p className="mt-1 text-[11px] text-slate-500">
                  Kayıtta görünecek program: <strong>{resolvedProgramAdi()}</strong>
                </p>
              ) : null}
            </div>

            <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3 dark:border-amber-900 dark:bg-amber-950/20">
              <label className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                Program açıklaması (isteğe bağlı)
              </label>
              <p className="text-[11px] text-amber-800/80 dark:text-amber-200/70">
                Bu öğrenciye özel durum: yalnız bazı dersleri alıyorsa, derse farklı bir tarihte başlıyorsa vb.
                Veli kayıt formunda ve sözleşmede görünür.
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {['Sadece sayısal dersler', 'Sadece sözel dersler', 'Sadece matematik', 'Sadece fen bilimleri'].map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setProgramAciklama((prev) => (prev.trim() ? `${prev.trim()}\n${t}` : t))}
                    className="rounded-full border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                  >
                    + {t}
                  </button>
                ))}
              </div>
              <textarea
                rows={3}
                className="mt-2 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                value={programAciklama}
                onChange={(e) => setProgramAciklama(e.target.value)}
                maxLength={1000}
                placeholder="ör. Sadece sayısal dersler (matematik, fizik, kimya, biyoloji). Derslere 15 Aralık'ta başlayacak."
              />
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <label className="text-[11px] text-slate-600 dark:text-slate-300">
                  Derse başlama tarihi
                  <input
                    type="date"
                    className="mt-1 block rounded-lg border px-3 py-1.5 text-sm dark:bg-slate-950 dark:border-slate-600"
                    value={baslangic}
                    onChange={(e) => setBaslangic(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const d = baslangic ? new Date(`${baslangic}T12:00:00`) : null;
                    if (!d || Number.isNaN(d.getTime())) return;
                    const t = `Derslere ${d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })} tarihinde başlayacak.`;
                    setProgramAciklama((prev) => (prev.trim() ? `${prev.trim()}\n${t}` : t));
                  }}
                  className="rounded-lg border border-amber-300 bg-white px-2 py-1.5 text-[11px] font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
                >
                  Başlangıç tarihini açıklamaya yaz
                </button>
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="text-xs text-slate-500">Öğrenci / kullanıcıdan doldur</label>
              {loadingFillStudents ? (
                <Loader2 className="mt-2 w-5 h-5 animate-spin text-blue-600" />
              ) : (
                <select
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={fillPick}
                  onChange={(e) => {
                    const v = e.target.value;
                    setFillPick(v);
                    if (!v) return;
                    if (v.startsWith('s:')) {
                      const id = v.slice(2);
                      const s = fillStudents.find((x) => x.id === id);
                      if (!s) return;
                      const o = splitAdSoyad(s.name);
                      const pv = splitAdSoyad(s.parent_name || '');
                      setOgrenciAd(o.ad);
                      setOgrenciSoyad(o.soyad);
                      setVeliAd(pv.ad);
                      setVeliSoyad(pv.soyad);
                      setTelefon(String(s.parent_phone || s.phone || '').trim());
                      setSinif(s.class_level != null && s.class_level !== '' ? String(s.class_level) : '');
                      return;
                    }
                    if (v.startsWith('u:')) {
                      const id = v.slice(2);
                      const u = fillUserStudents.find((x) => x.id === id);
                      if (!u) return;
                      const o = splitAdSoyad(u.name);
                      setOgrenciAd(o.ad);
                      setOgrenciSoyad(o.soyad);
                      setTelefon(String(u.phone || '').trim());
                      setVeliAd('');
                      setVeliSoyad('');
                      setSinif('');
                    }
                  }}
                >
                  <option value="">— Elle girin veya listeden seçin —</option>
                  {fillStudents.length > 0 ? (
                    <optgroup label="Öğrenci kartı (students)">
                      {fillStudents.map((s) => (
                        <option key={`s:${s.id}`} value={`s:${s.id}`}>
                          {s.name}
                          {s.class_level != null && s.class_level !== '' ? ` (${s.class_level})` : ''}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  {fillUserStudents.length > 0 ? (
                    <optgroup label="Platform öğrenci (users)">
                      {fillUserStudents.map((u) => (
                        <option key={`u:${u.id}`} value={`u:${u.id}`}>
                          {u.name}
                          {u.email ? ` · ${u.email}` : ''}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                </select>
              )}
              <p className="mt-1 text-[11px] text-slate-500">
                Kart seçilirse veli alanları da dolar ve <code className="rounded bg-slate-100 px-0.5 dark:bg-slate-800">student_id</code> kaydedilir.
                Yalnızca <strong>users</strong> hesabı seçilirse öğrenci adı ve telefon gelir; veli bilgisini elle girin — kayıtta{' '}
                <code className="rounded bg-slate-100 px-0.5 dark:bg-slate-800">ogrenci_user_id</code> saklanır.
              </p>
            </div>

            <div>
              <label className="text-xs text-slate-500">Öğrenci adı (isteğe bağlı)</label>
              <input
                className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                value={ogrenciAd}
                onChange={(e) => setOgrenciAd(e.target.value)}
              />
            </div>
            <div>
              <label className="text-xs text-slate-500">Öğrenci soyadı</label>
              <input
                className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                value={ogrenciSoyad}
                onChange={(e) => setOgrenciSoyad(e.target.value)}
              />
            </div>
            <div>
              <label className="text-xs text-slate-500">Veli adı</label>
              <input
                className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                value={veliAd}
                onChange={(e) => setVeliAd(e.target.value)}
              />
            </div>
            <div>
              <label className="text-xs text-slate-500">Veli soyadı</label>
              <input
                className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                value={veliSoyad}
                onChange={(e) => setVeliSoyad(e.target.value)}
              />
            </div>
            <div>
              <label className="text-xs text-slate-500">Telefon</label>
              <input
                className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                value={telefon}
                onChange={(e) => setTelefon(e.target.value)}
              />
            </div>
            <div>
              <label className="text-xs text-slate-500">Adres</label>
              <input
                className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                value={adres}
                onChange={(e) => setAdres(e.target.value)}
              />
            </div>
            <div>
              <label className="text-xs text-slate-500">Başlangıç</label>
              <input
                type="date"
                className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                value={baslangic}
                onChange={(e) => setBaslangic(e.target.value)}
              />
            </div>
            <div>
              <label className="text-xs text-slate-500">Bitiş</label>
              <input
                type="date"
                className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                value={bitis}
                onChange={(e) => setBitis(e.target.value)}
              />
            </div>

            {!ogrenciOnceKayitFormu ? (
              <>
                <div>
                  <label className="text-xs text-slate-500">Para birimi</label>
                  <select
                    className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                    value={paraBirimi}
                    onChange={(e) => setParaBirimi(e.target.value as ParaBirimi)}
                  >
                    {PARA_BIRIMI_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-slate-500">Ücret (zorunlu)</label>
                  <input
                    type="number"
                    min={1}
                    className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                    value={ucret}
                    onChange={(e) => setUcret(Number(e.target.value))}
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-500">Peşinat (ödendi)</label>
                  <input
                    type="number"
                    min={0}
                    max={ucret}
                    className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                    value={pesinat}
                    onChange={(e) => setPesinat(Math.max(0, Math.min(Number(e.target.value) || 0, ucret)))}
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Kalan tutar: <strong>{Math.max(0, ucret - pesinat)}</strong>
                    {taksitSayisi > 0
                      ? ` · ${taksitSayisi} taksit · ~${Math.round(Math.max(0, ucret - pesinat) / taksitSayisi)}/taksit`
                      : ''}
                  </p>
                </div>
                <div>
                  <label className="text-xs text-slate-500">Taksit sayısı</label>
                  <input
                    type="number"
                    min={1}
                    max={48}
                    className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                    value={taksitSayisi}
                    onChange={(e) => setTaksitSayisi(Number(e.target.value))}
                  />
                </div>
                <TaksitPlanEditor
                  taksitSayisi={taksitSayisi}
                  ucret={Math.max(0, ucret - pesinat)}
                  paraBirimi={paraBirimi}
                  vadeler={taksitVadeleri}
                  tutarlar={taksitTutarlari}
                  onVadelerChange={setTaksitVadeleri}
                  onTutarlarChange={setTaksitTutarlari}
                  onResetMonthly={() => setTaksitVadeleri(defaultTaksitVadeleri(taksitSayisi))}
                  onResetEqualSplit={() =>
                    setTaksitTutarlari(splitTaksitTutarlari(Math.max(0, ucret - pesinat), taksitSayisi))
                  }
                />
              </>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => void submit()}
            className="mt-5 w-full sm:w-auto rounded-xl bg-gradient-to-r from-blue-700 to-red-600 px-6 py-3 text-sm font-bold text-white shadow-md hover:opacity-95"
          >
            {ogrenciOnceKayitFormu
              ? 'Kayıt formu linkini oluştur ve kopyala'
              : 'E-imza linkini oluştur ve kopyala'}
          </button>

          {lastCreatedLink ? (
            <div className="mt-4 rounded-xl border border-emerald-300 bg-emerald-50/90 p-4 dark:border-emerald-800 dark:bg-emerald-950/30">
              <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-100 flex items-center gap-2">
                <Link2 className="w-4 h-4" />
                Veli mesajı (kurum adı + link — veliye bunu gönderin)
              </p>
              <div className="mt-2 flex flex-wrap gap-2 items-stretch">
                <textarea
                  readOnly
                  rows={4}
                  value={formatVeliKayitShareMessage({
                    kurumAdi: headerKurumAdi || institution?.name?.trim() || 'Kurum',
                    url: lastCreatedLink,
                    kayitFormuMu: ogrenciOnceKayitFormu,
                    ogrenciAdi: `${ogrenciAd.trim()} ${ogrenciSoyad.trim()}`.trim()
                  })}
                  className="min-w-0 flex-1 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs text-slate-800 dark:bg-slate-950 dark:border-emerald-900 whitespace-pre-wrap"
                  onFocus={(e) => e.target.select()}
                />
                <button
                  type="button"
                  onClick={() =>
                    void copyText(
                      lastCreatedLink,
                      'Veli e-imza linki panoya kopyalandı — giriş gerekmez.'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400 bg-white px-3 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 dark:bg-slate-900 dark:hover:bg-emerald-950"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Linki kopyala
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void copyText(
                      formatVeliKayitShareMessage({
                        kurumAdi: headerKurumAdi || institution?.name?.trim() || 'Kurum',
                        url: lastCreatedLink,
                        kayitFormuMu: ogrenciOnceKayitFormu,
                        ogrenciAdi: `${ogrenciAd.trim()} ${ogrenciSoyad.trim()}`.trim()
                      }),
                      'Veli mesajı panoya kopyalandı.'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-100"
                >
                  Mesaj
                </button>
                <a
                  href={lastCreatedLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-600"
                >
                  Aç
                </a>
              </div>
            </div>
          ) : null}
        </section>

        {kapsama ? (
          <section
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900"
            data-test="sozlesme-kapsama"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-slate-800 dark:text-slate-100">
                Sözleşme kapsamı{' '}
                <span
                  className={`text-sm font-normal ${
                    kapsama.eksik_toplam > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  ({kapsama.sozlesmeli} / {kapsama.sinifta_tanimli - kapsama.kapsam_disi} öğrenci)
                </span>
              </h2>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => void kapsamaYukle()}
                  disabled={kapsamaYukleniyor}
                  className="text-xs font-semibold text-blue-700 hover:underline disabled:opacity-50 dark:text-blue-300"
                >
                  {kapsamaYukleniyor ? 'Yenileniyor…' : 'Yenile'}
                </button>
                {kapsama.eksik_toplam > 0 ? (
                  <button
                    type="button"
                    onClick={() => setKapsamaAcik((v) => !v)}
                    className="text-xs font-semibold text-slate-600 hover:underline dark:text-slate-300"
                    data-test="kapsama-ac-kapa"
                  >
                    {kapsamaAcik ? 'Listeyi kapat' : `Eksik ${kapsama.eksik_toplam} öğrenciyi gör`}
                  </button>
                ) : null}
              </div>
            </div>

            {kapsama.eksik_toplam === 0 ? (
              <p className="mt-2 text-sm text-emerald-700 dark:text-emerald-300">
                Sınıflarda tanımlı tüm öğrencilerin sözleşmesi var.
                {kapsama.kapsam_disi > 0
                  ? ` (${kapsama.kapsam_disi} ayrılmış/pasif öğrenci kapsam dışı sayıldı.)`
                  : ''}
              </p>
            ) : (
              <>
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  <div className="rounded-xl border border-red-200 bg-red-50 p-3 dark:border-red-900/50 dark:bg-red-950/20">
                    <p className="text-[11px] font-semibold text-red-800 dark:text-red-200">Sözleşmesi yok</p>
                    <p className="text-xl font-bold text-red-900 dark:text-red-100">{kapsama.eksik_toplam}</p>
                  </div>
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 dark:border-amber-900/50 dark:bg-amber-950/20">
                    <p className="text-[11px] font-semibold text-amber-900 dark:text-amber-100">
                      Taksiti var, sözleşmesi yok
                    </p>
                    <p className="text-xl font-bold text-amber-900 dark:text-amber-100">
                      {kapsama.taksiti_var_sozlesmesiz}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/40">
                    <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">Kapsam dışı</p>
                    <p className="text-xl font-bold text-slate-800 dark:text-slate-100">{kapsama.kapsam_disi}</p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">ayrılmış / pasif</p>
                  </div>
                </div>

                {kapsamaAcik ? (
                  <ul className="mt-3 max-h-80 space-y-1 overflow-y-auto" data-test="kapsama-listesi">
                    {kapsama.eksik.map((e) => (
                      <li
                        key={e.student_id}
                        className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1 text-sm last:border-0 dark:border-slate-700"
                      >
                        <span className="text-slate-800 dark:text-slate-100">
                          {e.name}
                          {e.class_level ? (
                            <span className="ml-1 text-xs text-slate-500 dark:text-slate-400">· {e.class_level}</span>
                          ) : null}
                        </span>
                        <span className="flex items-center gap-1">
                          {e.taksiti_var ? (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                              taksiti var
                            </span>
                          ) : e.odemesi_var ? (
                            <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-900">
                              ödemesi var
                            </span>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                  Sözleşmeler otomatik oluşturulmaz: ücret, taksit ve veli beyanı gerektirir. Yukarıdaki
                  <strong> Yeni kayıt</strong> alanından öğrenciyi seçip sözleşmeyi açın; liste her
                  yenilemede azalır.
                </p>
              </>
            )}
          </section>
        ) : null}

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-semibold text-slate-800 dark:text-slate-100">
              Kayıtlar{' '}
              {rows.length > 0 ? (
                <span className="text-sm font-normal text-slate-500" data-test="kayit-sayaci">
                  ({filtreAktif ? `${filtrelenmisRows.length} / ${rows.length}` : rows.length})
                </span>
              ) : null}
            </h2>
            <button type="button" onClick={() => void load()} className="text-xs text-blue-700 font-semibold hover:underline">
              Yenile
            </button>
          </div>
          <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_auto_auto_auto_auto_auto]" data-test="veli-filtreleri">
            <input
              value={filtreArama}
              onChange={(e) => setFiltreArama(e.target.value)}
              placeholder="Öğrenci, veli, telefon veya sözleşme no…"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-900 sm:col-span-2 lg:col-span-1"
              data-test="veli-arama"
            />
            <select
              value={filtreSinif}
              onChange={(e) => setFiltreSinif(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900"
              data-test="veli-sinif-filtresi"
              aria-label="Sınıf"
            >
              <option value="">Tüm sınıflar</option>
              {sinifSecenekleri.map((x) => (
                <option key={x.ad} value={x.ad}>{x.ad} ({x.adet})</option>
              ))}
            </select>
            <select
              value={filtreSube}
              onChange={(e) => setFiltreSube(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900"
              data-test="veli-sube-filtresi"
              aria-label="Şube"
            >
              <option value="">Tüm şubeler</option>
              {subeSecenekleri.map((x) => (
                <option key={x.ad} value={x.ad}>{x.ad} ({x.adet})</option>
              ))}
            </select>
            <select
              value={filtreDurum}
              onChange={(e) => setFiltreDurum(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900"
              data-test="veli-durum-filtresi"
            >
              <option value="">Tüm durumlar</option>
              <option value="signed">İmzalandı</option>
              <option value="draft">İmza bekliyor</option>
            </select>
            {faturalar ? (
              <select
                value={filtreFatura}
                onChange={(e) => setFiltreFatura(e.target.value)}
                className="rounded-lg border border-slate-300 px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900"
                data-test="veli-fatura-filtresi"
                aria-label="Fatura"
              >
                <option value="">Tüm faturalar</option>
                <option value="kesilmedi">Faturası kesilmeyenler</option>
                <option value="kesildi">Faturası kesilenler</option>
              </select>
            ) : null}
            <button
              type="button"
              onClick={() => { setFiltreArama(''); setFiltreSinif(''); setFiltreSube(''); setFiltreDurum(''); setFiltreFatura(''); }}
              disabled={!filtreAktif}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 disabled:opacity-40 dark:border-slate-600"
            >
              Temizle
            </button>
          </div>
          <p className="text-xs text-slate-500 mb-3">Satıra tıklayarak detayları ve işlemleri açın.</p>
          {loading ? <Loader2 className="w-6 h-6 animate-spin text-blue-600" /> : null}
          {!loading && rows.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">Henüz kayıt yok.</p>
          ) : null}
          {!loading && rows.length > 0 && filtrelenmisRows.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">
              Bu filtrelere uyan kayıt yok.
            </p>
          ) : null}
          <ul className="space-y-3">
            {filtrelenmisRows.map((r) => {
              const expanded = expandedKayitId === r.id;
              const phase = kayitFormPhase(r);
              const displayAd = [r.ogrenci_ad, r.ogrenci_soyad].map((x) => String(x || '').trim()).filter(Boolean).join(' ');
              const displayLabel =
                displayAd ||
                (phase === 'needs_form' ? 'Kayıt formu bekleniyor' : '(İsim henüz yok)');
              return (
              <li
                key={r.id}
                className="rounded-xl border border-slate-100 bg-slate-50/80 text-sm dark:border-slate-700 dark:bg-slate-800/50 overflow-hidden"
              >
                <div className="flex items-center">
                <button
                  type="button"
                  className="min-w-0 flex-1 flex items-center justify-between gap-3 p-4 text-left hover:bg-slate-100/80 dark:hover:bg-slate-800/80"
                  onClick={() => setExpandedKayitId(expanded ? null : r.id)}
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {displayLabel}
                    </p>
                    <p className="text-xs text-slate-500 truncate">
                      {[
                        r.program_adi,
                        r.sinif && `Sınıf ${r.sinif}`,
                        phase === 'awaiting_admin_price' ? 'Form gönderildi' : null,
                        r.contract_number
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {kayitRowStatusBadge(r)}
                    {expanded ? (
                      <ChevronUp className="w-4 h-4 text-slate-500" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500" />
                    )}
                  </div>
                </button>
                {faturalar && parentContractRowSigned(r) ? (
                  <div className="shrink-0 pr-3">
                    <FaturaEtiketi
                      durum={faturaDurumu(r, faturaMap.get(r.id) || [])}
                      row={r}
                      faturalar={faturaMap.get(r.id) || []}
                      onClick={() => setFaturaRow(r)}
                    />
                  </div>
                ) : null}
                </div>
                {expanded ? (
                <div className="px-4 pb-4 border-t border-slate-200/80 dark:border-slate-700">
                <div className="flex flex-wrap items-start justify-between gap-2 pt-3">
                  <div>
                    <p className="text-xs text-slate-500">
                      Veli: {r.veli_ad} {r.veli_soyad} · {r.telefon}
                    </p>
                    <p className="text-xs font-mono text-slate-600 mt-1">{r.contract_number}</p>
                    <p className="text-xs text-slate-500 mt-1">
                      {r.sozlesme_basligi ? (
                        <span className="font-medium text-slate-700 dark:text-slate-300">{r.sozlesme_basligi} · </span>
                      ) : null}
                      {r.program_adi ? `${r.program_adi} · ` : ''}Sınıf: {r.sinif} · {r.haftalik_ders_saati} sa/hafta ·{' '}
                      {formatUcretWithCurrency(r.ucret, r.para_birimi)} · {r.taksit_sayisi ?? 1} taksit · Kod: {r.kurum_kodu}
                      {r.student_id ? (
                        <span className="block mt-0.5 text-[11px] font-mono text-slate-500">
                          Öğrenci kartı: {r.student_id.slice(0, 8)}…
                        </span>
                      ) : null}
                      {linkedStudentUserId(r) ? (
                        <span className="block mt-0.5 text-[11px] font-mono text-slate-500">
                          Kullanıcı (users): {linkedStudentUserId(r).slice(0, 8)}…
                        </span>
                      ) : null}
                    </p>
                    {muhasebeOzetFromRow(r) ? (
                      <div className="mt-2 space-y-1.5 rounded-lg border border-slate-200 bg-white/80 p-2 text-[11px] text-slate-700 dark:border-slate-600 dark:bg-slate-900/60 dark:text-slate-200">
                        <p className="font-semibold text-slate-800 dark:text-slate-100">Muhasebe / aktarım özeti</p>
                        <p className="whitespace-pre-wrap break-words">{muhasebeOzetFromRow(r)}</p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                            onClick={() => void navigator.clipboard.writeText(muhasebeOzetFromRow(r))}
                          >
                            <Copy className="w-3 h-3" /> Özeti kopyala
                          </button>
                          {canOpenUserManagement ? (
                            <a
                              href={
                                typeof window !== 'undefined' &&
                                parentContractRowSigned(r) &&
                                !linkedStudentUserId(r) &&
                                epostaFromKayitJson(r).includes('@')
                                  ? buildVeliSignedUserManagementPrefillUrl(r, window.location.origin) ||
                                    `${window.location.origin}/user-management`
                                  : `${window.location.origin}/user-management`
                              }
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-900 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-100"
                            >
                              <UserCog className="w-3 h-3" /> Kullanıcı yönetimi
                            </a>
                          ) : (
                            (() => {
                              const prefill =
                                typeof window !== 'undefined' &&
                                parentContractRowSigned(r) &&
                                !linkedStudentUserId(r) &&
                                epostaFromKayitJson(r).includes('@')
                                  ? buildVeliSignedUserManagementPrefillUrl(r, window.location.origin)
                                  : null;
                              if (prefill) {
                                return (
                                  <button
                                    type="button"
                                    className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
                                    onClick={() => void navigator.clipboard.writeText(prefill)}
                                  >
                                    <Copy className="w-3 h-3" /> Yöneticiye kullanıcı linki kopyala
                                  </button>
                                );
                              }
                              return (
                                <span className="self-center text-[10px] text-slate-500 dark:text-slate-400">
                                  Öğrenci girişi yönetici tarafından açılır.
                                </span>
                              );
                            })()
                          )}
                        </div>
                      </div>
                    ) : null}
                    {kayitFormPhase(r) === 'awaiting_admin_price' && priceDrafts[r.id] ? (
                      <div className="mt-2 rounded-lg border border-violet-300 bg-violet-50/80 p-3 text-[11px] dark:border-violet-800 dark:bg-violet-950/30">
                        <p className="font-semibold text-violet-950 dark:text-violet-100 mb-2">
                          Kayıt formu tamam — ücret ve ödeme şeklini girin
                        </p>
                        <p className="text-[10px] text-violet-800/90 dark:text-violet-200/90 mb-2">
                          Veli beyanı:{' '}
                          <strong>{odemeTercihiVeliLabel(odemeTercihiVeliFromKayitJson(kayitJsonRecord(r)))}</strong>
                        </p>
                        <div className="mb-2">
                          <label className="text-[10px] text-slate-500">Ödeme şekli</label>
                          <select
                            className="mt-0.5 w-full rounded border px-2 py-1 text-xs dark:bg-slate-950 dark:border-slate-600"
                            value={priceDrafts[r.id].odemeSekli}
                            onChange={(e) =>
                              patchPriceDraft(r.id, { odemeSekli: e.target.value as OdemeSekli })
                            }
                          >
                            {ODEME_SEKLI_OPTIONS.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                          <p className="mt-0.5 text-[10px] text-slate-500">
                            {ODEME_SEKLI_OPTIONS.find((o) => o.value === priceDrafts[r.id].odemeSekli)?.hint}
                          </p>
                        </div>
                        {priceDrafts[r.id].odemeSekli === 'kredi_karti_tek' ? (
                          <label className="flex items-center gap-2 mb-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={priceDrafts[r.id].kkTahsilEdildi}
                              onChange={(e) =>
                                patchPriceDraft(r.id, { kkTahsilEdildi: e.target.checked })
                              }
                            />
                            Kredi kartından tahsil edildi
                          </label>
                        ) : null}
                        <div className="grid gap-2 sm:grid-cols-3 mb-2">
                          <div>
                            <label className="text-[10px] text-slate-500">Para birimi</label>
                            <select
                              className="mt-0.5 w-full rounded border px-2 py-1 text-xs dark:bg-slate-950 dark:border-slate-600"
                              value={priceDrafts[r.id].paraBirimi}
                              onChange={(e) =>
                                patchPriceDraft(r.id, { paraBirimi: e.target.value as ParaBirimi })
                              }
                            >
                              {PARA_BIRIMI_OPTIONS.map((o) => (
                                <option key={o.value} value={o.value}>
                                  {o.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-500">Toplam ücret</label>
                            <input
                              type="number"
                              min={1}
                              className="mt-0.5 w-full rounded border px-2 py-1 text-xs dark:bg-slate-950 dark:border-slate-600"
                              value={priceDrafts[r.id].ucret}
                              onChange={(e) =>
                                patchPriceDraft(r.id, { ucret: Math.max(0, Number(e.target.value) || 0) })
                              }
                            />
                          </div>
                          {priceDrafts[r.id].odemeSekli !== 'kredi_karti_tek' ? (
                          <div>
                            <label className="text-[10px] text-slate-500">Taksit sayısı</label>
                            <input
                              type="number"
                              min={1}
                              max={48}
                              className="mt-0.5 w-full rounded border px-2 py-1 text-xs dark:bg-slate-950 dark:border-slate-600"
                              value={priceDrafts[r.id].taksitSayisi}
                              onChange={(e) =>
                                patchPriceDraft(r.id, {
                                  taksitSayisi: Math.max(1, Math.min(48, Math.round(Number(e.target.value) || 1)))
                                })
                              }
                            />
                          </div>
                          ) : null}
                        </div>
                        {priceDrafts[r.id].odemeSekli !== 'kredi_karti_tek' ? (
                        <TaksitPlanEditor
                          compact
                          taksitSayisi={priceDrafts[r.id].taksitSayisi}
                          ucret={priceDrafts[r.id].ucret}
                          paraBirimi={priceDrafts[r.id].paraBirimi}
                          vadeler={priceDrafts[r.id].vadeler}
                          tutarlar={priceDrafts[r.id].tutarlar}
                          onVadelerChange={(vadeler) => patchPriceDraft(r.id, { vadeler })}
                          onTutarlarChange={(tutarlar) => patchPriceDraft(r.id, { tutarlar })}
                          onResetMonthly={() =>
                            patchPriceDraft(r.id, {
                              vadeler: defaultTaksitVadeleri(priceDrafts[r.id].taksitSayisi)
                            })
                          }
                          onResetEqualSplit={() =>
                            patchPriceDraft(r.id, {
                              tutarlar: splitTaksitTutarlari(
                                priceDrafts[r.id].ucret,
                                priceDrafts[r.id].taksitSayisi
                              )
                            })
                          }
                        />
                        ) : null}
                        <button
                          type="button"
                          disabled={parentSignRowBusy === `${r.id}:price`}
                          onClick={() => void saveAwaitingAdminPrice(r)}
                          className="mt-2 inline-flex items-center gap-1 rounded-lg bg-violet-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-violet-600 disabled:opacity-50"
                        >
                          {parentSignRowBusy === `${r.id}:price` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          Kaydet ve veliye imzaya aç
                        </button>
                      </div>
                    ) : null}
                    {taksitKartlariFromRow(r).length > 0 ? (
                      <div className="mt-2 rounded-lg border border-slate-200 bg-white/90 p-2 text-[11px] dark:border-slate-600 dark:bg-slate-900/60">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                          <p className="font-semibold text-slate-800 dark:text-slate-100 flex flex-wrap items-center gap-2">
                            Taksit / tahsilat
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${odemeSekliBadgeClass(odemeSekliFromKayitJson(kayitJsonRecord(r)))}`}
                            >
                              {odemeSekliLabel(odemeSekliFromKayitJson(kayitJsonRecord(r)))}
                            </span>
                          </p>
                          {parentContractRowSigned(r) ? (
                            <button
                              type="button"
                              onClick={() => taksitPlaniniAc(r)}
                              className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100"
                              title="Veli imzaladıktan sonra taksit tutarlarını, vadelerini ve sayısını düzenle"
                            >
                              <Pencil className="w-3 h-3" /> Taksitleri düzenle
                            </button>
                          ) : null}
                          {isInstitutionAdmin ? (
                          <Link
                            to="/muhasebe?tab=tahsilat"
                            className="text-[10px] font-semibold text-blue-700 hover:underline dark:text-blue-300"
                          >
                            Aylık tahsilat panosu →
                          </Link>
                          ) : null}
                        </div>
                        <ul className="space-y-1">
                          {taksitKartlariFromRow(r).map((tk, idx) => {
                            const vade = effectiveVadeYmd(tk, r.baslangic_tarihi, idx);
                            const dur = classifyTaksit(vade, Boolean(tk.odendi));
                            const vurgu =
                              dur === 'overdue' && !tk.odendi
                                ? 'text-red-700 dark:text-red-300 font-semibold'
                                : dur === 'due_week' && !tk.odendi
                                  ? 'text-amber-800 dark:text-amber-200'
                                  : 'text-slate-700 dark:text-slate-200';
                            return (
                              <li
                                key={idx}
                                className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1 last:border-0 dark:border-slate-700"
                              >
                                <span className={vurgu}>
                                  {tk.no ?? idx + 1}. taksit ·{' '}
                                  {tk.tutar_tl != null && Number.isFinite(tk.tutar_tl)
                                    ? formatUcretWithCurrency(tk.tutar_tl, r.para_birimi)
                                    : '—'}
                                  {tk.odendi ? (
                                    <span className="ml-1 text-emerald-600 font-semibold dark:text-emerald-400">(tahsil)</span>
                                  ) : dur === 'overdue' ? (
                                    <span className="ml-1 text-red-600 font-semibold dark:text-red-400">(gecikti)</span>
                                  ) : (
                                    <span className="ml-1 text-amber-700 dark:text-amber-300">(bekliyor)</span>
                                  )}
                                  {tk.odendi ? (
                                    <span
                                      className="mt-0.5 block text-[10px] font-normal text-emerald-700 dark:text-emerald-300"
                                      data-test="taksit-tahsil-detay"
                                    >
                                      {hesapEtiketi(tk.odeme_hesap_id) || 'Hesap belirtilmemiş'}
                                      {tk.odendi_tarihi ? ` · ${tk.odendi_tarihi}` : ''}
                                    </span>
                                  ) : null}
                                </span>
                                <div className="flex flex-wrap items-center gap-2">
                                  <label className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
                                    <span className="text-[10px]">Vade</span>
                                    <input
                                      type="date"
                                      className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] dark:bg-slate-950 dark:border-slate-600"
                                      value={vade}
                                      disabled={parentSignRowBusy === `${r.id}:v${idx}`}
                                      onChange={(e) => void updateTaksitVade(r, idx, e.target.value)}
                                    />
                                  </label>
                                <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-600 dark:text-slate-300">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(tk.odendi)}
                                    disabled={parentSignRowBusy === `${r.id}:t${idx}`}
                                    onChange={(e) => void toggleTaksitOdeme(r, idx, e.target.checked)}
                                  />
                                  Ödendi
                                </label>
                                {!tk.odendi ? (
                                  <button
                                    type="button"
                                    disabled={parentSignRowBusy === `${r.id}:h${idx}`}
                                    title="Ödenmemiş taksit için veliye Meta WhatsApp hatırlatması. Tutar otomatik yazılır."
                                    onClick={() => void hatirlatTaksit(r, idx)}
                                    className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100"
                                  >
                                    {parentSignRowBusy === `${r.id}:h${idx}` ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <MessageCircle className="h-3 w-3" />
                                    )}
                                    Hatırlat
                                    {tk.tutar_tl != null && Number.isFinite(tk.tutar_tl)
                                      ? ` · ${formatUcretWithCurrency(tk.tutar_tl, r.para_birimi)}`
                                      : ''}
                                  </button>
                                ) : null}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ) : null}
                    {parentContractRowSigned(r) && !linkedStudentUserId(r) && epostaFromKayitJson(r).includes('@') ? (
                      <div className="mt-2 space-y-2 rounded-lg border border-emerald-200/80 bg-emerald-50/50 p-2 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                        <p className="text-[11px] font-semibold text-emerald-900 dark:text-emerald-100">
                          Öğrenci girişi (yönetici)
                        </p>
                        {(() => {
                          const prefillUrl =
                            typeof window !== 'undefined'
                              ? buildVeliSignedUserManagementPrefillUrl(r, window.location.origin)
                              : null;
                          if (!prefillUrl) return null;
                          return (
                            <div className="flex flex-wrap gap-2">
                              {canOpenUserManagement ? (
                                <a
                                  href={prefillUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-600 bg-emerald-600 px-2 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700 dark:border-emerald-500 dark:bg-emerald-700"
                                >
                                  <UserCog className="w-3 h-3" />
                                  Kullanıcı yönetiminde aç (form dolu)
                                </a>
                              ) : null}
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                                onClick={() => void navigator.clipboard.writeText(prefillUrl)}
                              >
                                <Copy className="w-3 h-3" /> Bağlantıyı kopyala
                              </button>
                              {!canOpenUserManagement ? (
                                <p className="w-full text-[10px] text-amber-900/90 dark:text-amber-200/90">
                                  Giriş hesabı yalnızca yönetici oluşturabilir. Bağlantıyı yöneticinize iletin;
                                  siz açmaya çalışırsanız erişim olmaz.
                                </p>
                              ) : null}
                            </div>
                          );
                        })()}
                        <p className="text-[10px] text-slate-600 dark:text-slate-400">
                          Açılan sayfada öğrenci bilgileri doldurulur; yalnızca şifre (en az 6 karakter) girip
                          kaydedin. İsterseniz aşağıdan otomatik hesap da oluşturabilirsiniz.
                        </p>
                        <button
                          type="button"
                          disabled={parentSignRowBusy === `${r.id}:acc`}
                          onClick={() => void createStudentAccountFromRow(r)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                        >
                          {parentSignRowBusy === `${r.id}:acc` ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <UserCog className="w-3 h-3" />
                          )}
                          Otomatik hesap (geçici şifre)
                        </button>
                      </div>
                    ) : null}
                  </div>
                  <div className="flex flex-col items-stretch gap-2 w-full sm:w-auto sm:min-w-[200px]">
                    <div className="flex flex-wrap gap-2 justify-end">
                      <button
                        type="button"
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-100"
                        title="Velinin tarayıcıda doğrudan açacağı e-imza linkini kopyalar (giriş gerekmez)"
                        onClick={() =>
                          void copyText(
                            fullLink(r),
                            'Veli e-imza linki panoya kopyalandı. WhatsApp’a yapıştırıp gönderin — veli giriş yapmadan açar.'
                          )
                        }
                      >
                        <Copy className="w-3.5 h-3.5" /> Link
                      </button>
                      <button
                        type="button"
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                        title="Kurum adı + link metni"
                        onClick={() =>
                          void copyText(shareMessageForContract(r), 'Veli mesajı panoya kopyalandı.')
                        }
                      >
                        Mesaj
                      </button>
                      <a
                        href={fullLink(r)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                      >
                        <Link2 className="w-3.5 h-3.5" /> Önizle
                      </a>
                      {!parentContractRowSigned(r) ? (
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
                          title="İmzalanmadan önce düzenle"
                          onClick={() => openEditContract(r)}
                        >
                          <Pencil className="w-3.5 h-3.5" /> Düzenle
                        </button>
                      ) : null}
                      {!parentContractRowSigned(r) ? (
                        <button
                          type="button"
                          disabled={pdfRowId === r.id}
                          title="İmza öncesi güncel metin (imza yok)"
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                          onClick={() => void downloadListContractPdf(r)}
                        >
                          {pdfRowId === r.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          PDF (taslak)
                        </button>
                      ) : null}
                      {parentContractRowSigned(r) ? (
                        <button
                          type="button"
                          disabled={pdfRowId === r.id}
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-300 bg-emerald-500 px-2.5 py-1.5 text-xs font-bold text-emerald-950 hover:bg-emerald-400 disabled:opacity-50"
                          onClick={() => void downloadListContractPdf(r)}
                        >
                          {pdfRowId === r.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          PDF
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200"
                        onClick={() => void removeContractRow(r.id)}
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Sil
                      </button>
                    </div>
                  </div>
                </div>
                </div>
                ) : null}
              </li>
            );
            })}
          </ul>
        </section>
      </div>

      {faturaRow ? (
        <SozlesmeFaturaModal
          row={faturaRow}
          faturalar={faturaMap.get(faturaRow.id) || []}
          onEklendi={(f) => setFaturalar((p) => [f, ...(p || [])])}
          onSilindi={(id) => setFaturalar((p) => (p || []).filter((x) => x.id !== id))}
          onKapat={() => setFaturaRow(null)}
        />
      ) : null}

      {odemeModali ? (
        <div
          className="fixed inset-0 z-[210] flex items-start justify-center overflow-y-auto bg-black/50 px-3 py-10 backdrop-blur-sm"
          role="presentation"
          onClick={() => odemeModaliniKapat()}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="taksit-odeme-title"
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-600 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
            data-test="taksit-odeme-modali"
          >
            <h2 id="taksit-odeme-title" className="text-base font-semibold text-slate-900 dark:text-white">
              Taksiti tahsil edildi olarak işaretle
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {odemeModali.etiket} · {odemeModali.index + 1}. taksit · {odemeModali.tutar}
            </p>

            <label className="mt-4 block text-xs font-semibold text-slate-700 dark:text-slate-200">
              Ödeme tarihi
              <input
                type="date"
                value={odemeTarihi}
                onChange={(e) => setOdemeTarihi(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-950"
                data-test="taksit-odeme-tarihi"
              />
            </label>

            <label className="mt-3 block text-xs font-semibold text-slate-700 dark:text-slate-200">
              Hangi hesaba ödendi (banka / kredi kartı)
              <select
                value={odemeHesapId}
                onChange={(e) => setOdemeHesapId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-950"
                data-test="taksit-odeme-hesabi"
              >
                <option value="">Hesap seçin…</option>
                {odemeHesaplari.map((h) => (
                  <option key={h.id} value={h.id}>
                    {(h.bank_name || h.label || '').trim() || h.label}
                    {h.account_type === 'credit_card' ? ' (kredi kartı)' : ''}
                    {h.bank_name && h.label && h.bank_name !== h.label ? ` — ${h.label}` : ''}
                  </option>
                ))}
              </select>
            </label>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Seçilen hesap ve tarih, Muhasebe → Öğrenci ödemelerine aynı kayıt olarak aktarılır.
              {odemeHesaplari.length === 0
                ? ' Hesap listesi boş — önce Öğrenci ödemelerinden hesap ekleyin.'
                : ''}
            </p>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => odemeModaliniKapat()}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 dark:border-slate-600 dark:text-slate-200"
              >
                İptal
              </button>
              <button
                type="button"
                disabled={!odemeHesapId || parentSignRowBusy === `${odemeModali.row.id}:t${odemeModali.index}`}
                onClick={() => void odemeyiOnayla()}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-600 disabled:opacity-50"
                data-test="taksit-odeme-onayla"
              >
                {parentSignRowBusy === `${odemeModali.row.id}:t${odemeModali.index}` ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                Tahsil edildi
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {planModali ? (
        <div
          className="fixed inset-0 z-[210] flex items-start justify-center overflow-y-auto bg-black/50 px-3 py-8 backdrop-blur-sm"
          role="presentation"
          onClick={() => !planKaydediliyor && setPlanModali(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="taksit-plan-title"
            className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-600 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="taksit-plan-title" className="text-base font-semibold text-slate-900 dark:text-white">
              Taksitleri düzenle
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {`${planModali.row.ogrenci_ad || ''} ${planModali.row.ogrenci_soyad || ''}`.trim() || '—'} · Veli imzaladı.
              İmzalı sözleşme metni değişmez; yalnız tahsilat planı güncellenir. Ödenmiş taksitler kilitlidir.
            </p>

            <div className="mt-4 max-h-[50vh] space-y-2 overflow-y-auto pr-1">
              {planModali.satirlar.map((s, i) => (
                <div
                  key={i}
                  className={`flex flex-wrap items-end gap-2 rounded-lg border px-2 py-2 ${
                    s.odendi
                      ? 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/30'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <span className="w-16 pb-2 text-xs font-semibold text-slate-700 dark:text-slate-200">{i + 1}. taksit</span>
                  <label className="text-[11px] text-slate-500 dark:text-slate-400">
                    Tutar
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      inputMode="decimal"
                      value={s.tutar}
                      disabled={s.odendi}
                      onChange={(e) => planSatiriDegistir(i, { tutar: e.target.value })}
                      className="mt-0.5 block w-28 rounded border border-slate-300 px-2 py-1 text-sm disabled:bg-slate-100 dark:border-slate-600 dark:bg-slate-950 dark:disabled:bg-slate-800"
                    />
                  </label>
                  <label className="text-[11px] text-slate-500 dark:text-slate-400">
                    Vade
                    <input
                      type="date"
                      value={s.vade}
                      disabled={s.odendi}
                      onChange={(e) => planSatiriDegistir(i, { vade: e.target.value })}
                      className="mt-0.5 block rounded border border-slate-300 px-2 py-1 text-sm disabled:bg-slate-100 dark:border-slate-600 dark:bg-slate-950 dark:disabled:bg-slate-800"
                    />
                  </label>
                  {s.odendi ? (
                    <span className="pb-2 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Ödendi{s.odendiTarihi ? ` · ${s.odendiTarihi}` : ''}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => plandanTaksitSil(i)}
                      className="mb-1 rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      aria-label={`${i + 1}. taksiti sil`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={planaTaksitEkle}
              disabled={planModali.satirlar.length >= 48}
              className="mt-2 inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:text-slate-200"
            >
              <Plus className="h-3.5 w-3.5" /> Taksit ekle
            </button>

            {(() => {
              const toplam =
                Math.round(
                  planModali.satirlar.reduce((t, s) => t + (Number(String(s.tutar).replace(',', '.')) || 0), 0) * 100
                ) / 100;
              const ucret = Number(planModali.row.ucret) || 0;
              const pesinat = Number((planModali.row as { pesinat?: number }).pesinat) || 0;
              const beklenen = Math.max(0, Math.round((ucret - pesinat) * 100) / 100);
              const fark = Math.round((toplam - beklenen) * 100) / 100;
              return (
                <p className={`mt-3 text-xs ${fark !== 0 && beklenen > 0 ? 'text-amber-800 dark:text-amber-200' : 'text-slate-600 dark:text-slate-300'}`}>
                  Taksit toplamı: <strong>{formatUcretWithCurrency(toplam, planModali.row.para_birimi)}</strong>
                  {beklenen > 0 ? (
                    <>
                      {' '}· Sözleşmede {pesinat > 0 ? 'peşinat sonrası ' : ''}kalan:{' '}
                      {formatUcretWithCurrency(beklenen, planModali.row.para_birimi)}
                      {fark !== 0
                        ? ` · Fark ${fark > 0 ? '+' : ''}${formatUcretWithCurrency(fark, planModali.row.para_birimi)} (indirim/ek ücret ise açıklama yazın)`
                        : ''}
                    </>
                  ) : null}
                </p>
              );
            })()}

            <label className="mt-3 block text-xs font-semibold text-slate-700 dark:text-slate-200">
              Açıklama (isteğe bağlı)
              <input
                type="text"
                maxLength={300}
                value={planModali.not}
                onChange={(e) => setPlanModali((m) => (m ? { ...m, not: e.target.value } : m))}
                placeholder="Örn. veli talebiyle son taksit ikiye bölündü"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-950"
              />
            </label>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPlanModali(null)}
                disabled={planKaydediliyor}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 dark:border-slate-600 dark:text-slate-200"
              >
                İptal
              </button>
              <button
                type="button"
                disabled={planKaydediliyor}
                onClick={() => void taksitPlaniniKaydet()}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-5 py-2 text-sm font-bold text-white hover:bg-amber-500 disabled:opacity-50"
              >
                {planKaydediliyor ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Planı kaydet
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {editOpen ? (
        <div
          className="fixed inset-0 z-[200] flex items-start justify-center overflow-y-auto bg-black/50 px-3 py-8 backdrop-blur-sm"
          role="presentation"
          onClick={() => !editSaving && closeEditContract()}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-contract-title"
            className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-600 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 mb-4">
              <h2 id="edit-contract-title" className="text-lg font-semibold text-slate-900 dark:text-white">
                Kaydı düzenle
              </h2>
              <button
                type="button"
                disabled={editSaving}
                className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                onClick={() => closeEditContract()}
              >
                Kapat
              </button>
            </div>
            <p className="text-xs text-slate-500 mb-4">
              Veli henüz imzalamadıysa alanları veya aşağıdaki seçenekle <strong>sözleşme HTML metnini</strong> doğrudan
              düzenleyebilirsiniz. Kaydedince belge güncellenir; <strong>veli linki aynı kalır</strong>.
            </p>
            <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50/90 p-3 dark:border-amber-900 dark:bg-amber-950/30">
              <label className="flex items-start gap-2 text-sm text-amber-950 dark:text-amber-100 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 rounded border-amber-400"
                  checked={editCustomHtmlMode}
                  onChange={(e) => setEditCustomHtmlMode(e.target.checked)}
                />
                <span>
                  <strong>Sözleşme HTML’ini doğrudan düzenle</strong> — işaretliyken kayıtta gösterilen tam metin
                  aşağıdaki kutudan kaydedilir; üstteki şablon alanları veri olarak saklanır ancak HTML bu kutudaki
                  içerik olur. İşareti kaldırırsanız bir sonraki kayıtta metin yine form alanlarından üretilir.
                </span>
              </label>
              {editCustomHtmlMode ? (
                <div className="mt-3">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Sözleşme gövdesi (HTML — veli sayfasında aynen gösterilir)
                  </label>
                  <textarea
                    rows={14}
                    spellCheck={false}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-xs font-mono leading-relaxed dark:bg-slate-950 dark:border-slate-600 dark:text-slate-100"
                    value={editMergedHtml}
                    onChange={(e) => setEditMergedHtml(e.target.value)}
                    placeholder="<p>…</p>"
                  />
                  <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                    En az 30 karakter. Güvenilir içerik kullanın; veli linkinde bu HTML işlenir.
                  </p>
                </div>
              ) : null}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 max-h-[min(70vh,720px)] overflow-y-auto pr-1">
              <div>
                <label className="text-xs text-slate-500">Öğrenci adı</label>
                <input
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editOgrenciAd}
                  onChange={(e) => setEditOgrenciAd(e.target.value)}
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Öğrenci soyadı</label>
                <input
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editOgrenciSoyad}
                  onChange={(e) => setEditOgrenciSoyad(e.target.value)}
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Veli adı</label>
                <input
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editVeliAd}
                  onChange={(e) => setEditVeliAd(e.target.value)}
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Veli soyadı</label>
                <input
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editVeliSoyad}
                  onChange={(e) => setEditVeliSoyad(e.target.value)}
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Telefon</label>
                <input
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editTelefon}
                  onChange={(e) => setEditTelefon(e.target.value)}
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Adres</label>
                <input
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editAdres}
                  onChange={(e) => setEditAdres(e.target.value)}
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Sınıf</label>
                <select
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editSinif}
                  onChange={(e) => setEditSinif(e.target.value)}
                >
                  <option value="">— Seçin —</option>
                  {CLASS_LEVELS.map((lvl) => (
                    <option key={String(lvl.value)} value={String(lvl.value)}>
                      {lvl.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="text-xs text-slate-500">Program adı</label>
                <input
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editProgramAdi}
                  onChange={(e) => setEditProgramAdi(e.target.value)}
                />
              </div>

              <div>
                <label className="text-xs text-slate-500">Para birimi</label>
                <select
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editParaBirimi}
                  onChange={(e) => setEditParaBirimi(e.target.value as ParaBirimi)}
                >
                  {PARA_BIRIMI_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-slate-500">Ücret</label>
                <input
                  type="number"
                  min={0}
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editUcret}
                  onChange={(e) => setEditUcret(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Peşinat (ödendi)</label>
                <input
                  type="number"
                  min={0}
                  max={editUcret}
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editPesinat}
                  onChange={(e) =>
                    setEditPesinat(Math.max(0, Math.min(Number(e.target.value) || 0, editUcret)))
                  }
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Kalan tutar: <strong>{Math.max(0, editUcret - editPesinat)}</strong>
                  {editTaksitSayisi > 0
                    ? ` · ${editTaksitSayisi} taksit · ~${Math.round(Math.max(0, editUcret - editPesinat) / editTaksitSayisi)}/taksit`
                    : ''}
                </p>
              </div>
              <div>
                <label className="text-xs text-slate-500">Taksit sayısı</label>
                <input
                  type="number"
                  min={1}
                  max={48}
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editTaksitSayisi}
                  onChange={(e) => setEditTaksitSayisi(Number(e.target.value))}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="text-xs text-slate-500">Program açıklaması (sözleşmede ve veli formunda görünür)</label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editProgramAciklama}
                  onChange={(e) => setEditProgramAciklama(e.target.value)}
                  placeholder="ör. Sadece sayısal dersler. Derslere 15 Aralık'ta başlayacak."
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Başlangıç</label>
                <input
                  type="date"
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editBaslangic}
                  onChange={(e) => setEditBaslangic(e.target.value)}
                />
              </div>
              <div>
                <label className="text-xs text-slate-500">Bitiş</label>
                <input
                  type="date"
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-950 dark:border-slate-600"
                  value={editBitis}
                  onChange={(e) => setEditBitis(e.target.value)}
                />
              </div>
              <TaksitPlanEditor
                taksitSayisi={editTaksitSayisi}
                ucret={editUcret}
                paraBirimi={editParaBirimi}
                vadeler={editTaksitVadeleri}
                tutarlar={editTaksitTutarlari}
                onVadelerChange={setEditTaksitVadeleri}
                onTutarlarChange={setEditTaksitTutarlari}
                onResetMonthly={() => setEditTaksitVadeleri(defaultTaksitVadeleri(editTaksitSayisi))}
                onResetEqualSplit={() => setEditTaksitTutarlari(splitTaksitTutarlari(editUcret, editTaksitSayisi))}
              />
            </div>
            <div className="mt-5 flex flex-wrap gap-2 justify-end border-t border-slate-100 pt-4 dark:border-slate-700">
              <button
                type="button"
                disabled={editSaving}
                onClick={() => closeEditContract()}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 dark:border-slate-600 dark:text-slate-200"
              >
                İptal
              </button>
              <button
                type="button"
                disabled={editSaving}
                onClick={() => void saveEditContract()}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-5 py-2 text-sm font-bold text-white hover:bg-blue-600 disabled:opacity-50"
              >
                {editSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Pencil className="w-4 h-4" />}
                Kaydet
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
