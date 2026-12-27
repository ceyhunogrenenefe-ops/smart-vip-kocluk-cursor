/**
 * Baileys 6.7.21, WhatsApp Business «barındırılan» (HOSTED / coexistence) hesaplarda QR sonrası cihaz
 * imzasını [6,6] önekiyle atıyor. Alıcı telefonlar imzayı [6,1] ile doğruladığı için o hattın bütün
 * mesajlarını reddediyor: gönderim «başarılı», alıcıda kalıcı «Mesaj bekleniyor».
 * (whatsmeow da cihaz imzasını hesap türünden bağımsız [6,1] ile üretir.)
 *
 * İmza kendi anahtarımızla atıldığı için QR gerekmeden yenilenebilir.
 */
const DEVICE_PREFIX = Buffer.from([6, 1]);
const HOSTED_PREFIX = Buffer.from([6, 6]);

const toBuf = (v) => (typeof v === 'string' ? Buffer.from(v, 'base64') : Buffer.from(v));

/**
 * @param {object} creds Baileys creds (yerinde değişir)
 * @param {{ sign: Function, verify: Function }} curve sign(özel, mesaj) / verify(açık, mesaj, imza) → boolean
 * @returns {boolean} imza yenilendiyse true
 */
export function repairDeviceSignature(creds, { sign, verify }) {
  const acc = creds?.account;
  const key = creds?.signedIdentityKey;
  if (!acc?.details || !acc.accountSignatureKey || !acc.deviceSignature || !key?.private || !key?.public) return false;

  const body = Buffer.concat([toBuf(acc.details), toBuf(key.public), toBuf(acc.accountSignatureKey)]);
  const current = toBuf(acc.deviceSignature);
  const isValid = (prefix, sig) => verify(toBuf(key.public), Buffer.concat([prefix, body]), sig) === true;

  // Yalnız bilinen kusur düzeltilir; başka bir nedenle bozuk imzaya dokunulmaz.
  if (isValid(DEVICE_PREFIX, current) || !isValid(HOSTED_PREFIX, current)) return false;

  const next = Buffer.from(sign(toBuf(key.private), Buffer.concat([DEVICE_PREFIX, body])));
  if (!isValid(DEVICE_PREFIX, next)) return false;
  creds.account = {
    ...acc,
    deviceSignature: typeof acc.deviceSignature === 'string' ? next.toString('base64') : next,
  };
  return true;
}
