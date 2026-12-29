import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JUNIOR_VIP_GUIDE, JUNIOR_VIP_PARENT_NAV, guideForPrompt, isHowQuestion, isTeacherHelp, matchGuide, matchGuideShort } from './junior-vip-guide.js';
import { JUNIOR_VIP_TEACHER_GUIDE } from './junior-vip-teacher-guide.js';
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

const OGRETMEN_SORULARI = {
  'Yeni özel ders nasıl eklerim?': 'ders_ekle',
  'Özel ders atamasını nasıl yaparım?': 'ders_ekle',
  'Öğrencime ders nasıl atarım?': 'ders_ekle',
  '8. sınıf öğrencime özel ders eklemek istiyorum': 'ders_ekle',
  'Sınıfa yeni ders nasıl eklerim?': 'grup_ders_ekle',
  'Dersi 10 dakika ertelemek istiyorum': 'ders_ertele',
  'Ders saatini nasıl değiştiririm?': 'ders_ertele',
  'Özel dersimi nasıl ertelerim?': 'ders_ertele',
  'Grup dersini 10 dakika nasıl ertelerim?': 'grup_saat_degistir',
  'Dersi nasıl iptal ederim?': 'ders_iptal',
  'Öğrencim listede görünmüyor': 'ogrenci_atama',
  'Bana öğrenci nasıl atanır?': 'ogrenci_atama',
  'Mikrofonum çalışmıyor': 'ses_mikrofon',
  'Mikrofonu nasıl açarım?': 'ses_mikrofon',
  'Sesim gitmiyor': 'ses_mikrofon',
  'Öğrenci beni duymuyor': 'ses_mikrofon',
  'Yoklama nasıl alınır?': 'yoklama',
  'Deneme sınav sonuçlarını nasıl görebilirim?': 'deneme_sonuc',
  'Deneme takvimi nerede?': 'deneme_takvim',
  "Yazılı PDF'lerini nereden görebilirim?": 'yazili_pdf',
  "Yazılı PDF'i nasıl yüklerim?": 'yazili_pdf',
  'Müsait saatlerimi nasıl girerim?': 'musaitlik',
  'Şifremi nasıl değiştiririm?': 'sifre',
  'Ders kaydını nereden izlerim?': 'kayit_izle',
  'Özel derslerimi nerede görürüm?': 'ozel_ders',
  'Derse nasıl girerim?': 'canli_ders'
};

test('rehber (öğretmen): sorular doğru konuya gider', () => {
  for (const [soru, id] of Object.entries(OGRETMEN_SORULARI)) {
    assert.ok(isTeacherHelp(soru), soru);
    assert.equal(matchGuide(soru, 'teacher')?.id, id, soru);
  }
  assert.equal(isTeacherHelp('Bugün derslerim neler?'), false);
  assert.equal(isTeacherHelp('Yoklama raporunu aç'), false);
  assert.equal(matchGuide('Duyurular nerede?', 'teacher'), null);
});

test('rehber (öğretmen): sayfalar öğretmene açık, düğme adları ekranda var', () => {
  const src = (p) => readFileSync(new URL(`../../student-coaching-system/src/${p}`, import.meta.url), 'utf8');
  const izinler = src('config/rolePermissions.ts').split('\n');
  for (const g of JUNIOR_VIP_TEACHER_GUIDE) {
    if (!g.teacher.action) continue;
    const { path } = g.teacher.action;
    assert.match(izinler.find((l) => l.includes(`'${path}':`)) || '', /'teacher'/, path);
  }
  const ekran = {
    'pages/LiveLessons.tsx': ['Yeni canlı özel ders', 'Tekrarlayan ders', 'Yalnızca bu ders', 'Düzenle', 'İptal et'],
    'components/liveLessons/LiveLessonCard.tsx': ['Dersi Başlat', 'Ders yapıldı'],
    'pages/ClassLiveLessons.tsx': ['Gecikme / erken bitiş', 'Yalnızca bu oturum', 'Tarihli oturumları oluştur', 'Kaydı izle', 'Ders durumu', 'Yoklama'],
    'pages/YaziliHazirlikPage.tsx': ['PDF yükle', 'İndir'],
    'pages/EdesisExamAnalysisPage.tsx': ['Karne ve raporlar', 'Sınav türü'],
    'pages/MyProfilePage.tsx': ['Şifre değiştir']
  };
  const metin = guideForPrompt('teacher');
  for (const [dosya, adlar] of Object.entries(ekran)) {
    const kod = src(dosya);
    for (const ad of adlar) {
      assert.ok(kod.includes(ad), `${dosya}: ${ad}`);
      assert.ok(metin.includes(ad) || ad === 'Sınav türü', `rehber: ${ad}`);
    }
  }
  assert.ok(metin.length < 9000);
});
