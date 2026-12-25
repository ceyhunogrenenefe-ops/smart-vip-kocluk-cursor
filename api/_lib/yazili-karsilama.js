/**
 * Yazılı çalışmaları karşılama mesajı — girişte açılan pencerenin metinleri.
 *
 * Yalnızca hazır çalışması olan sınıflar (5–11 / LGS, bkz. hazirSeviye) mesaj görür.
 * Lisede 100 soruluk çalışma yoktur; metni ayrıdır ve `kod: 'lise'` ile işaretlenir.
 * 8. sınıfta derste yazılı çalışması yapılmaz, öğrenci PDF'leri etüt saatlerinde çözer.
 */
import { supabaseAdmin } from './supabase-admin.js';
import { hazirSeviye } from './yazili-hazirlik-hazir.js';
import { loadChildrenForPhoneKey } from './parent-portal-store.js';
import { parentPhoneKey } from './parent-portal-core.js';

/** 15 Ocak 2027 gün sonu (Türkiye). Ön yüzdeki KARSILAMA_BITIS ile aynı olmalı. */
export const KARSILAMA_BITIS = '2027-01-16T00:00:00+03:00';

const BASLIK_OGRENCI = '1. dönem 2. yazılı çalışmaların hazır!';
const BASLIK_VELI = 'Değerli velimiz,';
const BASLIK_OGRETMEN = 'Değerli öğretmenimiz,';

const OGRENCI = {
  ders: `Konu özeti, yazılı soruları ve 100 soruluk ek çalışma panele eklendi. Öğrenci Paneli > Yazılıya Hazırlık bölümünden indirebilirsin. Dersten önce ilgili PDF'i hazır bulundurmanı rica ederiz. Başarılar dileriz.`,
  etut: `Konu özeti, yazılı soruları ve 100 soruluk ek çalışma Yazılıya Hazırlık bölümüne eklendi. PDF'leri indirip etüt saatlerinde çözebilirsin. İyi çalışmalar dileriz.`,
  lise: `Konu özeti ve yazılı soruları panele eklendi. Öğrenci Paneli > Yazılıya Hazırlık bölümünden indirebilirsin. Dersten önce ilgili PDF'i hazır bulundurmanı rica ederiz. Başarılar dileriz.`
};

const VELI = {
  ders: `Öğrencimizin 1. dönem 2. yazılı çalışmaları öğrenci paneline eklenmiştir. PDF'ler öğrenci hesabındaki Yazılıya Hazırlık bölümünden indirilebilir. Ders öncesinde hazır edilmesini rica ederiz.`,
  etut: `Öğrencimizin 1. dönem 2. yazılı çalışmaları öğrenci panelindeki Yazılıya Hazırlık bölümüne eklenmiştir. Öğrencimiz PDF'leri indirip etüt saatlerinde çözebilir. İyi çalışmalar dileriz.`,
  lise: `Öğrencimizin 1. dönem 2. yazılı konu özetleri ve yazılı soruları öğrenci paneline eklenmiştir. PDF'ler öğrenci hesabındaki Yazılıya Hazırlık bölümünden indirilebilir. Ders öncesinde hazır edilmesini rica ederiz.`
};

const OGRETMEN = {
  ders: `5, 6 ve 7. sınıfların 1. dönem 2. yazılı çalışmaları Yazılıya Hazırlık bölümüne eklenmiştir. Derslerinizde kullanabilirsiniz. Ayrıca PDF yüklemeniz gerekmez.`,
  etut: `8. sınıfların 1. dönem 2. yazılı çalışmaları Yazılıya Hazırlık bölümüne eklenmiştir. Öğrencilerimiz bu çalışmaları etüt saatlerinde çözecektir. Ayrıca PDF yüklemeniz gerekmez.`,
  ikisi: `5–8. sınıfların 1. dönem 2. yazılı çalışmaları Yazılıya Hazırlık bölümüne eklenmiştir. 5, 6 ve 7. sınıflarda derslerinizde kullanabilirsiniz. 8. sınıflarda öğrencilerimiz bu çalışmaları etüt saatlerinde çözecektir. Ayrıca PDF yüklemeniz gerekmez.`,
  lise: `9, 10 ve 11. sınıfların 1. dönem 2. yazılı konu özetleri ve yazılı soruları Yazılıya Hazırlık bölümüne eklenmiştir. PDF'leri indirip derslerinizde kullanabilirsiniz. Ayrıca PDF yüklemeniz gerekmez.`
};

