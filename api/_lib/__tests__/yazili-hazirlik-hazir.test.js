import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HAZIR_KURUM_ID,
  hazirCalismalar,
  hazirIdMi,
  hazirIdSinifi,
  hazirIndirme,
  hazirSeviye
} from '../yazili-hazirlik-hazir.js';

const sinif = (id, class_level, institution_id = HAZIR_KURUM_ID) => ({ id, name: id, class_level, institution_id });

test('yalnizca bu kurumun 5-8. siniflari hazir calisma gorur', () => {
  assert.equal(hazirSeviye(sinif('a', '5')), 5);
  assert.equal(hazirSeviye(sinif('a', 'LGS')), 8);
  assert.equal(hazirSeviye(sinif('a', '9')), null);
  assert.equal(hazirSeviye(sinif('a', '4')), null);
  assert.equal(hazirSeviye(sinif('a', null)), null);
  assert.equal(hazirSeviye(sinif('a', '7', 'baska-kurum')), null);
});

test('her sinifta 6 ders x 3 calisma, hepsi 1. donem 2. yazili', () => {
  for (const s of ['5', '6', '7', 'LGS']) {
    const liste = hazirCalismalar([sinif('x', s)]);
    assert.equal(liste.length, 18);
    assert.ok(liste.every((d) => d.donem === 1 && d.yazili === 2 && d.mine === false));
    assert.equal(new Set(liste.map((d) => d.id)).size, 18);
  }
});

test('1 ozet, 2 yazili sorulari, 3 yuz soruluk calisma', () => {
  const s = sinif('x', '6');
  const mat = hazirCalismalar([s]).filter((d) => d.subject === 'MATEMATİK');
  const url = (n) => hazirIndirme(mat.find((d) => d.calisma === n).id, s).url;
  assert.match(url(1), /\/6-sinif-matematik-1-donem-2-yazili-konu-ozeti\.pdf$/);
  assert.match(url(2), /\/6-sinif-matematik-1-donem-2-yazili-sorulari\.pdf$/);
  assert.match(url(3), /\/6-sinif-matematik-1-donem-2-yazili-100-soruda\.pdf$/);
});

test('raf basligi yalniz 5-8 hazir calismalarinda gelir, lisede hic yoktur', () => {
  const adlar = [...new Set(hazirCalismalar([sinif('x', '5')]).map((d) => `${d.calisma}:${d.raf_adi}`))];
  assert.deepEqual(adlar, ['1:Konu özeti', '2:Yazılı soruları', '3:100 soruluk ek çalışma']);
  for (const s of ['9', '10', '11', '12', 'YKS']) assert.deepEqual(hazirCalismalar([sinif('x', s)]), []);
});

test('8. sinifta sosyal yerine inkilap vardir', () => {
  const dersler = new Set(hazirCalismalar([sinif('x', 'LGS')]).map((d) => d.subject));
  assert.ok(dersler.has('İNKILAP TARİHİ'));
  assert.ok(!dersler.has('SOSYAL BİLGİLER'));
});

test('ders adi sinifta nasil yaziliyorsa oyle kullanilir, deneme dersiyle karismaz', () => {
  const s = sinif('x', '7');
  const liste = hazirCalismalar([s], { x: ['DENEME SINAVI', 'Fen Bilimleri'] }, [{ class_id: 'x', subject: 'Türkçe' }]);
  const dersler = new Set(liste.map((d) => d.subject));
  assert.ok(dersler.has('Fen Bilimleri') && !dersler.has('FEN BİLGİSİ'));
  assert.ok(dersler.has('Türkçe') && !dersler.has('TÜRKÇE'));
  assert.ok(!dersler.has('DENEME SINAVI'));
});

test('kimlik baska sinifla ya da olmayan dersle kullanilamaz', () => {
  const s = sinif('x', 'LGS');
  assert.equal(hazirIdSinifi('hazir~x~fen~1'), 'x');
  assert.equal(hazirIdMi('8b0f1b5e-0000-4000-8000-000000000000'), false);
  assert.equal(hazirIndirme('hazir~y~fen~1', s), null);
  assert.equal(hazirIndirme('hazir~x~sosyal~1', s), null);
  assert.equal(hazirIndirme('hazir~x~fen~4', s), null);
  assert.equal(hazirIndirme('hazir~x~fen~1', { ...s, institution_id: 'baska' }), null);
});
