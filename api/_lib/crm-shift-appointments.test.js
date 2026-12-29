import test from 'node:test';
import assert from 'node:assert/strict';
import {
  shiftsJustStarted,
  appointmentsForShift,
  buildShiftListText,
  nextAttemptKey
} from './crm-shift-appointments.js';

// 30 Aralık 2026 Çarşamba (gün 3), İstanbul saati
const at = (hm, d = '2026-12-30') => Date.parse(`${d}T${hm}:00+03:00`);
const SHIFTS = [
  { user_id: 'muz', day_of_week: 3, start_time: '09:00:00', end_time: '14:00:00', is_active: true },
  { user_id: 'sul', day_of_week: 3, start_time: '14:00:00', end_time: '19:00:00', is_active: true },
  { user_id: 'muz', day_of_week: 4, start_time: '09:00:00', end_time: '14:00:00', is_active: true }
];
const task = (id, to, due, created, extra = {}) => ({
  id,
  assigned_to: to,
  due_at: new Date(at(due)).toISOString(),
  created_at: new Date(created).toISOString(),
  title: `AI randevu – Veli ${id} (8, LGS) – 30 Aralık Çarşamba ${due}`,
  description: `Kaynak: AI satış asistanı (whatsapp)\nAranacak: 0555 000 00 00 (veli ${id})\nNot: Deneme notu`,
  ...extra
});
const lastNight = at('21:00', '2026-12-29');

test('liste nöbet başında, yalnız nöbeti başlayana', () => {
  assert.deepEqual(shiftsJustStarted(SHIFTS, at('08:59')), []);
  assert.deepEqual(shiftsJustStarted(SHIFTS, at('09:00')).map((s) => s.userId), ['muz']);
  assert.deepEqual(shiftsJustStarted(SHIFTS, at('14:00')).map((s) => s.userId), ['sul']);
  assert.deepEqual(shiftsJustStarted(SHIFTS, at('11:00')), []);
  assert.deepEqual(shiftsJustStarted([{ ...SHIFTS[0], is_active: false }], at('09:00')), []);
});

test('listede yalnız kişinin bugünkü, nöbetten önce verilmiş randevuları; saat sırasıyla', () => {
  const [shift] = shiftsJustStarted(SHIFTS, at('14:05'));
  const tasks = [
    task('gec', 'sul', '18:00', lastNight),
    task('erken', 'sul', '17:00', at('10:00')),
    task('baskasi', 'muz', '17:30', lastNight),
    task('nobetteverildi', 'sul', '18:30', at('14:02')),
    task('gecmis', 'sul', '13:00', lastNight),
    { ...task('yarin', 'sul', '17:00', lastNight), due_at: new Date(at('17:00', '2026-12-31')).toISOString() },
    task('bitisSaati', 'sul', '19:00', lastNight)
  ];
  assert.deepEqual(appointmentsForShift(tasks, shift).map((t) => t.id), ['erken', 'gec', 'bitisSaati']);
});

test('metinde saat, kişi, aranacak numara ve not var; numara yoksa karttan', () => {
  const [shift] = shiftsJustStarted(SHIFTS, at('14:00'));
  const text = buildShiftListText({
    firstName: 'Sultan',
    shift,
    tasks: [task('Ayşe', 'sul', '17:00', lastNight), task('B', 'sul', '17:30', lastNight, { description: '', title: 'x', lead_id: 'l1' })],
    leadById: new Map([['l1', { parent_full_name: 'Kart Adı', phone: '905551112233' }]])
  });
  assert.match(text, /Sultan, nöbetiniz başladı \(14:00–19:00\)/);
  assert.match(text, /1\) \*17:00\* — Veli Ayşe \(8, LGS\)\n {3}Tel: 0555 000 00 00 \(veli Ayşe\)\n {3}Not: Deneme notu/);
  assert.match(text, /2\) \*17:30\* — Kart Adı\n {3}Tel: 905551112233/);
});

test('gece yarısını geçen nöbet ertesi günün ilk saatlerini de kapsar', () => {
  const [s] = shiftsJustStarted([{ user_id: 'g', day_of_week: 3, start_time: '22:00', end_time: '02:00' }], at('22:10'));
  assert.equal(s.untilMs, at('02:00', '2026-12-31'));
});

test('bir kez gider; yalnız kesin başarısız gönderim en çok 3 kez denenir', () => {
  const f = { status: 'failed' };
  assert.equal(nextAttemptKey('k', []), 'k');
  assert.equal(nextAttemptKey('k', [{ status: 'sent' }]), null);
  assert.equal(nextAttemptKey('k', [{ status: 'pending' }]), null);
  assert.equal(nextAttemptKey('k', [f]), 'k:r2');
  assert.equal(nextAttemptKey('k', [f, { status: 'sent' }]), null);
  assert.equal(nextAttemptKey('k', [f, f, f]), null);
});
