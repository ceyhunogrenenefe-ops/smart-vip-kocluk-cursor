-- Faturanın hangi ödemeye ne kadar işlendiği. Bir ödeme birden çok faturaya bölünebilir,
-- birden çok ödeme tek faturada toplanabilir. Yalnız sunucu (service role) erişir.
ALTER TABLE public.parent_sign_invoices ADD COLUMN IF NOT EXISTS tur text;

CREATE TABLE IF NOT EXISTS public.invoice_payment_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.parent_sign_invoices(id) ON DELETE CASCADE,
  -- odeme: student_payment_records, siparis: crm_website_orders, ozel_ders: private_lesson_monthly_fees
  kaynak text NOT NULL CHECK (kaynak IN ('odeme', 'siparis', 'ozel_ders')),
  -- Yabancı anahtar yok: ödeme kaydı silinse de kesilmiş faturanın kaydı kalır.
  kaynak_id uuid NOT NULL,
  contract_id uuid REFERENCES public.parent_sign_contracts(id) ON DELETE SET NULL,
  etiket text NOT NULL DEFAULT '',
  tutar numeric(12,2) NOT NULL CHECK (tutar > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (invoice_id, kaynak, kaynak_id)
);

CREATE INDEX IF NOT EXISTS invoice_payment_links_kaynak_idx
  ON public.invoice_payment_links (kaynak, kaynak_id);
CREATE INDEX IF NOT EXISTS invoice_payment_links_contract_idx
  ON public.invoice_payment_links (contract_id) WHERE contract_id IS NOT NULL;

ALTER TABLE public.invoice_payment_links ENABLE ROW LEVEL SECURITY;
