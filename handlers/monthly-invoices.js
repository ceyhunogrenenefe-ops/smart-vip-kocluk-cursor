import { requireAuthenticatedActor, hasInstitutionAccess } from '../api/_lib/auth.js';
import { actorIsAdminLike, actorRoleSet, roleSetHasSuperAdmin } from '../api/_lib/actor-roles.js';
import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { errorMessage } from '../api/_lib/error-msg.js';
import { buildCrmWebsiteOrdersScope } from '../api/_lib/crm-website-orders.js';
import { PLATFORM_PRIMARY_INSTITUTION_ID } from '../api/_lib/quota-enforce.js';
import {
  anahtar,
  ayAraligi,
  ayOzeti,
  faturaSatirlari,
  fazlaKalemler,
  kurus,
  parseAylikFatura,
  sozlesmeIdNottan
} from '../api/_lib/aylik-fatura.js';

const FATURA_COLS = 'id,institution_id,contract_id,alici_ad,fatura_no,fatura_tarihi,tutar,tur,aciklama,created_at';
const SAYFA = 1000;

function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try {
    return JSON.parse(req.body || '{}');
  } catch {
    return {};
  }
}

/** Bütün sayfaları okur; Supabase tek seferde en çok 1000 satır döndürür. */
async function hepsi(sorgu) {
  const out = [];
  for (let i = 0; ; i += SAYFA) {
    const { data, error } = await sorgu().range(i, i + SAYFA - 1);
    if (error) throw error;
    out.push(...(data || []));
    if ((data || []).length < SAYFA) return out;
  }
}

/** Uzun kimlik listesini parçalara böler (adres satırı sınırı). */
async function kimlikle(idler, sorgu) {
  const tekil = [...new Set(idler.filter(Boolean).map(String))];
  const out = [];
  for (let i = 0; i < tekil.length; i += 100) out.push(...(await hepsi(() => sorgu(tekil.slice(i, i + 100)))));
  return out;
}

const istanbulYmd = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });

/**
 * Tahsil edilmiş ödemeleri üç kaynaktan okur. `ay` verilirse o ayı, `idler` verilirse yalnız o kayıtları.
 * Öğrenci ödemesi ve site satışı paranın geldiği güne, özel ders ücreti ait olduğu aya göre listelenir.
 */
