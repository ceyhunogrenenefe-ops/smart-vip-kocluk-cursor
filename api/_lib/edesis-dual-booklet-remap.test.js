/**
 * Regresyon (Aralık 2026, deneme 1821004 "ADRENALİN MÜFREDAT İZLEME LGS-1"):
 * LGS'de öğrenci sözel B, sayısal A kitapçığı seçtiğinde Edesis ingest sayısal cevapları
 * B anahtarıyla puanladı (kitapcikTuruSay dikkate alınmadı): Matematik -0,33, Fen -2,67 net.
 * Doğrusu A anahtarıyla Matematik 5, Fen 14,67 net. Çözüm: sayısal cevaplar soruKarsiligi ile
 * sözel kitapçığın sırasına çevrilip tek kitapçık türüyle gönderilir.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractEdesisAnswerKeyQuestions,
  remapSayisalAnswersToSozelBooklet,
  isLgsSayisalLessonName
} from './edesis-client.js';

// Gerçek cevap anahtarı (GetDenemeCevapAnahtariLst, deneme 363887): "cevap:soruKarsiligi"
const KEY = {
  B: {
    'Türkçe|2|12': 'D:4 A:3 B:2 A:1 C:16 A:13 B:12 C:11 B:10 C:9 C:8 B:7 D:6 B:5 A:15 C:14 C:20 A:19 D:18 D:17',
    'Matematik|1|10': 'D:15 D:16 A:17 B:18 D:19 D:20 B:12 C:13 C:14 A:1 D:2 B:3 A:6 B:7 A:8 B:9 C:10 A:11 C:4 C:5',
    'Fen Bilimleri|14|11': 'B:2 D:1 A:4 C:3 C:6 A:7 D:5 D:8 B:16 B:17 B:18 C:19 A:20 B:9 C:10 A:11 D:12 C:13 D:14 A:15'
  },
  A: {
    'Türkçe|2|12': 'A:4 B:3 A:2 D:1 B:14 D:13 B:12 C:11 C:10 B:9 C:8 B:7 A:6 C:16 A:15 C:5 D:20 D:19 A:18 C:17',
    'Matematik|1|10': 'A:10 D:11 B:12 C:19 C:20 A:13 B:14 A:15 B:16 C:17 A:18 B:7 C:8 C:9 D:1 D:2 A:3 B:4 D:5 D:6',
    'Fen Bilimleri|14|11': 'D:2 B:1 C:4 A:3 D:7 C:5 A:6 D:8 B:14 C:15 A:16 D:17 C:18 D:19 A:20 B:9 B:10 B:11 C:12 A:13'
  }
};

function buildAnswerKeyJson(key = KEY) {
  let soruNo = 0;
  return {
    result: {
      kitapciklar: Object.entries(key).map(([kitapcikTuru, lessons]) => ({
        kitapcikTuru,
        cevaplar: Object.entries(lessons).flatMap(([k, s]) => {
          const [name, lessonId, dersGrupId] = k.split('|');
          return s.split(' ').map((pair, i) => {
            const [cevap, karsilik] = pair.split(':');
            soruNo += 1;
            return {
              denemeCevapAnahtar: {
                soruNo,
                dersSoruNumarasi: i + 1,
                cevap,
                soruKarsiligi: Number(karsilik),
                lessonId: Number(lessonId),
                dersGrupId: Number(dersGrupId),
                iptal: false
              },
              lessonLessonName: name
            };
          });
        })
      }))
    }
  };
}

const keyString = (booklet, lesson) =>
  Object.entries(KEY[booklet]).find(([k]) => k.startsWith(lesson))[1].split(' ').map((p) => p[0]).join('');

function score(ans, key) {
  let d = 0;
  let b = 0;
  for (let i = 0; i < ans.length; i += 1) {
    if (ans[i] === ' ') b += 1;
    else if (ans[i] === key[i]) d += 1;
  }
  return { d, y: ans.length - d - b };
}

// 12.12.2026 gönderimi (öğrenci 3740302): sözel B, sayısal A
const SUBMITTED = [
  { lessonId: 2, dersGrupId: 12, cevaplar: 'DAAACABDBCCBBBACCCDD', lessonName: 'Türkçe' },
  { lessonId: 1, dersGrupId: 10, cevaplar: ' A ADABDCCBBC CDBBAD', lessonName: 'Matematik' },
  { lessonId: 14, dersGrupId: 11, cevaplar: 'BBCADCADACABDDABBBCA', lessonName: 'Fen Bilimleri' }
];

describe('remapSayisalAnswersToSozelBooklet', () => {
  const answerKeyQuestions = extractEdesisAnswerKeyQuestions(buildAnswerKeyJson());

  it('reproduces the bug: A answers scored with B key gave Edesis 4/13 and 3/17', () => {
    assert.deepEqual(score(SUBMITTED[1].cevaplar, keyString('B', 'Matematik')), { d: 4, y: 13 });
    assert.deepEqual(score(SUBMITTED[2].cevaplar, keyString('B', 'Fen')), { d: 3, y: 17 });
  });

  it('sayısal answers moved into B order score like the A key (Mat 8/9, Fen 16/4)', () => {
    const r = remapSayisalAnswersToSozelBooklet({
      answerKeyQuestions,
      sozelBooklet: 'B',
      sayisalBooklet: 'A',
      dersCevaplari: SUBMITTED
    });
    assert.equal(r.ok, true);
    assert.equal(r.changed, true);
    assert.deepEqual(r.remappedLessons, ['Matematik', 'Fen Bilimleri']);
    const byId = Object.fromEntries(r.dersCevaplari.map((d) => [d.lessonId, d.cevaplar]));
    // Sözel ders değişmez
    assert.equal(byId[2], SUBMITTED[0].cevaplar);
    // Sayısal: B anahtarıyla puanlanınca A anahtarıyla aynı sonuç
    assert.deepEqual(score(byId[1], keyString('B', 'Matematik')), score(SUBMITTED[1].cevaplar, keyString('A', 'Matematik')));
    assert.deepEqual(score(byId[1], keyString('B', 'Matematik')), { d: 8, y: 9 });
    assert.deepEqual(score(byId[14], keyString('B', 'Fen')), { d: 16, y: 4 });
    // Boşlar boş kalır, uzunluk korunur
    assert.equal(byId[1].length, 20);
    assert.equal([...byId[1]].filter((c) => c === ' ').length, 3);
  });

  it('works the other way too (sözel A, sayısal B)', () => {
    const bAnswers = keyString('B', 'Matematik'); // B kitapçığında tam doğru
    const r = remapSayisalAnswersToSozelBooklet({
      answerKeyQuestions,
      sozelBooklet: 'A',
      sayisalBooklet: 'B',
      dersCevaplari: [{ lessonId: 1, dersGrupId: 10, cevaplar: bAnswers, lessonName: 'Matematik' }]
    });
    assert.equal(r.ok, true);
    assert.equal(r.dersCevaplari[0].cevaplar, keyString('A', 'Matematik'));
  });

  it('same booklet: nothing changes', () => {
    const r = remapSayisalAnswersToSozelBooklet({
      answerKeyQuestions,
      sozelBooklet: 'A',
      sayisalBooklet: 'A',
      dersCevaplari: SUBMITTED
    });
    assert.equal(r.changed, false);
    assert.equal(r.dersCevaplari, SUBMITTED);
  });

  it('refuses (ok:false) when the counterpart map is missing or not one-to-one', () => {
    const json = buildAnswerKeyJson();
    for (const item of json.result.kitapciklar[1].cevaplar) item.denemeCevapAnahtar.soruKarsiligi = 1;
    const r = remapSayisalAnswersToSozelBooklet({
      answerKeyQuestions: extractEdesisAnswerKeyQuestions(json),
      sozelBooklet: 'B',
      sayisalBooklet: 'A',
      dersCevaplari: SUBMITTED
    });
    assert.equal(r.ok, false);
    assert.equal(r.dersCevaplari, SUBMITTED);
  });

  it('refuses when choices differ between booklets', () => {
    const json = buildAnswerKeyJson();
    const first = json.result.kitapciklar[1].cevaplar.find((c) => c.lessonLessonName === 'Matematik');
    first.denemeCevapAnahtar.cevap = first.denemeCevapAnahtar.cevap === 'A' ? 'B' : 'A';
    const r = remapSayisalAnswersToSozelBooklet({
      answerKeyQuestions: extractEdesisAnswerKeyQuestions(json),
      sozelBooklet: 'B',
      sayisalBooklet: 'A',
      dersCevaplari: SUBMITTED
    });
    assert.equal(r.ok, false);
  });

  it('refuses when there is no answer key at all', () => {
    const r = remapSayisalAnswersToSozelBooklet({
      answerKeyQuestions: [],
      sozelBooklet: 'B',
      sayisalBooklet: 'A',
      dersCevaplari: SUBMITTED
    });
    assert.equal(r.ok, false);
  });
});

describe('isLgsSayisalLessonName', () => {
  it('Matematik and Fen are sayısal; sözel lessons are not', () => {
    for (const n of ['Matematik', 'MATEMATİK', 'LGS-MATEMATİK', 'Fen Bilimleri', 'LGS-FEN BİLİMLERİ']) {
      assert.equal(isLgsSayisalLessonName(n), true, n);
    }
    for (const n of ['Türkçe', 'İnkılap Tarihi', 'Din Kültürü', 'İngilizce', 'Felsefe']) {
      assert.equal(isLgsSayisalLessonName(n), false, n);
    }
  });
});
