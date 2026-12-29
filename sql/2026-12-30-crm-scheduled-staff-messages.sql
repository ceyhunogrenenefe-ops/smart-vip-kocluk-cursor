-- Personele ileri saatli tek seferlik WhatsApp mesajı (ör. aranmamış randevu listesi).
-- Gönderen: api/_lib/crm-shift-appointments.js → runScheduledStaffMessages (crm-staff-alerts cron, 5 dk'da bir).
create table if not exists public.crm_scheduled_staff_messages (
  id uuid primary key default gen_random_uuid(),
  institution_id text not null,
  user_id text not null,
  send_at timestamptz not null,
  title text not null,
  body text not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'cancelled')),
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists crm_scheduled_staff_messages_due_idx
  on public.crm_scheduled_staff_messages (send_at) where status = 'pending';
-- Yalnız sunucu (service role) erişir
alter table public.crm_scheduled_staff_messages enable row level security;
