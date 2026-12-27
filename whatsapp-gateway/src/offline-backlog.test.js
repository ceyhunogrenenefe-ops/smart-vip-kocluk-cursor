import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { attachOfflineBacklog } from './offline-backlog.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const preview = (count) => ({ tag: 'ib', attrs: {}, content: [{ tag: 'offline_preview', attrs: { count: String(count) } }] });

/** Sunucu taklidi: her istekte en çok 100 kayıt verir, hepsi bitince «offline» yollar. */
function fakeServer(total) {
  const ws = new EventEmitter();
  let left = total;
  const requests = [];
  const deliver = () => {
    for (let i = 0; i < 100 && left > 0; i += 1, left -= 1) ws.emit('CB:receipt', { attrs: { offline: '1' } });
    if (left === 0) ws.emit('CB:ib,,offline', {});
  };
  const sock = {
    ws,
    sendNode: async (n) => {
      requests.push(n);
      setTimeout(deliver, 1);
    },
  };
  return { ws, sock, requests, deliver, left: () => left };
}

test('100den fazla birikme bitene kadar istenir', async () => {
  const s = fakeServer(350);
  const st = attachOfflineBacklog(s.sock, { idleMs: 5 });
  s.ws.emit('CB:ib,,offline_preview', preview(350));
  s.deliver(); // Baileys'in kendi istediği ilk paket
  await sleep(150);
  assert.equal(s.left(), 0);
  assert.equal(st.received, 350);
  assert.equal(st.done, true);
  assert.equal(s.requests.length, 3);
  assert.deepEqual(s.requests[0].content[0], { tag: 'offline_batch', attrs: { count: '100' } });
});

test('ilk pakette biten hatta fazladan istek gitmez', async () => {
  const s = fakeServer(40);
  attachOfflineBacklog(s.sock, { idleMs: 5 });
  s.ws.emit('CB:ib,,offline_preview', preview(40));
  s.deliver();
  await sleep(60);
  assert.equal(s.requests.length, 0);
});

test('sunucu cevap vermezse sonsuza kadar istenmez', async () => {
  const ws = new EventEmitter();
  let n = 0;
  const st = attachOfflineBacklog({ ws, sendNode: async () => { n += 1; } }, { idleMs: 3 });
  ws.emit('CB:ib,,offline_preview', preview(500));
  await sleep(120);
  assert.equal(st.done, true);
  assert.equal(n, 2);
});

test('bağlantı kapanınca istek gitmez', async () => {
  const s = fakeServer(500);
  attachOfflineBacklog(s.sock, { idleMs: 10 });
  s.ws.emit('CB:ib,,offline_preview', preview(500));
  s.ws.emit('close');
  await sleep(50);
  assert.equal(s.requests.length, 0);
});

test('tekrar gönderme isteği numarasız günlüğe yazılır', () => {
  const ws = new EventEmitter();
  const rows = [];
  attachOfflineBacklog({ ws, sendNode: async () => {} }, { logger: { info: (o, m) => rows.push([m, o]) } });
  ws.emit('CB:receipt', {
    attrs: { id: 'AB', type: 'retry', from: '185010061615189:19@lid' },
    content: [{ tag: 'retry', attrs: { count: '2', error: '4' } }],
  });
  assert.equal(rows[0][0], 'resend requested');
  assert.equal(rows[0][1].error, '4');
  assert.equal(rows[0][1].device, '19');
  assert.ok(!JSON.stringify(rows).includes('185010061615189'));
});
