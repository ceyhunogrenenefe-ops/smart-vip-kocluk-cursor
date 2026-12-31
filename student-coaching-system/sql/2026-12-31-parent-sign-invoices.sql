-- Veli sözleşmesine kesilen faturalar (e-Arşiv). Bir sözleşmeye birden fazla fatura girilebilir.
-- Yalnız sunucu (service role) erişir; RLS açık, politika yok.
CREATE TABLE IF NOT EXISTS public.parent_sign_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Sözleşme silinse de kesilmiş faturanın kaydı kalır.
  contract_id uuid REFERENCES public.parent_sign_contracts(id) ON DELETE SET NULL,
  institution_id text NOT NULL,
  contract_number text NOT NULL DEFAULT '',
  alici_ad text NOT NULL DEFAULT '',
  fatura_no text,
  fatura_tarihi date NOT NULL,
  tutar numeric(12,2) NOT NULL CHECK (tutar > 0),
  -- Tutar sözleşme ücretinden az olsa da (indirim, dövizli sözleşme) tamamı faturalandı say.
  tamami boolean NOT NULL DEFAULT false,
  aciklama text NOT NULL DEFAULT '',
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS parent_sign_invoices_contract_idx
  ON public.parent_sign_invoices (contract_id);

-- Aynı fatura numarası bir kurumda iki kez girilemez.
CREATE UNIQUE INDEX IF NOT EXISTS parent_sign_invoices_no_uidx
  ON public.parent_sign_invoices (institution_id, fatura_no) WHERE fatura_no IS NOT NULL;

ALTER TABLE public.parent_sign_invoices ENABLE ROW LEVEL SECURITY;
