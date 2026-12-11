import test from 'node:test';
import assert from 'node:assert/strict';
import { edesisExamGradeLevel } from './edesis-exam-grade.js';

test('deneme sınıf seviyesi: sınıf alanı ve başlıktan', () => {
  assert.equal(edesisExamGradeLevel({ title: '9 SINIF LİMİT DENEME-2', grade_name: '' }), '9');
  assert.equal(edesisExamGradeLevel({ title: '9.SINIF ORJİNAL 1', grade_name: '9 SINIF 120 -2' }), '9');
  assert.equal(edesisExamGradeLevel({ title: '6.SINIF LİMİT 2', grade_name: '6 SINIF 75' }), '6');
  assert.equal(edesisExamGradeLevel({ title: 'FENOMEN LGS 2', grade_name: 'LGS' }), '8');
  assert.equal(edesisExamGradeLevel({ title: 'PARAF MİS LGS-2 İNTERAKTİF', grade_name: 'LGS' }), '8');
  assert.equal(edesisExamGradeLevel({ title: 'TYT DENEME 3', grade_name: '' }), 'YKS');
  assert.equal(edesisExamGradeLevel({ title: '12. Sınıf AYT', grade_name: '' }), 'YKS');
  assert.equal(edesisExamGradeLevel({ title: 'Deneme', grade_name: '10' }), '10');
  assert.equal(edesisExamGradeLevel({ title: 'Genel deneme', grade_name: '' }), '');
});

test('deneme sınıf seviyesi: gerçek katalog adları', () => {
  const cases = {
    '9.SINIF ORJİNAL 1': '9',
    'TOPRAK TYT-2 (12202702)': 'YKS',
    '11 SINIF EKSTREM MAARİF MODEL SD-1': '11',
    'YANIT PROVA AYT-2': 'YKS',
    'LGS Okyanus Classmate 2': '8',
    'YANIT PROVA LGS-2 (0247480802)': '8',
    '4.SINIF CLASSMATE 1': '4',
    'ÖZDEBİR 1': ''
  };
  for (const [title, want] of Object.entries(cases)) {
    assert.equal(edesisExamGradeLevel({ title, grade_name: null }), want, title);
  }
});
