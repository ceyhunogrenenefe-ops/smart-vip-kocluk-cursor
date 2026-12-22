-- CRM Yorumlar ekranından gizlenen Instagram yorumları.
-- Instagram gizli yorumu gönderinin yorum listesinden çıkarır; burada tutulmazsa
-- kurum yorumu ekrandan yeniden gösteremez. Yalnız sunucu (service role) erişir.
create table if not exists public.crm_ig_hidden_comments (
  comment_id text primary key,
  ig_user_id text not null,
  media_id text not null,
  parent_id text,
  comment_text text,
  username text,
  commented_at timestamptz,
  hidden_at timestamptz not null default now()
);
create index if not exists crm_ig_hidden_comments_media_idx
  on public.crm_ig_hidden_comments (ig_user_id, media_id);
alter table public.crm_ig_hidden_comments enable row level security;
