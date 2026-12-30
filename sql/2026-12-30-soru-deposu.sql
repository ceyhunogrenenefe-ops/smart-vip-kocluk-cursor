-- Soru Deposu: özgün sorular, onlardan kurulan testler ve öğrenci sonuçları.
-- Yalnız yeni tablo ekler. Tarayıcı bu tablolara doğrudan erişemez; tek yol /api/soru-deposu.
create table if not exists public.soru_deposu (
  kod text primary key,
  kume text not null,
  sinav text not null,
  sinif text not null default '',
  ders text not null,
  konu text not null,
  kazanim text,
  tur text not null check (tur in ('kapali', 'acik')),
  sekil boolean not null default false,
  zorluk text check (zorluk in ('kolay', 'orta', 'zor')),
  cevap text check (cevap in ('A', 'B', 'C', 'D', 'E')),
  puan numeric,
  kilit date,
  soru_yol text not null,
  cozum_yol text not null,
  durum text not null default 'taslak' check (durum in ('taslak', 'onayli', 'ret')),
  onaylayan text,
  onay_tarihi timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint soru_deposu_kapali_cevap check (tur = 'acik' or cevap is not null)
);
create index if not exists soru_deposu_durum_idx on public.soru_deposu (durum, sinif, ders);

create table if not exists public.soru_testleri (
  id uuid primary key default gen_random_uuid(),
  baslik text not null,
  olusturan_id text not null,
  olusturan_rol text not null,
  institution_id text,
  kodlar text[] not null,
  sinif_ids text[] not null default '{}',
  ogrenci_ids text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists soru_testleri_olusturan_idx on public.soru_testleri (olusturan_id, created_at desc);
create index if not exists soru_testleri_sinif_idx on public.soru_testleri using gin (sinif_ids);
create index if not exists soru_testleri_ogrenci_idx on public.soru_testleri using gin (ogrenci_ids);

create table if not exists public.soru_test_sonuclari (
  id uuid primary key default gen_random_uuid(),
  test_id uuid not null references public.soru_testleri (id) on delete cascade,
  student_id text not null,
  cevaplar jsonb not null default '{}'::jsonb,
  oz_puan jsonb not null default '{}'::jsonb,
  dogru integer not null default 0,
  yanlis integer not null default 0,
  bos integer not null default 0,
  bekleyen integer not null default 0,
  sure_sn integer,
  konular jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (test_id, student_id)
);
create index if not exists soru_test_sonuclari_ogrenci_idx on public.soru_test_sonuclari (student_id, created_at desc);

alter table public.soru_deposu enable row level security;
alter table public.soru_testleri enable row level security;
alter table public.soru_test_sonuclari enable row level security;
revoke all on public.soru_deposu, public.soru_testleri, public.soru_test_sonuclari from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('soru-deposu', 'soru-deposu', false, 2097152, array['image/webp', 'image/png'])
on conflict (id) do nothing;
