import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createSendAckTracker, rejectedSendError } from './send-ack.js';

const fakeSock = () => ({ ws: new EventEmitter(), ev: new EventEmitter() });
const ack = (sock, attrs) => sock.ws.emit('CB:ack,class:message', { tag: 'ack', attrs });

test('sunucu onayı gelince kabul edilir', async () => {
  const t = createSendAckTracker();
  const s = fakeSock();
  t.attach(s, 'koc');
  const p = t.wait('A1', 500);
  ack(s, { id: 'A1' });
  assert.deepEqual(await p, { state: 'accepted', code: null });
});

test('hata kodlu onay ret sayılır', async () => {
  const t = createSendAckTracker();
  const s = fakeSock();
  t.attach(s, 'koc');
  const p = t.wait('A2', 500);
  ack(s, { id: 'A2', error: '463' });
  assert.deepEqual(await p, { state: 'rejected', code: '463' });
});

test('beklemeden önce gelen onay kaçmaz', async () => {
  const t = createSendAckTracker();
  const s = fakeSock();
  t.attach(s, 'koc');
  ack(s, { id: 'A3' });
  assert.equal((await t.wait('A3', 50)).state, 'accepted');
});

test('onay gelmezse timeout; başka mesajın onayı sayılmaz', async () => {
  const t = createSendAckTracker();
  const s = fakeSock();
  t.attach(s, 'koc');
  const p = t.wait('A4', 60);
  ack(s, { id: 'BASKA' });
  assert.equal((await p).state, 'timeout');
});

test('teslim bilgisi yalnız izlenen mesaj için bir kez yazılır', () => {
  const lines = [];
  const t = createSendAckTracker({ logger: { info: (o, m) => lines.push([m, o.phone_suffix]) } });
  const s = fakeSock();
  t.attach(s, 'koc');
  t.trackSent('A5', { coachId: 'koc', phoneSuffix: '1234' });
  s.ev.emit('messages.update', [{ key: { id: 'A5' }, update: { status: 1 } }]);
  s.ev.emit('messages.update', [{ key: { id: 'A5' }, update: {} }]);
  s.ev.emit('messages.update', [{ key: { id: 'A5' }, update: { status: 3 } }]);
  s.ev.emit('messages.update', [{ key: { id: 'A5' }, update: { status: 4 } }]);
  s.ev.emit('messages.update', [{ key: { id: 'X' }, update: { status: 3 } }]);
  assert.deepEqual(lines, [['message delivered', '1234']]);
});

test('ret hatası tekrar denenmeyen HTTP kodu taşır', () => {
  const e = rejectedSendError('463');
  assert.equal(e.httpStatus, 422);
  assert.match(e.hint, /463/);
});