async function odemeleriOku({ inst, ay, idler }) {
  const filtre = (q, kaynak) => (idler ? q.in('id', idler[kaynak]) : q);
  const oku = (kaynak, sorgu) => (idler && !idler[kaynak].length ? [] : hepsi(() => filtre(sorgu(), kaynak)));

  const [kayitlar, siparisler, ozel] = await Promise.all([
    oku('odeme', () => {
      let q = supabaseAdmin
        .from('student_payment_records')
        .select('id,institution_id,student_id,external_student_name,contact_name,payment_type,title,amount_paid,currency,paid_at,due_date,notes')
        .in('status', ['paid', 'partial'])
        .gt('amount_paid', 0)
        .order('id');
      if (inst) q = q.eq('institution_id', inst);
      // Kısmi ödemede ödeme günü boş kalabiliyor; o zaman vade ayı esas alınır.
      if (ay) {
        q = q.or(
          `and(paid_at.gte.${ay.from},paid_at.lt.${ay.next}),and(paid_at.is.null,due_date.gte.${ay.from},due_date.lt.${ay.next})`
        );
      }
      return q;
    }),
    oku('siparis', () => {
      let q = supabaseAdmin
        .from('crm_website_orders')
        .select('id,institution_id,customer_name,order_number,product_summary,amount_kurus,currency,paid_at,requires_shipping')
        .eq('payment_status', 'paid')
        .gt('amount_kurus', 0)
        .not('paid_at', 'is', null)
        .order('id');
      const scope = buildCrmWebsiteOrdersScope({ institutionId: inst, allInstitutions: !inst });
      if (scope.eq) q = q.eq('institution_id', scope.eq);
      if (scope.or) q = q.or(scope.or);
      if (ay) q = q.gte('paid_at', `${ay.from}T00:00:00+03:00`).lt('paid_at', `${ay.next}T00:00:00+03:00`);
      return q;
    }),
    oku('ozel_ders', () => {
      let q = supabaseAdmin
        .from('private_lesson_monthly_fees')
        .select('id,institution_id,student_id,external_student_name,period_ym,amount_collected_tl')
        .gt('amount_collected_tl', 0)
        .order('id');
      if (inst) q = q.or(`institution_id.eq.${inst},institution_id.is.null`);
      if (ay) q = q.eq('period_ym', ay.from.slice(0, 7));
      return q;
    })
  ]);

  const sozlesmeler = new Map(
    (
      await kimlikle(kayitlar.map((r) => sozlesmeIdNottan(r.notes)), (p) =>
        supabaseAdmin.from('parent_sign_contracts').select('id,veli_ad,veli_soyad,ogrenci_ad,ogrenci_soyad').in('id', p).order('id')
      )
    ).map((c) => [String(c.id), c])
  );
  const ogrenciler = new Map(
    (
      await kimlikle([...kayitlar, ...ozel].map((r) => r.student_id), (p) =>
        supabaseAdmin.from('students').select('id,name,parent_name').in('id', p).order('id')
      )
    ).map((s) => [String(s.id), s])
  );
  const birlestir = (a, b) => `${a || ''} ${b || ''}`.trim();

  return [
    ...kayitlar.map((r) => {
      const cid = sozlesmeIdNottan(r.notes);
      const c = cid ? sozlesmeler.get(cid) : null;
      const s = ogrenciler.get(String(r.student_id || ''));
      const ogrenci = (c && birlestir(c.ogrenci_ad, c.ogrenci_soyad)) || s?.name || r.external_student_name || '';
      return {
        kaynak: 'odeme',
        kaynak_id: r.id,
        institution_id: r.institution_id,
        contract_id: c ? cid : null,
        ad: (c && birlestir(c.veli_ad, c.veli_soyad)) || s?.parent_name || r.contact_name || ogrenci || 'İsimsiz',
        ogrenci,
        aciklama: r.title || '',
        odeme_turu: r.payment_type,
        onerilen_tur: r.payment_type === 'kitap' ? 'kitap' : 'danismanlik',
        tarih: String(r.paid_at || r.due_date || '').slice(0, 10),
        gelen: Number(r.amount_paid),
        para_birimi: String(r.currency || 'TRY').toUpperCase()
      };
    }),
    ...siparisler.map((r) => ({
      kaynak: 'siparis',
      kaynak_id: r.id,
      institution_id: r.institution_id || PLATFORM_PRIMARY_INSTITUTION_ID,
      contract_id: null,
      ad: r.customer_name || 'İsimsiz',
      ogrenci: '',
      aciklama: [r.product_summary, r.order_number].filter(Boolean).join(' · '),
      odeme_turu: 'site',
      // Kargosu olan satışta basılı ürün gider
      onerilen_tur: r.requires_shipping ? 'kitap' : 'danismanlik',
      tarih: istanbulYmd(r.paid_at),
      gelen: Number(r.amount_kurus) / 100,
      para_birimi: String(r.currency || 'TRY').toUpperCase()
    })),
    ...ozel.map((r) => {
      const s = ogrenciler.get(String(r.student_id || ''));
      const ogrenci = s?.name || r.external_student_name || '';
      return {
        kaynak: 'ozel_ders',
        kaynak_id: r.id,
        institution_id: r.institution_id || PLATFORM_PRIMARY_INSTITUTION_ID,
        contract_id: null,
        ad: s?.parent_name || ogrenci || 'İsimsiz',
        ogrenci,
        aciklama: 'Aylık özel ders ücreti',
        odeme_turu: 'ozel_ders',
        onerilen_tur: 'danismanlik',
        tarih: `${r.period_ym}-01`,
        gelen: Number(r.amount_collected_tl),
        para_birimi: 'TRY'
      };
    })
  ];
}

async function baglariOku(odemeler) {
  const istenen = new Set(odemeler.map((o) => anahtar(o.kaynak, o.kaynak_id)));
  const baglar = await kimlikle(odemeler.map((o) => o.kaynak_id), (p) =>
    supabaseAdmin.from('invoice_payment_links').select('kaynak,kaynak_id,tutar').in('kaynak_id', p).order('id')
  );
  return baglar.filter((b) => istenen.has(anahtar(b.kaynak, b.kaynak_id)));
}

/** Sözleşme ekranından girilmiş, hiçbir ödemeye bağlanmamış faturaların sözleşme başına toplamı. */
async function bagsizToplamlar(odemeler) {
  const faturalar = await kimlikle(odemeler.map((o) => o.contract_id), (p) =>
    supabaseAdmin
      .from('parent_sign_invoices')
      .select('id,contract_id,tutar,invoice_payment_links(id)')
      .in('contract_id', p)
      .order('id')
  );
  const m = new Map();
  for (const f of faturalar) {
    if (f.invoice_payment_links?.length) continue;
    m.set(f.contract_id, ((m.get(f.contract_id) || 0) * 100 + kurus(f.tutar)) / 100);
  }
  return m;
}

