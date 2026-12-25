/**
 * Serbest yazılmış konumdan yalnız il adını döndürür; il bulunamazsa null.
 * Öğretmenin "şehir" alanında açık adres yazılı olabilir (başvuru formundaki adres oraya
 * aktarılıyordu); adres herkese açık uçlardan ve siteden hiçbir zaman çıkmamalı.
 * Aynı kural sitede de var: onlinevipdershane1 deposu, api/_lib/il-adi.js.
 */
export const ILLER = ('Adana Adıyaman Afyonkarahisar Ağrı Aksaray Amasya Ankara Antalya Ardahan Artvin Aydın Balıkesir Bartın Batman Bayburt '
  + 'Bilecik Bingöl Bitlis Bolu Burdur Bursa Çanakkale Çankırı Çorum Denizli Diyarbakır Düzce Edirne Elazığ Erzincan Erzurum Eskişehir '
  + 'Gaziantep Giresun Gümüşhane Hakkâri Hatay Iğdır Isparta İstanbul İzmir Kahramanmaraş Karabük Karaman Kars Kastamonu Kayseri Kırıkkale '
  + 'Kırklareli Kırşehir Kilis Kocaeli Konya Kütahya Malatya Manisa Mardin Mersin Muğla Muş Nevşehir Niğde Ordu Osmaniye Rize Sakarya Samsun '
  + 'Siirt Sinop Sivas Şanlıurfa Şırnak Tekirdağ Tokat Trabzon Tunceli Uşak Van Yalova Yozgat Zonguldak').split(' ');

const sade = (s) => String(s == null ? '' : s).toLocaleLowerCase('tr-TR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
const TABLO = Object.assign(Object.create(null), Object.fromEntries(ILLER.map((il) => [sade(il), il])), {
  afyon: 'Afyonkarahisar', antep: 'Gaziantep', maras: 'Kahramanmaraş', urfa: 'Şanlıurfa', izmit: 'Kocaeli', icel: 'Mersin',
});
// "Ankara Caddesi", "Aydın Apt." gibi adlar il sayılmaz.
const YER = /^(cad|cd$|sok|sk$|mah|mh$|bul|blv|apt|apartman|site|yolu$|meydan|plaza|park|konut|evler)/;

export function ilAdi(konum) {
  const k = sade(konum).split(/[^a-z0-9]+/).filter(Boolean);
  // Adreste il en sonda yazılır; sondan başa bakılır.
  for (let i = k.length - 1; i >= 0; i -= 1) {
    if (TABLO[k[i]] && !YER.test(k[i + 1] || '')) return TABLO[k[i]];
  }
  return null;
}
