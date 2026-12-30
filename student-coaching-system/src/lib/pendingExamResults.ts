import type { ExamResult } from '../types';

/**
 * Sunucuya yazılamamış (bağlantı koptu, oturum yok) deneme sonuçlarının tarayıcıdaki bekleme listesi.
 *
 * Neden var: Eskiden sayfa her açıldığında o an yüklenen BÜTÜN deneme listesi sunucuya tek tek geri
 * yazılıyordu. Dakikalar süren bu yazma sırasında silinen ya da düzeltilen sonuçlar eski hâline dönüyordu
 * (30 Aralık 2026). Artık yalnız gerçekten gönderilememiş kayıtlar tutulur ve yalnız sunucuda
 * YOKSA eklenir; var olan bir satırın üzerine asla yazılmaz.
 */
export const PENDING_EXAM_RESULTS_KEY = 'coaching_exam_results_pending';

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Edesis sonuçlarının aslı Edesis'tedir; tarayıcıdan geri yüklenmez. */
export function isEdesisExam(exam: Pick<ExamResult, 'id' | 'source'>): boolean {
  return exam.source === 'edesis' || String(exam.id || '').startsWith('edesis-');
}

export function readPendingExams(storage: StorageLike = localStorage): ExamResult[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(PENDING_EXAM_RESULTS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((e): e is ExamResult => Boolean(e && e.id && e.studentId && !isEdesisExam(e)));
  } catch {
    return [];
  }
}

function writePendingExams(list: ExamResult[], storage: StorageLike): void {
  try {
    if (list.length) storage.setItem(PENDING_EXAM_RESULTS_KEY, JSON.stringify(list));
    else storage.removeItem(PENDING_EXAM_RESULTS_KEY);
  } catch (e) {
    console.error('[pendingExamResults] bekleme listesi yazılamadı:', e);
  }
}

export function addPendingExam(exam: ExamResult, storage: StorageLike = localStorage): void {
  if (isEdesisExam(exam)) return;
  writePendingExams([...readPendingExams(storage).filter((e) => e.id !== exam.id), exam], storage);
}

/** Kayıt bekleme listesindeyse günceller; değilse hiçbir şey yapmaz. */
export function patchPendingExam(
  id: string,
  patch: Partial<ExamResult>,
  storage: StorageLike = localStorage
): void {
  const list = readPendingExams(storage);
  if (!list.some((e) => e.id === id)) return;
  writePendingExams(
    list.map((e) => (e.id === id ? { ...e, ...patch, id: e.id, studentId: e.studentId } : e)),
    storage
  );
}

export function removePendingExam(id: string, storage: StorageLike = localStorage): void {
  const list = readPendingExams(storage);
  if (list.some((e) => e.id === id)) writePendingExams(list.filter((e) => e.id !== id), storage);
}

/**
 * Bekleyenleri `insertIfMissing` ile gönderir; başarılı olan listeden düşer, olmayan sonraki açılışa kalır.
 * `insertIfMissing` var olan satıra dokunmamalıdır.
 */
export async function flushPendingExams(opts: {
  canSend: (exam: ExamResult) => boolean;
  insertIfMissing: (exam: ExamResult) => Promise<void>;
  isStale?: () => boolean;
  storage?: StorageLike;
}): Promise<ExamResult[]> {
  const storage = opts.storage ?? localStorage;
  const sent: ExamResult[] = [];
  for (const queued of readPendingExams(storage)) {
    if (opts.isStale?.()) break;
    // Döngü sürerken silinmiş ya da düzenlenmiş olabilir: güncel hâli okunur.
    const exam = readPendingExams(storage).find((e) => e.id === queued.id);
    if (!exam || !opts.canSend(exam)) continue;
    try {
      await opts.insertIfMissing(exam);
      removePendingExam(exam.id, storage);
      sent.push(exam);
    } catch (e) {
      console.warn('[pendingExamResults] gönderilemedi, sonraki açılışta denenecek:', e);
    }
  }
  return sent;
}