/** Aylık ödemeler ve onlara kesilen faturalar. Yalnız yönetici ve süper yönetici. */
export default async function handler(req, res) {
  let actor;
  try {
    actor = requireAuthenticatedActor(req);
  } catch {
    return res.status(401).json({ error: 'Missing token' });
  }

  try {
    const roles = await actorRoleSet(actor);
    if (!actorIsAdminLike(actor, roles)) return res.status(403).json({ error: 'forbidden' });
    const isSuper = roleSetHasSuperAdmin(roles);
    const body = req.method === 'POST' ? parseBody(req) : {};
    const istenenKurum = String(req.query?.institution_id || body.institution_id || '').trim();
    const inst = isSuper ? istenenKurum || null : String(actor.institution_id || '') || null;
    if (!inst && !isSuper) return res.status(400).json({ error: 'institution_required' });

    if (req.method === 'GET') {
      const ay = ayAraligi(req.query?.month);
      if (!ay) return res.status(400).json({ error: 'invalid_month' });
      const odemeler = await odemeleriOku({ inst, ay });
      const [baglar, bagsiz, faturalar] = await Promise.all([
        baglariOku(odemeler),
        bagsizToplamlar(odemeler),
        hepsi(() => {
          let q = supabaseAdmin
            .from('parent_sign_invoices')
            .select(`${FATURA_COLS},baglar:invoice_payment_links(etiket,tutar)`)
            .gte('fatura_tarihi', ay.from)
            .lt('fatura_tarihi', ay.next)
            .order('fatura_tarihi', { ascending: false })
            .order('id');
          if (inst) q = q.eq('institution_id', inst);
          return q;
        })
      ]);
      const satirlar = faturaSatirlari(odemeler, baglar, bagsiz).sort(
        (a, b) => b.tarih.localeCompare(a.tarih) || a.ad.localeCompare(b.ad, 'tr')
      );
      return res.status(200).json({ data: { satirlar, ozet: ayOzeti(satirlar), faturalar } });
    }

    if (req.method === 'POST') {
      const girdi = parseAylikFatura(body);
      if (!girdi.ok) return res.status(400).json({ error: girdi.error });
      const { fatura, kalemler, fazlaOnay } = girdi.value;

      const idler = { odeme: [], siparis: [], ozel_ders: [] };
      for (const k of kalemler) idler[k.kaynak].push(k.kaynak_id);
      const odemeler = await odemeleriOku({ inst, idler });
      if (odemeler.length !== kalemler.length) {
        return res.status(409).json({ error: 'Seçilen ödeme artık bulunamıyor. Listeyi yenileyin.' });
      }
      const kurumlar = [...new Set(odemeler.map((o) => String(o.institution_id || '')))];
      if (kurumlar.length !== 1 || !kurumlar[0]) {
        return res.status(400).json({ error: 'Farklı kurumların ödemeleri tek faturada toplanamaz.' });
      }
      if (!isSuper && !hasInstitutionAccess(actor, kurumlar[0])) return res.status(403).json({ error: 'forbidden' });

      const satirlar = faturaSatirlari(odemeler, await baglariOku(odemeler));
      const fazla = fazlaKalemler(kalemler, satirlar);
      if (fazla.length && !fazlaOnay) {
        return res.status(409).json({ error: 'Fatura tutarı kalan tutardan fazla.', code: 'fazla', fazla });
      }

      const bul = new Map(satirlar.map((s) => [anahtar(s.kaynak, s.kaynak_id), s]));
      const sozlesmeler = [...new Set(satirlar.map((s) => s.contract_id))];
      const { data: kayit, error } = await supabaseAdmin
        .from('parent_sign_invoices')
        .insert({
          ...fatura,
          contract_id: sozlesmeler.length === 1 ? sozlesmeler[0] : null,
          institution_id: kurumlar[0],
          alici_ad: [...new Set(satirlar.map((s) => s.ad))].join(', ').slice(0, 300),
          created_by: String(actor.sub || '') || null
        })
        .select('id')
        .single();
      if (error) {
        if (error.code === '23505') return res.status(409).json({ error: 'Bu fatura numarası daha önce girilmiş.' });
        throw error;
      }

      const { error: be } = await supabaseAdmin.from('invoice_payment_links').insert(
        kalemler.map((k) => {
          const s = bul.get(anahtar(k.kaynak, k.kaynak_id));
          return {
            ...k,
            invoice_id: kayit.id,
            contract_id: s.contract_id,
            etiket: [s.ad, s.ogrenci && s.ogrenci !== s.ad ? s.ogrenci : '', s.tarih].filter(Boolean).join(' · ').slice(0, 300)
          };
        })
      );
      if (be) {
        // Ödemeye bağlanamayan fatura yarım kalmasın.
        await supabaseAdmin.from('parent_sign_invoices').delete().eq('id', kayit.id);
        throw be;
      }
      return res.status(201).json({ data: { id: kayit.id } });
    }

    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    console.error('[monthly-invoices]', errorMessage(e));
    return res.status(500).json({ error: errorMessage(e) });
  }
}
