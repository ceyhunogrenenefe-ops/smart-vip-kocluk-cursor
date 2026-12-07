import { apiFetch } from './session';
import {
  assignBbbWaitingPopup,
  openBbbWaitingPopup,
  paintTrialAlertPopup,
  showBbbWaitingPopupError
} from './bbbWaitingPopup';

/** Öğretmen uyarısı ekranda okunabilsin diye bekleme süresi (sn) */
export const TRIAL_ALERT_SECONDS = 15;

/**
 * Grup dersine katılacak deneme dersi öğrencilerinin adları (öğretmen/yönetici için).
 * Hata ya da gecikmede boş liste döner; derse katılımı asla engellemez.
 */
export async function fetchClassTrialStudentNames(
  id: string,
  kind: 'session' | 'slot' = 'session',
  timeoutMs = 4000
): Promise<string[]> {
  const qs = new URLSearchParams({ scope: 'trial-students', id, kind });
  const req = apiFetch(`/api/class-live-lessons?${qs}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) =>
      (Array.isArray(j?.data) ? j.data : [])
        .map((x: { student_name?: string }) => String(x?.student_name || '').trim())
        .filter(Boolean)
    )
    .catch(() => [] as string[]);
  const timeout = new Promise<string[]>((resolve) => setTimeout(() => resolve([]), timeoutMs));
  return Promise.race([req, timeout]);
}
import { isMobileOrTabletViewport } from './viewportUtils';
import { startEtutSession, todayYmd, type EtutSessionSource } from './etutSession';

export type BbbJoinApi = 'teacher-lessons' | 'class-live-lessons' | 'meetings';

const LESSON_JOIN_WAITING = {
  title: 'Derse yönlendiriliyorsunuz',
  subtitle: ''
};

const GROUP_LESSON_JOIN_WAITING = {
  title: 'Derse yönlendiriliyorsunuz',
  subtitle:
    'Ders bitiminde ders kartı üzerindeki «Nerede Kaldım?» kısmını doldurmanız önemle rica olunur.'
};

function portalJoinPath(
  api: BbbJoinApi,
  id: string,
  options?: { kind?: 'session' | 'slot' }
): string | null {
  if (api === 'class-live-lessons') {
    const q = options?.kind === 'slot' ? '?kind=slot' : '';
    return `/katil/grup/${encodeURIComponent(id)}${q}`;
  }
  if (api === 'teacher-lessons') {
    return `/katil/ozel/${encodeURIComponent(id)}`;
  }
  return null;
}

/**
 * Katıl: BBB odası yoksa sunucuda yeniden oluşturur, güncel join URL ile yönlendirir.
 */
export async function openBbbJoin(
  api: BbbJoinApi,
  id: string,
  options?: {
    kind?: 'session' | 'slot';
    sameTab?: boolean;
    /** Öğretmen/yönetici: deneme dersi öğrencisi varsa bekleme ekranında uyar */
    teacherTrialAlert?: boolean;
    etut?: {
      studentId: string;
      subject?: string;
      topic?: string;
      date?: string;
      plannerEntryId?: string;
      classSessionId?: string;
      source?: EtutSessionSource;
      label?: string;
    };
  }
): Promise<void> {
  if (options?.etut?.studentId) {
    startEtutSession({
      studentId: options.etut.studentId,
      source: options.etut.source || 'class-live',
      subject: options.etut.subject || 'Etüt',
      topic: options.etut.topic || options.etut.label || 'Etüt çalışması',
      date: options.etut.date || todayYmd(),
      plannerEntryId: options.etut.plannerEntryId,
      classSessionId: options.etut.classSessionId || id,
      label: options.etut.label,
    });
  }
  const portalPath = portalJoinPath(api, id, options);

  if (portalPath && (options?.sameTab || isMobileOrTabletViewport())) {
    window.location.assign(portalPath);
    return;
  }

  const waitingCopy = api === 'class-live-lessons' ? GROUP_LESSON_JOIN_WAITING : LESSON_JOIN_WAITING;
  const popup = openBbbWaitingPopup(waitingCopy);
  try {
    const wantTrial = api === 'class-live-lessons' && Boolean(options?.teacherTrialAlert);
    const [url, trialNames] = await Promise.all([
      fetchBbbJoinUrl(api, id, options),
      wantTrial ? fetchClassTrialStudentNames(id, options?.kind === 'slot' ? 'slot' : 'session') : Promise.resolve([] as string[])
    ]);
    if (options?.sameTab) {
      window.location.assign(url);
      return;
    }
    // Deneme öğrencisi varsa: büyük uyarı + «Derse gir» / geri sayım, sonra derse geç
    if (
      trialNames.length &&
      paintTrialAlertPopup(popup, {
        names: trialNames,
        url,
        seconds: TRIAL_ALERT_SECONDS,
        note: waitingCopy.subtitle || undefined
      })
    ) {
      return;
    }
    assignBbbWaitingPopup(popup, url);
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Katılım bağlantısı alınamadı';
    showBbbWaitingPopupError(popup, msg, { title: waitingCopy.title });
    throw e;
  }
}

/** Katılım URL'sini döndürür (yönlendirme yapmadan). */
export async function fetchBbbJoinUrl(
  api: BbbJoinApi,
  id: string,
  options?: { kind?: 'session' | 'slot' }
): Promise<string> {
  let path: string;
  if (api === 'meetings') {
    path = `/api/meetings?op=bbb-join&meeting_id=${encodeURIComponent(id)}`;
  } else if (api === 'class-live-lessons') {
    const kind = options?.kind === 'slot' ? 'slot' : 'session';
    path = `/api/class-live-lessons?op=bbb-join&id=${encodeURIComponent(id)}&kind=${kind}`;
  } else {
    path = `/api/teacher-lessons?op=bbb-join&id=${encodeURIComponent(id)}`;
  }

  const res = await apiFetch(path);
  const j = (await res.json().catch(() => ({}))) as { url?: string; error?: string; refreshed?: boolean };
  if (!res.ok) {
    throw new Error(String(j.error || 'Katılım bağlantısı alınamadı'));
  }
  const url = String(j.url || '').trim();
  if (!url) throw new Error('Toplantı bağlantısı boş');
  return url;
}

/**
 * Kayıt izle: BBB getRecordings ile oynatma URL'si alır ve açar.
 */
export async function openBbbRecording(
  api: 'teacher-lessons' | 'class-live-lessons',
  id: string,
  options?: { kind?: 'session' | 'slot' }
): Promise<void> {
  let path: string;
  if (api === 'class-live-lessons') {
    const kind = options?.kind === 'slot' ? 'slot' : 'session';
    path = `/api/class-live-lessons?op=bbb-recording&id=${encodeURIComponent(id)}&kind=${kind}`;
  } else {
    path = `/api/teacher-lessons?op=bbb-recording&id=${encodeURIComponent(id)}`;
  }

  const res = await apiFetch(path);
  const j = (await res.json().catch(() => ({}))) as {
    playbackUrl?: string;
    error?: string;
    code?: string;
  };
  if (!res.ok) {
    const msg = String(j.error || '');
    if (j.code === 'session_not_found') {
      throw new Error(msg || 'Oturum bulunamadı. Sayfayı yenileyip tekrar deneyin.');
    }
    if (j.code === 'recording_not_found' || j.code === 'recording_audio_only') {
      throw new Error(
        msg ||
          'Kayıt bulunamadı. Derste BBB kaydı başlatıldı mı? Ders bitince birkaç dakika bekleyin; olmazsa BBB yönetim panelinden kayıt linkini kopyalayıp oturuma yapıştırın.'
      );
    }
    if (j.code === 'bbb_meeting_id_missing') {
      throw new Error('Bu ders için BBB oturumu henüz açılmamış. Önce en az bir kez «Katıl» ile derse girilmiş olmalı.');
    }
    if (j.code === 'bbb_recording_timeout' || res.status === 504) {
      throw new Error(
        msg ||
          'BBB sunucusu kayıt listesine zamanında yanıt vermedi. Birkaç dakika sonra tekrar deneyin veya kayıt URL\'sini BBB yönetiminden oturuma yapıştırın.'
      );
    }
    throw new Error(msg || 'Ders kaydı alınamadı');
  }
  const url = String(j.playbackUrl || '').trim();
  if (!url) throw new Error('Kayıt bağlantısı boş');
  window.open(url, '_blank', 'noopener,noreferrer');
}
