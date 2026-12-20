import test from 'node:test';
import assert from 'node:assert/strict';

const { sendParentWhatsApp, shouldFallbackFromCoachLine } = await import('./parent-portal-notify.js');

const SUPER = 'super-admin-1';
const COACH_SID = 'coach-user-1';

function makeDeps({ coachResult, superResult = { ok: true, gateway_session_id: SUPER, sid: 'm2' }, superSid = SUPER, coachSid = COACH_SID }) {
  const calls = [];
  return {
    calls,
    deps: {
      resolveCoachGatewaySessionId: async () => coachSid,
      resolveSuperAdminGatewaySession: async () => (superSid ? { sessionId: superSid } : null),
      sendGatewayTextMessage: async (args) => {
        calls.push(args);
        if (args.sessionCandidates.includes(COACH_SID)) return coachResult;
        return superResult;
      }
    }
  };
}

const base = { phoneKey: '905551112233', text: 'merhaba', institutionId: null, actorSub: 'admin-1', coachIds: ['c1'] };

test('koç hattı bağlıysa koç hattından gider, süper admine geçilmez', async () => {
  const { deps, calls } = makeDeps({ coachResult: { ok: true, gateway_session_id: COACH_SID, sid: 'm1' } });
  const r = await sendParentWhatsApp(base, deps);
  assert.equal(r.ok, true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].sessionCandidates, [COACH_SID]);
});

test('koç hattı bağlı değilse süper admin hattından gider', async () => {
  const { deps, calls } = makeDeps({ coachResult: { ok: false, errorCode: 'GATEWAY_NOT_CONNECTED', error: 'x' } });
  const r = await sendParentWhatsApp(base, deps);
  assert.equal(r.ok, true);
  assert.equal(r.via_super_admin, true);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].sessionCandidates, [SUPER]);
  assert.equal(calls[1].allowSharedFallback, false);
});

test('koç oturumu düştüyse (session_not_connected) süper admin hattından gider', async () => {
  const { deps } = makeDeps({ coachResult: { ok: false, errorCode: 'SESSION_NOT_CONNECTED', error: 'düştü' } });
  const r = await sendParentWhatsApp(base, deps);
  assert.equal(r.ok, true);
  assert.equal(r.via_super_admin, true);
});

test('koçun platform hesabı yoksa süper admin hattından gider', async () => {
  const { deps, calls } = makeDeps({ coachResult: null, coachSid: '' });
  const r = await sendParentWhatsApp(base, deps);
  assert.equal(r.ok, true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].sessionCandidates, [SUPER]);
});

test('zaman aşımında mükerrer olmasın diye süper admine geçilmez', async () => {
  const { deps, calls } = makeDeps({ coachResult: { ok: false, errorCode: 'SEND_MESSAGE_TIMEOUT', error: 't' } });
  const r = await sendParentWhatsApp(base, deps);
  assert.equal(r.ok, false);
  assert.equal(calls.length, 1);
});

test('numara hatası gibi durumlarda süper admine geçilmez', () => {
  assert.equal(shouldFallbackFromCoachLine({ ok: false, errorCode: 'PHONE' }), false);
  assert.equal(shouldFallbackFromCoachLine({ ok: false, errorCode: 'SELF_RECIPIENT_NOT_ALLOWED' }), false);
  assert.equal(shouldFallbackFromCoachLine({ ok: true }), false);
});

test('süper admin hattı da bağlı değilse anlaşılır hata döner', async () => {
  const { deps, calls } = makeDeps({ coachResult: { ok: false, errorCode: 'GATEWAY_NOT_CONNECTED', error: 'Koç hattı bağlı değil.' }, superSid: '' });
  const r = await sendParentWhatsApp(base, deps);
  assert.equal(r.ok, false);
  assert.equal(calls.length, 1);
  assert.match(r.error, /Süper admin WhatsApp hattı da bağlı değil/);
});
