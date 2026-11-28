/**
 * Panelde video oynatma için kısa ömürlü imzalı adres.
 * <video> etiketi Authorization başlığı gönderemediği için yetki, sunucunun verdiği
 * imzalı belirteçle taşınır (APP_JWT_SECRET ile HMAC-SHA256, 3 saat).
 */
import crypto from 'crypto';

const secret = () => `${String(process.env.APP_JWT_SECRET || 'dev-insecure-secret-change-me').trim()}:ad-video-stream`;
const b64 = (s) => Buffer.from(s).toString('base64url');

export function signStreamToken({ sid, uid, exp }) {
  const payload = b64(JSON.stringify({ sid, uid, exp }));
  const sig = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyStreamToken(token, nowSec = Math.floor(Date.now() / 1000)) {
  const [payload, sig] = String(token || '').split('.');
  if (!payload || !sig) return null;
  const want = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!p?.sid || !p?.exp || Number(p.exp) < nowSec) return null;
    return p;
  } catch {
    return null;
  }
}
