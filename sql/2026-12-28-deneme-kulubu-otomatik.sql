-- Sitede ödenen deneme kulübü: kitap siparişi + deneme sınıfı otomasyonu.
-- Yalnız yeni kolon ekler; mevcut kayıtlara dokunmaz.
alter table public.ozel_ders_talepleri
  add column if not exists club_details jsonb,
  add column if not exists club_state text,
  add column if not exists club_result jsonb,
  add column if not exists club_notify text,
  add column if not exists club_updated_at timestamptz;

create index if not exists ozel_ders_talepleri_club_idx
  on public.ozel_ders_talepleri (club_state, club_notify)
  where club_details is not null or club_state is not null;
