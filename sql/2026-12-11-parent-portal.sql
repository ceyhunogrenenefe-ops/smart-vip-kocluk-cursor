-- Veli paneli: veli hesabı (kullanıcı adı = veli telefonu), veli talepleri,
-- yazılı notunu kimin girdiği bilgisi.
--
-- Veli hesabı `users` tablosunda role = 'parent' satırıdır (kitap mağazası sepet/sipariş
-- yabancı anahtarları users.id ister). E-posta sistemin ürettiği iç adrestir
-- (veli-5xxxxxxxxx@veli.smartkocluk.local), velinin görmesi/bilmesi gerekmez.
-- Çocuklar sabit bağlanmaz: students.parent_phone son 10 hanesi = phone_key olan,
-- arşivde olmayan öğrenciler velinin çocuklarıdır (kardeşler otomatik birleşir).

create table if not exists public.parent_accounts (
  user_id text primary key references public.users(id) on delete cascade,
  phone_key text not null unique,
  must_change_password boolean not null default true,
  credentials_sent_at timestamptz,
  credentials_send_status text,
  credentials_send_error text,
  created_by text references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint parent_accounts_phone_key_chk check (phone_key ~ '^5[0-9]{9}$')
);

create table if not exists public.parent_requests (
  id uuid primary key default gen_random_uuid(),
  parent_user_id text not null references public.users(id) on delete cascade,
  student_id text,
  institution_id text,
  category text not null default 'istek',
  message text not null,
  status text not null default 'new',
  admin_reply text,
  replied_by text references public.users(id) on delete set null,
  replied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint parent_requests_category_chk check (category in ('istek', 'soru', 'oneri', 'sikayet')),
  constraint parent_requests_status_chk check (status in ('new', 'in_progress', 'answered', 'closed')),
  constraint parent_requests_message_len_chk check (char_length(message) between 1 and 4000)
);

create index if not exists parent_requests_parent_idx on public.parent_requests (parent_user_id, created_at desc);
create index if not exists parent_requests_inst_status_idx on public.parent_requests (institution_id, status, created_at desc);

-- Yazılı notunu kim girdi (null = eski kayıt / personel). Veli girişi 'parent'.
alter table public.written_exams add column if not exists entered_by_role text;

-- Tablolar yalnız sunucudan (service role) okunur/yazılır.
alter table public.parent_accounts enable row level security;
alter table public.parent_requests enable row level security;

-- 2026-12-11 (2): yurt dışı (ör. +49) veli numaraları. phone_key artık ülke kodlu rakamlar
-- (905321234567). Mevcut hesapların kullanıcı kimliği (parent-5xxxxxxxxx) korunur; hesap
-- phone_key üzerinden bulunur.
alter table public.parent_accounts drop constraint if exists parent_accounts_phone_key_chk;
update public.parent_accounts set phone_key = '90' || phone_key, updated_at = now() where phone_key ~ '^5[0-9]{9}$';
alter table public.parent_accounts add constraint parent_accounts_phone_key_chk check (phone_key ~ '^[1-9][0-9]{10,14}$');
