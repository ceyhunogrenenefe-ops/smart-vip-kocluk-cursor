import test from 'node:test';
import assert from 'node:assert/strict';
import { ozelDersProviderFromOid } from './crm-website-orders.js';

test('site sipariş öneki doğru ödeme sağlayıcısına eşlenir', () => {
  assert.equal(ozelDersProviderFromOid('OVDZ1797607102370IQQCZ544'), 'ziraat');
  assert.equal(ozelDersProviderFromOid('OVDG1797353295232MN9TFMAW'), 'garanti');
  assert.equal(ozelDersProviderFromOid('OVD1797584714309w83ttt'), 'paytr');
  assert.equal(ozelDersProviderFromOid(null), 'paytr');
});
