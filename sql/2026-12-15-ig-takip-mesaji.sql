-- Instagram yorum otomasyonu: PDF'ten sonra tek takip mesajı (api/_lib/ig-takip-mesaji.js)
-- Varsayılan KAPALI: mevcut otomasyonların davranışı değişmez.
alter table public.crm_comment_automations
  add column if not exists followup_enabled boolean not null default false,
  add column if not exists followup_text text,
  add column if not exists followup_delay_minutes integer not null default 180;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'crm_comment_automations_followup_delay_chk'
  ) then
    alter table public.crm_comment_automations
      add constraint crm_comment_automations_followup_delay_chk
      check (followup_delay_minutes between 15 and 1200);
  end if;
end $$;
