/** Panelden WhatsApp metni gönderirken gösterilen sonuç yazıları ve deneme kuralı. */

/** Bağlı ya da kısa süreli yeniden bağlanan hatla gönderim denenir; gateway hazır olmasını bekler. */
export function gatewayCanAttemptSend(status: string): boolean {
  return ['connected', 'reconnecting', 'connecting'].includes(String(status || '').toLowerCase());
}

/** serverAck: true = WhatsApp kabul etti, false = onay gelmedi, undefined = eski gateway sürümü. */
export function gatewaySentNotice(serverAck?: boolean): string {
  if (serverAck === false) {
    return 'Mesaj WhatsApp’a iletildi ama onay henüz gelmedi. Tekrar göndermeden önce telefondan sohbeti kontrol edin.';
  }
  return 'Mesaj veliye WhatsApp gateway üzerinden gönderildi.';
}

/** Başka kullanıcı adına görünümde mesaj, o kullanıcının değil giriş yapan hesabın hattından gider. */
export function lineNotConnectedNotice(impersonatedName: string): string {
  if (impersonatedName) {
    return `${impersonatedName} adına görünümdesiniz; gönderim sizin kendi hattınızdan yapılır ve sizin hattınız bağlı değil. ${impersonatedName} kendi hesabından girip göndermeli ya da siz kendi hattınızı QR ile bağlamalısınız.`;
  }
  return 'WhatsApp hattınız bağlı değil.';
}
