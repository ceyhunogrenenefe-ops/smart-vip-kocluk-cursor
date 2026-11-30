/**
 * Reklam Videoları — Google Drive (Paylaşılan Drive) bağlantısı.
 *
 * Kimlik: Google Cloud hizmet hesabı (service account). Dosyalar kurumun Paylaşılan
 * Drive'ındaki hedef klasöre yazılır; hizmet hesabı o Paylaşılan Drive'a "İçerik yöneticisi"
 * olarak eklenmelidir. Dosyalar herkese açık paylaşılmaz: yalnız Paylaşılan Drive üyeleri açar.
 *
 * Ortam değişkenleri:
 *   GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON  hizmet hesabı JSON anahtarı (düz JSON veya base64)
 *   GOOGLE_DRIVE_IMPERSONATE_USER      (isteğe bağlı) alan çapında yetki devriyle kullanıcı adına yazmak için
 *
 * Yükleme akışı (Vercel gövde sınırına takılmamak için dosya sunucudan geçmez):
 *   1) Sunucu resumable oturum açar (Location = oturum adresi), tarayıcıya verir.
 *   2) Tarayıcı dosyayı parça parça doğrudan Google'a PUT eder; kesintide kaldığı yerden sürer.
 *   3) Sunucu oturumun durumunu Google'a kendisi sorar, dosyayı doğrular, teslimi kaydeder.
 */
import crypto from 'crypto';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/drive';
const UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const FILES_URL = 'https://www.googleapis.com/drive/v3/files';

/** Tarayıcı parça boyutu — 256 KiB katı olmalı */
export const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;

let tokenCache = null;
let fetchImpl = (...a) => fetch(...a);

/** Testler için */
export function __setDriveFetch(fn) {
  fetchImpl = fn || ((...a) => fetch(...a));
  tokenCache = null;
}

/** Kabul edilen değişken adları (ilki asıl ad; diğerleri sık yapılan ad hatalarına tolerans) */
export const SERVICE_ACCOUNT_ENV_NAMES = [
  'GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON',
  'GOOGLE_DRIVE_SERVICE_ACCOUNT',
  'GOOGLE_SERVICE_ACCOUNT_JSON',
  'GOOGLE_APPLICATION_CREDENTIALS_JSON'
];

/**
 * Hizmet hesabı anahtarını okur ve neden okunamadığını söyler.
 * Dönüş: { state: 'ok'|'missing'|'path'|'invalid_json'|'wrong_type'|'missing_fields', envName, account?, message }
 */
