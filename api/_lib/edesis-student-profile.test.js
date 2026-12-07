import test from 'node:test';
import assert from 'node:assert/strict';
import { edesisBolumNameForClassLevel, pickBolumId, buildCreateOrEditBody } from './edesis-student-profile.js';

test('class level → Edesis bölüm', () => {
  const cases = {
    '2': 'ILKOKUL',
    '4': 'ILKOKUL',
    '5': 'ARA SINIF',
    '7': 'ARA SINIF',
    '7.sınıf LGS': 'ARA SINIF',
    '8': 'LGS',
    LGS: 'LGS',
    '9': 'ARA SINIF',
    '11': 'ARA SINIF',
    '12': 'TYT',
    YOS: 'YÖS',
    'YÖS': 'YÖS',
    'YKS-Sayısal': 'SAYISAL',
    'YKS-Eşit Ağırlık': 'EŞİT AĞIRLIK',
    'YKS-Sözel': 'SÖZEL',
    'YKS-Dil': 'YABANCI DİL',
    YKS: 'TYT',
    'TYT-Maarif': 'TYT',
    '': ''
  };
  for (const [lvl, want] of Object.entries(cases)) {
    assert.equal(edesisBolumNameForClassLevel(lvl), want, lvl);
  }
});

test('bölüm id Türkçe karakter farkına dayanıklı', () => {
  const list = [
    { id: 5, name: 'LGS' },
    { id: 3, name: 'EŞİT AĞIRLIK' },
    { id: 9, name: 'YÖS' },
    { id: 8, name: 'ILKOKUL' }
  ];
  assert.equal(pickBolumId(list, 'Eşit Ağırlık'), 3);
  assert.equal(pickBolumId(list, 'YÖS'), 9);
  assert.equal(pickBolumId(list, 'İLKOKUL'), 8);
  assert.equal(pickBolumId(list, 'TYT'), null);
});

test('CreateOrEdit gövdesi mevcut alanları korur, rol ve bölümü ekler', () => {
  const forEdit = {
    ogrenciInfo: {
      ogrenci: { id: 10, userId: 20, classroomId: 7, bolumId: null, donemId: 113, tcNo: 0, studentState: 3 },
      ogrenciUserName: 'ali_1',
      classroomName: '7-A',
      donemAdi: '2026-2027'
    },
    userInfo: {
      user: { id: 20, name: 'Ali', surname: 'Veli', userName: 'ali_1', emailAddress: 'a@b.c', isActive: true },
      assignedRoleNames: []
    }
  };
  const body = buildCreateOrEditBody(forEdit, { bolumId: 4, roleNames: ['Ogrenci'] });
  assert.equal(body.ogrenciInfo.ogrenci.bolumId, 4);
  assert.equal(body.ogrenciInfo.ogrenci.classroomId, 7);
  assert.equal(body.ogrenciInfo.ogrenci.tcNo, null);
  assert.equal(body.ogrenciInfo.ogrenci.donemId, 113);
  assert.deepEqual(body.userInfo.assignedRoleNames, ['Ogrenci']);
  assert.equal(body.userInfo.user.password, '');
  assert.equal(body.userInfo.user.id, 20);
  assert.equal(body.userInfo.setRandomPassword, false);
  assert.equal('veliler' in body, false);
});
