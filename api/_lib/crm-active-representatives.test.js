import test from 'node:test';
import assert from 'node:assert/strict';
import { selectActiveCrmRepresentatives } from './crm-active-representatives.js';

const INST = 'inst-1';

function user(partial) {
  return {
    id: partial.id,
    name: partial.name,
    email: partial.email || null,
    role: partial.role || 'coach',
    roles: partial.roles || [partial.role || 'coach'],
    institution_id: partial.institution_id === undefined ? INST : partial.institution_id,
    is_active: partial.is_active !== false
  };
}

function ids(rows) {
  return rows.map((r) => r.id);
}

test('etkin ataması olan temsilci listelenir', () => {
  const rows = selectActiveCrmRepresentatives({
    institutionId: INST,
    users: [user({ id: 'sultan', name: 'Sultan KURT', role: 'coach' })],
    assignments: [{ user_id: 'sultan', institution_id: INST, is_active: true, in_round_robin: false }]
  });
  assert.deepEqual(ids(rows), ['sultan']);
  assert.equal(rows[0].kind, 'coach');
});

test('crm_agent rolü ve açık hesap, atama satırı olmasa da listelenir', () => {
  const rows = selectActiveCrmRepresentatives({
    institutionId: INST,
    users: [user({ id: 'ceyhun', name: 'CEYHUN ÖĞRENENEFE', role: 'admin', roles: ['admin', 'crm_agent'] })],
    assignments: []
  });
  assert.deepEqual(ids(rows), ['ceyhun']);
  assert.equal(rows[0].kind, 'crm_agent');
});

test('pasif hesap, eski temsilci ve CRM dışı roller elenir', () => {
  const rows = selectActiveCrmRepresentatives({
    institutionId: INST,
    users: [
      user({ id: 'aktif', name: 'Aktif Temsilci', role: 'crm_agent', roles: ['crm_agent'] }),
      user({ id: 'pasif-hesap', name: 'Pasif Hesap', role: 'crm_agent', roles: ['crm_agent'], is_active: false }),
      user({ id: 'eski', name: 'Eski Temsilci', role: 'coach', roles: ['coach'] }),
      user({ id: 'koc', name: 'Sadece Koç', role: 'coach', roles: ['coach'] }),
      user({ id: 'ogretmen', name: 'Öğretmen', role: 'teacher', roles: ['teacher'] }),
      user({ id: 'yonetici', name: 'Yönetici', role: 'admin', roles: ['admin'] }),
      user({ id: 'super', name: 'Süper', role: 'super_admin', roles: ['super_admin'] }),
      user({ id: 'baska-kurum', name: 'Başka Kurum', role: 'crm_agent', roles: ['crm_agent'], institution_id: 'inst-2' })
    ],
    assignments: [
      { user_id: 'eski', institution_id: INST, is_active: false },
      { user_id: 'pasif-hesap', institution_id: INST, is_active: true },
      { user_id: 'baska-kurum', institution_id: 'inst-2', is_active: true }
    ]
  });
  assert.deepEqual(ids(rows), ['aktif']);
});

test('rolü duran crm_agent, ataması kapalı olsa da Temsilciler ekranı gibi kalır', () => {
  const rows = selectActiveCrmRepresentatives({
    institutionId: INST,
    users: [user({ id: 'rol', name: 'Rol Duruyor', role: 'crm_agent', roles: ['crm_agent'] })],
    assignments: [{ user_id: 'rol', institution_id: INST, is_active: false }]
  });
  assert.deepEqual(ids(rows), ['rol']);
});

test('boş kurum, list_agents yumuşak eşleşmesiyle bu kuruma uyar', () => {
  const rows = selectActiveCrmRepresentatives({
    institutionId: INST,
    users: [user({ id: 'bos', name: 'Kurumsuz Ajan', role: 'crm_agent', roles: ['crm_agent'], institution_id: null })],
    assignments: []
  });
  assert.deepEqual(ids(rows), ['bos']);
});

test('başka kurumdaki kullanıcı, bu kurumda etkin ataması varsa listelenir', () => {
  const rows = selectActiveCrmRepresentatives({
    institutionId: INST,
    users: [user({ id: 'dis', name: 'Dış Kullanıcı', role: 'coach', institution_id: 'inst-2' })],
    assignments: [{ user_id: 'dis', institution_id: INST, is_active: true }]
  });
  assert.deepEqual(ids(rows), ['dis']);
});

test('adı olmayan etkin temsilci e-posta, o da yoksa Temsilci yazar; Tümü satırı üretilmez', () => {
  const rows = selectActiveCrmRepresentatives({
    institutionId: INST,
    users: [
      user({ id: 'mail', name: '', email: 'ajan@ornek.com', role: 'crm_agent', roles: ['crm_agent'] }),
      user({ id: 'adsiz', name: '', email: '', role: 'crm_agent', roles: ['crm_agent'] })
    ],
    assignments: []
  });
  assert.equal(rows.find((r) => r.id === 'mail')?.name, 'ajan@ornek.com');
  assert.equal(rows.find((r) => r.id === 'adsiz')?.name, 'Temsilci');
  assert.equal(rows.some((r) => r.id === '' || r.name === 'Tümü'), false);
});

test('Türkçe ada göre sıralanır', () => {
  const rows = selectActiveCrmRepresentatives({
    institutionId: INST,
    users: [
      user({ id: 'c', name: 'Şule', role: 'crm_agent', roles: ['crm_agent'] }),
      user({ id: 'a', name: 'Ayşe', role: 'crm_agent', roles: ['crm_agent'] }),
      user({ id: 'b', name: 'Çağla', role: 'crm_agent', roles: ['crm_agent'] })
    ],
    assignments: []
  });
  assert.deepEqual(
    rows.map((r) => r.name),
    ['Ayşe', 'Çağla', 'Şule']
  );
});
