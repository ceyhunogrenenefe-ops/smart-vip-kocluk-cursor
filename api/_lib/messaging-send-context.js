/**
 * Alt seviye WhatsApp gönderim kapısı.
 *
 * Arşivdeki / pasif öğrencilere ve "WhatsApp otomasyonu" kapatılmış öğrencilere
 * hiçbir otomatik mesaj gitmesin. Üst sarmalayıcılardaki kontroller bazı işleri
 * kaçırabildiği için (doğrudan Meta/gateway çağıran 40+ dosya) kontrol en alttaki
 * gönderim fonksiyonlarında da yapılır.
 *
 * Temsilcinin elle gönderdiği mesajlar (CRM gelen kutusu, admin elle gönderim,
 * ayar ekranındaki test) runAsManualSend içinde çalışır ve engellenmez.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const als = new AsyncLocalStorage();

export function runAsManualSend(fn) {
  return als.run({ manual: true }, fn);
}

export function isManualSendContext() {
  return als.getStore()?.manual === true;
}

/** true → bu alıcıya otomatik mesaj gönderilmemeli. */
export async function recipientBlockedForAutomation(phone) {
  if (isManualSendContext()) return false;
  try {
    const { isAutomationMutedPhone } = await import('./student-messaging-mute.js');
    return await isAutomationMutedPhone(phone);
  } catch {
    return false;
  }
}

export function mutedRecipientError() {
  const err = new Error('Ogrenci arsivde/pasif ya da WhatsApp otomasyonu kapali — otomatik mesaj gonderilmedi.');
  err.code = 'STUDENT_INACTIVE';
  err.skipped = true;
  return err;
}

export const MUTED_RESULT = Object.freeze({
  ok: false,
  skipped: true,
  errorCode: 'STUDENT_INACTIVE',
  error: 'Ogrenci arsivde/pasif ya da WhatsApp otomasyonu kapali — otomatik mesaj gonderilmedi.'
});
