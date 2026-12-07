/**
 * Edesis öğrenci profilini tamamlar: Bölüm, "Ogrenci" rolü ve (boşsa) şube.
 *
 * Neden: External API (POST /students) öğrenciyi açıyor ama
 *  - kullanıcıya hiçbir rol atamıyor (Kullanıcı Yönetimi → Rol boş),
 *  - öğrenci kaydındaki zorunlu "Bölüm" alanını boş bırakıyor.
 * Edesis denemeleri bölüm/rol üzerinden eşlediği için bu öğrenciler denemeleri
 * göremiyor, sonuçları da raporlara düşmüyordu.
 *
 * Edesis panelinin kendi "Öğrenci Düzenle → Kaydet" akışı ile aynı çağrıyı yapar:
 *   GET  /api/services/app/Ogrencies/GetOgrenciForEdit?Id=
 *   POST /api/services/app/Ogrencies/CreateOrEdit  { ogrenciInfo, userInfo{ assignedRoleNames:['Ogrenci'] } }
 * Elle seçilmiş bölüm / şube / ek roller korunur; yalnız boş olanlar doldurulur.
 */

import { edesisAbpRequest, fetchEdesisClassroomsList, fetchEdesisTermsList } from './edesis-client.js';

export const EDESIS_STUDENT_ROLE = 'Ogrenci';
export const EDESIS_PROFILE_MARKER = 'edesis-student-profile-2026-12-07';

function unwrapAbp(json) {
  if (json && typeof json === 'object' && 'result' in json && json.result !== undefined) return json.result;
  return json;
}

function abpError(r, fallback) {
  const j = r?.json || {};
  const msg = j?.error?.message || j?.error?.details || (typeof j?.error === 'string' ? j.error : '') || r?.text || '';
  return `${fallback}${r?.status ? ` HTTP ${r.status}` : ''}${msg ? `: ${String(msg).slice(0, 200)}` : ''}`;
}