export function diagnoseServiceAccount(env = process.env) {
  const envName = SERVICE_ACCOUNT_ENV_NAMES.find((n) => String(env[n] || '').trim());
  if (!envName) {
    return {
      state: 'missing',
      envName: null,
      message:
        'GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON bu deploy\'da yok. Vercel\'de smart-kocluk-ceyhu projesine, Production ortamına ekleyip yeniden deploy edin.'
    };
  }
  let raw = String(env[envName]).trim();
  // Çevreleyen tırnaklar (".env" dosyasından kopyalama)
  if ((raw.startsWith("'") && raw.endsWith("'")) || (raw.startsWith('"') && raw.endsWith('"') && !raw.startsWith('"{'))) {
    raw = raw.slice(1, -1).trim();
  }
  if (/^(\.{0,2}\/|[A-Za-z]:\\|~\/).*\.json$/i.test(raw) || /^[\w.-]+\.json$/i.test(raw)) {
    return {
      state: 'path',
      envName,
      message: 'Değişkene dosya adı/yolu yazılmış. Dosyanın kendisini değil, JSON dosyasının İÇERİĞİNİ ({ ile başlayan metnin tamamını) yapıştırın.'
    };
  }
  let text = raw;
  if (!raw.startsWith('{')) {
    try {
      text = Buffer.from(raw, 'base64').toString('utf8').trim();
    } catch {
      text = '';
    }
    if (!text.startsWith('{')) {
      return {
        state: 'invalid_json',
        envName,
        message: 'Değer { ile başlamıyor ve base64 de değil. JSON dosyasının içeriğini olduğu gibi, baştaki { ve sondaki } dahil yapıştırın.'
      };
    }
  }
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    // Satır sonları yapıştırırken kaçışsız gelmiş olabilir: private_key içindeki gerçek satır sonlarını onar
    try {
      j = JSON.parse(text.replace(/\r?\n/g, '\\n'));
    } catch {
      return {
        state: 'invalid_json',
        envName,
        message: 'JSON okunamadı (eksik/kesik yapıştırılmış olabilir). Dosyayı metin düzenleyicide açıp tamamını kopyalayın; sonundaki } dahil.'
      };
    }
  }
  if (j?.type && j.type !== 'service_account') {
    return {
      state: 'wrong_type',
      envName,
      message: `Bu bir hizmet hesabı anahtarı değil (type: ${String(j.type).slice(0, 40)}). Google Cloud → IAM → Hizmet hesapları → Anahtarlar → JSON anahtar oluşturun; OAuth istemci (client_secret) dosyası çalışmaz.`
    };
  }
  if (!j?.client_email || !j?.private_key) {
    return {
      state: 'missing_fields',
      envName,
      message: 'JSON\'da client_email veya private_key yok. Hizmet hesabı anahtar dosyasını (JSON) kullanın.'
    };
  }
  return {
    state: 'ok',
    envName,
    message: `Anahtar okundu: ${j.client_email}`,
    account: {
      clientEmail: j.client_email,
      privateKey: String(j.private_key).replace(/\\n/g, '\n'),
      subject: String(env.GOOGLE_DRIVE_IMPERSONATE_USER || '').trim() || null
    }
  };
}

export function readServiceAccount(env = process.env) {
  const d = diagnoseServiceAccount(env);
  return d.state === 'ok' ? d.account : null;
}

export function driveCredentialsConfigured(env = process.env) {
  return Boolean(readServiceAccount(env));
}

/** Ayar + kimlik: doğrudan yükleme gerçekten kullanılabilir mi? */
export function effectiveUploadEnabled(settings, env = process.env) {
  return Boolean(settings?.drive_upload_enabled && settings?.drive_folder_id && driveCredentialsConfigured(env));
}

const b64url = (buf) =>
  Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');

export async function getDriveAccessToken(env = process.env) {
  const diag = diagnoseServiceAccount(env);
  if (diag.state !== 'ok') throw new Error(diag.message);
  const sa = diag.account;
  const now = Math.floor(Date.now() / 1000);
  if (tokenCache && tokenCache.exp - 60 > now && tokenCache.email === sa.clientEmail) return tokenCache.token;
  const claims = { iss: sa.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 };
  if (sa.subject) claims.sub = sa.subject;
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify(claims))}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.privateKey);
  const assertion = `${unsigned}.${b64url(sig)}`;
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString()
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(
      `Google oturumu açılamadı (${data.error_description || data.error || res.status}). Anahtar iptal edilmiş veya Drive API kapalı olabilir: Google Cloud → API'ler → Google Drive API'yi etkinleştirin.`
    );
  }
  tokenCache = { token: data.access_token, exp: now + Number(data.expires_in || 3600), email: sa.clientEmail };
  return tokenCache.token;
}

