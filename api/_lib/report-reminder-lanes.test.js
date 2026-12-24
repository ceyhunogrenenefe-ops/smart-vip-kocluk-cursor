import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLanes, runLanes } from './report-reminder-lanes.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LIMITS = { stopStartingAfterMs: 5000, returnAfterMs: 5000 };

test('sıralar hatta göre ayrılır, bugün gönderilemeyen en sona kalır', () => {
  const items = [{ h: 'x', id: 1, f: true }, { h: 'x', id: 2 }, { h: 'y', id: 3 }, { h: 'x', id: 4 }];
  const lanes = buildLanes(items, (i) => i.h, (i) => Boolean(i.f));
  assert.deepEqual(lanes.map((l) => l.map((i) => i.id)), [[2, 4, 1], [3]]);
});

test('takılan bir hat diğer hatları bekletmez; aynı hat tek tek gönderir', async () => {
  const done = [];
  let active = 0;
  let maxActive = 0;
  const out = await runLanes([['takılan'], ['a1', 'a2', 'a3']], async (id) => {
    if (id === 'takılan') await wait(120);
    else {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await wait(5);
      active -= 1;
    }
    done.push(id);
  }, LIMITS);
  assert.deepEqual(done, ['a1', 'a2', 'a3', 'takılan']);
  assert.equal(maxActive, 1);
  assert.deepEqual(out, { finished: true, notStarted: 0 });
});

test('süre dolunca yeni gönderim başlamaz ve takılan beklenmeden dönülür', async () => {
  const started = [];
  let clock = 0;
  let release;
  const stuck = new Promise((r) => { release = r; });
  const out = await runLanes([['uzun', 'x1'], ['b1', 'b2', 'b3']], async (id) => {
    started.push(id);
    if (id === 'uzun') await stuck;
    else clock += 40;
  }, { stopStartingAfterMs: 60, returnAfterMs: 130, now: () => clock, startedAt: 0 });
  release();
  assert.deepEqual(started, ['uzun', 'b1', 'b2']);
  assert.deepEqual(out, { finished: false, notStarted: 2 });
});

test('bir öğrencideki hata sıradakileri durdurmaz', async () => {
  const ok = [];
  const errors = [];
  const out = await runLanes([[1, 2, 3]], async (id) => {
    if (id === 2) throw new Error('bozuk');
    ok.push(id);
  }, { ...LIMITS, onError: (id, e) => errors.push([id, e.message]) });
  assert.deepEqual(ok, [1, 3]);
  assert.deepEqual(errors, [[2, 'bozuk']]);
  assert.equal(out.finished, true);
});