function foldTr(s) {
  return String(s || '')
    .toLocaleUpperCase('tr-TR')
    .replace(/İ/g, 'I')
    .replace(/Ş/g, 'S')
    .replace(/Ğ/g, 'G')
    .replace(/Ü/g, 'U')
    .replace(/Ö/g, 'O')
    .replace(/Ç/g, 'C')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Platform sınıf seviyesi → Edesis bölüm adı.
 * Elle açılmış kayıtlardaki kuruma ait düzen: 1–4 İLKOKUL, 5–7 ve 9–11 ARA SINIF,
 * 8/LGS → LGS, YÖS → YÖS, YKS alanları kendi bölümü, genel TYT/YKS/12/mezun → TYT.
 */
export function edesisBolumNameForClassLevel(classLevel) {
  const s = foldTr(classLevel);
  if (!s) return '';
  if (/YOS/.test(s)) return 'YÖS';
  if (/SAYISAL|\bSAY\b|\bMF\b/.test(s)) return 'SAYISAL';
  if (/ESIT|\bEA\b|\bTM\b/.test(s)) return 'EŞİT AĞIRLIK';
  if (/SOZEL|\bSOZ\b|\bTS\b/.test(s)) return 'SÖZEL';
  if (/\bDIL\b|YABANCI/.test(s)) return 'YABANCI DİL';
  const n = parseInt(s, 10);
  if (Number.isFinite(n)) {
    if (n >= 1 && n <= 4) return 'ILKOKUL';
    if (n === 8) return 'LGS';
    if ((n >= 5 && n <= 7) || (n >= 9 && n <= 11)) return 'ARA SINIF';
    if (n >= 12) return 'TYT';
  }
  if (/LGS/.test(s)) return 'LGS';
  if (/TYT|AYT|YKS|MEZUN/.test(s)) return 'TYT';
  if (/ILKOKUL/.test(s)) return 'ILKOKUL';
  return '';
}

let bolumCache = { at: 0, items: null };

export async function fetchEdesisBolumler() {
  if (bolumCache.items && Date.now() - bolumCache.at < 10 * 60_000) return bolumCache.items;
  const r = await edesisAbpRequest(
    '/api/services/app/Ogrencies/GetAllBolumForLookupTable?MaxResultCount=100&SkipCount=0'
  );
  if (!r.ok) throw new Error(abpError(r, 'edesis_bolum_list_failed'));
  const body = unwrapAbp(r.json) || {};
  const rows = Array.isArray(body) ? body : Array.isArray(body.items) ? body.items : [];
  const items = rows
    .map((it) => ({
      id: it?.id ?? it?.Id ?? it?.value,
      name: String(it?.displayName ?? it?.name ?? it?.adi ?? it?.ad ?? '').trim()
    }))
    .filter((it) => it.id != null && it.id !== '' && it.name);
  bolumCache = { at: Date.now(), items };
  return items;
}

export function pickBolumId(bolumler, wantedName) {
  const want = foldTr(wantedName);
  if (!want) return null;
  const hit = (bolumler || []).find((b) => foldTr(b.name) === want);
  return hit ? hit.id : null;
}

function hasStudentRole(names) {
  return (names || []).some((n) => foldTr(n) === foldTr(EDESIS_STUDENT_ROLE));
}

/** GetOgrenciForEdit çıktısından kayda hazır CreateOrEdit gövdesi kurar (panel ile aynı alanlar). */
export function buildCreateOrEditBody(forEdit, { bolumId, classroomId, roleNames, okulNumarasi } = {}) {
  const info = forEdit?.ogrenciInfo || {};
  const og = { ...(info.ogrenci || {}) };
  if (bolumId != null) og.bolumId = bolumId;
  if (classroomId != null) og.classroomId = classroomId;
  if (okulNumarasi != null) og.okulNumarasi = okulNumarasi;
  if (og.tcNo === 0 || og.tcNo === '0') og.tcNo = null;
  const u = forEdit?.userInfo?.user || {};
  return {
    ogrenciInfo: {
      ogrenci: og,
      userName: info.ogrenciUserName ?? info.userName,
      classroomName: info.classroomName,
      bolumName: info.bolumName,
      okulOkulAdi: info.okulOkulAdi,
      donemAdi: info.donemAdi
    },
    userInfo: {
      sendActivationEmail: false,
      setRandomPassword: false,
      user: {
        id: u.id ?? og.userId,
        name: u.name,
        surname: u.surname,
        userName: u.userName,
        emailAddress: u.emailAddress,
        phoneNumber: u.phoneNumber,
        password: '',
        isActive: u.isActive !== false,
        shouldChangePasswordOnNextLogin: Boolean(u.shouldChangePasswordOnNextLogin),
        isTwoFactorEnabled: Boolean(u.isTwoFactorEnabled),
        isLockoutEnabled: u.isLockoutEnabled !== false
      },
      assignedRoleNames: roleNames
    }
  };
}

let classroomCache = { at: 0, rows: null, terms: null };

async function pickClassroomForMissing({ classLevel, donemId }) {
  if (!classroomCache.rows || Date.now() - classroomCache.at > 5 * 60_000) {
    const [rooms, terms] = await Promise.all([fetchEdesisClassroomsList(), fetchEdesisTermsList()]);
    classroomCache = { at: Date.now(), rows: rooms.rows || [], terms: terms.rows || [] };
  }
  const { pickEdesisClassroom, edesisTermKindFromClassLevel } = await import('./edesis-auto-enroll.js');
  const room = pickEdesisClassroom(classroomCache.rows, {
    classLevel,
    termKind: edesisTermKindFromClassLevel(classLevel)
  });
  void donemId;
  return room?.id ?? null;
}

/**
 * Tek öğrencinin Edesis profilini tamamla.
 * @returns {{ok:boolean, changed:boolean, fixes:string[], before?:object, error?:string}}
 */
export async function ensureEdesisStudentProfile(edesisStudentId, { classLevel = '', dryRun = false } = {}) {
  const id = String(edesisStudentId || '').trim();
  if (!id) return { ok: false, changed: false, fixes: [], error: 'edesis_student_id_missing' };

  const got = await edesisAbpRequest(
    `/api/services/app/Ogrencies/GetOgrenciForEdit?Id=${encodeURIComponent(id)}`
  );
  if (!got.ok) return { ok: false, changed: false, fixes: [], error: abpError(got, 'edesis_get_student_failed') };
  const forEdit = unwrapAbp(got.json);
  const og = forEdit?.ogrenciInfo?.ogrenci;
  if (!og || og.id == null) {
    return { ok: false, changed: false, fixes: [], error: 'edesis_student_not_found' };
  }

  // Öğrenci formu rol atanmamış olsa da "Ogrenci" gösterir; gerçek rolü kullanıcı kaydından oku.
  let roles = Array.isArray(forEdit?.userInfo?.assignedRoleNames) ? forEdit.userInfo.assignedRoleNames : [];
  const userId = og.userId ?? forEdit?.userInfo?.user?.id;
  if (userId) {
    const ur = await edesisAbpRequest(`/api/services/app/User/GetUserForEdit?Id=${encodeURIComponent(userId)}`);
    const uBody = ur.ok ? unwrapAbp(ur.json) : null;
    if (uBody && Array.isArray(uBody.roles)) {
      roles = uBody.roles.filter((r) => r?.isAssigned).map((r) => String(r.roleName || r.roleDisplayName || '')).filter(Boolean);
    }
  }
  const before = {
    bolumId: og.bolumId ?? null,
    bolumName: forEdit?.ogrenciInfo?.bolumName || null,
    classroomId: og.classroomId ?? null,
    classroomName: forEdit?.ogrenciInfo?.classroomName || null,
    okulNumarasi: og.okulNumarasi ?? null,
    roles
  };

  const fixes = [];
  let bolumId;
  let bolumName = null;
  if (og.bolumId == null || og.bolumId === 0 || og.bolumId === '') {
    bolumName = edesisBolumNameForClassLevel(classLevel);
    if (bolumName) {
      const list = await fetchEdesisBolumler();
      const found = pickBolumId(list, bolumName);
      if (found != null) {
        bolumId = found;
        fixes.push(`bolum:${bolumName}`);
      }
    }
  }

  let classroomId;
  if (og.classroomId == null || og.classroomId === 0 || og.classroomId === '') {
    try {
      const room = await pickClassroomForMissing({ classLevel, donemId: og.donemId });
      if (room != null) {
        classroomId = room;
        fixes.push(`sube:${room}`);
      }
    } catch {
      /* şube seçilemezse bölüm/rol yine yazılır */
    }
  }

  // Okul numarası: kâğıt optikler öğrenciye bu numarayla eşleşir; boşsa sonuç öğrenciye düşmez.
  let okulNumarasi;
  const curNo = String(og.okulNumarasi ?? '').trim();
  if (!curNo || curNo === '0') {
    const roomForNo = classroomId ?? og.classroomId;
    if (roomForNo && og.donemId) {
      const nr = await edesisAbpRequest(
        `/api/services/app/Ogrencies/GetStudentNumber?classroomId=${encodeURIComponent(roomForNo)}&donemId=${encodeURIComponent(og.donemId)}`
      );
      const raw = nr.ok ? unwrapAbp(nr.json) : null;
      const n = String(raw ?? '').replace(/[^0-9]/g, '');
      if (n && n !== '0') {
        okulNumarasi = Number(n);
        fixes.push(`numara:${n}`);
      }
    }
  }

  let roleNames = roles.slice();
  if (!hasStudentRole(roles)) {
    roleNames = [...roles, EDESIS_STUDENT_ROLE];
    fixes.push('rol:Ogrenci');
  }

  const missingBolumUnresolved = (og.bolumId == null || og.bolumId === 0) && bolumId == null;
  if (!fixes.length) {
    return {
      ok: !missingBolumUnresolved,
      changed: false,
      fixes,
      before,
      ...(missingBolumUnresolved ? { error: `bolum_unresolved:${classLevel || 'sinif_yok'}` } : {})
    };
  }
  if (dryRun) return { ok: true, changed: false, dryRun: true, fixes, before };

  const body = buildCreateOrEditBody(forEdit, { bolumId, classroomId, roleNames, okulNumarasi });
  const saved = await edesisAbpRequest('/api/services/app/Ogrencies/CreateOrEdit', { method: 'POST', body });
  const res = unwrapAbp(saved.json) || {};
  if (!saved.ok || res?.sonuc === false) {
    return {
      ok: false,
      changed: false,
      fixes,
      before,
      error: res?.mesaj ? String(res.mesaj).slice(0, 200) : abpError(saved, 'edesis_save_student_failed')
    };
  }
  return { ok: true, changed: true, fixes, before, bolumName };
}
