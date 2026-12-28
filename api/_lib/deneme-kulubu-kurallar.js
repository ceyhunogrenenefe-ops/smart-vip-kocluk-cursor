/**
 * Deneme kulübü otomasyonunun saf kuralları (veritabanı yok; testler burada).
 */
const YANKI = 'Yankı Kitapevi';
const SILA = 'Sıla Kitapevi';
const YANKI_567 = 'e004f3a4-2323-4087-b248-e95ca4d2647b';

/** Site ürünü → sınıf + satıcı ürünü. offerId yoksa sipariş elle girilir (3. sınıfın satıcı paketi yok). */
export const CLUB_PRODUCTS = Object.freeze({
  deneme3: { grade: '3', offerId: null, vendor: null },
  deneme4: { grade: '4', offerId: 'e73d7fe0-c22e-403d-a787-3885fdb06c01', vendor: YANKI },
  deneme5: { grade: '5', offerId: YANKI_567, vendor: YANKI },
  deneme6: { grade: '6', offerId: YANKI_567, vendor: YANKI },
  deneme7: { grade: '7', offerId: YANKI_567, vendor: YANKI },
  denemeLgs: { grade: 'LGS', offerId: 'aae4266a-2c49-4e92-96c9-2ed0094747d1', vendor: YANKI },
  deneme9: { grade: '9', offerId: '95671a21-c946-4be6-9bf4-dee7ae9f1f7b', vendor: SILA },
  deneme10: { grade: '10', offerId: '529a6820-256d-4e17-9c1e-80bf20e1a53c', vendor: SILA },
  deneme11: { grade: '11', offerId: '772adad7-b0a6-425a-ab12-3d4b2eb6d9bf', vendor: YANKI },
  denemeYks: { grade: 'YKS', offerId: 'd766368b-5347-40ac-ae19-67a7ea0139c2', vendor: YANKI }
});

/** Sultan Kurt, Muzaffer Ayaydın, Doğan Aktürk, Ceyhun Öğrenenefe */
export const CLUB_STAFF_IDS = Object.freeze([
  'f9241cc1-89dc-4e19-b42f-8785ef6fa15a',
  'db8395cf-eb36-436c-bdc0-9f9be5e3b066',
  'b39225b7-5705-4d38-956f-ab1cc55dc5af',
  'ce3438d0-d2b2-4844-8786-e9f837552dbd'
]);

/** Yeni açılan öğrenci hesabının geçici şifresi (kurum kararı); veliye değiştirmesi yazılır. */
export const CLUB_TEMP_PASSWORD = '123456';
const LOGIN_URL = 'https://www.dersonlinevipkocluk.com';

const str = (v, max = 160) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

export function isClubPackage(packageId) {
  return Object.prototype.hasOwnProperty.call(CLUB_PRODUCTS, String(packageId || ''));
}

export function gradeKey(level) {
  const s = str(level).toLocaleUpperCase('tr-TR');
  if (!s) return '';
  const m = s.match(/^(\d{1,2})(\D|$)/);
  if (m) return m[1] === '8' ? 'LGS' : m[1] === '12' ? 'YKS' : m[1];
  if (s.includes('LGS')) return 'LGS';
  if (/YKS|AYT|MEZUN/.test(s)) return 'YKS';
  return s;
}

export function gradeLabel(grade) {
  return /^\d+$/.test(String(grade)) ? `${grade}. sınıf` : String(grade || '');
}

export function phoneKey(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : '';
}

/** Sitenin gönderdiği form bilgisi. Eksikse null → sistem tahmin etmez, personele uyarı gider. */
export function normalizeClubDetails(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.students)) return null;
  const a = raw.address && typeof raw.address === 'object' ? raw.address : {};
  const address = {
    neighborhood: str(a.neighborhood, 80),
    line1: str(a.line1, 240),
    district: str(a.district, 60),
    city: str(a.city, 60)
  };
  const students = raw.students.slice(0, 10).map((s) => ({
    product_id: str(s?.product_id, 40),
    name: str(s?.name, 120),
    phone: phoneKey(s?.phone) ? str(s.phone, 30) : ''
  }));
  if (!address.neighborhood || !address.line1 || !address.district || !address.city) return null;
  if (!students.length || students.some((s) => !isClubPackage(s.product_id) || s.name.split(' ').length < 2)) return null;
  return { address, students, alt_phone: phoneKey(raw.alt_phone) ? str(raw.alt_phone, 30) : '', cargo_note: str(raw.cargo_note, 160) };
}

