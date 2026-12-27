import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  ClipboardList,
  CloudDownload,
  ExternalLink,
  FileText,
  Loader2,
  RefreshCw
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useApp } from '../../context/AppContext';
import { userRoleTags } from '../../config/rolePermissions';
import { resolveStudentRecordId } from '../../lib/coachResolve';
import EdesisOpticalSheet from './EdesisOpticalSheet';
import StudentEdesisAnalysisPanel from './StudentEdesisAnalysisPanel';
import {
  fetchEdesisAvailableExams,
  fetchEdesisExamBookletPdf,
  fetchEdesisExamStructure,
  fetchEdesisIngestStatus,
  fetchEdesisHataKarnesiPdf,
  fetchEdesisKarnePdf,
  submitEdesisStudentExam,
  type EdesisAvailableExam,
  type EdesisExamBooklet,
  type EdesisBookletPdf,
  type EdesisStudentResultsExam
} from '../../lib/edesis/edesisApi';
import { firstPublicBookletViewerUrl } from '../../lib/edesis/googleDrivePdf';
import {
  examClassLabel,
  examClassOptions,
  examMatchesStudentScope,
  type ExamScope
} from '../../lib/edesis/examScopeMatch';

function formatExamDurationLabel(seconds?: number | null) {
  const s = Number(seconds) || 0;
  if (s <= 0) return '';
  const m = Math.max(1, Math.round(s / 60));
  if (m < 60) return `${m} dk`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h} sa ${rm} dk` : `${h} sa`;
}

/** İstanbul takvimine göre bu haftanın (Pzt–Paz) sınav tarihi mi? */
function isExamDateThisWeek(examDate: string | null | undefined, now = new Date()) {
  if (!examDate) return false;
  const raw = String(examDate).trim();
  const ymd = raw.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    const t = Date.parse(raw);
    if (!Number.isFinite(t)) return false;
    return isExamDateThisWeek(new Date(t).toISOString().slice(0, 10), now);
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  if (!y || !m || !d) return false;
  const todayYmd = `${y}-${m}-${d}`;
  // Pzt=0 … Paz=6 (TR iş haftası)
  const dowSun0 = new Date(`${todayYmd}T12:00:00+03:00`).getUTCDay();
  const mondayOffset = dowSun0 === 0 ? -6 : 1 - dowSun0;
  const monday = new Date(`${todayYmd}T12:00:00+03:00`);
  monday.setUTCDate(monday.getUTCDate() + mondayOffset);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  const toYmd = (dt: Date) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Istanbul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(dt);
  const start = toYmd(monday);
  const end = toYmd(sunday);
  return ymd >= start && ymd <= end;
}

type TakeDateFilter = 'all' | 'thisWeek';
type TakeScopeFilter = 'all' | 'myClass';

async function waitForIngestJob(examId: string, jobId: string) {
  for (let i = 0; i < 12; i += 1) {
    const s = await fetchEdesisIngestStatus({ examId, jobId });
    const state = String(s.state || '');
    if (['Completed', 'Failed', 'NotFound'].includes(state)) return s;
    await new Promise((r) => setTimeout(r, 4000));
  }
  return fetchEdesisIngestStatus({ examId, jobId });
}

type View = 'take' | 'results' | 'analysis';

type Props = {
  /** Optik formu açıkken Akademik Merkez diğer kartları gizleyebilir */
  onActiveExamChange?: (active: boolean) => void;
};

/**
 * Öğrenci — Edesis denemesine girer; net, karne PDF, hata karnesi ve deneme analizi görür.
 * Akademik Merkez → Deneme / Optik içinde kullanılır.
 */
export default function StudentEdesisExamPanel({ onActiveExamChange }: Props) {
  const { effectiveUser, linkedStudent } = useAuth();
  const { students } = useApp();
  const tags = userRoleTags(effectiveUser);

  const studentId = useMemo(
    () =>
      linkedStudent?.id ||
      effectiveUser?.studentId ||
      resolveStudentRecordId(
        effectiveUser?.role,
        effectiveUser?.studentId,
        effectiveUser?.email,
        students,
        { roles: tags }
      ) ||
      '',
    [linkedStudent?.id, effectiveUser?.role, effectiveUser?.studentId, effectiveUser?.email, students, tags]
  );

  const [view, setView] = useState<View>('take');
  const [takeDateFilter, setTakeDateFilter] = useState<TakeDateFilter>('all');
  const [loading, setLoading] = useState(true);
  const [exams, setExams] = useState<EdesisStudentResultsExam[]>([]);
  const [available, setAvailable] = useState<EdesisAvailableExam[]>([]);
  const [studentScope, setStudentScope] = useState<ExamScope | null>(null);
  const [takeScopeFilter, setTakeScopeFilter] = useState<TakeScopeFilter>('all');
  const [expired, setExpired] = useState<EdesisAvailableExam[]>([]);
  const [edesisStudentId, setEdesisStudentId] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const [karneBusyKey, setKarneBusyKey] = useState<string | null>(null);
  const [hataBusyKey, setHataBusyKey] = useState<string | null>(null);
  const [lastKarneUrl, setLastKarneUrl] = useState<string | null>(null);

  const [activeExam, setActiveExam] = useState<EdesisAvailableExam | null>(null);
  const [booklets, setBooklets] = useState<EdesisExamBooklet[]>([]);
  const [bookletLessonLayouts, setBookletLessonLayouts] = useState<
    Record<
      string,
      {
        lessonName: string | null;
        lessonId: number;
        dersGrupId: number;
        questionCount: number;
      }[]
    >
  >({});
  const [availableBookletCodes, setAvailableBookletCodes] = useState<string[]>([]);
  const [bookletPdfs, setBookletPdfs] = useState<EdesisBookletPdf[]>([]);
  const [kitapcik, setKitapcik] = useState('');
  const [kitapcikSayisal, setKitapcikSayisal] = useState('');
  const [examFamily, setExamFamily] = useState('generic');
  const [bookletMode, setBookletMode] = useState('single');
  const [choiceCount, setChoiceCount] = useState(4);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [structureBusy, setStructureBusy] = useState(false);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  useEffect(() => {
    onActiveExamChange?.(Boolean(activeExam));
    return () => onActiveExamChange?.(false);
  }, [activeExam, onActiveExamChange]);

  useEffect(() => {
    return () => {
      if (pdfUrl && pdfUrl.startsWith('blob:')) URL.revokeObjectURL(pdfUrl);
    };
  }, [pdfUrl]);

  const load = useCallback(async () => {
    if (!studentId) {
      setLoading(false);
      setHint('Öğrenci kartınız bulunamadı. Çıkış yapıp tekrar giriş yapın.');
      setAvailable([]);
      setExpired([]);
      setExams([]);
      setActiveExam(null);
      return { exams: [] as EdesisStudentResultsExam[], available: [] as EdesisAvailableExam[] };
    }
    setLoading(true);
    setHint(null);
    setAvailable([]);
    setExpired([]);
    setExams([]);
    setActiveExam(null);
    let nextExams: EdesisStudentResultsExam[] = [];
    let nextAvailable: EdesisAvailableExam[] = [];
    try {
      const catalog = await fetchEdesisAvailableExams({ studentId });
      nextAvailable = catalog.items || [];
      setAvailable(nextAvailable);
      setExpired(Array.isArray(catalog.expired) ? catalog.expired : []);
      if (catalog.edesisStudentId) setEdesisStudentId(catalog.edesisStudentId);
      setStudentScope(catalog.studentScope || null);
      if (Array.isArray(catalog.taken)) {
        nextExams = catalog.taken;
        setExams(nextExams);
      }
      if (!(catalog.items || []).length && catalog.hint) {
        setHint(catalog.hint);
      }
    } catch (e) {
      setExams([]);
      setAvailable([]);
      setExpired([]);
      const msg = e instanceof Error ? e.message : 'Sınav listesi alınamadı';
      setHint(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
    return { exams: nextExams, available: nextAvailable };
  }, [studentId]);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * Öğrencinin kitapçık seçimi ARTIK SESSİZCE DEĞİŞTİRİLMEZ.
   *
   * Eskiden seçilen harf Edesis'in döndürdüğü kitapçık listesinde yoksa
   * sessizce listenin ilk harfine (A) çekiliyordu. Öğrenci B kodladığı hâlde
   * cevaplar A anahtarıyla değerlendiriliyor, netler yanlış çıkıyordu.
   *
   * Seçim geçersizse sunucu zaten anlaşılır bir hata döndürüyor; yanlış
   * puanlamaktansa uyarmak doğrudur. Burada yalnız BOŞ değer doldurulur.
   */
  useEffect(() => {
    if (!booklets.length) return;
    const codes = booklets.map((b) => String(b.kitapcikTuru || '').trim().toUpperCase()).filter(Boolean);
    if (!codes.length) return;
    if (!String(kitapcik || '').trim()) setKitapcik(codes[0]);
    if (!String(kitapcikSayisal || '').trim()) setKitapcikSayisal(codes[0]);
  }, [booklets, kitapcik, kitapcikSayisal]);

  /** Seçilen kitapçık bu denemede tanımlı mı — değilse açıkça uyarılır. */
  const kitapcikTanimsiz = useMemo(() => {
    const codes = booklets.map((b) => String(b.kitapcikTuru || '').trim().toUpperCase()).filter(Boolean);
    if (!codes.length) return '';
    const secili = String(kitapcik || '').trim().toUpperCase();
    if (secili && !codes.includes(secili)) return secili;
    const say = String(kitapcikSayisal || '').trim().toUpperCase();
    if (say && !codes.includes(say)) return say;
    return '';
  }, [booklets, kitapcik, kitapcikSayisal]);

  useEffect(() => {
    if (!activeExam || !kitapcik) return;
    let cancelled = false;
    setPdfBusy(true);
    setPdfError(null);
    setPdfUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return null;
    });
    void (async () => {
      const applyPreview = (fileUrl: string | null | undefined) => {
        const preview = firstPublicBookletViewerUrl([fileUrl]);
        if (!preview || cancelled) return false;
        setPdfUrl(preview);
        return true;
      };

      const applyBlob = (blob: Blob) => {
        if (cancelled || blob.size <= 8) return false;
        const next = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(next);
          return false;
        }
        setPdfUrl(next);
        return true;
      };

      const candidateUrls = (files: EdesisBookletPdf[] | undefined) => {
        const list = files || [];
        const want = String(kitapcik || '').trim().toUpperCase();
        const ordered = [
          ...list.filter((f) => String(f.kitapcikTuru || '').trim().toUpperCase() === want),
          ...list
        ];
        const seen = new Set<string>();
        const out: string[] = [];
        for (const f of ordered) {
          const u = String(f?.url || '').trim();
          if (!u || seen.has(u)) continue;
          seen.add(u);
          out.push(u);
        }
        return out;
      };

      try {
        const known = candidateUrls([...bookletPdfs, ...(activeExam.bookletPdfs || [])]);
        if (applyPreview(firstPublicBookletViewerUrl(known))) return;

        const r = await fetchEdesisExamBookletPdf({
          examId: activeExam.examId,
          kitapcikTuru: kitapcik
        });
        if (cancelled) return;
        if (applyBlob(r.blob)) return;
        if (applyPreview(r.url) || applyPreview(firstPublicBookletViewerUrl(candidateUrls(r.files)))) return;

        // Ham Edesis URL iframe’de auth’suz açılmaz; her adayı proxy ile tekrar dene
        const retries = candidateUrls([
          ...(r.files || []),
          ...bookletPdfs,
          ...(activeExam.bookletPdfs || [])
        ]);
        for (const fileUrl of retries) {
          if (cancelled) return;
          if (applyPreview(fileUrl)) return;
          try {
            const again = await fetchEdesisExamBookletPdf({
              examId: activeExam.examId,
              kitapcikTuru: kitapcik,
              fileUrl
            });
            if (cancelled) return;
            if (applyBlob(again.blob)) return;
            if (applyPreview(again.url) || applyPreview(fileUrl)) return;
          } catch {
            /* sonraki dosya */
          }
        }
        setPdfError(
          kitapcik
            ? `Bu denemenin soruları ekranda açılmıyor, basılı kitapçığınızdan çözebilirsiniz. ${String(kitapcik).toUpperCase()} kitapçığı seçili: cevaplarınızı optik forma işaretleyip “Bitir” ile gönderin.`
            : 'Bu denemenin soruları ekranda açılmıyor, basılı kitapçığınızdan çözebilirsiniz. Cevaplarınızı optik forma işaretleyip “Bitir” ile gönderin.'
        );
      } catch (e) {
        if (cancelled) return;
        const retries = candidateUrls([...bookletPdfs, ...(activeExam.bookletPdfs || [])]);
        if (applyPreview(firstPublicBookletViewerUrl(retries))) {
          setPdfError(null);
          return;
        }
        for (const fileUrl of retries) {
          if (cancelled) return;
          try {
            const again = await fetchEdesisExamBookletPdf({
              examId: activeExam.examId,
              kitapcikTuru: kitapcik,
              fileUrl
            });
            if (applyBlob(again.blob)) {
              setPdfError(null);
              return;
            }
            if (applyPreview(again.url) || applyPreview(fileUrl)) {
              setPdfError(null);
              return;
            }
          } catch {
            /* sonraki */
          }
        }
        setPdfError(e instanceof Error ? e.message : 'Kitapçık PDF alınamadı');
      } finally {
        if (!cancelled) setPdfBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeExam, kitapcik, bookletPdfs]);

  const openExam = async (exam: EdesisAvailableExam) => {
    if (exam.hasStudentResult || exam.canTake === false) {
      toast.message('Bu sınava daha önce girdiniz. Sonuçlarım veya Analizlerim sekmesine bakın.');
      return;
    }
    setStructureBusy(true);
    try {
      const r = await fetchEdesisExamStructure(exam.examId, { studentId });
      const books = r.booklets || [];
      const sharedLessons = books[0]?.lessons || r.items || [];
      if (!sharedLessons.length) {
        toast.error('Bu sınavın cevap anahtarı yapısı Edesis’te henüz yok');
        return;
      }
      const uniqueCodes = (() => {
        const letters = (arr: unknown) =>
          [...new Set(
            (Array.isArray(arr) ? arr : [])
              .map((c) => String(c || '').trim().toUpperCase())
              .filter((c) => ['A', 'B', 'C', 'D'].includes(c))
          )].sort();
        const fromApi = letters(r.availableBookletCodes);
        const fromKeys = letters(r.answerKeyBookletCodes);
        const fromDenemeOnly = letters(r.denemeOnlyBookletCodes);
        const fromLayoutKeys = letters(Object.keys(r.bookletLessonLayouts || {}));
        const fromBooks = letters(books.map((b) => b.kitapcikTuru));
        const fromItems = letters((r.items || []).map((row) => row.kitapcikTuru));
        const merged = [
          ...new Set([...fromApi, ...fromKeys, ...fromDenemeOnly, ...fromLayoutKeys, ...fromBooks, ...fromItems])
        ].sort();
        if (merged.length) return merged;
        return ['A'];
      })();
      const booksForUi = uniqueCodes.map((code) => {
        const hit = books.find(
          (b) => String(b.kitapcikTuru || '').trim().toUpperCase() === code
        );
        const own = (hit?.lessons || []).length
          ? hit!.lessons
          : (r.items || []).filter(
              (row) => String(row.kitapcikTuru || '').trim().toUpperCase() === code
            );
        if (own.length) return { kitapcikTuru: code, lessons: own };
        /**
         * Kitapçığın kendi satırı yoksa sunucunun gönderimde beklediği düzeni kullan.
         * Eskiden her zaman A düzeni (sharedLessons) gösteriliyordu; B/C/D'de ders
         * sayısı veya soru dağılımı farklıysa gönderim 400 ile reddediliyordu.
         */
        const serverLayout = (r.bookletLessonLayouts || {})[code] || [];
        if (serverLayout.length) {
          return {
            kitapcikTuru: code,
            lessons: serverLayout.map((l) => ({
              kitapcikTuru: code,
              lessonId: l.lessonId,
              lessonName: l.lessonName || '',
              dersGrupId: l.dersGrupId,
              questionCount: l.questionCount
            }))
          };
        }
        return { kitapcikTuru: code, lessons: sharedLessons };
      });
      const nameType = `${exam.name || ''} ${exam.examType || ''} ${r.examTitle || ''} ${r.examType || ''}`;
      const family =
        r.examFamily && r.examFamily !== 'generic'
          ? r.examFamily
          : /\blgs\b/i.test(nameType)
            ? 'lgs'
            : /yös|\byos\b/i.test(nameType)
              ? 'yos'
              : /\b(tyt|ayt|yks)\b/i.test(nameType)
                ? 'yks'
                : r.examFamily || 'generic';
      const mode =
        family === 'lgs' || r.bookletMode === 'dual-sozel-sayisal' ? 'dual-sozel-sayisal' : r.bookletMode || 'single';
      const firstLetter = uniqueCodes[0] || 'A';
      setActiveExam(exam);
      setBooklets(booksForUi);
      setBookletLessonLayouts(r.bookletLessonLayouts || {});
      setAvailableBookletCodes(uniqueCodes);
      setBookletPdfs(r.bookletPdfs || exam.bookletPdfs || []);
      setExamFamily(family);
      setBookletMode(mode);
      setChoiceCount(
        family === 'yks' || family === 'yos' || family === 'ayt' || family === 'tyt'
          ? 5
          : family === 'lgs'
            ? 4
            : r.choiceCount || 4
      );
      setRemainingSeconds(r.remainingSeconds || 0);
      setKitapcik(firstLetter);
      setKitapcikSayisal(firstLetter);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Sınav yapısı alınamadı');
    } finally {
      setStructureBusy(false);
    }
  };

  const submitAnswers = async (
    dersCevaplari: {
      lessonId: number | null;
      dersGrupId: number | null;
      lessonName?: string | null;
      cevaplar: string;
    }[]
  ) => {
    if (!activeExam || !kitapcik) return;
    if (!activeLessons.length) {
      toast.error('Sınav ders yapısı yüklenemedi. Sayfayı yenileyip tekrar deneyin.');
      return;
    }
    // Kitapçık varsayılan A gelir; B kitapçığı olan öğrenci fark etmeden A ile
    // gönderirse cevaplar A anahtarıyla puanlanır. Göndermeden önce teyit al.
    const harf = String(kitapcik).toUpperCase();
    const sayHarf = String(kitapcikSayisal || kitapcik).toUpperCase();
    const dualMode = bookletMode === 'dual-sozel-sayisal' || examFamily === 'lgs';
    const teyit = dualMode && sayHarf !== harf
      ? `Sözel ${harf}, sayısal ${sayHarf} kitapçığı ile gönderilecek ve bu kitapçıkların cevap anahtarıyla puanlanacak.\n\nElinizdeki kitapçıklar bunlar mı?`
      : `${harf} kitapçığı ile gönderilecek ve ${harf} cevap anahtarıyla puanlanacak.\n\nElinizdeki kitapçık ${harf} mi? Değilse "İptal"e basıp üstten doğru kitapçığı seçin; işaretleriniz silinmez.`;
    if (!window.confirm(teyit)) return;
    setSubmitBusy(true);
    try {
      const r = await submitEdesisStudentExam({
        examId: activeExam.examId,
        kitapcikTuru: kitapcik,
        ...(bookletMode === 'dual-sozel-sayisal' || examFamily === 'lgs'
          ? { kitapcikTuruSay: kitapcikSayisal || kitapcik }
          : {}),
        dersCevaplari,
        studentId
      });
      if (r.conflict) {
        toast.warning(r.hint || r.message || 'Bu sınava daha önce girdiniz');
        setActiveExam(null);
        setView('results');
        await load();
        return;
      }
      let state = String(r.job?.state || '');
      if (r.jobId && !['Completed', 'Failed', 'NotFound'].includes(state)) {
        toast.message('Cevaplar Edesis’e gitti, değerlendirme sürüyor…');
        const job = await waitForIngestJob(activeExam.examId, r.jobId);
        state = String(job.state || '');
        if (state === 'Failed') {
          toast.error(job.message || 'Değerlendirme başarısız');
          return;
        }
        if (state === 'NotFound') {
          toast.warning('Değerlendirme işi henüz görünmüyor. Biraz sonra Sonuçlarım sekmesini yenileyin.');
          return;
        }
      }
      if (state === 'Failed') {
        toast.error(r.job?.message || r.message || 'Değerlendirme başarısız');
        return;
      }
      toast.success(state === 'Completed' ? 'Sınav değerlendirildi' : r.message || 'Cevaplar gönderildi');
      const submittedExamId = String(activeExam.examId);
      setActiveExam(null);
      setView('results');
      let refreshed = await load();
      const hasResult = (bundle: { exams: EdesisStudentResultsExam[]; available: EdesisAvailableExam[] }) =>
        (bundle.exams || []).some((ex) => String(ex.edesisExamId || '') === submittedExamId) ||
        (bundle.available || []).some((ex) => String(ex.examId) === submittedExamId && ex.hasStudentResult);
      if (!hasResult(refreshed)) {
        for (const delayMs of [2500, 5000, 8000]) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          refreshed = await load();
          if (hasResult(refreshed)) break;
        }
      }
    } catch (e) {
      // Gönderim hatası kısa toast'ta kaybolmasın: mesaj uzun süre ekranda kalsın
      toast.error(e instanceof Error ? e.message : 'Cevaplar gönderilemedi', { duration: 15000 });
    } finally {
      setSubmitBusy(false);
    }
  };

  const openKarne = async (exam: EdesisStudentResultsExam) => {
    if (!exam.edesisExamId || !edesisStudentId) {
      toast.error('Karne için Edesis sınav / öğrenci eşlemesi gerekli');
      return;
    }
    const key = `${exam.edesisExamId}-${edesisStudentId}`;
    setKarneBusyKey(key);
    try {
      const r = await fetchEdesisKarnePdf({
        examId: exam.edesisExamId,
        edesisStudentId,
        studentId: studentId || undefined
      });
      if (r.reportUrl) {
        setLastKarneUrl(r.reportUrl);
        window.open(r.reportUrl, '_blank', 'noopener,noreferrer');
        toast.success(r.message || 'Karne PDF hazır');
      } else {
        toast.warning(r.message || r.hint || 'Karne linki dönmedi');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Karne açılamadı');
    } finally {
      setKarneBusyKey(null);
    }
  };

  const openHataKarnesi = async (exam: EdesisStudentResultsExam) => {
    if (!exam.edesisExamId) {
      toast.error('Hata karnesi için Edesis sınav eşlemesi gerekli');
      return;
    }
    const key = `hata-${exam.edesisExamId}-${edesisStudentId}`;
    setHataBusyKey(key);
    try {
      const r = await fetchEdesisHataKarnesiPdf({
        examId: exam.edesisExamId,
        edesisStudentId: edesisStudentId || undefined,
        studentId: studentId || undefined
      });
      if (r.blob && r.blob.size > 8) {
        window.open(URL.createObjectURL(r.blob), '_blank', 'noopener,noreferrer');
        toast.success(r.message || 'Hata karnesi PDF hazır');
        return;
      }
      if (r.reportUrl) {
        window.open(r.reportUrl, '_blank', 'noopener,noreferrer');
        toast.success(r.message || 'Hata karnesi PDF hazır');
        return;
      }
      toast.warning(r.hint || r.message || 'Hata karnesi PDF bulunamadı');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Hata karnesi açılamadı');
    } finally {
      setHataBusyKey(null);
    }
  };

  const activeLessons = useMemo(() => {
    const want = String(kitapcik || '').trim().toUpperCase();
    const fromBook = booklets.find((b) => String(b.kitapcikTuru || '').trim().toUpperCase() === want)?.lessons;
    if (fromBook?.length) return fromBook;
    const fromServer = (bookletLessonLayouts[want] || []).map((l) => ({
      kitapcikTuru: want,
      lessonId: l.lessonId,
      lessonName: l.lessonName || '',
      dersGrupId: l.dersGrupId,
      questionCount: l.questionCount
    }));
    if (fromServer.length) return fromServer;
    return booklets[0]?.lessons || [];
  }, [booklets, bookletLessonLayouts, kitapcik]);
  const takeableAll = useMemo(
    () => available.filter((exam) => !exam.hasStudentResult && exam.canTake !== false),
    [available]
  );
  const takeableThisWeek = useMemo(
    () => takeableAll.filter((exam) => isExamDateThisWeek(exam.examDate)),
    [takeableAll]
  );
  /** Sınıf filtresi: sınıfına uymayan (ör. LGS denemesi YKS öğrencisinde) denemeler gizlenir */
  const takeableMyClass = useMemo(
    () => takeableAll.filter((exam) => examMatchesStudentScope(exam, studentScope)),
    [takeableAll, studentScope]
  );
  const scopeFilterUseful = takeableMyClass.length !== takeableAll.length;
  const [takeClassFilter, setTakeClassFilter] = useState('');
  const classOptions = useMemo(() => examClassOptions(takeableAll), [takeableAll]);
  const takeableByDate = takeDateFilter === 'thisWeek' ? takeableThisWeek : takeableAll;
  const takeable = useMemo(
    () =>
      (takeScopeFilter === 'myClass'
        ? takeableByDate.filter((exam) => examMatchesStudentScope(exam, studentScope))
        : takeableByDate
      ).filter((exam) => !takeClassFilter || examClassLabel(exam) === takeClassFilter),
    [takeableByDate, takeScopeFilter, studentScope, takeClassFilter]
  );
  const tabOn = 'bg-slate-900 text-white shadow-sm';
  const tabOff = 'border border-slate-200/80 bg-white text-slate-700 hover:bg-slate-50';
  const filterOn = 'bg-emerald-700 text-white shadow-sm';
  const filterOff = 'border border-slate-200/80 bg-white text-slate-600 hover:bg-slate-50';

  if (view === 'take' && activeExam) {
    return (
      <section className="flex h-full min-h-0 flex-col bg-slate-950">
        <div className="flex shrink-0 items-center gap-3 border-b border-white/10 px-3 py-2 text-white">
          <button
            type="button"
            onClick={() => setActiveExam(null)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1.5 text-sm font-semibold hover:bg-white/20"
          >
            <ArrowLeft className="h-4 w-4" /> Liste
          </button>
          <div className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">{activeExam.name}</div>
          {/* Hangi kitapçığın gönderileceği her zaman görünür olsun */}
          <span className="shrink-0 rounded-md bg-slate-800 px-2 py-1 text-[11px] font-bold text-white">
            {String(kitapcik || '—').toUpperCase()} kitapçığı
            {kitapcikSayisal && kitapcikSayisal !== kitapcik
              ? ` · sayısal ${String(kitapcikSayisal).toUpperCase()}`
              : ''}
          </span>
        </div>
        {kitapcikTanimsiz ? (
          <p className="bg-amber-100 px-3 py-1.5 text-[11px] font-medium text-amber-900">
            {kitapcikTanimsiz} kitapçığının cevap anahtarı bu denemede Edesis&apos;te görünmüyor. Seçiminiz
            değiştirilmedi ve işaretleriniz kaydediliyor. Gönderim kabul edilmezse koçunuza bildirin; anahtar
            girilince aynı cevaplarla yeniden gönderebilirsiniz.
          </p>
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col">
          <EdesisOpticalSheet
            studio
            lessons={activeLessons}
            booklets={booklets}
            availableBookletCodes={availableBookletCodes}
            kitapcik={kitapcik}
            onKitapcikChange={setKitapcik}
            kitapcikSayisal={kitapcikSayisal}
            onKitapcikSayisalChange={setKitapcikSayisal}
            examTitle={activeExam.name}
            examType={activeExam.examType}
            examFamily={examFamily}
            bookletMode={bookletMode}
            choiceCount={choiceCount}
            remainingSeconds={remainingSeconds}
            storageKey={`edesis-optic:${studentId}:${activeExam.examId}`}
            busy={submitBusy}
            submitLabel="Bitir"
            pdfUrl={pdfUrl}
            pdfBusy={pdfBusy}
            pdfError={pdfError}
            onSubmit={(dersCevaplari) => void submitAnswers(dersCevaplari)}
          />
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-slate-900">
            <CloudDownload className="h-5 w-5 text-slate-900" />
            Denemelerim
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-600">
            Yalnızca size tanımlanan denemeler. Sınava girince kitapçık tam ekran açılır; optiği sağdan doldurup Bitir ile gönderin.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Yenile
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setView('take');
            setActiveExam(null);
          }}
          className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${
            view === 'take' ? tabOn : tabOff
          }`}
        >
          <ClipboardList className="h-4 w-4" />
          Sınava gir
          {takeableAll.length ? (
            <span className="rounded-md bg-white/20 px-1.5 py-0.5 text-[11px] font-bold tabular-nums">
              {takeableAll.length}
            </span>
          ) : null}
        </button>
        {view === 'take' ? (
          <div
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200/90 bg-slate-50/80 p-0.5"
            role="group"
            aria-label="Sınav tarihi filtresi"
          >
            <button
              type="button"
              onClick={() => setTakeDateFilter('all')}
              className={`rounded-md px-2.5 py-1.5 text-xs font-semibold ${
                takeDateFilter === 'all' ? filterOn : filterOff
              }`}
            >
              Tümü
            </button>
            <button
              type="button"
              onClick={() => setTakeDateFilter('thisWeek')}
              className={`rounded-md px-2.5 py-1.5 text-xs font-semibold ${
                takeDateFilter === 'thisWeek' ? filterOn : filterOff
              }`}
              title="Sınav tarihi bu hafta (Pzt–Paz) olan denemeler"
            >
              Bu hafta
              {takeableThisWeek.length ? (
                <span className="ml-1 tabular-nums opacity-90">({takeableThisWeek.length})</span>
              ) : null}
            </button>
            {scopeFilterUseful ? (
              <button
                type="button"
                onClick={() => setTakeScopeFilter(takeScopeFilter === 'myClass' ? 'all' : 'myClass')}
                className={`rounded-md px-2.5 py-1.5 text-xs font-semibold ${
                  takeScopeFilter === 'myClass' ? filterOn : filterOff
                }`}
                title="Yalnızca sınıfına/programına uygun denemeleri göster"
              >
                Sınıfıma uygun
                <span className="ml-1 tabular-nums opacity-90">({takeableMyClass.length})</span>
              </button>
            ) : null}
            {classOptions.length > 1 ? (
              <select
                value={takeClassFilter}
                onChange={(e) => setTakeClassFilter(e.target.value)}
                aria-label="Sınıf süzgeci"
                className={`rounded-md px-2 py-1.5 text-xs font-semibold ${takeClassFilter ? filterOn : filterOff}`}
              >
                <option value="">Tüm sınıflar ({takeableAll.length})</option>
                {classOptions.map((o) => (
                  <option key={o.label} value={o.label}>
                    {o.label} ({o.count})
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        ) : null}
        <button
          type="button"
          onClick={() => {
            setView('results');
            setActiveExam(null);
          }}
          className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${
            view === 'results' ? tabOn : tabOff
          }`}
        >
          <FileText className="h-4 w-4" />
          Sonuçlarım
        </button>
        <button
          type="button"
          onClick={() => {
            setView('analysis');
            setActiveExam(null);
          }}
          className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${
            view === 'analysis' ? tabOn : tabOff
          }`}
        >
          <BarChart3 className="h-4 w-4" />
          Analizlerim
        </button>
      </div>

      {lastKarneUrl ? (
        <a
          href={lastKarneUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-800 hover:underline"
        >
          <ExternalLink className="h-4 w-4" /> Son açılan karne PDF
        </a>
      ) : null}

      {loading ? (
        <div className="flex min-h-[20vh] items-center justify-center text-slate-500">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : view === 'take' ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {hint && !takeable.length && !available.length ? (
              <div className="rounded-3xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900 xl:col-span-2">{hint}</div>
            ) : null}
            {takeable.map((exam) => (
              <div
                key={exam.examId}
                className="rounded-3xl border border-slate-200/80 bg-gradient-to-br from-white to-slate-50 p-5 shadow-[0_18px_50px_-32px_rgba(15,23,42,0.55)] sm:p-6"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-base font-semibold tracking-tight text-slate-900">{exam.name}</div>
                    <div className="mt-1 text-xs text-slate-500">
                      {exam.examDate ? new Date(exam.examDate).toLocaleDateString('tr-TR') : '—'}
                      {exam.totalQuestions ? ` · ${exam.totalQuestions} soru` : ''}
                      {formatExamDurationLabel(exam.remainingSeconds) ? (
                        <span className="text-emerald-700">
                          {' '}
                          · {formatExamDurationLabel(exam.remainingSeconds)} süre
                        </span>
                      ) : null}
                      {exam.resultStatus ? ` · ${exam.resultStatus}` : ''}
                    </div>
                    <div className="mt-1 text-xs text-emerald-700">Henüz sonucunuz yok — optik formu doldurabilirsiniz</div>
                  </div>
                  <button
                    type="button"
                    disabled={structureBusy}
                    onClick={() => void openExam(exam)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
                  >
                    {structureBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ClipboardList className="h-3.5 w-3.5" />
                    )}
                    Sınava gir
                  </button>
                </div>
              </div>
            ))}
            {!takeable.length && takeableAll.length && takeClassFilter ? (
              <p className="rounded-3xl border border-slate-200 bg-slate-50 p-5 text-sm text-slate-600 xl:col-span-2">
                {takeClassFilter} için girilecek deneme yok. Sınıf süzgecini <strong>Tüm sınıflar</strong> yapın.
              </p>
            ) : null}
            {!takeable.length && takeableAll.length && !takeClassFilter && takeDateFilter === 'thisWeek' ? (
              <p className="rounded-3xl border border-slate-200 bg-slate-50 p-5 text-sm text-slate-600 xl:col-span-2">
                Bu haftaya ait girilecek deneme yok. Filtreyi <strong>Tümü</strong> yaparak diğer tanımlı
                denemelere bakabilirsiniz.
              </p>
            ) : null}
            {!takeableAll.length && available.length ? (
              <p className="rounded-3xl border border-slate-200 bg-slate-50 p-5 text-sm text-slate-600 xl:col-span-2">
                Girilecek deneme kalmadı. Girdiğiniz sınavlar Sonuçlarım ve Analizlerim sekmelerinde.
              </p>
            ) : null}
            {!available.length && !expired.length && !hint ? (
              <p className="rounded-3xl border border-slate-200 bg-slate-50 p-5 text-sm text-slate-600 xl:col-span-2">
                Edesis’te size atanmış açık deneme yok. Koçunuz Edesis’te denemeyi size tanımladıktan sonra burada görünür.
              </p>
            ) : null}
            {expired.length ? (
              <div className="xl:col-span-2 space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Süresi dolmuş tanımlı denemeler</p>
                {expired.map((exam) => (
                  <div
                    key={`expired-${exam.examId}`}
                    className="rounded-3xl border border-slate-200 bg-slate-50/90 p-5 text-sm text-slate-600"
                  >
                    <div className="font-semibold text-slate-800">{exam.name}</div>
                    <div className="mt-1 text-xs text-slate-500">
                      {exam.examDate ? new Date(exam.examDate).toLocaleDateString('tr-TR') : '—'}
                      {' · giriş penceresi kapandı — Sonuçlarım / Analizlerim’de durur'}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
      ) : view === 'analysis' ? (
        <StudentEdesisAnalysisPanel exams={exams} studentId={studentId} edesisStudentId={edesisStudentId} />
      ) : hint && exams.length === 0 ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{hint}</div>
      ) : (
        <div className="space-y-3">
          {exams.map((exam, i) => {
            const key = `${exam.edesisExamId || i}-${edesisStudentId}`;
            const busy = karneBusyKey === key;
            const hataBusy = hataBusyKey === `hata-${exam.edesisExamId}-${edesisStudentId}`;
            return (
              <div key={key} className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="font-bold text-slate-900">{exam.examTitle || 'Deneme'}</div>
                    <div className="mt-1 text-xs text-slate-500">
                      {exam.examDate ? new Date(exam.examDate).toLocaleDateString('tr-TR') : '—'} · {exam.subjectCount}{' '}
                      ders
                      {exam.topicCount ? ` · ${exam.topicCount} konu` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="text-right">
                      <div className="text-2xl font-bold text-emerald-700">{exam.totalNet}</div>
                      <div className="text-[11px] text-slate-500">net</div>
                    </div>
                    <button
                      type="button"
                      disabled={busy || !exam.edesisExamId}
                      onClick={() => void openKarne(exam)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
                    >
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                      Karne PDF
                    </button>
                    <button
                      type="button"
                      disabled={hataBusy || !exam.edesisExamId}
                      onClick={() => void openHataKarnesi(exam)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
                    >
                      {hataBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                      Hata karnesi
                    </button>
                  </div>
                </div>
                {exam.subjects?.length ? (
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {exam.subjects.map((s, si) => (
                      <div key={`${s.name}-${si}`} className="rounded-lg bg-white px-3 py-2 text-xs">
                        <div className="flex justify-between gap-2">
                          <span className="truncate text-slate-600">{s.name}</span>
                          <span className="font-semibold text-slate-900">{s.net}</span>
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-400">
                          ✓{s.correct} ✗{s.wrong} —{s.blank}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
          {!exams.length ? (
            <p className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
              Henüz değerlendirilmiş sonuç yok. Sınava gir sekmesinden denemeyi gönderin.
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}
