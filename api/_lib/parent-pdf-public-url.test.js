/** Veliye giden kalıcı PDF bağlantısı yalnız kendi sitemizden olabilir. */
import assert from 'node:assert/strict';
import { normalizePublicPdfUrl, sendParentPdfToWhatsapp } from './parent-pdf-meta-send.js';

const kitap = 'https://onlinevipdershane.com/assets/kitap/2026-2027/11-sinif-yaziliya-hazirlik-kitabi.pdf';
assert.equal(normalizePublicPdfUrl(kitap), kitap);
for (const kotu of [
  '',
  'http://onlinevipdershane.com/a.pdf',
  'https://onlinevipdershane.com.kotu.com/a.pdf',
  'https://kotu.com/onlinevipdershane.com/a.pdf',
  'https://onlinevipdershane.com@kotu.com/a.pdf',
  'https://onlinevipdershane.com:8443/a.pdf',
  'https://onlinevipdershane.com/giris',
  'javascript:alert(1)//a.pdf'
]) {
  assert.equal(normalizePublicPdfUrl(kotu), '', kotu);
}

const red = await sendParentPdfToWhatsapp({ toE164: '+900000000000', pdfUrl: 'https://kotu.com/a.pdf' });
assert.deepEqual([red.ok, red.error], [false, 'invalid_pdf_url']);
const bos = await sendParentPdfToWhatsapp({ toE164: '+900000000000' });
assert.deepEqual([bos.ok, bos.error], [false, 'document_base64_required']);
console.log('parent-pdf-public-url: tamam');
