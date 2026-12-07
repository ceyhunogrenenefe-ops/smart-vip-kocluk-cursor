-- "Sınava gir" ekranından Edesis'e gönderilen optik cevapların kaydı.
-- Sonuç Edesis'te oluşmazsa cron yeniden gönderir (handlers/edesis-sync.js → runSubmissionReconcile).
create table if not exists public.edesis_exam_submissions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  institution_id text,
  student_id text,
  edesis_student_id text not null,
  edesis_exam_id text not null,
  kitapcik_turu text,
  kitapcik_turu_say text,
  ders_cevaplari jsonb not null,
  status text not null default 'pending',
  http_status integer,
  job_id text,
  job_state text,
  message text,
  rejected jsonb,
  attempts integer not null default 1,
  last_attempt_at timestamptz default now(),
  result_confirmed_at timestamptz,
  submitted_by text
);
create index if not exists edesis_exam_submissions_student_idx
  on public.edesis_exam_submissions (student_id, edesis_exam_id);
create index if not exists edesis_exam_submissions_open_idx
  on public.edesis_exam_submissions (status) where result_confirmed_at is null;
alter table public.edesis_exam_submissions enable row level security;
