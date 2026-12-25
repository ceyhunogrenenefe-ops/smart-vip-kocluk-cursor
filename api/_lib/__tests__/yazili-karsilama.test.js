import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';

const { karsilamaAcik, ogrenciMesajlari, ogretmenMesajlari, veliMesajlari } = await import('../yazili-karsilama.js');
const { HAZIR_KURUM_ID } = await import('../yazili-hazirlik-hazir.js');

const s = (class_level, institution_id = HAZIR_KURUM_ID) => ({ id: class_level, class_level, institution_id });

test('12, YKS, ilkokul ve baska kurum mesaj gormez', () => {
  for (const c of [s('12'), s('YKS'), s('4'), s('7', 'baska')]) {
    assert.deepEqual(ogrenciMesajlari([c]), []);
    assert.deepEqual(ogretmenMesajlari([c]), []);
    assert.deepEqual(veliMesajlari([{ name: 'A', siniflar: [c] }]), []);
  }
  assert.deepEqual(ogrenciMesajlari([]), []);
});

test('5-7 derse hazirlik, 8 etut metni alir', () => {
  for (const c of ['5', '6', '7']) assert.match(ogrenciMesajlari([s(c)])[0].metin, /Dersten önce/);
  const sekiz = ogrenciMesajlari([s('LGS')])[0].metin;
  assert.match(sekiz, /etüt saatlerinde/);
  assert.doesNotMatch(sekiz, /Dersten önce/);
});

test('9-11 kendi metnini alir, 100 soruluk calismadan soz edilmez', () => {
  for (const c of ['9', '10', '11']) {
    const hepsi = [
      ...ogrenciMesajlari([s(c)]),
      ...ogretmenMesajlari([s(c)]),
      ...veliMesajlari([{ name: 'A', siniflar: [s(c)] }])
    ];
    assert.equal(hepsi.length, 3);
    for (const m of hepsi) {
      assert.equal(m.kod, 'lise');
      assert.match(m.metin, /yazılı soruları/);
      assert.doesNotMatch(m.metin, /100 soruluk|etüt/);
    }
    assert.match(hepsi[1].metin, /^9, 10 ve 11\. sınıfların/);
  }
  assert.equal(ogrenciMesajlari([s('6')])[0].kod, 'ortaokul');
});

test('ogretmen yalniz girdigi siniflarin metnini gorur, lise ayri mesajdir', () => {
  const karma = ogretmenMesajlari([s('6'), s('9')]);
  assert.deepEqual(karma.map((m) => m.kod), ['ortaokul', 'lise']);
  assert.deepEqual(karma[0], ogretmenMesajlari([s('6')])[0]);
  assert.doesNotMatch(karma[0].metin, /8\. sınıf/);
  assert.match(ogretmenMesajlari([s('LGS')])[0].metin, /^8\. sınıfların/);
  const ikisi = ogretmenMesajlari([s('5'), s('LGS')]);
  assert.equal(ikisi.length, 1);
  assert.match(ikisi[0].metin, /^5–8\. sınıfların/);
});

test('veli: kardesler turune gore ayrilir, veliye git dugmesi yok', () => {
  const m = veliMesajlari([
    { name: 'Ali', siniflar: [s('6')] },
    { name: 'Ece', siniflar: [s('LGS')] },
    { name: 'Can', siniflar: [s('10')] }
  ]);
  assert.deepEqual(m.map((x) => x.kime), ['Ali', 'Ece', 'Can']);
  assert.ok(m.every((x) => x.git === false));
  assert.equal(veliMesajlari([{ name: 'Ali', siniflar: [s('6')] }])[0].kime, '');
});

test('15 Ocak gun sonuna kadar acik', () => {
  assert.equal(karsilamaAcik(new Date('2027-01-15T23:59:00+03:00')), true);
  assert.equal(karsilamaAcik(new Date('2027-01-16T00:00:00+03:00')), false);
});
