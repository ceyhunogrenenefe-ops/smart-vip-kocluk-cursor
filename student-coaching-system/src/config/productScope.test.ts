// Çalıştırma: node --test student-coaching-system/src/config/productScope.test.ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveProductScope, isPathAllowedForProductScope } from './productScope.ts';

describe('productScope', () => {
  it('yalnız kesin true değeri "sadece CRM" sayılır', () => {
    assert.equal(effectiveProductScope(undefined, ['admin']), 'full');
    assert.equal(effectiveProductScope(null, ['admin']), 'full');
    assert.equal(effectiveProductScope('true', ['admin']), 'full');
    assert.equal(effectiveProductScope(false, ['admin']), 'full');
    assert.equal(effectiveProductScope(true, ['admin']), 'crm');
    assert.equal(effectiveProductScope(true, ['crm_agent']), 'crm');
  });

  it('tam sistemde her sayfa açık', () => {
    assert.equal(isPathAllowedForProductScope('/students', 'full'), true);
    assert.equal(isPathAllowedForProductScope('/dashboard', 'full'), true);
  });

  it('yalnız CRM kurumunda ders/koçluk sayfaları kapalı', () => {
    assert.equal(isPathAllowedForProductScope('/students', 'crm'), false);
    assert.equal(isPathAllowedForProductScope('/dashboard', 'crm'), false);
    assert.equal(isPathAllowedForProductScope('/canli-ozel-ders/paketler', 'crm'), false);
    assert.equal(isPathAllowedForProductScope('/crmx', 'crm'), false);
  });

  it('yalnız CRM kurumunda CRM ve hesap sayfaları açık', () => {
    assert.equal(isPathAllowedForProductScope('/crm', 'crm'), true);
    assert.equal(isPathAllowedForProductScope('/crm/inbox', 'crm'), true);
    assert.equal(isPathAllowedForProductScope('/crm/dashboard?x=1', 'crm'), true);
    assert.equal(isPathAllowedForProductScope('/user-management', 'crm'), true);
    assert.equal(isPathAllowedForProductScope('/coach-whatsapp-settings', 'crm'), true);
    assert.equal(isPathAllowedForProductScope('/settings', 'crm'), true);
  });

  it('süper admin hiçbir zaman kısıtlanmaz', () => {
    assert.equal(effectiveProductScope(true, ['super_admin']), 'full');
    assert.equal(effectiveProductScope(true, ['admin', 'super_admin']), 'full');
  });
});
