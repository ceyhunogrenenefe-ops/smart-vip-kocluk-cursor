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

test('yalnizca bu kurumun 5-11. siniflari hazir calisma gorur', () => {
  assert.equal(hazirSeviye(sinif('a', '5')), 5);
  assert.equal(hazirSeviye(sinif('a', 'LGS')), 8);
  assert.equal(hazirSeviye(sinif('a', '9')), 9);
  assert.equal(hazirSeviye(sinif('a', '11')), 11);
  assert.equal(hazirSeviye(sinif('a', '12')), null);
  assert.equal(hazirSeviye(sinif('a', '9', 'baska-kurum')), null);
  assert.equal(hazirSeviye(sinif('a', '4')), null);
  assert.equal(hazirSeviye(sinif('a', null)), null);
  assert.equal(hazirSeviye(sinif('a', '7', 'baska-kurum')), null);
});

test('ortaokulda her sinifta 6 ders x 3 calisma, hepsi 1. donem 2. yazili', () => {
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

test('ortaokulda uc rafin da basligi gelir, 12 ve YKS hic calisma gormez', () => {
  const adlar = [...new Set(hazirCalismalar([sinif('x', '5')]).map((d) => `${d.calisma}:${d.raf_adi}`))];
  assert.deepEqual(adlar, ['1:Konu özeti', '2:Yazılı soruları', '3:100 soruluk ek çalışma']);
  for (const s of ['12', 'YKS']) assert.deepEqual(hazirCalismalar([sinif('x', s)]), []);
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

test('lisede 5 ders x 2 calisma: ozet ve sorular, 100 soruluk calisma yok', () => {
  for (const s of ['9', '10', '11']) {
    const sn = sinif('x', s);
    const liste = hazirCalismalar([sn]);
    assert.equal(liste.length, 10);
    assert.deepEqual([...new Set(liste.map((d) => `${d.calisma}:${d.raf_adi}`))], ['1:Konu özeti', '2:Yazılı soruları']);
    assert.deepEqual([...new Set(liste.map((d) => d.subject))].sort(), ['BİYOLOJİ', 'EDEBİYAT', 'FİZİK', 'KİMYA', 'MATEMATİK'].sort());
    assert.equal(hazirIndirme('hazir~x~fizik~3', sn), null);
    assert.equal(hazirIndirme('hazir~x~turkce~1', sn), null);
    assert.ok(hazirIndirme('hazir~x~edebiyat~1', sn).url.endsWith(`/${s}-sinif-edebiyat-1-donem-2-yazili-konu-ozeti.pdf`));
    assert.ok(hazirIndirme('hazir~x~fizik~2', sn).url.endsWith(`/${s}-sinif-fizik-1-donem-2-yazili-sorulari.pdf`));
  }
  assert.equal(hazirIndirme('hazir~x~fizik~1', sinif('x', '7')), null);
});

test('lisede ders adi programdaki yazimla gelir', () => {
  const dersler = new Set(hazirCalismalar([sinif('x', '11')], { x: ['Türkçe', 'Edebiyat', 'Fizik'] }).map((d) => d.subject));
  assert.ok(dersler.has('Edebiyat') && dersler.has('Fizik'));
  assert.ok(!dersler.has('Türkçe') && !dersler.has('EDEBİYAT'));
});