/** Sınıflardan mesaj türleri: 'ders' (5–7), 'etut' (8), 'lise' (9–11). Başka kurum: boş. */
export function mesajTurleri(siniflar) {
  const seviyeler = (siniflar || []).map(hazirSeviye).filter(Boolean);
  const turler = [];
  if (seviyeler.some((s) => s < 8)) turler.push('ders');
  if (seviyeler.includes(8)) turler.push('etut');
  if (seviyeler.some((s) => s > 8)) turler.push('lise');
  return turler;
}

const kodu = (tur) => (tur === 'lise' ? 'lise' : 'ortaokul');

export function karsilamaAcik(simdi = new Date()) {
  return simdi.getTime() < new Date(KARSILAMA_BITIS).getTime();
}

export function ogrenciMesajlari(siniflar) {
  const turler = mesajTurleri(siniflar);
  if (!turler.length) return [];
  // Öğrenci tek mesaj görür; 5–7 grubu varsa derse hazırlık notu önceliklidir
  return [{ baslik: BASLIK_OGRENCI, metin: OGRENCI[turler[0]], kod: kodu(turler[0]), git: true }];
}

export function ogretmenMesajlari(siniflar) {
  const turler = mesajTurleri(siniflar);
  if (!turler.length) return [];
  const ortaokul = turler.filter((t) => t !== 'lise');
  const out = [];
  if (ortaokul.length) {
    out.push({ baslik: BASLIK_OGRETMEN, metin: OGRETMEN[ortaokul.length > 1 ? 'ikisi' : ortaokul[0]], kod: 'ortaokul', git: true });
  }
  if (turler.includes('lise')) {
    out.push({ baslik: out.length ? '9, 10 ve 11. sınıflar' : BASLIK_OGRETMEN, metin: OGRETMEN.lise, kod: 'lise', git: true });
  }
  return out;
}

/** @param {{name:string, siniflar:object[]}[]} cocuklar Aynı mesajı alan kardeşler tek kutuda toplanır. */
export function veliMesajlari(cocuklar) {
  const adlar = new Map();
  for (const cocuk of cocuklar || []) {
    const tur = mesajTurleri(cocuk.siniflar)[0];
    if (tur) adlar.set(tur, [...(adlar.get(tur) || []), String(cocuk.name || '').trim()].filter(Boolean));
  }
  const birdenFazla = (cocuklar || []).length > 1;
  return ['ders', 'etut', 'lise']
    .filter((tur) => adlar.has(tur))
    .map((tur) => ({
      baslik: BASLIK_VELI,
      metin: VELI[tur],
      kod: kodu(tur),
      // Tek çocukta ad yazmaya gerek yok; kardeşte hangi öğrenci olduğu belli olsun
      kime: birdenFazla ? adlar.get(tur).join(', ') : '',
      git: false
    }));
}

async function cocuklarinSiniflari(cocuklar) {
  const ids = cocuklar.map((c) => c.id);
  if (!ids.length) return [];
  const { data: uyelik, error } = await supabaseAdmin
    .from('class_students')
    .select('student_id,class_id')
    .in('student_id', ids);
  if (error) throw error;
  const classIds = [...new Set((uyelik || []).map((u) => u.class_id).filter(Boolean))];
  if (!classIds.length) return [];
  const { data: siniflar, error: sErr } = await supabaseAdmin
    .from('classes')
    .select('id,name,class_level,institution_id')
    .in('id', classIds);
  if (sErr) throw sErr;
  const sinif = new Map((siniflar || []).map((s) => [String(s.id), s]));
  return cocuklar.map((c) => ({
    name: c.name,
    siniflar: (uyelik || [])
      .filter((u) => String(u.student_id) === String(c.id))
      .map((u) => sinif.get(String(u.class_id)))
      .filter(Boolean)
  }));
}

/** Veli paneliyle aynı kural: hesap aktif olmalı, çocuklar velinin telefonuyla eşleşir. */
export async function veliKarsilamasi(actor) {
  const { data: veli, error } = await supabaseAdmin
    .from('users')
    .select('id,phone,role,is_active')
    .eq('id', String(actor.sub || ''))
    .maybeSingle();
  if (error) throw error;
  if (!veli || veli.role !== 'parent' || veli.is_active === false) return [];
  const { data: hesap } = await supabaseAdmin
    .from('parent_accounts')
    .select('phone_key')
    .eq('user_id', veli.id)
    .maybeSingle();
  const anahtar = hesap?.phone_key || parentPhoneKey(veli.phone);
  if (!anahtar) return [];
  return veliMesajlari(await cocuklarinSiniflari(await loadChildrenForPhoneKey(anahtar)));
}
