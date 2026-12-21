-- "Sadece CRM" paketi: kurum yalnız CRM satın aldıysa ders / koçluk ekranları kapanır.
-- institution_features tablosu yalnız sunucu (service role) tarafından yazılır; tarayıcı erişemez.
-- Ekleyici değişiklik: var olan bütün kurumlar false (tam sistem) kalır.
alter table public.institution_features
  add column if not exists crm_only boolean not null default false;
