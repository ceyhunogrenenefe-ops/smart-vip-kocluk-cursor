-- CRM «Web Sitesinden Gelen Siparişler»: kurum sınırı.
-- Mevcut satırlar NULL kalır = ana hesap (platform) siparişi.
-- Yeni senkronlar kaynak satırın institution_id değerini kopyalar.
-- Tekrar çalıştırılabilir (idempotent), yalnız ekleme yapar.
-- Not: institutions.id ve kaynak tabloların çoğu (kitap_siparisleri vb.) text
-- olduğundan kolon text tutulur; uuid zorlaması uuid olmayan kurum id'lerinde
-- upsert'i kırardı.

alter table public.crm_website_orders
  add column if not exists institution_id text null;

create index if not exists crm_website_orders_institution_idx
  on public.crm_website_orders (institution_id, order_placed_at desc);
