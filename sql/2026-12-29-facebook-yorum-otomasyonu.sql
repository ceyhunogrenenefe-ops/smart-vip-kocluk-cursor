-- Facebook yorum otomasyonu (api/_lib/fb-yorum-otomasyonu.js) — uygulandı.
alter table public.crm_comment_automations drop constraint if exists crm_comment_automations_platform_check;
alter table public.crm_comment_automations
  add constraint crm_comment_automations_platform_check check (platform in ('instagram', 'facebook'));
