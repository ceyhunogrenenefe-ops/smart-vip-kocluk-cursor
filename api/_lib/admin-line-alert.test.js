import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test';
const { nextStep, buildLineAlertEmail, runAdminLineAlertJob } = await import('./admin-line-alert.js');

/** Kayıt tablosu yerine bellek; her tur() bir cron çalışmasıdır */
function sim({ failMail = 0, failWrite = false } = {}) {
  const phases = [];
  const mails = [];
  let last = null;
  return {
    phases,
    mails,
    set: (row) => (last = row),
    tur: (connected, status = connected ? 'connected' : 'logged_out') =>
      runAdminLineAlertJob({
        readLine: async () => ({ connected, status }),
        readLast: async () => last,
        writePhase: async (phase, extra = {}) => {
          if (failWrite) throw new Error('db');
          phases.push(phase);
          last = { phase, ...extra, at: new Date().toISOString() };
        },
        hasBackup: async () => false,
        sendEmail: async (m) => {
          if (failMail-- > 0) throw new Error('resend_failed');
          mails.push(m);
          return { id: 'x' };
        }
      })
  };
}

test('kopuk hat: ikinci okumada tek e-posta gider, aynı gün tekrarlanmaz', async () => {
  const s = sim();
  await s.tur(true);
  await s.tur(false);
  assert.equal(s.mails.length, 0);
  await s.tur(false);
  await s.tur(false);
  await s.tur(false);
  assert.equal(s.mails.length, 1);
  assert.match(s.mails[0].subject, /^ACİL/);
  assert.equal(s.mails[0].to, 'info@onlinevipdershane.com');
  assert.deepEqual(s.phases, ['up', 'suspect', 'sending', 'notified']);
});

test('kısa kopma e-posta atmaz; yeniden kopunca yeniden atar', async () => {
  const s = sim();
  for (const c of [true, false, true, false, false, true, false, false]) await s.tur(c);
  assert.equal(s.mails.length, 2);
});

test('e-posta gidemezse sonraki turda yeniden denenir', async () => {
  const s = sim({ failMail: 1 });
  await s.tur(false);
  const r = await s.tur(false);
  assert.equal(r.emailed, false);
  await s.tur(false);
  assert.equal(s.mails.length, 1);
});

test('durum yazılamıyorsa e-posta gitmez', async () => {
  const s = sim({ failWrite: true });
  s.set({ phase: 'suspect', at: new Date().toISOString() });
  await assert.rejects(s.tur(false));
  assert.equal(s.mails.length, 0);
});

test('yarıda kalan gönderim beklenir, sonra yeniden denenir', () => {
  const now = Date.now();
  assert.equal(nextStep({ phase: 'sending', at: now - 60_000 }, false, now), 'none');
  assert.equal(nextStep({ phase: 'sending', at: now - 5 * 60_000 }, false, now), 'send');
});

test('deneme isteği bir kez DENEME e-postası atar', async () => {
  const s = sim();
  s.set({ phase: 'test', at: new Date().toISOString() });
  await s.tur(true);
  await s.tur(true);
  assert.equal(s.mails.length, 1);
  assert.match(s.mails[0].subject, /^DENEME/);
});

test('e-posta metni nedeni ve yedek hattı söyler', () => {
  const m = buildLineAlertEmail({ status: 'logged_out', since: '2026-12-27T16:55:00Z', backup: true, origin: 'https://x' });
  assert.match(m.text, /QR kod/);
  assert.match(m.text, /19:55/);
  assert.match(m.text, /yedek oturum/);
});

test('kopuk kaldıkça günde bir hatırlatır, başlıkta kaç gündür kopuk olduğu yazar', async () => {
  const s = sim();
  const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString();
  s.set({ phase: 'notified', since: ago(23), at: ago(23) });
  await s.tur(false);
  assert.equal(s.mails.length, 0);
  s.set({ phase: 'notified', since: ago(49), at: ago(24.1) });
  await s.tur(false);
  await s.tur(false);
  assert.equal(s.mails.length, 1);
  assert.match(s.mails[0].subject, /^ACİL: .* 2 gündür kopuk$/);
  // Hat dönünce hatırlatma durur
  s.set({ phase: 'notified', since: ago(49), at: ago(30) });
  await s.tur(true);
  assert.equal(s.mails.length, 1);
});
