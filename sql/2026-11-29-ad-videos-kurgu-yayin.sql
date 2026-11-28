-- Reklam Videoları — 2. aşama: öğretmenin kendi başlattığı videolar, kurgu,
-- öğretmen onayı, yayın ve yorumlar. Yalnız EKLEME yapar; mevcut veriler korunur.
-- Tekrar çalıştırmak güvenlidir.

-- Görev kaynağı: yönetici ataması mı, öğretmenin kendi yüklemesi mi
alter table public.ad_video_tasks add column if not exists origin text not null default 'assigned';
alter table public.ad_video_tasks add column if not exists edit_submitted_at timestamptz;
alter table public.ad_video_tasks add column if not exists current_edit_id uuid;
alter table public.ad_video_tasks add column if not exists published_at timestamptz;
alter table public.ad_video_tasks add column if not exists teacher_note text;
alter table public.ad_video_tasks add column if not exists teacher_note_at timestamptz;

-- Yeni durumlar: edit_review (kurgu öğretmen onayında), edit_revision (öğretmen değişiklik istedi), published (yayında)
alter table public.ad_video_tasks drop constraint if exists ad_video_tasks_status_check;
alter table public.ad_video_tasks add constraint ad_video_tasks_status_check
  check (status in ('planned','shot','submitted','revision_requested','approved','edit_review','edit_revision','published'));
create index if not exists avt_published_idx on public.ad_video_tasks (published_at);

-- Teslim türü: ham (öğretmen) / kurgu (yönetici veya kurgu ekibi)
alter table public.ad_video_submissions add column if not exists kind text not null default 'raw';
alter table public.ad_video_submissions drop constraint if exists ad_video_submissions_kind_check;
alter table public.ad_video_submissions drop constraint if exists ad_video_submissions_kind_chk;
alter table public.ad_video_submissions add constraint ad_video_submissions_kind_chk check (kind in ('raw','edit'));
alter table public.ad_video_submissions drop constraint if exists ad_video_submissions_review_status_check;
alter table public.ad_video_submissions add constraint ad_video_submissions_review_status_check
  check (review_status in ('pending','approved','revision_requested','superseded','teacher_approved','teacher_changes'));

alter table public.ad_video_upload_sessions add column if not exists kind text not null default 'raw';
alter table public.ad_video_upload_sessions add column if not exists folder_id text;

-- Öğretmen başına otomatik açılan Drive klasörleri
create table if not exists public.ad_video_teacher_folders (
  institution_id text not null,
  teacher_id text not null,
  root_folder_id text not null,
  folder_id text not null,
  raw_folder_id text not null,
  edit_folder_id text not null,
  created_at timestamptz not null default now(),
  primary key (institution_id, teacher_id, root_folder_id)
);

-- Yayındaki videolara personel yorumları. Tablo PR #988 ile canlıda aynı yapıda
-- açılmış olabilir; yoksa aynı yapıyla açılır, yalnız deleted_at eklenir.
create table if not exists public.ad_video_comments (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.ad_video_submissions(id) on delete cascade,
  task_id uuid not null references public.ad_video_tasks(id) on delete cascade,
  author_id text not null,
  author_name text not null,
  body text not null,
  created_at timestamptz not null default now()
);
alter table public.ad_video_comments add column if not exists deleted_at timestamptz;
create index if not exists avc_task_idx on public.ad_video_comments (task_id);

alter table public.ad_video_teacher_folders enable row level security;
alter table public.ad_video_comments enable row level security;
