import type { Adresler, DepoSorusu } from '../../lib/soruDeposuApi';

export type KagitAyari = {
  baslik: string;
  sube?: string;
  ogretmen?: string;
  grup?: '' | 'A' | 'B';
  boslukMm?: number;
  optik?: boolean;
  /** Sorunun yanına çözümü (video ya da çözüm sayfası) açan karekod */
  karekod?: boolean;
};

const kacir = (s: string) =>
  String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** B grubu aynı soruların farklı sırası: önce çift, sonra tek numaralılar. */
export function grupSirasi<T>(l: T[], grup?: string): T[] {
  return grup === 'B' ? [...l.filter((_, i) => i % 2), ...l.filter((_, i) => !(i % 2))] : l;
}

const STIL = `
*{box-sizing:border-box}body{margin:0;font:14px/1.45 "Segoe UI",system-ui,sans-serif;color:#1b2540;background:#eef1f6}
.cubuk{position:sticky;top:0;background:#173b70;padding:10px 16px;display:flex;gap:10px;align-items:center;color:#fff}
.cubuk button{font:inherit;font-weight:600;border:0;border-radius:8px;padding:9px 16px;cursor:pointer}
.sayfa{max-width:820px;margin:16px auto;background:#fff;padding:24px}
.bas{display:flex;align-items:center;gap:14px;border-bottom:2px solid #1F478F;padding-bottom:7px;margin-bottom:12px}
.bas img{height:36px}.bas h2{margin:0;font-size:17px;color:#1F478F}.bas p{margin:0 0 0 auto;font-size:12px;white-space:nowrap}
.sut{columns:2;column-gap:18px;column-rule:1px solid #D5DEEE}.sut.tek{columns:1}
.sq{break-inside:avoid;display:flex;gap:5px}.sq b{color:#C9211E;padding-top:5px;min-width:20px}.sq div{flex:1;min-width:0}.sq img{width:100%;display:block}
.bosluk{height:4.2cm}.kk{display:flex;align-items:center;justify-content:flex-end;gap:5px;font-size:9px;color:#5B6677;margin-top:3px}.sq .kk img{width:1.7cm;height:1.7cm}.yeni{break-before:page;padding-top:4px}.cev span{display:inline-block;width:70px;padding:3px 0}
.optik{columns:4;font-size:12px}.optik div{display:flex;gap:4px;align-items:center;break-inside:avoid;margin-bottom:6px}.optik b{width:22px;text-align:right}
.optik i{font-style:normal;width:19px;height:19px;border:1px solid #5B6677;border-radius:50%;text-align:center;line-height:17px;font-size:10px}
@media print{@page{size:A4;margin:1.1cm}body{background:#fff}.cubuk{display:none}.sayfa{max-width:none;margin:0;padding:0}}
`;

/** Tarayıcı açılır pencereyi engellemesin diye pencere tıklama anında açılır, içerik sonra yazılır. */
export function kagitPenceresi(): Window {
  const w = window.open('', '_blank');
  if (!w) throw new Error('Tarayıcı yeni sekmeyi engelledi. Bu site için açılır pencereye izin verin.');
  w.document.write('<!DOCTYPE html><title>Hazırlanıyor</title><p style="font:16px sans-serif;padding:24px">Kâğıt hazırlanıyor…</p>');
  return w;
}

export function kagitYaz(
  w: Window,
  sorular: DepoSorusu[],
  gorseller: Adresler,
  ayar: KagitAyari,
  anahtar?: { cevaplar: Record<string, string | null | undefined>; cozumler: Adresler },
  karekodlar: Adresler = {}
) {
  const sira = grupSirasi(sorular, ayar.grup);
  const ek = [ayar.sube, ayar.grup ? `${ayar.grup} grubu` : '', ayar.ogretmen].filter(Boolean).join(' · ');
  const img = (u: string | null | undefined) => (u ? `<img src="${kacir(u)}" alt="">` : '<em>Görsel açılamadı</em>');
  const kk = (kod: string) =>
    karekodlar[kod] ? `<div class="kk"><span>Çözüm</span><img src="${kacir(karekodlar[kod] as string)}" alt=""></div>` : '';
  const bas = (t: string, ad = true) =>
    `<div class="bas"><img src="${kacir(window.location.origin)}/logo.png" alt=""><h2>${kacir(t)}</h2>${
      ad ? '<p>Adı Soyadı: .......................................</p>' : ''
    }</div>`;
  const bosluk = Math.min(80, Math.max(0, Number(ayar.boslukMm ?? 6) || 0));
  const acikVar = sira.some((s) => s.tur === 'acik');
  let ic = bas(ayar.baslik + (ek ? ` · ${ek}` : ''));
  ic += `<div class="sut${acikVar ? ' tek' : ''}">${sira
    .map(
      (s, i) =>
        `<div class="sq" style="margin-bottom:${bosluk}mm"><b>${i + 1}.</b><div>${img(gorseller[s.kod])}${
          ayar.karekod ? kk(s.kod) : ''
        }${s.tur === 'acik' ? '<div class="bosluk"></div>' : ''}</div></div>`
    )
    .join('')}</div>`;
  if (ayar.optik && sira.some((s) => s.tur === 'kapali')) {
    ic += `<div class="yeni">${bas('Optik Form')}<div class="optik">${sira
      .map((s, i) =>
        s.tur === 'acik' ? '' : `<div><b>${i + 1}</b>${s.secenekler.map((h) => `<i>${h}</i>`).join('')}</div>`
      )
      .join('')}</div></div>`;
  }
  if (anahtar) {
    ic += `<div class="yeni">${bas(`Cevap Anahtarı${ayar.grup ? ` · ${ayar.grup} grubu` : ''}`, false)}<p class="cev">${sira
      .map((s, i) => `<span>${i + 1}. ${kacir(anahtar.cevaplar[s.kod] || 'açık')}</span>`)
      .join('')}</p><div class="sut">${sira
      .map((s, i) => `<div class="sq" style="margin-bottom:5mm"><b>${i + 1}.</b><div>${img(anahtar.cozumler[s.kod])}${kk(s.kod)}</div></div>`)
      .join('')}</div></div>`;
  }
  w.document.open();
  w.document.write(
    `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${kacir(
      ayar.baslik
    )}</title><style>${STIL}</style></head><body><div class="cubuk"><button id="yazdir">Yazdır ya da PDF kaydet</button><span>${
      sira.length
    } soru</span></div><div class="sayfa">${ic}</div></body></html>`
  );
  w.document.close();
  w.document.getElementById('yazdir')?.addEventListener('click', () => w.print());
}
