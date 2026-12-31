import { requireAuthenticatedActor, hasInstitutionAccess } from '../api/_lib/auth.js';
import { actorIsAdminLike, actorRoleSet, roleSetHasSuperAdmin } from '../api/_lib/actor-roles.js';
import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { errorMessage } from '../api/_lib/error-msg.js';
import { parseFaturaGirdisi } from '../api/_lib/sozlesme-fatura.js';
import { sozlesmePaylari } from '../api/_lib/aylik-fatura.js';

const COLS =
  'id,contract_id,contract_number,alici_ad,fatura_no,fatura_tarihi,tutar,tamami,aciklama,created_at';

function parseBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try {
    return JSON.parse(req.body || '{}');
  } catch {
    return {};
  }
}

/** Veli sözleşmelerine kesilen faturaların kaydı. Yalnız yönetici ve süper yönetici. */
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
    const erisebilir = (instId) => isSuper || hasInstitutionAccess(actor, instId);

    if (req.method === 'GET') {
      let q = supabaseAdmin
        .from('parent_sign_invoices')
        .select(COLS)
        .not('contract_id', 'is', null)
        .order('fatura_tarihi', { ascending: false })
        .limit(1000);
      if (!isSuper) {
        if (!actor.institution_id) return res.status(400).json({ error: 'institution_required' });
        q = q.eq('institution_id', String(actor.institution_id));
      }
      const { data, error } = await q;
      if (error) throw error;
      // Birden çok sözleşmeyi kapsayan faturaların sözleşme başına payları
      let pq = supabaseAdmin
        .from('invoice_payment_links')
        .select(`contract_id,tutar,fatura:parent_sign_invoices!inner(${COLS},institution_id)`)
        .not('contract_id', 'is', null)
        .is('fatura.contract_id', null)
        .limit(1000);
      if (!isSuper) pq = pq.eq('fatura.institution_id', String(actor.institution_id));
      const { data: baglar, error: pe } = await pq;
      if (pe) throw pe;
      return res.status(200).json({ data: [...(data || []), ...sozlesmePaylari(baglar || [])] });
    }

    if (req.method === 'POST') {
      const body = parseBody(req);
      const contractId = String(body.contract_id || '').trim();
      if (!contractId) return res.status(400).json({ error: 'contract_id_required' });
      const girdi = parseFaturaGirdisi(body);
      if (!girdi.ok) return res.status(400).json({ error: girdi.error });

      const { data: c, error: ce } = await supabaseAdmin
        .from('parent_sign_contracts')
        .select('id,institution_id,contract_number,veli_ad,veli_soyad')
        .eq('id', contractId)
        .maybeSingle();
      if (ce) throw ce;
      if (!c) return res.status(404).json({ error: 'Sözleşme bulunamadı.' });
      if (!erisebilir(c.institution_id)) return res.status(403).json({ error: 'forbidden' });

      const { data, error } = await supabaseAdmin
        .from('parent_sign_invoices')
        .insert({
          ...girdi.value,
          contract_id: c.id,
          institution_id: String(c.institution_id),
          contract_number: String(c.contract_number || ''),
          alici_ad: `${c.veli_ad || ''} ${c.veli_soyad || ''}`.trim(),
          created_by: String(actor.sub || '') || null
        })
        .select(COLS)
        .single();
      if (error) {
        if (error.code === '23505') {
          return res.status(409).json({ error: 'Bu fatura numarası daha önce girilmiş.' });
        }
        throw error;
      }
      return res.status(201).json({ data });
    }

    if (req.method === 'DELETE') {
      const id = String(req.query?.id || '').trim();
      if (!id) return res.status(400).json({ error: 'id_required' });
      const { data: row, error: fe } = await supabaseAdmin
        .from('parent_sign_invoices')
        .select('id,institution_id')
        .eq('id', id)
        .maybeSingle();
      if (fe) throw fe;
      if (!row) return res.status(404).json({ error: 'not_found' });
      if (!erisebilir(row.institution_id)) return res.status(403).json({ error: 'forbidden' });
      const { error } = await supabaseAdmin.from('parent_sign_invoices').delete().eq('id', id);
      if (error) throw error;
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    console.error('[parent-sign-invoices]', errorMessage(e));
    return res.status(500).json({ error: errorMessage(e) });
  }
}
