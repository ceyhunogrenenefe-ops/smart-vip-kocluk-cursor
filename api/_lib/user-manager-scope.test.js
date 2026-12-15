import test from 'node:test';
import assert from 'node:assert/strict';
import { tagsGrantUserManagement, rowIsAdminAccount } from './user-manager-scope.js';

test('Kullanıcı Yönetimi kapsamı: user_manager ve CRM temsilcisi açar, diğerleri açmaz', () => {
  assert.equal(tagsGrantUserManagement(['coach', 'user_manager']), true);
  assert.equal(tagsGrantUserManagement(['coach', 'teacher', 'crm_agent']), true);
  assert.equal(tagsGrantUserManagement(['CRM_AGENT']), true);
  assert.equal(tagsGrantUserManagement(['coach', 'teacher']), false);
  assert.equal(tagsGrantUserManagement([]), false);
  assert.equal(tagsGrantUserManagement(null), false);
});

test('rowIsAdminAccount: yönetici hesapları korunur', () => {
  assert.equal(rowIsAdminAccount({ role: 'coach', roles: ['coach', 'admin'] }), true);
  assert.equal(rowIsAdminAccount({ role: 'student', roles: ['student'] }), false);
});