/** Drive dosya adında sorun çıkaracak karakterleri temizler */
export function safeDriveName(s) {
  return String(s || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

export function buildDriveFileName({ teacherName, title, version, dateKey, originalName }) {
  const ext = (String(originalName || '').split('.').pop() || 'mp4').toLowerCase();
  return `${safeDriveName(`${dateKey} - ${teacherName} - ${title} - v${version}`)}.${ext}`;
}

/**
 * Resumable yükleme oturumu açar. `origin` tarayıcının Origin başlığıdır;
 * Google, oturum adresine sonraki tarayıcı PUT'larında CORS'u buna göre açar.
 */
export async function createResumableSession({ folderId, name, mimeType, size, origin, description }) {
  const token = await getDriveAccessToken();
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json; charset=UTF-8',
    'X-Upload-Content-Type': mimeType,
    'X-Upload-Content-Length': String(size)
  };
  if (origin) headers.Origin = origin;
  const url = `${UPLOAD_URL}?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType,size,parents,driveId,webViewLink`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ name, mimeType, parents: [folderId], description: description || undefined })
  });
  const location = res.headers.get('location') || res.headers.get('Location');
  if (!res.ok || !location) {
    const t = await res.text().catch(() => '');
    throw new Error(`drive_session_failed: ${res.status} ${t.slice(0, 300)}`);
  }
  return location;
}

/**
 * Oturum durumunu sunucu tarafında sorgular.
 * Dönüş: { state: 'complete', file } | { state: 'incomplete', received } | { state: 'expired' }
 */
export async function querySessionStatus(sessionUri, size) {
  const res = await fetchImpl(sessionUri, {
    method: 'PUT',
    headers: { 'Content-Range': `bytes */${size}`, 'Content-Length': '0' }
  });
  if (res.status === 200 || res.status === 201) {
    const file = await res.json().catch(() => null);
    return { state: 'complete', file };
  }
  if (res.status === 308) {
    const range = res.headers.get('range') || res.headers.get('Range') || '';
    const m = range.match(/bytes=0-(\d+)/);
    return { state: 'incomplete', received: m ? Number(m[1]) + 1 : 0 };
  }
  if (res.status === 404 || res.status === 410) return { state: 'expired' };
  const t = await res.text().catch(() => '');
  throw new Error(`drive_status_failed: ${res.status} ${t.slice(0, 200)}`);
}

export async function getDriveFile(fileId) {
  const token = await getDriveAccessToken();
  const res = await fetchImpl(
    `${FILES_URL}/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id,name,mimeType,size,parents,driveId,webViewLink,trashed`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (res.status === 404) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`drive_get_failed: ${res.status} ${data?.error?.message || ''}`);
  return data;
}

/** Yüklenen dosya beklenen klasörde ve boyutta mı? */
export function verifyUploadedFile(file, { folderId, size, sharedDriveId }) {
  if (!file?.id) return 'Drive dosyası bulunamadı';
  if (file.trashed) return 'Drive dosyası çöp kutusunda';
  if (folderId && !(file.parents || []).includes(folderId)) return 'Dosya hedef klasörde değil';
  if (sharedDriveId && file.driveId && file.driveId !== sharedDriveId) return 'Dosya kurumun Paylaşılan Drive alanında değil';
  if (size && file.size && Number(file.size) !== Number(size)) return 'Dosya eksik yüklenmiş (boyut uyuşmuyor)';
  return null;
}

export function driveViewUrl(fileId) {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
}

/** Yönetici "Drive bağlantısını test et": hizmet hesabı klasörü görebiliyor mu? */
export async function checkDriveAccess({ folderId, sharedDriveId }) {
  const diag = diagnoseServiceAccount();
  const out = { credentials: diag.state === 'ok', service_account: diag.account?.clientEmail || null, token: false, folder: null, error: null };
  if (!out.credentials) return { ...out, error: diag.message };
  try {
    await getDriveAccessToken();
    out.token = true;
  } catch (e) {
    return { ...out, error: e instanceof Error ? e.message : String(e) };
  }
  if (!folderId) return { ...out, error: 'Hedef klasör kimliği girilmemiş' };
  try {
    const f = await getDriveFile(folderId);
    if (!f) {
      return {
        ...out,
        error: `Klasör bulunamadı veya erişim yok. Paylaşılan Drive'a ${out.service_account} adresini "İçerik yöneticisi" olarak ekleyin.`
      };
    }
    if (f.mimeType !== 'application/vnd.google-apps.folder') return { ...out, error: 'Kimlik bir klasöre ait değil' };
    out.folder = { id: f.id, name: f.name, driveId: f.driveId || null };
    if (sharedDriveId && f.driveId !== sharedDriveId) out.error = 'Klasör belirtilen Paylaşılan Drive içinde değil';
    if (!f.driveId && !readServiceAccount()?.subject) {
      out.error = 'Klasör bir Paylaşılan Drive içinde değil (hizmet hesabının kendi Drive kotası yoktur)';
    }
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
  }
  return out;
}