export function shippingLine(address) {
  const n = address.neighborhood;
  const mah = /\b(mah|mh|mahalle|mahallesi|köy|köyü)\b\.?$/i.test(n) ? n : `${n} Mah.`;
  return `${mah} ${address.line1}`;
}

export function nameTokens(name) {
  return String(name || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z]+/)
    .filter(Boolean);
}

/** «Adnan» ile «Adnan Sağıroğlu» aynı kişi sayılır; ilk ad farklıysa sayılmaz. */
export function sameName(a, b) {
  const x = nameTokens(a);
  const y = nameTokens(b);
  if (!x.length || !y.length || x[0] !== y[0]) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((t) => long.includes(t));
}

/**
 * Kayıtlı öğrenciyi bulur. Emin değilse 'unsure' döner: yanlış öğrenciye atama yapılmaz.
 * @returns {{ kind: 'match', student: object } | { kind: 'new' } | { kind: 'unsure', reason: string }}
 */
export function matchStudent({ name, grade, phones = [], email = '', candidates = [], excludeIds = [] }) {
  const keys = new Set(phones.map(phoneKey).filter(Boolean));
  const mail = String(email || '').trim().toLowerCase();
  const skip = new Set(excludeIds.map(String));
  const pool = candidates.filter((c) => !skip.has(String(c.id)));
  const contact = (c) =>
    keys.has(phoneKey(c.phone)) || keys.has(phoneKey(c.parent_phone)) ||
    Boolean(mail && String(c.email || '').trim().toLowerCase() === mail);
  const linked = pool.filter(contact);
  const same = linked.filter((c) => sameName(c.name, name));
  const active = same.filter((c) => !c.deleted_at);
  if (active.length === 1) return { kind: 'match', student: active[0] };
  if (active.length > 1) return { kind: 'unsure', reason: 'aynı isim ve telefonla birden fazla öğrenci var' };
  if (same.length) return { kind: 'unsure', reason: 'öğrencinin arşivde eski kaydı var' };
  const g = gradeKey(grade);
  const other = linked.find((c) => !c.deleted_at && gradeKey(c.class_level) === g);
  if (other) return { kind: 'unsure', reason: `bu veliye kayıtlı, aynı sınıfta farklı isimli öğrenci var: ${other.name}` };
  const full = nameTokens(name).join(' ');
  const twin = pool.find((c) => !c.deleted_at && gradeKey(c.class_level) === g && nameTokens(c.name).join(' ') === full);
  if (twin) return { kind: 'unsure', reason: 'aynı isim ve sınıfta, telefonu farklı bir öğrenci var' };
  return { kind: 'new' };
}

/** Öğrenci e-postası sistemde tekil: veli e-postası doluysa aynı kutuya düşen «+» adresi. */
export function emailCandidates(email, name) {
  const [local, domain] = String(email || '').trim().toLowerCase().split('@');
  if (!local || !domain) return [];
  const slug = nameTokens(name).join('') || 'ogrenci';
  return [`${local}@${domain}`, `${local}+${slug}@${domain}`, `${local}+${slug}2@${domain}`, `${local}+${slug}3@${domain}`];
}

/** Türkiye saatiyle 22:00–09:00 arası personele WhatsApp gitmez, sabah gönderilir. */
export function isStaffQuietHour(now = Date.now()) {
  const h = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', hour12: false }).format(new Date(now))
  ) % 24;
  return h >= 22 || h < 9;
}

export function resultIsClean(result) {
  const list = result?.students || [];
  return Boolean(list.length) && !result.problem && list.every((s) => s.order_ok && s.class_ok && !(s.warnings || []).length);
}

function parentStatusLine(s) {
  if (!s.class_ok) return '📵 Veliye giriş ve takvim mesajı gönderilmedi (sınıf ataması yapılamadı)';
  if (!s.parent) return '';
  return parentPending(s).length
    ? '⚠️ Veliye mesaj henüz gitmedi, sistem tekrar deneyecek'
    : '💬 Veliye giriş bilgisi ve deneme takvimi gönderildi';
}

export const PARENT_MESSAGES = Object.freeze(['giris', 'takvim']);

/** Bu öğrenci için veliye henüz gitmemiş mesajlar. Sınıfa atanamayana mesaj gitmez. */
export function parentPending(s) {
  return s?.class_ok ? PARENT_MESSAGES.filter((k) => s.parent?.[k] !== 'gitti') : [];
}

