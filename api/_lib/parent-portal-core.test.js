import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parentPhoneKey,
  looksLikePhoneLogin,
  parentUserIdForPhoneKey,
  parentInternalEmail,
  formatPhoneKeyTr,
  generateParentPassword,
  validateNewParentPassword,
  groupStudentsByParentPhone,
  buildParentCredentialsMessage,
  resolveParentLoginUrl,
  normalizeParentWrittenExamInput,
  humanizeParentSendError
} from './parent-portal-core.js';

test('veli telefon anahtarı: TR önekten bağımsız, ülke kodlu', () => {
  for (const v of ['0532 123 45 67', '+90 532 123 4567', '905321234567', '5321234567', '(0532) 123-45-67', '0090 532 123 45 67']) {
    assert.equal(parentPhoneKey(v), '905321234567', v);
  }
  assert.equal(parentPhoneKey(''), null);
  assert.equal(parentPhoneKey('0212 123 45 67'), null, 'sabit hat veli hesabı olmaz');
  assert.equal(parentPhoneKey('12345'), null);
});

test('yurt dışı veli numarası Türk numarası sanılmaz', () => {
  // Eski hata: son 10 hane '5567049427' → +90 556… (yanlış kişi)
  assert.equal(parentPhoneKey('4915567049427'), '4915567049427');
  assert.equal(parentPhoneKey('+49 176 65383551'), '4917665383551');
  assert.equal(formatPhoneKeyTr('4917665383551'), '+49 17665383551');
});

test('hatalı numaralar hesap açmaz', () => {
  assert.equal(parentPhoneKey('+054644823595'), null, 'bir hane fazla');
  assert.equal(parentPhoneKey('0533929930'), null, 'bir hane eksik');
  assert.equal(parentPhoneKey('1767938574'), null);
  assert.equal(parentPhoneKey('admin@smartkocluk.com'), null);
  assert.equal(parentPhoneKey('9053212345'), null, '90 ile başlayıp TR cep değil');
});

test('giriş alanı: telefon mu e-posta mı', () => {
  assert.equal(looksLikePhoneLogin('0532 123 45 67'), true);
  assert.equal(looksLikePhoneLogin('5321234567'), true);
  assert.equal(looksLikePhoneLogin('+49 176 65383551'), true);
  assert.equal(looksLikePhoneLogin('veli@ornek.com'), false);
  assert.equal(looksLikePhoneLogin('ogrenci123'), false);
  assert.equal(looksLikePhoneLogin(''), false);
});

test('veli kimliği ve iç e-posta öğrencininkiyle çakışmaz', () => {
  assert.equal(parentUserIdForPhoneKey('905321234567'), 'parent-905321234567');
  assert.equal(parentInternalEmail('905321234567'), 'veli-905321234567@veli.smartkocluk.local');
  assert.equal(formatPhoneKeyTr('905321234567'), '0532 123 45 67');
});

test('ilk şifre 6 haneli rakam', () => {
  for (let i = 0; i < 50; i += 1) assert.match(generateParentPassword(), /^[1-9]\d{5}$/);
  assert.equal(validateNewParentPassword('12345'), 'Şifre en az 6 karakter olmalı.');
  assert.equal(validateNewParentPassword('gizli123'), null);
});

test('kardeşler aynı veli altında toplanır, arşivdekiler dahil edilmez', () => {
  const groups = groupStudentsByParentPhone([
    { id: 's1', name: 'Zeynep', parent_phone: '0532 123 45 67', parent_name: 'Ayşe Yılmaz', institution_id: 'i1' },
    { id: 's2', name: 'Ali', parent_phone: '+905321234567', parent_name: '', institution_id: 'i1' },
    { id: 's3', name: 'Arşiv', parent_phone: '05321234567', deleted_at: '2026-10-01' },
    { id: 's4', name: 'Telefonsuz', parent_phone: '' },
    { id: 's5', name: 'Başka', parent_phone: '05559998877', institution_id: 'i2' }
  ]);
  assert.equal(groups.size, 2);
  const g = groups.get('905321234567');
  assert.deepEqual(
    g.students.map((s) => s.id),
    ['s2', 's1']
  );
  assert.equal(g.parentName, 'Ayşe Yılmaz');
  assert.equal(groups.get('905559998877').students.length, 1);
});

test('giriş bilgisi mesajı kullanıcı adı ve şifreyi içerir', () => {
  const msg = buildParentCredentialsMessage({
    parentName: 'Ayşe Yılmaz',
    studentNames: ['Ali', 'Zeynep'],
    phoneKey: '905321234567',
    password: '482913',
    loginUrl: 'https://www.dersonlinevipkocluk.com/login',
    institutionName: 'Smart Koçluk'
  });
  assert.match(msg, /^Sayın Ayşe Yılmaz,/);
  assert.match(msg, /Ali ve Zeynep için/);
  assert.match(msg, /Kullanıcı adı: 0532 123 45 67/);
  assert.match(msg, /Şifre: 482913/);
  assert.match(msg, /Giriş: https:\/\/www\.dersonlinevipkocluk\.com\/login/);
});

test('giriş linki yalnız https canlı alan adı', () => {
  assert.equal(resolveParentLoginUrl('https://www.dersonlinevipkocluk.com/x'), 'https://www.dersonlinevipkocluk.com/login');
  assert.equal(resolveParentLoginUrl('http://evil.example'), 'https://www.dersonlinevipkocluk.com/login');
  assert.equal(resolveParentLoginUrl('https://abc.vercel.app'), 'https://www.dersonlinevipkocluk.com/login');
  assert.equal(resolveParentLoginUrl(''), 'https://www.dersonlinevipkocluk.com/login');
});

test('veli yazılı notu doğrulaması', () => {
  assert.deepEqual(normalizeParentWrittenExamInput({ subject: 'Matematik', semester: 1, exam_type: '1. Yazılı', score: 85 }), {
    value: { subject: 'Matematik', semester: 1, exam_type: '1. Yazılı', score: 85 }
  });
  assert.ok(normalizeParentWrittenExamInput({ subject: 'Matematik', semester: 1, exam_type: '1. Yazılı', score: 101 }).error);
  assert.ok(normalizeParentWrittenExamInput({ subject: 'Matematik', semester: 3, exam_type: '1. Yazılı', score: 50 }).error);
  assert.ok(normalizeParentWrittenExamInput({ subject: '', semester: 1, exam_type: '1. Yazılı', score: 50 }).error);
  assert.ok(normalizeParentWrittenExamInput({ subject: 'Fen', semester: 1, exam_type: '3. Yazılı', score: 50 }).error);
});

test('veli gönderim hatası Türkçe açıklanır', () => {
  assert.match(humanizeParentSendError('bad-request'), /WhatsApp mesajı reddetti/);
  assert.match(humanizeParentSendError('session_not_connected'), /hattı bağlı değil/);
  assert.equal(humanizeParentSendError(''), 'Gönderilemedi.');
  const koc = 'Koçun (Ayşe Kaya) WhatsApp hattı bağlı değil. Koç, WhatsApp merkezinden kendi numarasını QR ile bağlamalı.';
  assert.equal(humanizeParentSendError(koc), koc, 'koç adı kaybolmasın');
  const own = 'Bağlı WhatsApp numaranıza gateway ile mesaj gönderilemez';
  assert.equal(humanizeParentSendError(own), own);
});
