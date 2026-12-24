import test from 'node:test';
import assert from 'node:assert/strict';
import { gatewayCanAttemptSend, gatewaySentNotice, lineNotConnectedNotice } from './whatsappSendNotice.ts';

test('kısa kopmada gönderim denenir, düşmüş hatta denenmez', () => {
  for (const s of ['connected', 'reconnecting', 'connecting']) assert.equal(gatewayCanAttemptSend(s), true);
  for (const s of ['logged_out', 'qr_ready', 'idle', '']) assert.equal(gatewayCanAttemptSend(s), false);
});

test('onaysız gönderim kesin gönderildi gibi yazılmaz', () => {
  assert.match(gatewaySentNotice(false), /onay henüz gelmedi/);
  assert.match(gatewaySentNotice(true), /gönderildi/);
  assert.match(gatewaySentNotice(undefined), /gönderildi/);
});

test('başka hesap adına görünümde hangi hattın kullanıldığı yazılır', () => {
  assert.match(lineNotConnectedNotice('Ayşe'), /Ayşe adına görünümdesiniz/);
  assert.equal(lineNotConnectedNotice(''), 'WhatsApp hattınız bağlı değil.');
});
