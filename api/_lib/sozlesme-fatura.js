/** Sözleşme faturası giriş doğrulaması (saf; veritabanına dokunmaz). */

function gecerliTarih(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const d = new Date(`${ymd}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === ymd;
}

export function normalizeFaturaNo(raw) {
  const s = String(raw || '').replace(/\s+/g, '').toUpperCase().slice(0, 40);
  return s || null;
}

/** @returns {{ ok: true, value: object } | { ok: false, error: string }} */
export function parseFaturaGirdisi(body) {
  const tutar = Math.round(Number(body?.tutar) * 100) / 100;
  if (!Number.isFinite(tutar) || tutar <= 0 || tutar > 9999999) {
    return { ok: false, error: 'Geçerli bir fatura tutarı girin.' };
  }
  const tarih = String(body?.fatura_tarihi || '').trim();
  if (!gecerliTarih(tarih)) return { ok: false, error: 'Geçerli bir fatura tarihi girin.' };
  return {
    ok: true,
    value: {
      tutar,
      fatura_tarihi: tarih,
      fatura_no: normalizeFaturaNo(body?.fatura_no),
      tamami: body?.tamami === true,
      aciklama: String(body?.aciklama || '').trim().slice(0, 300)
    }
  };
}
