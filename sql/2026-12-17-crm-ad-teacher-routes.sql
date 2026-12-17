-- CRM: reklam → öğretmen yönlendirmesi
-- Belirli bir reklamdan (Meta Click-to-WhatsApp / Instagram) ya da reklam sayfasından
-- (Google / Meta web formu) gelen aday, seçilen öğretmene WhatsApp ile bildirilir.
-- İsteğe bağlı: aday CRM'de o öğretmene atanır. Aday genel gelen kutusunda görünmeye devam eder.
create table if not exists public.crm_ad_teacher_routes (
  id uuid primary key default gen_random_uuid(),
  institution_id text not null,
  -- ad_id: reklam kimliği birebir · headline: reklam başlığı içerir · web: form sayfası/kampanya içerir
  match_type text not null check (match_type in ('ad_id', 'headline', 'web')),
  match_value text not null,
  label text,
  teacher_user_id text not null,
  notify_whatsapp boolean not null default true,
  assign_to_teacher boolean not null default false,
  is_active boolean not null default true,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists crm_ad_teacher_routes_inst_idx
  on public.crm_ad_teacher_routes (institution_id, is_active);

alter table public.crm_ad_teacher_routes enable row level security;

comment on table public.crm_ad_teacher_routes is
  'Reklam → öğretmen yönlendirme kuralları. Gönderim kaydı crm_staff_alert_log (event_type=ad_teacher).';