// ------------------------------------------------------------------ öğretmen klasörleri

const FOLDER_MIME = 'application/vnd.google-apps.folder';

/** Üst klasörde bu adla klasör varsa onu, yoksa yenisini döndürür */
export async function findOrCreateFolder(parentId, name) {
  const token = await getDriveAccessToken();
  const safe = safeDriveName(name).replace(/'/g, "\\'");
  const q = `'${parentId}' in parents and name = '${safe}' and mimeType = '${FOLDER_MIME}' and trashed = false`;
  const listUrl = `${FILES_URL}?q=${encodeURIComponent(q)}&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=files(id,name)&pageSize=5`;
  const lr = await fetchImpl(listUrl, { headers: { Authorization: `Bearer ${token}` } });
  const ld = await lr.json().catch(() => ({}));
  if (lr.ok && ld.files?.[0]?.id) return ld.files[0].id;
  const cr = await fetchImpl(`${FILES_URL}?supportsAllDrives=true&fields=id`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ name: safeDriveName(name), mimeType: FOLDER_MIME, parents: [parentId] })
  });
  const cd = await cr.json().catch(() => ({}));
  if (!cr.ok || !cd.id) throw new Error(`Drive klasörü açılamadı: ${cd?.error?.message || cr.status}`);
  return cd.id;
}

/** Öğretmen adına <kök>/<Ad>/{Ham,Kurgu} klasörlerini hazırlar */
export async function ensureTeacherFolders(rootId, teacherName) {
  const folderId = await findOrCreateFolder(rootId, teacherName || 'Öğretmen');
  const [rawId, editId] = await Promise.all([findOrCreateFolder(folderId, 'Ham'), findOrCreateFolder(folderId, 'Kurgu')]);
  return { folder_id: folderId, raw_folder_id: rawId, edit_folder_id: editId };
}

// ------------------------------------------------------------------ panelde oynatma

/** Bir istekte en fazla bu kadar bayt döner (Vercel yanıt sınırı); tarayıcı kalanını yeni Range ile ister */
export const STREAM_CHUNK_BYTES = 4 * 1024 * 1024;

/** "bytes=START-END" → güvenli aralık; dosya boyutu bilinmiyorsa END tahmini sınırlanır */
export function clampRange(rangeHeader, size) {
  const total = Number(size) || 0;
  const m = String(rangeHeader || '').match(/bytes=(\d*)-(\d*)/);
  let start = 0;
  let end = null;
  if (m) {
    if (m[1] === '' && m[2] !== '' && total) {
      start = Math.max(0, total - Number(m[2]));
    } else {
      start = Number(m[1] || 0);
      if (m[2] !== '') end = Number(m[2]);
    }
  }
  // Açık uçlu istek ("bytes=N-"): boyut biliniyorsa sona kadar, bilinmiyorsa bir parça
  if (end === null || end < start) end = total ? total - 1 : start + STREAM_CHUNK_BYTES - 1;
  if (total) end = Math.min(end, total - 1);
  end = Math.min(end, start + STREAM_CHUNK_BYTES - 1);
  if (total && start >= total) return null;
  return { start, end, total };
}

/** Drive'dan dosyanın bir bölümünü getirir */
export async function fetchDriveRange(fileId, start, end) {
  const token = await getDriveAccessToken();
  return fetchImpl(`${FILES_URL}/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`, {
    headers: { Authorization: `Bearer ${token}`, Range: `bytes=${start}-${end}` }
  });
}
