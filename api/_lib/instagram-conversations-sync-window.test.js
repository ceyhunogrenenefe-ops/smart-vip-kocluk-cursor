import test from 'node:test';
import assert from 'node:assert/strict';
import { guncelKonusmaIdleri } from './instagram-conversations-sync.js';

const SIMDI = Date.parse('2026-12-08T19:00:00Z');

test('yalniz son 30 dakikada guncellenen konusmalar cekilir', () => {
  const rows = [
    { id: 'yeni', updated_time: '2026-12-08T18:50:00+0000' },
    { id: 'eski', updated_time: '2026-12-08T17:00:00+0000' }
  ];
  assert.deepEqual(guncelKonusmaIdleri(rows, { simdi: SIMDI }), ['yeni']);
});

test('guncelleme zamani bilinmeyen konusma her zaman cekilir', () => {
  assert.deepEqual(guncelKonusmaIdleri([{ id: 'x' }, { id: 'y', updated_time: 'bozuk' }], { simdi: SIMDI }), ['x', 'y']);
});
