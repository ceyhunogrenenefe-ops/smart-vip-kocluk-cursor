import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL ||= 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'x';
const { alarmOwnerAt } = await import('./crm-alarm-owner.js');

const shifts = [1, 2, 3, 4, 5, 6].flatMap((d) => [
  { user_id: 'gurbet', day_of_week: d, start_time: '19:00:00', end_time: '22:00:00', is_active: true },
  { user_id: 'sultan', day_of_week: d, start_time: '14:00:00', end_time: '19:00:00', is_active: true },
  { user_id: 'muzaffer', day_of_week: d, start_time: '09:00:00', end_time: '14:00:00', is_active: true }
]);
shifts.push({ user_id: 'gurbet', day_of_week: 7, start_time: '10:00:00', end_time: '19:00:00', is_active: true });
const at = (iso) => alarmOwnerAt({ shifts, consultantIds: ['muzaffer', 'sultan'], dueAt: `${iso}:00+03:00` });

test('sabah Muzaffer, 14:00 ve sonrası Sultan', () => {
  assert.equal(at('2026-12-30T08:00'), 'muzaffer');
  assert.equal(at('2026-12-30T10:00'), 'muzaffer');
  assert.equal(at('2026-12-30T13:59'), 'muzaffer');
  assert.equal(at('2026-12-30T14:00'), 'sultan');
  assert.equal(at('2026-12-30T19:00'), 'sultan');
  assert.equal(at('2026-12-30T19:30'), 'sultan');
  assert.equal(at('2026-12-30T21:00'), 'sultan');
});

test('listede olmayan nöbetçiye (pazar dahil) alarm kurulmaz', () => {
  assert.equal(at('2027-01-03T10:00'), 'muzaffer');
  assert.equal(at('2027-01-03T17:00'), 'sultan');
});

test('danışman listesi, vardiya ya da tarih yoksa null (eski davranış)', () => {
  const dueAt = '2026-12-30T10:00:00+03:00';
  assert.equal(alarmOwnerAt({ shifts, consultantIds: [], dueAt }), null);
  assert.equal(alarmOwnerAt({ shifts: [], consultantIds: ['muzaffer'], dueAt }), null);
  assert.equal(alarmOwnerAt({ shifts, consultantIds: ['muzaffer'], dueAt: null }), null);
});
