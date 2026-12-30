import type { ExamResult } from '../types';
import { createPendingStore } from './pendingRecords.ts';

/** Gönderilememiş deneme sonuçları (bkz. pendingRecords). */
export const PENDING_EXAM_RESULTS_KEY = 'coaching_exam_results_pending';

/** Edesis sonuçlarının aslı Edesis'tedir; tarayıcıdan geri yüklenmez. */
export function isEdesisExam(exam: Pick<ExamResult, 'id' | 'source'>): boolean {
  return exam.source === 'edesis' || String(exam.id || '').startsWith('edesis-');
}

const store = createPendingStore<ExamResult>(PENDING_EXAM_RESULTS_KEY, (e) => !isEdesisExam(e));

export const readPendingExams = store.read;
export const addPendingExam = store.add;
export const patchPendingExam = store.patch;
export const removePendingExam = store.remove;
export const flushPendingExams = store.flush;
