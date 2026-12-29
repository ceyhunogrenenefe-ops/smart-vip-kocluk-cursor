import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JUNIOR_VIP_GUIDE, JUNIOR_VIP_PARENT_NAV, guideForPrompt, isHowQuestion, matchGuide, matchGuideShort } from './junior-vip-guide.js';
import { JUNIOR_VIP_STUDENT_NAV } from './junior-vip-student-nav.js';
import { navPathAllowed } from './junior-vip-nav.js';

const SORULAR = {
  "Yazılı PDF'leri nereden indirebilirim?": 'yazili_pdf',
  'Yazılıya hazırlık föyleri nerede?': 'yazili_pdf',
  'Yazılılara nasıl hazırlanırım?': 'yazili_pdf',
  'Yazılı notlarımı nerede görürüm?': 'yazili_not',
  'Özel derse nereden girebilirim?': 'ozel_ders',
  'Özel dersim nerede?': 'ozel_ders',
  'Etüte nasıl katılabilirim?': 'etut',
  'Etüde nereden girerim?': 'etut',
  'Canlı derse nasıl girerim?': 'canli_ders',
  'Dersim görünmüyor': 'canli_ders',
  'Derse giremiyorum': 'canli_ders',
  'Deneme kulübüne nasıl katılırım?': 'deneme_giris',
  'Deneme programı nerede?': 'deneme_takvim',
  'Deneme sonuçlarını nerede görürüm?': 'deneme_sonuc',
  'Ders kaydını nereden izlerim?': 'kayit_izle',
  'Şifremi nasıl değiştiririm?': 'sifre',
  'Koçumla görüşmeye nereden girerim?': 'gorusme',
  'Soru nasıl sorarım?': 'soru_sor',
  'Kitaplarımı nereden görebilirim?': 'kitap',
  'Ödevlerim nerede?': 'odev'
};

for (const panel of ['student', 'parent']) {
  test(`rehber (${panel}): sık sorulan sorular doğru konuya gider`, () => {
    for (const [soru, id] of Object.entries(SORULAR)) {
      assert.ok(isHowQuestion(soru), soru);
      assert.equal(matchGuide(soru, panel)?.id, id, soru);
    }
  });
}

test('rehber: veli soruları', () => {
  assert.equal(matchGuide('Oğlum derse girdi mi?', 'parent').id, 'devamsizlik');
  assert.equal(matchGuide('Kargom nerede?', 'parent').id, 'kitap');
  assert.equal(matchGuide('Öğrenci hesabına nasıl girerim?', 'parent').id, 'hesap');
  assert.equal(matchGuideShort('yazılı pdf', 'student').id, 'yazili_pdf');
});

test('rehber: ders çalışma öğüdü sorusu sayfa tarifi sanılmaz', () => {
  assert.equal(matchGuide('Matematik dersine nasıl çalışmalıyım?', 'student'), null);
  assert.equal(isHowQuestion('Bugün dersim var mı?'), false);
});

test('rehber: bütün sayfalar katalogda ve role açık; veli yalnız veli panelini açar', () => {
  const izinler = readFileSync(new URL('../../student-coaching-system/src/config/rolePermissions.ts', import.meta.url), 'utf8');
  for (const g of JUNIOR_VIP_GUIDE) {
    if (g.student?.action) {
      const p = g.student.action.path;
      assert.ok(navPathAllowed(JUNIOR_VIP_STUDENT_NAV, p), p);
      const kok = p.split('?')[0].replace(/^\/student-dashboard\/.*/, '/student-dashboard');
      const satir = izinler.split('\n').find((l) => l.includes(`'${kok}':`));
      assert.match(satir || '', /'student'/, p);
    }
    if (g.parent?.action) {
      assert.ok(g.parent.action.path.startsWith('/veli-paneli'), g.id);
      assert.ok(navPathAllowed(JUNIOR_VIP_PARENT_NAV, g.parent.action.path), g.id);
    }
  }
  const panel = readFileSync(new URL('../../student-coaching-system/src/pages/parent/ParentPanelPage.tsx', import.meta.url), 'utf8');
  for (const n of JUNIOR_VIP_PARENT_NAV) {
    const tab = n.path.split('tab=')[1];
    if (tab) assert.ok(panel.includes(`key: '${tab}'`), tab);
  }
  assert.ok(guideForPrompt('parent').length < 6000);
});
