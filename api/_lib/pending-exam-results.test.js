import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PENDING_EXAM_RESULTS_KEY,
  addPendingExam,
  flushPendingExams,
  patchPendingExam,
  readPendingExams,
  removePendingExam
} from '../../student-coaching-system/src/lib/pendingExamResults.ts';
import { appendMissing, createPendingStore } from '../../student-coaching-system/src/lib/pendingRecords.ts';

const depo = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k)
  };
};
const sinav = (id, ek = {}) => ({ id, studentId: 's1', source: 'manual', totalNet: 10, subjects: [], ...ek });
/** Sunucu: var olan satıra dokunmayan ekleme. */
const sunucu = (satirlar = {}) => ({
  satirlar,
  ekle: async (e) => {
    if (!satirlar[e.id]) satirlar[e.id] = e;
  }
});
const hepsi = () => true;

test('gönderilememiş elle girilen sonuç sonraki açılışta gönderilir ve listeden düşer', async () => {
  const storage = depo();
  const s = sunucu();
  addPendingExam(sinav('1'), storage);
  const giden = await flushPendingExams({ canSend: hepsi, insertIfMissing: s.ekle, storage });
  assert.deepEqual(giden.map((e) => e.id), ['1']);
  assert.ok(s.satirlar['1']);
  assert.equal(storage.getItem(PENDING_EXAM_RESULTS_KEY), null);
  delete s.satirlar['1']; // başka yerden silindi
  await flushPendingExams({ canSend: hepsi, insertIfMissing: s.ekle, storage });
  assert.equal(s.satirlar['1'], undefined, 'silinen sonuç geri gelmemeli');
});

test('sunucuda düzeltilmiş sonucun üzerine yazılmaz', async () => {
  const storage = depo();
  const s = sunucu({ 1: sinav('1', { totalNet: 76 }) });
  addPendingExam(sinav('1', { totalNet: 13.33 }), storage);
  await flushPendingExams({ canSend: hepsi, insertIfMissing: s.ekle, storage });
  assert.equal(s.satirlar['1'].totalNet, 76);
});

test('Edesis sonucu bekleme listesine girmez, elle konsa bile gönderilmez', async () => {
  const storage = depo();
  const s = sunucu();
  addPendingExam(sinav('edesis-1-s1', { source: 'edesis' }), storage);
  assert.equal(readPendingExams(storage).length, 0);
  storage.setItem(PENDING_EXAM_RESULTS_KEY, JSON.stringify([sinav('edesis-1-s1')]));
  await flushPendingExams({ canSend: hepsi, insertIfMissing: s.ekle, storage });
  assert.deepEqual(s.satirlar, {});
});

test('gönderim yine başarısızsa ya da öğrenci kapsam dışıysa sonuç kaybolmaz', async () => {
  const storage = depo();
  addPendingExam(sinav('1'), storage);
  addPendingExam(sinav('2', { studentId: 's2' }), storage);
  const warn = console.warn;
  console.warn = () => {};
  await flushPendingExams({
    canSend: (e) => e.studentId === 's1',
    insertIfMissing: async () => {
      throw new Error('bağlantı yok');
    },
    storage
  });
  console.warn = warn;
  assert.deepEqual(readPendingExams(storage).map((e) => e.id), ['1', '2']);
});

test('gönderim sürerken silinen gönderilmez, düzenlenen son hâliyle gider', async () => {
  const storage = depo();
  const s = sunucu();
  ['1', '2', '3'].forEach((id) => addPendingExam(sinav(id), storage));
  await flushPendingExams({
    canSend: hepsi,
    storage,
    insertIfMissing: async (e) => {
      if (e.id === '1') {
        removePendingExam('2', storage);
        patchPendingExam('3', { totalNet: 42 }, storage);
      }
      await s.ekle(e);
    }
  });
  assert.deepEqual(Object.keys(s.satirlar), ['1', '3']);
  assert.equal(s.satirlar['3'].totalNet, 42);
});

test('kullanıcı değişirse gönderim durur; bozuk depo hata vermez', async () => {
  const storage = depo();
  const s = sunucu();
  addPendingExam(sinav('1'), storage);
  await flushPendingExams({ canSend: hepsi, insertIfMissing: s.ekle, isStale: () => true, storage });
  assert.deepEqual(s.satirlar, {});
  assert.equal(readPendingExams(storage).length, 1);
  storage.setItem(PENDING_EXAM_RESULTS_KEY, '{bozuk');
  assert.deepEqual(readPendingExams(storage), []);
});

test('sayfa açılışı deneme listesini topluca geri yazmaz', () => {
  const src = readFileSync(
    new URL('../../student-coaching-system/src/context/AppContext.tsx', import.meta.url),
    'utf8'
  );
  assert.equal(src.match(/upsertExamResultFromApp\(/g)?.length, 1, 'yalnız addExamResult kullanmalı');
  assert.doesNotMatch(src, /loadFromStorage<ExamResult\[\]>/);
  assert.match(src, /insertExamResultIfMissing\(/);
  const db = readFileSync(new URL('../../student-coaching-system/src/lib/database.ts', import.meta.url), 'utf8');
  assert.match(db.split('async insertExamResultIfMissing')[1].slice(0, 700), /ignoreDuplicates: true/);
});

test('okuma kayıtları ve AI önerileri de topluca geri yazılmaz, yalnız bekleyenler eklenir', () => {
  const src = readFileSync(
    new URL('../../student-coaching-system/src/context/AppContext.tsx', import.meta.url),
    'utf8'
  );
  assert.doesNotMatch(src, /loadFromStorage<(ReadingLog|AICoachSuggestion)\[\]>/);
  assert.equal(src.match(/upsertAiCoachSuggestion\(/g)?.length, 1, 'yalnız addAISuggestion kullanmalı');
  assert.equal(src.match(/upsertReadingLogFromApp\(/g)?.length, 2, 'yalnız ekleme ve düzenleme kullanmalı');
  const db = readFileSync(new URL('../../student-coaching-system/src/lib/database.ts', import.meta.url), 'utf8');
  for (const ad of ['insertReadingLogIfMissing', 'insertAiCoachSuggestionIfMissing']) {
    assert.match(db.split(`async ${ad}`)[1].slice(0, 700), /ignoreDuplicates: true/);
  }
});

test('ayrı bekleme listeleri birbirine karışmaz; var olan kayıt ekranda ikilenmez', async () => {
  const storage = depo();
  const okuma = createPendingStore('okuma');
  const oneri = createPendingStore('oneri');
  okuma.add({ id: 'a', studentId: 's1' }, storage);
  oneri.add({ id: 'b', studentId: 's1' }, storage);
  const s = sunucu();
  await okuma.flush({ canSend: hepsi, insertIfMissing: s.ekle, storage });
  assert.deepEqual(Object.keys(s.satirlar), ['a']);
  assert.deepEqual(oneri.read(storage).map((r) => r.id), ['b']);
  assert.deepEqual(appendMissing([{ id: 'a', v: 2 }], [{ id: 'a', v: 1 }, { id: 'c', v: 1 }]), [
    { id: 'a', v: 2 },
    { id: 'c', v: 1 }
  ]);
});