export function buildParentLoginMessage(row, s) {
  const lines = [
    row.parent_name ? `Sayın ${row.parent_name},` : 'Sayın Veli,',
    '',
    `${s.name} için Deneme Kulübü kaydınız alınmıştır. ${gradeLabel(s.grade)} deneme kulübü sınıf ataması gerçekleşmiştir.`,
    '',
    'Online VIP Ders ve Koçluk giriş adresi:',
    LOGIN_URL,
    ''
  ];
  if (s.login_email) {
    lines.push(
      `E-posta: ${s.login_email}`,
      `Geçici şifre: ${CLUB_TEMP_PASSWORD}`,
      '',
      'Yukarıdaki bağlantıya tıklayarak e-postanız ve geçici şifrenizle giriş yapabilirsiniz.',
      '⚠️ Güvenliğiniz için giriş yaptıktan sonra *Profilim* bölümünden şifrenizi lütfen güncelleyiniz.'
    );
  } else {
    lines.push('Öğrencimiz sistemde zaten kayıtlıdır. Mevcut e-postanız ve şifrenizle giriş yapabilirsiniz.');
  }
  lines.push('', 'Deneme gün ve saatleri bir sonraki mesajda gönderilecektir.');
  return lines.join('\n');
}

/**
 * Deneme takvimi (tarih + yayın) ile sınıfın ders programı (saat) birleşir.
 * O günün bütün dersleri iptalse deneme listeye girmez; saat bulunamazsa null kalır, tahmin edilmez.
 */
export function mergeClubCalendar(exams, sessions) {
  const byDate = new Map();
  for (const x of sessions || []) {
    if (!/deneme/i.test(String(x.subject || '')) || /telaf/i.test(String(x.subject || ''))) continue;
    const d = String(x.lesson_date).slice(0, 10);
    byDate.set(d, [...(byDate.get(d) || []), x]);
  }
  const out = [];
  for (const e of exams || []) {
    const date = String(e.exam_date).slice(0, 10);
    const day = byDate.get(date) || [];
    const live = day.filter((x) => String(x.status) !== 'cancelled');
    if (day.length && !live.length) continue;
    const time = String(e.exam_time || live.map((x) => String(x.start_time)).sort()[0] || '').slice(0, 5);
    out.push({
      date,
      time: /^\d{2}:\d{2}$/.test(time) ? time : null,
      publisher: str(String(e.publisher || '').replace(/\(\d+\)/g, ''), 80)
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export function buildParentCalendarMessage(s, calendar) {
  const head = `📅 ${s.name} – ${gradeLabel(s.grade)} Deneme Takvimi`;
  if (!calendar.length) return `${head}\n\nDeneme gün ve saatleri size ayrıca bildirilecektir.`;
  const fmt = new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' });
  const lines = [head, ''];
  for (const c of calendar) {
    lines.push(`• ${fmt.format(new Date(`${c.date}T00:00:00Z`))}${c.time ? `, *${c.time}*` : ''} – ${c.publisher}`);
  }
  if (calendar.some((c) => !c.time)) lines.push('', 'Saati yazmayan denemelerin saati ayrıca bildirilecektir.');
  lines.push('', 'Başarılar dileriz.', 'Online VIP Dershane');
  return lines.join('\n');
}

export function buildStaffMessage(row, result) {
  const clean = resultIsClean(result);
  const lines = [clean ? '✅ Deneme kulübü kaydı yapıldı' : '⚠️ Deneme kulübü kaydı geldi, eksik kalan işlem var', ''];
  for (const s of result?.students || []) {
    lines.push(`Öğrenci: ${s.name} (${gradeLabel(s.grade)})`);
    lines.push(
      s.order_ok
        ? `📦 Kitap siparişi: ${s.vendor} sistemine eklendi (${s.order_number})`
        : `❌ Kitap siparişi verilemedi: ${s.order_error || 'bilinmeyen hata'}`
    );
    lines.push(
      s.class_ok
        ? `👩‍🏫 Sınıf: ${s.class_name} sınıfına atandı${s.created ? ' (yeni öğrenci kaydı açıldı)' : ''}`
        : `❌ Sınıfa atanamadı: ${s.class_error || 'bilinmeyen hata'}`
    );
    for (const w of s.warnings || []) lines.push(`⚠️ ${w}`);
    const parent = parentStatusLine(s);
    if (parent) lines.push(parent);
    lines.push('');
  }
  if (result?.problem) lines.push(`❌ ${result.problem}`, '');
  lines.push(`Veli: ${row.parent_name || '-'} · ${row.phone || '-'}`);
  lines.push(`Paket: ${row.package_title || row.package_id || '-'}`);
  lines.push('', clean ? 'Lütfen kontrol ediniz.' : 'Lütfen eksik işlemi panelden tamamlayıp kontrol ediniz.');
  return lines.join('\n');
}
