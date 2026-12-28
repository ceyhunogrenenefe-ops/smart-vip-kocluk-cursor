import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DUYURULAR, acikDuyurular } from './ogretmen-tek-duyuru.js';

test('süresi geçen duyuru gönderilmez', () => {
  const d = DUYURULAR[0];
  assert.equal(acikDuyurular(Date.parse(d.bitis) - 1000).length, 1);
  assert.equal(acikDuyurular(Date.parse(d.bitis) + 1000).length, 0);
});
test('alıcılar tekil, etüt linki metinde', () => {
  const d = DUYURULAR[0];
  assert.equal(new Set(d.teacherIds).size, 8);
  assert.ok(d.metin.includes('zoom.us/j/6946337643'));
});
