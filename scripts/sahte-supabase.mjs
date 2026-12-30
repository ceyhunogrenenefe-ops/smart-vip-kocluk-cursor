/**
 * Test için bellek içi Supabase taklidi (PostgREST + Storage'ın kullanılan küçük kısmı).
 * Yalnız testlerde ve yerel denemede kullanılır; canlı veriye dokunmaz.
 */
import http from 'node:http';
import crypto from 'node:crypto';

const duz = (v) => (v && typeof v === 'object' ? JSON.stringify(v) : String(v));
const listeAyir = (s) => (s === '' ? [] : s.match(/"(?:[^"\\]|\\.)*"|[^,]+/g).map((x) => x.replace(/^"|"$/g, '')));

function uyar(satir, kolon, ifade) {
  const v = satir[kolon] ?? null;
  if (ifade.startsWith('not.')) return !uyar(satir, kolon, ifade.slice(4));
  const [, op, arg] = ifade.match(/^(\w+)\.(.*)$/s);
  if (op === 'eq') return v !== null && duz(v) === arg;
  if (op === 'is') return arg === 'null' ? v === null : String(v) === arg;
  if (op === 'ilike') return String(v ?? '').toLowerCase() === arg.toLowerCase();
  if (op === 'in') return listeAyir(arg.slice(1, -1)).includes(duz(v));
  if (op === 'ov') return listeAyir(arg.slice(1, -1)).some((x) => (v || []).map(String).includes(x));
  throw new Error(`taklit bu süzgeci bilmiyor: ${ifade}`);
}

export function sahteSupabase(db, { benzersiz = {}, nesneOku = null, varsayilan = {} } = {}) {
  const nesneler = new Map();
  const server = http.createServer(async (req, res) => {
    const parcalar = [];
    for await (const p of req) parcalar.push(p);
    const ham = Buffer.concat(parcalar);
    const url = new URL(req.url, 'http://x');
    const yaz = (s, b) => {
      res.writeHead(s, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(b === undefined ? '' : JSON.stringify(b));
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' });
      return res.end();
    }
    try {
      const st = url.pathname.match(/^\/storage\/v1\/object\/(upload\/sign|sign)\/([^/]+)(?:\/(.+))?$/);
      if (st) {
        const [, is, kova, yol] = st;
        if (is === 'sign' && req.method === 'POST') {
          const { paths } = JSON.parse(ham);
          return yaz(200, paths.map((p) => ({ path: p, signedURL: `/object/sign/${kova}/${p}?token=t`, error: null })));
        }
        if (is === 'upload/sign' && req.method === 'POST') return yaz(200, { url: `/object/upload/sign/${kova}/${yol}?token=t` });
        if (is === 'upload/sign' && req.method === 'PUT') {
          nesneler.set(yol, ham);
          return yaz(200, { Key: yol });
        }
        const veri = nesneler.get(yol) || nesneOku?.(yol);
        if (!veri) return yaz(404, { error: 'yok' });
        res.writeHead(200, { 'Content-Type': yol.endsWith('png') ? 'image/png' : 'image/webp' });
        return res.end(veri);
      }
      const tablo = url.pathname.replace('/rest/v1/', '');
      const satirlar = (db[tablo] ||= []);
      const ozel = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);
      const suzgec = [...url.searchParams].filter(([k]) => !ozel.has(k));
      const uyanlar = () => satirlar.filter((s) => suzgec.every(([k, v]) => uyar(s, k, v)));
      let sonuc;
      if (req.method === 'GET') {
        sonuc = uyanlar();
        const [kol, yon] = (url.searchParams.get('order') || '').split(',')[0].split('.');
        if (kol) sonuc = [...sonuc].sort((a, b) => (a[kol] > b[kol] ? 1 : a[kol] < b[kol] ? -1 : 0) * (yon === 'desc' ? -1 : 1));
        const of = Number(url.searchParams.get('offset') || 0);
        sonuc = sonuc.slice(of, of + Math.min(1000, Number(url.searchParams.get('limit') || 1000)));
      } else if (req.method === 'POST') {
        const gelen = [JSON.parse(ham)].flat();
        const cak = url.searchParams.get('on_conflict');
        for (const g of gelen) {
          const eski = cak && satirlar.find((s) => s[cak] === g[cak]);
          if (eski) {
            Object.assign(eski, g);
            continue;
          }
          const u = benzersiz[tablo];
          if (u && satirlar.some((s) => u.every((k) => s[k] === g[k]))) return yaz(409, { code: '23505', message: 'duplicate key' });
          satirlar.push({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...(varsayilan[tablo] || {}), ...g });
        }
        sonuc = satirlar.slice(-gelen.length);
      } else if (req.method === 'PATCH') {
        sonuc = uyanlar();
        const g = JSON.parse(ham);
        sonuc.forEach((s) => Object.assign(s, g));
      } else return yaz(405, {});
      if (String(req.headers.accept || '').includes('vnd.pgrst.object')) {
        return sonuc.length === 1 ? yaz(200, sonuc[0]) : yaz(406, { code: 'PGRST116', details: `${sonuc.length} rows`, message: 'tek satır değil' });
      }
      return yaz(200, sonuc);
    } catch (e) {
      return yaz(500, { message: String(e?.message || e) });
    }
  });
  return { server, nesneler };
}
