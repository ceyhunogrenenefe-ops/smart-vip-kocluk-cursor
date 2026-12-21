import { test } from 'node:test';
import assert from 'node:assert/strict';
import { institutionMatch, targetInInstitution } from '../crm-admin.js';

const A = 'inst-a';
const B = 'inst-b';

test('institutionMatch: non-super requires exact match', () => {
  assert.equal(institutionMatch(A, A), true);
  assert.equal(institutionMatch(B, A), false);
  assert.equal(institutionMatch('', A), false); // kurumsuz kayıt artık sızmaz
  assert.equal(institutionMatch(null, A), false);
  assert.equal(institutionMatch(A, ''), false); // filtre yoksa hiçbir şey
  assert.equal(institutionMatch(` ${A} `, A), true);
});

test('institutionMatch: super_admin keeps soft behavior', () => {
  assert.equal(institutionMatch(A, A, true), true);
  assert.equal(institutionMatch(B, A, true), false);
  assert.equal(institutionMatch('', A, true), true);
  assert.equal(institutionMatch(B, '', true), true);
});

test('targetInInstitution', () => {
  assert.equal(targetInInstitution(false, A, A), true);
  assert.equal(targetInInstitution(false, B, A), false);
  assert.equal(targetInInstitution(false, '', A), false);
  assert.equal(targetInInstitution(false, A, ''), false);
  assert.equal(targetInInstitution(true, B, A), true);
  assert.equal(targetInInstitution(true, null, null), true);
});
