import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Loader2, MapPin } from 'lucide-react';
import { fetchBbbJoinUrl, fetchClassJoinNotices, TRIAL_ALERT_SECONDS } from '../lib/bbbJoin';
import { RECORD_NOTICE_TEXT } from '../lib/bbbWaitingPopup';
import { useAuth } from '../context/AuthContext';
import { userHasAnyRole } from '../config/rolePermissions';

type Props = {
  kind: 'class' | 'private';
};

const GROUP_TEACHER_CHECKPOINT_HINT =
  'Ders bitiminde ders kartı üzerindeki «Nerede Kaldım?» kısmını doldurmanız önemle rica olunur.';

export default function BbbPortalJoinPage({ kind }: Props) {
  const { effectiveUser } = useAuth();
  const params = useParams();
  const [searchParams] = useSearchParams();
  const id = String(kind === 'class' ? params.sessionId : params.lessonId || '').trim();
  const slotKind = searchParams.get('kind') === 'slot' ? 'slot' : 'session';
  const [error, setError] = useState('');
  /** Deneme dersi öğrencileri (öğretmen ekranı) + hazır katılım linki + geri sayım */
  const [trialNames, setTrialNames] = useState<string[]>([]);
  /** Ardından aynı sınıfla ders varsa saati («oturumu kapatmayın» uyarısı) */
  const [nextLessonTime, setNextLessonTime] = useState('');
  const [readyUrl, setReadyUrl] = useState('');
  const [countdown, setCountdown] = useState(TRIAL_ALERT_SECONDS);
  const showTeacherCheckpointHint =
    kind === 'class' && userHasAnyRole(effectiveUser, ['teacher', 'admin', 'super_admin', 'coach']);

  useEffect(() => {
    if (!id) {
      setError('Geçersiz ders bağlantısı.');
      return;
    }
    let cancelled = false;
    let redirectTimer: ReturnType<typeof setTimeout> | null = null;
    (async () => {
      try {
        const [url, notices] = await Promise.all([
          kind === 'class'
            ? fetchBbbJoinUrl('class-live-lessons', id, { kind: slotKind })
            : fetchBbbJoinUrl('teacher-lessons', id),
          kind === 'class' && showTeacherCheckpointHint
            ? fetchClassJoinNotices(id, slotKind)
            : Promise.resolve({ trialNames: [] as string[], nextLessonTime: '' })
        ]);
        if (cancelled) return;
        if (notices.trialNames.length || notices.nextLessonTime) {
          // Deneme öğrencisi ya da ardından ikinci ders var: büyük uyarı, «Derse gir» ya da geri sayım bitince geç
          setTrialNames(notices.trialNames);
          setNextLessonTime(notices.nextLessonTime);
          setReadyUrl(url);
          return;
        }
        // Öğretmen hatırlatmasını okuyabilsin diye kısa gecikme
        const delayMs = showTeacherCheckpointHint ? 2800 : 0;
        if (delayMs > 0) {
          redirectTimer = setTimeout(() => {
            if (!cancelled) window.location.replace(url);
          }, delayMs);
        } else {
          window.location.replace(url);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Derse katılım başarısız.');
      }
    })();
    return () => {
      cancelled = true;
      if (redirectTimer) clearTimeout(redirectTimer);
    };
  }, [id, kind, slotKind, showTeacherCheckpointHint]);

  useEffect(() => {
    if (!readyUrl) return;
    if (countdown <= 0) {
      window.location.replace(readyUrl);
      return;
    }
    const t = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [readyUrl, countdown]);

  const backPath = kind === 'class' ? '/class-live-lessons' : '/live-lessons';

  if ((trialNames.length || nextLessonTime) && readyUrl) {
    return (
      <div className="flex min-h-[100dvh] min-h-screen items-center justify-center bg-gradient-to-br from-orange-50 via-amber-100 to-rose-100 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
        <div role="alertdialog" className="w-full max-w-xl overflow-hidden rounded-3xl border-4 border-amber-500 bg-white text-center shadow-2xl">
          <div className="bg-gradient-to-r from-orange-600 to-red-600 px-5 py-5 text-white">
            {nextLessonTime ? (
              <p className="text-2xl font-black tracking-wide sm:text-3xl">DERSE BAŞLAMADAN</p>
            ) : (
              <>
                <p className="text-2xl font-black tracking-wide sm:text-3xl">⚠️ DENEME DERSİ ÖĞRENCİSİ VAR</p>
                <p className="mt-1 text-base font-semibold opacity-95 sm:text-lg">
                  {trialNames.length} öğrenci bu derse deneme amaçlı katılıyor
                </p>
              </>
            )}
          </div>
          <div className="p-5 sm:p-6">
            {nextLessonTime ? (
              <div className="mb-5 rounded-2xl border-2 border-indigo-400 bg-indigo-50 p-4 text-left text-indigo-950">
                <p className="text-xl font-extrabold leading-snug">🔴 {RECORD_NOTICE_TEXT.lead}</p>
                <p className="mt-1.5 text-base leading-relaxed">{RECORD_NOTICE_TEXT.body(nextLessonTime)}</p>
              </div>
            ) : null}
            {trialNames.length ? (
              <>
            <p className="mb-3 text-lg font-bold text-orange-800">Derse katılacak deneme öğrencileri:</p>
            <ul className="mb-4 grid gap-2.5">
              {trialNames.map((n) => (
                <li key={n} className="rounded-2xl border-2 border-amber-400 bg-amber-100 px-4 py-3 text-xl font-extrabold text-orange-900 sm:text-2xl">
                  🧪 {n}
                </li>
              ))}
            </ul>
            <p className="mb-4 text-base leading-relaxed text-slate-700">
              Lütfen bu öğrencileri derste <b className="text-red-700">karşılayın ve ilgilenin</b>. Yoklamada{' '}
              <b className="text-red-700">«Deneme dersi»</b> olarak görünürler; katılım durumu{' '}
              <b className="text-red-700">koça ve yöneticilere</b> rapor edilir.
            </p>
              </>
            ) : null}
            <p className="mb-5 rounded-xl bg-slate-100 px-3 py-2.5 text-left text-sm leading-relaxed text-slate-600">
              {GROUP_TEACHER_CHECKPOINT_HINT}
            </p>
            <button
              type="button"
              onClick={() => window.location.replace(readyUrl)}
              className="min-h-[56px] w-full rounded-2xl bg-emerald-600 px-6 text-xl font-extrabold text-white shadow-lg hover:bg-emerald-700 sm:w-auto sm:min-w-[260px]"
            >
              {nextLessonTime ? 'Anladım, derse gir' : 'Derse gir'}
            </button>
            <p className="mt-3 text-base text-slate-500">{countdown} sn sonra derse otomatik geçilecek</p>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-[100dvh] min-h-screen items-center justify-center bg-gradient-to-br from-emerald-50 via-slate-50 to-indigo-50 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-lg sm:p-8">
          <p className="font-semibold text-red-700">Bağlantı kurulamadı</p>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">{error}</p>
          <p className="mt-3 text-xs text-slate-500">
            Panele giriş yaptığınızdan emin olun. Ham BBB sunucu linki yerine bu panel bağlantısını kullanın.
          </p>
          <Link
            to={backPath}
            className="mt-6 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white"
          >
            Ders listesine dön
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-[100dvh] min-h-screen items-center justify-center bg-gradient-to-br from-emerald-50 via-slate-50 to-indigo-50 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-lg sm:p-8">
        <Loader2 className="mx-auto h-11 w-11 animate-spin text-indigo-600" aria-hidden />
        <h1 className="mt-5 text-base font-bold leading-snug text-slate-900 sm:text-lg">
          Derse yönlendiriliyorsunuz
        </h1>
        {showTeacherCheckpointHint ? (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-left">
            <p className="flex items-start gap-2 text-sm font-semibold text-amber-950">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden />
              Hatırlatma
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-amber-900/90">{GROUP_TEACHER_CHECKPOINT_HINT}</p>
          </div>
        ) : (
          <p className="mt-2 text-sm text-slate-500">Lütfen bekleyiniz…</p>
        )}
      </div>
    </div>
  );
}
