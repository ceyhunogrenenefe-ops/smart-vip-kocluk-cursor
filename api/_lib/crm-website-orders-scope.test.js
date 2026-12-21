import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCrmWebsiteOrdersScope, sourceInstitutionId } from './crm-website-orders.js';
import { PLATFORM_PRIMARY_INSTITUTION_ID as PLATFORM } from './quota-enforce.js';

const OTHER = '11111111-2222-3333-4444-555555555555';

test('kurum yoksa ve tüm kurumlar istenmediyse erişim yok', () => {
  assert.equal(buildCrmWebsiteOrdersScope({}).deny, true);
  assert.equal(buildCrmWebsiteOrdersScope({ institutionId: '  ' }).deny, true);
});

test('super_admin kurum seçmeden: filtre yok', () => {
  assert.deepEqual(buildCrmWebsiteOrdersScope({ allInstitutions: true }), { deny: false, eq: null, or: null });
});

test('platform: NULL veya platform kurumu', () => {
  const s = buildCrmWebsiteOrdersScope({ institutionId: PLATFORM });
  assert.equal(s.eq, null);
  assert.equal(s.or, `institution_id.is.null,institution_id.eq.${PLATFORM}`);
});

test('başka kurum: yalnız eşitlik, NULL satırlar gelmez', () => {
  const s = buildCrmWebsiteOrdersScope({ institutionId: OTHER });
  assert.equal(s.eq, OTHER);
  assert.equal(s.or, null);
});

test('platform + arama tek or içinde and ile birleşir', () => {
  const s = buildCrmWebsiteOrdersScope({ institutionId: PLATFORM, q: 'ali' });
  assert.equal(
    s.or,
    `and(or(institution_id.is.null,institution_id.eq.${PLATFORM}),or(customer_name.ilike.%ali%,customer_phone.ilike.%ali%,order_number.ilike.%ali%,product_summary.ilike.%ali%))`
  );
});

test('kurum + arama: eq ayrı, arama or', () => {
  const s = buildCrmWebsiteOrdersScope({ institutionId: OTHER, q: 'a,b(%)' });
  assert.equal(s.eq, OTHER);
  assert.ok(s.or.startsWith('customer_name.ilike.%a b%'));
  assert.ok(!/[()]/.test(s.or));
});

test('sourceInstitutionId', () => {
  assert.equal(sourceInstitutionId({ institution_id: OTHER }), OTHER);
  assert.equal(sourceInstitutionId({ institution_id: '' }), null);
  assert.equal(sourceInstitutionId({}), null);
  assert.equal(sourceInstitutionId(null), null);
});
