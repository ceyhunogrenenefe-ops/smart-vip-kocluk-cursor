-- Otomatik e-Arşiv fatura (Nilvera): crm_website_orders fatura alanları + sitedeki fatura bilgisi
ALTER TABLE public.crm_website_orders
  ADD COLUMN IF NOT EXISTS invoice_status text NULL,
  ADD COLUMN IF NOT EXISTS invoice_uuid uuid NULL,
  ADD COLUMN IF NOT EXISTS invoice_number text NULL,
  ADD COLUMN IF NOT EXISTS invoice_error text NULL,
  ADD COLUMN IF NOT EXISTS invoice_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS invoice_issued_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS invoice_updated_at timestamptz NULL;
CREATE INDEX IF NOT EXISTS crm_website_orders_invoice_queue_idx
  ON public.crm_website_orders (payment_status, invoice_status, paid_at);
ALTER TABLE public.ozel_ders_talepleri
  ADD COLUMN IF NOT EXISTS billing jsonb NULL;
