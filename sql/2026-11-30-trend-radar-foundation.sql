-- Trend Radar temel şeması.
-- Bu dosya üretim Supabase'ine bu turda UYGULANMAZ. Onay olmadan çalıştırmayın.
-- Yalnız yeni şema trend_radar ekler. public tablolara ALTER yoktur.
-- Tekrar çalıştırmak güvenlidir (if not exists / where not exists).
--
-- Uygulama JWT'si service role ile gelir. RLS, anon ve authenticated
-- doğrudan erişimi keser. Şema, Supabase API ayarına eklenmeden
-- PostgREST bu tabloları görmez; panel o zaman "şema bağlı değil" der.
--
-- TREND_WEIGHT_VIEW_PER_FOLLOWER 30
-- TREND_WEIGHT_VIEW_VELOCITY 25
-- TREND_WEIGHT_ENGAGEMENT 20
-- TREND_WEIGHT_RECENCY 15
-- TREND_WEIGHT_BRANCH_FIT 10
-- TREND_VF_SCALE 0.5
-- TREND_VELOCITY_SCALE 2000
-- TREND_ENGAGEMENT_TARGET 0.08
-- TREND_RECENCY_HOURS 168
-- TREND_VIRAL_MIN_SCORE 75
-- TREND_VIRAL_MIN_RELIABILITY 0.70
-- 100000 görüntüleme tek başına viral yapmaz.

create schema if not exists trend_radar;

create table if not exists trend_radar.roles (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  rank integer not null,
  created_at timestamptz not null default now()
);

create table if not exists trend_radar.profiles (
  id uuid primary key default gen_random_uuid(),
  -- public.users.id ile aynı metin kimlik. FK yok: mevcut tabloya dokunulmaz.
  user_id text not null unique,
  auth_user_id uuid unique,
  display_name text,
  institution_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists trend_radar.user_roles (
  profile_id uuid not null references trend_radar.profiles(id) on delete cascade,
  role_id uuid not null references trend_radar.roles(id),
  created_at timestamptz not null default now(),
  primary key (profile_id, role_id)
);

create table if not exists trend_radar.branch_groups (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists trend_radar.branches (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references trend_radar.branch_groups(id),
  name text not null,
  slug text not null unique,
  kind text not null check (kind in ('school_subject', 'exam', 'skill', 'ad_creative')),
  exam_code text,
  description text,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists trend_radar.branch_levels (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references trend_radar.branches(id) on delete cascade,
  level_code text,
  exam_code text,
  created_at timestamptz not null default now(),
  check (level_code is not null or exam_code is not null)
);

create unique index if not exists branch_levels_uniq
  on trend_radar.branch_levels (branch_id, coalesce(level_code, ''), coalesce(exam_code, ''));

create table if not exists trend_radar.profile_branches (
  profile_id uuid not null references trend_radar.profiles(id) on delete cascade,
  branch_id uuid not null references trend_radar.branches(id),
  created_at timestamptz not null default now(),
  primary key (profile_id, branch_id)
);

create table if not exists trend_radar.social_platforms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  supports_shorts boolean not null default false,
  metric_notes text,
  created_at timestamptz not null default now()
);

create table if not exists trend_radar.social_accounts (
  id uuid primary key default gen_random_uuid(),
  institution_id text,
  platform_id uuid not null references trend_radar.social_platforms(id),
  name text not null,
  profile_url text not null,
  username text,
  follower_count bigint,
  follower_group text generated always as (
    case
      when follower_count is null then null
      when follower_count >= 500000 then 'A'
      when follower_count >= 50000 then 'B'
      when follower_count >= 0 then 'C'
      else null
    end
  ) stored,
  subcategory text,
  country text,
  language text,
  last_post_at timestamptz,
  description text,
  is_active boolean not null default true,
  -- manual | official_api | demo. Demo canlı havuza giremez.
  data_origin text not null default 'manual'
    check (data_origin in ('manual', 'official_api', 'demo')),
  -- Elle işaret. Takipçi sayısından türetilmez.
  high_performing boolean,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (follower_count is null or follower_count >= 0)
);

create unique index if not exists social_accounts_profile_url_uniq
  on trend_radar.social_accounts (profile_url);

create unique index if not exists social_accounts_username_uniq
  on trend_radar.social_accounts (platform_id, lower(username))
  where username is not null;

create index if not exists social_accounts_group_idx
  on trend_radar.social_accounts (follower_group)
  where is_active;

create table if not exists trend_radar.social_account_branches (
  account_id uuid not null references trend_radar.social_accounts(id) on delete cascade,
  branch_id uuid not null references trend_radar.branches(id),
  created_at timestamptz not null default now(),
  primary key (account_id, branch_id)
);

create table if not exists trend_radar.account_lists (
  id uuid primary key default gen_random_uuid(),
  institution_id text,
  code text not null,
  name text not null,
  kind text not null check (kind in ('follower_pool', 'custom')),
  is_system boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index if not exists account_lists_code_uniq
  on trend_radar.account_lists (code, coalesce(institution_id, ''), kind);

create table if not exists trend_radar.account_list_members (
  list_id uuid not null references trend_radar.account_lists(id) on delete cascade,
  account_id uuid not null references trend_radar.social_accounts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (list_id, account_id)
);

create table if not exists trend_radar.social_posts (
  id uuid primary key default gen_random_uuid(),
  platform_id uuid not null references trend_radar.social_platforms(id),
  account_id uuid not null references trend_radar.social_accounts(id) on delete cascade,
  branch_id uuid references trend_radar.branches(id),
  external_id text,
  title text,
  description text,
  url text not null unique,
  published_at timestamptz,
  content_type text not null default 'video'
    check (content_type in ('reel', 'short', 'video', 'image', 'ad', 'live', 'unknown')),
  thumbnail_url text,
  is_short boolean not null default false,
  data_origin text not null default 'manual'
    check (data_origin in ('manual', 'official_api', 'demo')),
  last_measured_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists social_posts_published_idx
  on trend_radar.social_posts (published_at desc);

create index if not exists social_posts_account_idx
  on trend_radar.social_posts (account_id);

-- Aynı platform kaydı ikinci kez eklenmez. Dosya üretimde uygulanmaz.
create unique index if not exists social_posts_platform_external_uniq
  on trend_radar.social_posts (platform_id, external_id)
  where external_id is not null;

create table if not exists trend_radar.post_metrics (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references trend_radar.social_posts(id) on delete cascade,
  measured_at timestamptz not null default now(),
  views bigint,
  likes bigint,
  comments bigint,
  shares bigint,
  source text not null default 'manual'
    check (source in ('manual', 'official_api', 'demo')),
  created_at timestamptz not null default now(),
  check (views is null or views >= 0),
  check (likes is null or likes >= 0),
  check (comments is null or comments >= 0),
  check (shares is null or shares >= 0),
  unique (post_id, measured_at)
);

create table if not exists trend_radar.trend_scores (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references trend_radar.social_posts(id) on delete cascade,
  computed_at timestamptz not null default now(),
  score numeric(6,2),
  reliability numeric(6,4) not null,
  is_viral boolean not null default false,
  views_at_score bigint,
  components jsonb not null default '{}'::jsonb,
  -- 100000 görüntüleme tek başına viral yapmaz.
  constraint trend_scores_viral_requires_confidence check (
    is_viral = false
    or (
      score >= 75
      and reliability >= 0.70
      and views_at_score is not null
    )
  )
);

comment on column trend_radar.trend_scores.is_viral is
  'Skor en az 75 ve güvenilirlik en az 0.70. 100000 görüntüleme tek başına viral yapmaz.';

create index if not exists trend_scores_post_idx
  on trend_radar.trend_scores (post_id, computed_at desc);

create table if not exists trend_radar.favorites (
  profile_id uuid not null references trend_radar.profiles(id) on delete cascade,
  post_id uuid not null references trend_radar.social_posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (profile_id, post_id)
);

create table if not exists trend_radar.content_ideas (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references trend_radar.profiles(id) on delete cascade,
  post_id uuid references trend_radar.social_posts(id) on delete set null,
  branch_id uuid references trend_radar.branches(id),
  title text not null,
  body text,
  kind text not null default 'idea',
  created_at timestamptz not null default now()
);

create table if not exists trend_radar.content_analyses (
  id uuid primary key default gen_random_uuid(),
  post_id uuid references trend_radar.social_posts(id) on delete set null,
  profile_id uuid references trend_radar.profiles(id) on delete set null,
  model text,
  facts jsonb,
  assumptions jsonb,
  output jsonb,
  created_at timestamptz not null default now()
);

create table if not exists trend_radar.content_reviews (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid references trend_radar.content_analyses(id) on delete cascade,
  idea_id uuid references trend_radar.content_ideas(id) on delete cascade,
  reviewer_profile_id uuid references trend_radar.profiles(id),
  note text,
  created_at timestamptz not null default now(),
  check (analysis_id is not null or idea_id is not null)
);

create table if not exists trend_radar.platform_connections (
  id uuid primary key default gen_random_uuid(),
  platform_id uuid not null references trend_radar.social_platforms(id),
  institution_id text,
  status text not null default 'pending'
    check (status in ('pending', 'configured', 'error', 'disabled')),
  last_checked_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create unique index if not exists platform_connections_uniq
  on trend_radar.platform_connections (platform_id, coalesce(institution_id, ''));

create table if not exists trend_radar.data_collection_logs (
  id uuid primary key default gen_random_uuid(),
  platform_id uuid references trend_radar.social_platforms(id),
  job_kind text not null,
  status text not null check (status in ('started', 'ok', 'error', 'skipped')),
  idempotency_key text unique,
  rows_written integer,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table if not exists trend_radar.notifications (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references trend_radar.profiles(id) on delete cascade,
  kind text not null check (kind in (
    'new_viral', 'rising_in_branch', 'new_account', 'weekly_report', 'ai_ideas'
  )),
  title text not null,
  body text,
  payload jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notifications_profile_idx
  on trend_radar.notifications (profile_id, created_at desc);

create table if not exists trend_radar.notification_preferences (
  profile_id uuid not null references trend_radar.profiles(id) on delete cascade,
  kind text not null check (kind in (
    'new_viral', 'rising_in_branch', 'new_account', 'weekly_report', 'ai_ideas'
  )),
  in_app boolean not null default true,
  web_push boolean not null default false,
  primary key (profile_id, kind)
);

create table if not exists trend_radar.system_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Skor. Eksik girdi bileşeni düşürür; null metriği 0 yapmaz.
create or replace function trend_radar.compute_trend_score(
  p_views numeric,
  p_followers numeric,
  p_likes numeric,
  p_comments numeric,
  p_shares numeric,
  p_views_prev numeric,
  p_hours_between numeric,
  p_published_at timestamptz,
  p_branch_fit boolean,
  p_now timestamptz default now()
) returns jsonb
language plpgsql
stable
as $$
declare
  vf_score numeric;
  vel_score numeric;
  eng_score numeric;
  rec_score numeric;
  br_score numeric;
  vf_used boolean := false;
  vel_used boolean := false;
  eng_used boolean := false;
  rec_used boolean := false;
  br_used boolean := false;
  used_w integer := 0;
  acc numeric := 0;
  sum_eng numeric := 0;
  n_eng integer := 0;
  per_h numeric;
  rate numeric;
  age_h numeric;
  score numeric;
  reliability numeric;
  viral boolean;
begin
  if p_views is not null and p_followers is not null and p_followers > 0 and p_views >= 0 then
    vf_score := round(least(100, greatest(0,
      (100 * (1 - exp(- (p_views / p_followers) / 0.5)))::numeric
    )), 2);
    vf_used := true;
    used_w := used_w + 30;
    acc := acc + vf_score * 30;
  end if;

  if p_views is not null and p_views_prev is not null and p_hours_between is not null
     and p_hours_between > 0 and p_views >= 0 and p_views_prev >= 0 then
    per_h := (p_views - p_views_prev) / p_hours_between;
    if per_h <= 0 then
      vel_score := 0;
    else
      vel_score := round(least(100, greatest(0,
        (100 * (1 - exp(- per_h / 2000)))::numeric
      )), 2);
    end if;
    vel_used := true;
    used_w := used_w + 25;
    acc := acc + vel_score * 25;
  end if;

  if p_likes is not null and p_likes >= 0 then
    sum_eng := sum_eng + p_likes;
    n_eng := n_eng + 1;
  end if;
  if p_comments is not null and p_comments >= 0 then
    sum_eng := sum_eng + p_comments;
    n_eng := n_eng + 1;
  end if;
  if p_shares is not null and p_shares >= 0 then
    sum_eng := sum_eng + p_shares;
    n_eng := n_eng + 1;
  end if;
  if p_views is not null and p_views > 0 and n_eng > 0 then
    rate := sum_eng / p_views;
    eng_score := round(least(100::numeric, greatest(0::numeric,
      100 * least(1::numeric, rate / 0.08::numeric)
    )), 2);
    eng_used := true;
    used_w := used_w + 20;
    acc := acc + eng_score * 20;
  end if;

  if p_published_at is not null then
    age_h := extract(epoch from (coalesce(p_now, now()) - p_published_at)) / 3600.0;
    if age_h < 0 then
      age_h := 0;
    end if;
    rec_score := round(least(100, greatest(0,
      (100 * exp(- age_h / 168))::numeric
    )), 2);
    rec_used := true;
    used_w := used_w + 15;
    acc := acc + rec_score * 15;
  end if;

  if p_branch_fit is true then
    br_score := 100;
    br_used := true;
  elsif p_branch_fit is false then
    br_score := 0;
    br_used := true;
  end if;
  if br_used then
    used_w := used_w + 10;
    acc := acc + br_score * 10;
  end if;

  if used_w = 0 then
    score := null;
    reliability := 0;
    viral := false;
  else
    score := round(least(100, greatest(0, acc / used_w)), 2);
    reliability := round(used_w::numeric / 100, 4);
    viral := score >= 75 and reliability >= 0.70 and p_views is not null;
  end if;

  return jsonb_build_object(
    'score', score,
    'reliability', reliability,
    'is_viral', viral,
    'views_alone_are_not_viral', true,
    'components', jsonb_build_object(
      'view_per_follower', jsonb_build_object('weight', 30, 'used', vf_used, 'score', vf_score),
      'view_velocity', jsonb_build_object('weight', 25, 'used', vel_used, 'score', vel_score),
      'engagement', jsonb_build_object('weight', 20, 'used', eng_used, 'score', eng_score),
      'recency', jsonb_build_object('weight', 15, 'used', rec_used, 'score', rec_score),
      'branch_fit', jsonb_build_object('weight', 10, 'used', br_used, 'score', br_score)
    )
  );
end;
$$;

create or replace function trend_radar.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists social_accounts_touch on trend_radar.social_accounts;
create trigger social_accounts_touch
  before update on trend_radar.social_accounts
  for each row execute function trend_radar.touch_updated_at();

drop trigger if exists profiles_touch on trend_radar.profiles;
create trigger profiles_touch
  before update on trend_radar.profiles
  for each row execute function trend_radar.touch_updated_at();

create or replace function trend_radar.touch_post_measured()
returns trigger
language plpgsql
as $$
begin
  update trend_radar.social_posts
  set last_measured_at = new.measured_at
  where id = new.post_id
    and (last_measured_at is null or last_measured_at < new.measured_at);
  return new;
end;
$$;

drop trigger if exists post_metrics_touch_post on trend_radar.post_metrics;
create trigger post_metrics_touch_post
  after insert on trend_radar.post_metrics
  for each row execute function trend_radar.touch_post_measured();

create or replace function trend_radar.pool_cap()
returns integer
language sql
stable
as $$
  select coalesce(
    (
      select (value->>'cap')::integer
      from trend_radar.system_settings
      where key = 'account_pool_cap_per_group'
    ),
    7
  );
$$;

create or replace function trend_radar.enforce_follower_pool_cap()
returns trigger
language plpgsql
as $$
declare
  list_kind text;
  list_code text;
  grp text;
  active boolean;
  origin text;
  cap integer;
  cnt integer;
begin
  select kind, code into list_kind, list_code
  from trend_radar.account_lists
  where id = new.list_id;

  if list_kind is distinct from 'follower_pool' then
    return new;
  end if;

  select follower_group, is_active, data_origin
    into grp, active, origin
  from trend_radar.social_accounts
  where id = new.account_id;

  if origin = 'demo' then
    raise exception 'demo hesap canlı takipçi havuzuna giremez';
  end if;
  if grp is null then
    raise exception 'takipçi sayısı yokken grup % yerleştirilemez', list_code;
  end if;
  if grp is distinct from list_code then
    raise exception 'hesap grubu % liste % ile uyuşmuyor', grp, list_code;
  end if;

  cap := trend_radar.pool_cap();
  if cap is null or cap < 1 then
    cap := 7;
  end if;

  if active then
    select count(*) into cnt
    from trend_radar.account_list_members m
    join trend_radar.social_accounts a on a.id = m.account_id
    where m.list_id = new.list_id
      and a.is_active
      and a.data_origin <> 'demo'
      and m.account_id <> new.account_id;
    if cnt >= cap then
      raise exception 'grup % başlangıç tavanında (% hesap)', list_code, cap;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists account_list_members_cap on trend_radar.account_list_members;
create trigger account_list_members_cap
  before insert or update on trend_radar.account_list_members
  for each row execute function trend_radar.enforce_follower_pool_cap();

create or replace function trend_radar.enforce_pool_cap_on_account()
returns trigger
language plpgsql
as $$
declare
  membership record;
  cap integer;
  cnt integer;
  new_grp text;
begin
  -- Üretilen kolon BEFORE trigger'da henüz yenilenmez; grup takipçiden hesaplanır.
  if new.follower_count is null then
    new_grp := null;
  elsif new.follower_count >= 500000 then
    new_grp := 'A';
  elsif new.follower_count >= 50000 then
    new_grp := 'B';
  elsif new.follower_count >= 0 then
    new_grp := 'C';
  else
    new_grp := null;
  end if;

  if tg_op = 'UPDATE'
     and new.is_active is not distinct from old.is_active
     and new_grp is not distinct from old.follower_group
     and new.data_origin is not distinct from old.data_origin then
    return new;
  end if;

  cap := trend_radar.pool_cap();
  if cap is null or cap < 1 then
    cap := 7;
  end if;

  for membership in
    select m.list_id, l.code
    from trend_radar.account_list_members m
    join trend_radar.account_lists l on l.id = m.list_id
    where m.account_id = new.id
      and l.kind = 'follower_pool'
  loop
    if new.data_origin = 'demo' then
      raise exception 'demo hesap canlı takipçi havuzunda kalamaz';
    end if;
    if new_grp is distinct from membership.code then
      raise exception 'hesap grubu değişti; önce liste üyeliğini güncelleyin';
    end if;
    if new.is_active then
      select count(*) into cnt
      from trend_radar.account_list_members m
      join trend_radar.social_accounts a on a.id = m.account_id
      where m.list_id = membership.list_id
        and a.is_active
        and a.data_origin <> 'demo'
        and m.account_id <> new.id;
      if cnt >= cap then
        raise exception 'grup % başlangıç tavanında (% hesap)', membership.code, cap;
      end if;
    end if;
  end loop;

  return new;
end;
$$;

drop trigger if exists social_accounts_pool_cap on trend_radar.social_accounts;
create trigger social_accounts_pool_cap
  before update on trend_radar.social_accounts
  for each row execute function trend_radar.enforce_pool_cap_on_account();

-- Tohum: roller, branşlar, platformlar, boş havuzlar. Hesap yok.
insert into trend_radar.roles (code, name, rank)
values
  ('super_admin', 'Super Admin', 1),
  ('admin', 'Admin', 2),
  ('teacher', 'Öğretmen', 3)
on conflict (code) do nothing;

insert into trend_radar.branch_groups (code, name, sort_order)
values
  ('ILKOKUL', 'İLKOKUL', 10),
  ('ORTAOKUL', 'ORTAOKUL', 20),
  ('LISE', 'LİSE', 30),
  ('DIGER', 'DİĞER', 40),
  ('REKLAM', 'REKLAM', 50)
on conflict (code) do nothing;

insert into trend_radar.branches (group_id, name, slug, kind, exam_code, description, sort_order)
select g.id, v.name, v.slug, v.kind, nullif(v.exam_code, ''), nullif(v.description, ''), v.sort_order
from trend_radar.branch_groups g
join (
  values
    ('ILKOKUL', 'Sınıf Öğretmenliği', 'ilkokul-sinif-ogretmenligi', 'school_subject', '', '', 10),
    ('ILKOKUL', 'İlkokul Türkçe', 'ilkokul-turkce', 'school_subject', '', '', 20),
    ('ILKOKUL', 'İlkokul Matematik', 'ilkokul-matematik', 'school_subject', '', '', 30),
    ('ILKOKUL', 'İlkokul Fen Bilimleri', 'ilkokul-fen-bilimleri', 'school_subject', '', '', 40),
    ('ILKOKUL', 'İlkokul Hayat Bilgisi', 'ilkokul-hayat-bilgisi', 'school_subject', '', '', 50),
    ('ILKOKUL', 'İlkokul İngilizce', 'ilkokul-ingilizce', 'school_subject', '', '', 60),
    ('ORTAOKUL', 'Türkçe', 'ortaokul-turkce', 'school_subject', '', '', 10),
    ('ORTAOKUL', 'Matematik', 'ortaokul-matematik', 'school_subject', '', '', 20),
    ('ORTAOKUL', 'Fen Bilimleri', 'ortaokul-fen-bilimleri', 'school_subject', '', '', 30),
    ('ORTAOKUL', 'Fizik', 'ortaokul-fizik', 'school_subject', '', '', 40),
    ('ORTAOKUL', 'Kimya', 'ortaokul-kimya', 'school_subject', '', '', 50),
    ('ORTAOKUL', 'Biyoloji', 'ortaokul-biyoloji', 'school_subject', '', '', 60),
    ('ORTAOKUL', 'İngilizce', 'ortaokul-ingilizce', 'school_subject', '', '', 70),
    ('ORTAOKUL', 'İnkılap Tarihi', 'ortaokul-inkilap-tarihi', 'school_subject', '', '', 80),
    ('ORTAOKUL', 'Sosyal Bilgiler', 'ortaokul-sosyal-bilgiler', 'school_subject', '', '', 90),
    ('ORTAOKUL', 'Din Kültürü', 'ortaokul-din-kulturu', 'school_subject', '', '', 100),
    ('ORTAOKUL', 'Geometri', 'ortaokul-geometri', 'school_subject', '', '', 110),
    ('LISE', 'Matematik', 'lise-matematik', 'school_subject', '', '', 10),
    ('LISE', 'Geometri', 'lise-geometri', 'school_subject', '', '', 20),
    ('LISE', 'Fizik', 'lise-fizik', 'school_subject', '', '', 30),
    ('LISE', 'Kimya', 'lise-kimya', 'school_subject', '', '', 40),
    ('LISE', 'Biyoloji', 'lise-biyoloji', 'school_subject', '', '', 50),
    ('LISE', 'Türk Dili ve Edebiyatı', 'lise-turk-dili-ve-edebiyati', 'school_subject', '', '', 60),
    ('LISE', 'Türkçe', 'lise-turkce', 'school_subject', '', '', 70),
    ('LISE', 'İngilizce', 'lise-ingilizce', 'school_subject', '', '', 80),
    ('LISE', 'Tarih', 'lise-tarih', 'school_subject', '', '', 90),
    ('LISE', 'Coğrafya', 'lise-cografya', 'school_subject', '', '', 100),
    ('LISE', 'Felsefe', 'lise-felsefe', 'school_subject', '', '', 110),
    ('LISE', 'Din Kültürü', 'lise-din-kulturu', 'school_subject', '', '', 120),
    ('DIGER', 'Eğitim Koçluğu', 'diger-egitim-koclugu', 'skill', '', '', 10),
    ('DIGER', 'Öğrenci Motivasyonu', 'diger-ogrenci-motivasyonu', 'skill', '', '', 20),
    ('DIGER', 'Sınav Stratejileri', 'diger-sinav-stratejileri', 'skill', '', '', 30),
    ('DIGER', 'LGS', 'diger-lgs', 'exam', 'LGS', '', 40),
    ('DIGER', 'YKS', 'diger-yks', 'exam', 'YKS', '', 50),
    ('DIGER', 'TYT', 'diger-tyt', 'exam', 'TYT', '', 60),
    ('DIGER', 'AYT', 'diger-ayt', 'exam', 'AYT', '', 70),
    ('DIGER', 'YÖS', 'diger-yos', 'exam', 'YOS', '', 80),
    ('DIGER', 'AP', 'diger-ap', 'exam', 'AP', '', 90),
    ('DIGER', 'SAT', 'diger-sat', 'exam', 'SAT', '', 100),
    ('DIGER', 'IELTS', 'diger-ielts', 'exam', 'IELTS', '', 110),
    ('DIGER', 'Genel Eğitim', 'diger-genel-egitim', 'skill', '', '', 120),
    ('DIGER', 'Kişisel Gelişim', 'diger-kisisel-gelisim', 'skill', '', '', 130),
    ('DIGER', 'Verimli Ders Çalışma', 'diger-verimli-ders-calisma', 'skill', '', '', 140),
    ('DIGER', 'Kitap Okuma', 'diger-kitap-okuma', 'skill', '', '', 150),
    ('DIGER', 'Öğrenme Teknikleri', 'diger-ogrenme-teknikleri', 'skill', '', '', 160),
    ('REKLAM', 'Başarılı Reklam Videoları', 'reklam-basarili-reklam-videolari', 'ad_creative', '', 'Okul dersi değildir. Diğer sektörlerdeki güçlü reklam videoları.', 10)
) as v(group_code, name, slug, kind, exam_code, description, sort_order)
  on v.group_code = g.code
where not exists (
  select 1 from trend_radar.branches b where b.slug = v.slug
);

insert into trend_radar.branch_levels (branch_id, level_code, exam_code)
select b.id, lvl.level_code, null
from trend_radar.branches b
join trend_radar.branch_groups g on g.id = b.group_id
join (
  select 'ILKOKUL'::text as group_code, unnest(array['1','2','3','4']) as level_code
  union all
  select 'ORTAOKUL', unnest(array['5','6','7','8'])
  union all
  select 'LISE', unnest(array['9','10','11','12'])
) as lvl on lvl.group_code = g.code
where b.kind = 'school_subject'
  and not exists (
    select 1 from trend_radar.branch_levels bl
    where bl.branch_id = b.id
      and bl.level_code = lvl.level_code
      and bl.exam_code is null
  );

insert into trend_radar.branch_levels (branch_id, level_code, exam_code)
select b.id, null, b.exam_code
from trend_radar.branches b
where b.exam_code is not null
  and not exists (
    select 1 from trend_radar.branch_levels bl
    where bl.branch_id = b.id
      and bl.level_code is null
      and bl.exam_code = b.exam_code
  );

insert into trend_radar.social_platforms (code, name, supports_shorts, metric_notes)
values
  ('instagram', 'Instagram', true, 'Resmi Graph API. Erişilmeyen metrik null kalır.'),
  ('tiktok', 'TikTok', true, 'Resmi API. Erişilmeyen metrik null kalır.'),
  ('youtube', 'YouTube', true, 'Data API. Shorts ayrı içerik türüdür.')
on conflict (code) do nothing;

insert into trend_radar.system_settings (key, value)
values
  ('account_pool_cap_per_group', '{"cap":7}'::jsonb),
  ('viral_min_score', '{"score":75}'::jsonb),
  ('viral_min_reliability', '{"reliability":0.7}'::jsonb),
  ('views_alone_never_viral', '{"enabled":true}'::jsonb),
  ('allow_demo_data', '{"enabled":false}'::jsonb)
on conflict (key) do nothing;

insert into trend_radar.account_lists (code, name, kind, is_system, institution_id)
select v.code, v.name, 'follower_pool', true, null
from (
  values
    ('A', 'Grup A · 500 bin ve üzeri takipçi'),
    ('B', 'Grup B · 50 bin – 499.999 takipçi'),
    ('C', 'Grup C · 50 bin altı')
) as v(code, name)
where not exists (
  select 1 from trend_radar.account_lists l
  where l.code = v.code
    and l.institution_id is null
    and l.kind = 'follower_pool'
);

insert into trend_radar.platform_connections (platform_id, institution_id, status)
select p.id, null, 'pending'
from trend_radar.social_platforms p
where not exists (
  select 1 from trend_radar.platform_connections c
  where c.platform_id = p.id and c.institution_id is null
);

-- RLS yardımcıları. security definer, search_path kilitli.
create or replace function trend_radar.caller_rank()
returns table(role_code text, institution_id text, profile_id uuid)
language sql
stable
security definer
set search_path = trend_radar, public
as $$
  select r.code, p.institution_id, p.id
  from trend_radar.profiles p
  join trend_radar.user_roles ur on ur.profile_id = p.id
  join trend_radar.roles r on r.id = ur.role_id
  where p.auth_user_id = auth.uid()
  order by r.rank asc
  limit 1;
$$;

create or replace function trend_radar.can_see_account(p_account uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = trend_radar, public
as $$
declare
  acc_institution text;
  caller_role text;
  caller_inst text;
begin
  if auth.uid() is null then
    return false;
  end if;
  select institution_id into acc_institution
  from trend_radar.social_accounts
  where id = p_account;
  if not found then
    return false;
  end if;
  select role_code, institution_id into caller_role, caller_inst
  from trend_radar.caller_rank();
  if caller_role is null then
    return false;
  end if;
  if caller_role = 'super_admin' then
    return true;
  end if;
  if acc_institution is not null and acc_institution is distinct from caller_inst then
    return false;
  end if;
  if caller_role = 'admin' then
    return true;
  end if;
  if caller_role = 'teacher' then
    return exists (
      select 1
      from trend_radar.social_account_branches sab
      join trend_radar.profile_branches pb on pb.branch_id = sab.branch_id
      join trend_radar.profiles p on p.id = pb.profile_id
      where sab.account_id = p_account
        and p.auth_user_id = auth.uid()
    );
  end if;
  return false;
end;
$$;

create or replace function trend_radar.can_write_accounts()
returns boolean
language sql
stable
security definer
set search_path = trend_radar, public
as $$
  select exists (
    select 1 from trend_radar.caller_rank() c
    where c.role_code in ('super_admin', 'admin')
  );
$$;

create or replace function trend_radar.can_manage_institution(p_institution text)
returns boolean
language sql
stable
security definer
set search_path = trend_radar, public
as $$
  select exists (
    select 1 from trend_radar.caller_rank() c
    where c.role_code = 'super_admin'
       or (
         c.role_code = 'admin'
         and (p_institution is null or p_institution = c.institution_id)
       )
  );
$$;

create or replace function trend_radar.can_manage_account(p_account uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = trend_radar, public
as $$
declare
  inst text;
begin
  select institution_id into inst from trend_radar.social_accounts where id = p_account;
  if not found then
    return false;
  end if;
  return trend_radar.can_manage_institution(inst);
end;
$$;

create or replace function trend_radar.is_module_member()
returns boolean
language sql
stable
security definer
set search_path = trend_radar, public
as $$
  select exists (
    select 1 from trend_radar.caller_rank() c
    where c.role_code in ('super_admin', 'admin', 'teacher')
  );
$$;

revoke all on function trend_radar.compute_trend_score(numeric, numeric, numeric, numeric, numeric, numeric, numeric, timestamptz, boolean, timestamptz) from public;
revoke all on function trend_radar.caller_rank() from public;
revoke all on function trend_radar.can_see_account(uuid) from public;
revoke all on function trend_radar.can_write_accounts() from public;
revoke all on function trend_radar.can_manage_institution(text) from public;
revoke all on function trend_radar.can_manage_account(uuid) from public;
revoke all on function trend_radar.is_module_member() from public;
revoke all on function trend_radar.pool_cap() from public;

grant execute on function trend_radar.compute_trend_score(numeric, numeric, numeric, numeric, numeric, numeric, numeric, timestamptz, boolean, timestamptz) to authenticated, service_role;
grant execute on function trend_radar.caller_rank() to authenticated, service_role;
grant execute on function trend_radar.can_see_account(uuid) to authenticated, service_role;
grant execute on function trend_radar.can_write_accounts() to authenticated, service_role;
grant execute on function trend_radar.can_manage_institution(text) to authenticated, service_role;
grant execute on function trend_radar.can_manage_account(uuid) to authenticated, service_role;
grant execute on function trend_radar.is_module_member() to authenticated, service_role;
grant execute on function trend_radar.pool_cap() to authenticated, service_role;

alter table trend_radar.roles enable row level security;
alter table trend_radar.profiles enable row level security;
alter table trend_radar.user_roles enable row level security;
alter table trend_radar.branch_groups enable row level security;
alter table trend_radar.branches enable row level security;
alter table trend_radar.branch_levels enable row level security;
alter table trend_radar.profile_branches enable row level security;
alter table trend_radar.social_platforms enable row level security;
alter table trend_radar.social_accounts enable row level security;
alter table trend_radar.social_account_branches enable row level security;
alter table trend_radar.account_lists enable row level security;
alter table trend_radar.account_list_members enable row level security;
alter table trend_radar.social_posts enable row level security;
alter table trend_radar.post_metrics enable row level security;
alter table trend_radar.trend_scores enable row level security;
alter table trend_radar.favorites enable row level security;
alter table trend_radar.content_ideas enable row level security;
alter table trend_radar.content_analyses enable row level security;
alter table trend_radar.content_reviews enable row level security;
alter table trend_radar.platform_connections enable row level security;
alter table trend_radar.data_collection_logs enable row level security;
alter table trend_radar.notifications enable row level security;
alter table trend_radar.notification_preferences enable row level security;
alter table trend_radar.system_settings enable row level security;

drop policy if exists roles_read on trend_radar.roles;
create policy roles_read on trend_radar.roles
  for select to authenticated
  using (trend_radar.is_module_member());

drop policy if exists profiles_read on trend_radar.profiles;
create policy profiles_read on trend_radar.profiles
  for select to authenticated
  using (
    auth_user_id = auth.uid()
    or exists (
      select 1 from trend_radar.caller_rank() c
      where c.role_code = 'super_admin'
         or (c.role_code = 'admin' and (profiles.institution_id is null or profiles.institution_id = c.institution_id))
    )
  );

drop policy if exists profiles_admin_write on trend_radar.profiles;
create policy profiles_admin_write on trend_radar.profiles
  for all to authenticated
  using (
    exists (
      select 1 from trend_radar.caller_rank() c
      where c.role_code = 'super_admin'
         or (c.role_code = 'admin' and (profiles.institution_id is null or profiles.institution_id = c.institution_id))
    )
  )
  with check (
    exists (
      select 1 from trend_radar.caller_rank() c
      where c.role_code = 'super_admin'
         or (c.role_code = 'admin' and (profiles.institution_id is null or profiles.institution_id = c.institution_id))
    )
  );

drop policy if exists user_roles_read on trend_radar.user_roles;
create policy user_roles_read on trend_radar.user_roles
  for select to authenticated
  using (
    profile_id in (select p.id from trend_radar.profiles p where p.auth_user_id = auth.uid())
    or trend_radar.can_write_accounts()
  );

drop policy if exists user_roles_admin on trend_radar.user_roles;
create policy user_roles_admin on trend_radar.user_roles
  for all to authenticated
  using (trend_radar.can_write_accounts())
  with check (trend_radar.can_write_accounts());

drop policy if exists branch_groups_read on trend_radar.branch_groups;
create policy branch_groups_read on trend_radar.branch_groups
  for select to authenticated
  using (trend_radar.is_module_member());

drop policy if exists branch_groups_admin on trend_radar.branch_groups;
create policy branch_groups_admin on trend_radar.branch_groups
  for all to authenticated
  using (trend_radar.can_write_accounts())
  with check (trend_radar.can_write_accounts());

drop policy if exists branches_read on trend_radar.branches;
create policy branches_read on trend_radar.branches
  for select to authenticated
  using (trend_radar.is_module_member());

drop policy if exists branches_admin on trend_radar.branches;
create policy branches_admin on trend_radar.branches
  for all to authenticated
  using (trend_radar.can_write_accounts())
  with check (trend_radar.can_write_accounts());

drop policy if exists branch_levels_read on trend_radar.branch_levels;
create policy branch_levels_read on trend_radar.branch_levels
  for select to authenticated
  using (trend_radar.is_module_member());

drop policy if exists branch_levels_admin on trend_radar.branch_levels;
create policy branch_levels_admin on trend_radar.branch_levels
  for all to authenticated
  using (trend_radar.can_write_accounts())
  with check (trend_radar.can_write_accounts());

drop policy if exists profile_branches_read on trend_radar.profile_branches;
create policy profile_branches_read on trend_radar.profile_branches
  for select to authenticated
  using (
    profile_id in (select p.id from trend_radar.profiles p where p.auth_user_id = auth.uid())
    or trend_radar.can_write_accounts()
  );

drop policy if exists profile_branches_admin on trend_radar.profile_branches;
create policy profile_branches_admin on trend_radar.profile_branches
  for all to authenticated
  using (trend_radar.can_write_accounts())
  with check (trend_radar.can_write_accounts());

drop policy if exists platforms_read on trend_radar.social_platforms;
create policy platforms_read on trend_radar.social_platforms
  for select to authenticated
  using (trend_radar.is_module_member());

drop policy if exists accounts_read on trend_radar.social_accounts;
create policy accounts_read on trend_radar.social_accounts
  for select to authenticated
  using (trend_radar.can_see_account(id));

drop policy if exists accounts_admin on trend_radar.social_accounts;
drop policy if exists accounts_insert on trend_radar.social_accounts;
create policy accounts_insert on trend_radar.social_accounts
  for insert to authenticated
  with check (trend_radar.can_manage_institution(institution_id));

drop policy if exists accounts_update on trend_radar.social_accounts;
create policy accounts_update on trend_radar.social_accounts
  for update to authenticated
  using (trend_radar.can_manage_institution(institution_id))
  with check (trend_radar.can_manage_institution(institution_id));

drop policy if exists accounts_delete on trend_radar.social_accounts;
create policy accounts_delete on trend_radar.social_accounts
  for delete to authenticated
  using (trend_radar.can_manage_institution(institution_id));

drop policy if exists account_branches_read on trend_radar.social_account_branches;
create policy account_branches_read on trend_radar.social_account_branches
  for select to authenticated
  using (trend_radar.can_see_account(account_id));

drop policy if exists account_branches_admin on trend_radar.social_account_branches;
create policy account_branches_admin on trend_radar.social_account_branches
  for all to authenticated
  using (trend_radar.can_manage_account(account_id))
  with check (trend_radar.can_manage_account(account_id));

drop policy if exists lists_read on trend_radar.account_lists;
create policy lists_read on trend_radar.account_lists
  for select to authenticated
  using (trend_radar.is_module_member());

drop policy if exists lists_admin on trend_radar.account_lists;
create policy lists_admin on trend_radar.account_lists
  for all to authenticated
  using (trend_radar.can_write_accounts())
  with check (trend_radar.can_write_accounts());

drop policy if exists list_members_read on trend_radar.account_list_members;
create policy list_members_read on trend_radar.account_list_members
  for select to authenticated
  using (trend_radar.can_see_account(account_id));

drop policy if exists list_members_admin on trend_radar.account_list_members;
create policy list_members_admin on trend_radar.account_list_members
  for all to authenticated
  using (trend_radar.can_manage_account(account_id))
  with check (trend_radar.can_manage_account(account_id));

drop policy if exists posts_read on trend_radar.social_posts;
create policy posts_read on trend_radar.social_posts
  for select to authenticated
  using (trend_radar.can_see_account(account_id));

drop policy if exists posts_admin on trend_radar.social_posts;
create policy posts_admin on trend_radar.social_posts
  for all to authenticated
  using (trend_radar.can_manage_account(account_id))
  with check (trend_radar.can_manage_account(account_id));

drop policy if exists metrics_read on trend_radar.post_metrics;
create policy metrics_read on trend_radar.post_metrics
  for select to authenticated
  using (
    exists (
      select 1 from trend_radar.social_posts sp
      where sp.id = post_id and trend_radar.can_see_account(sp.account_id)
    )
  );

drop policy if exists metrics_admin on trend_radar.post_metrics;
create policy metrics_admin on trend_radar.post_metrics
  for all to authenticated
  using (
    exists (
      select 1 from trend_radar.social_posts sp
      where sp.id = post_id and trend_radar.can_manage_account(sp.account_id)
    )
  )
  with check (
    exists (
      select 1 from trend_radar.social_posts sp
      where sp.id = post_id and trend_radar.can_manage_account(sp.account_id)
    )
  );

drop policy if exists scores_read on trend_radar.trend_scores;
create policy scores_read on trend_radar.trend_scores
  for select to authenticated
  using (
    exists (
      select 1 from trend_radar.social_posts sp
      where sp.id = post_id and trend_radar.can_see_account(sp.account_id)
    )
  );

drop policy if exists scores_admin on trend_radar.trend_scores;
create policy scores_admin on trend_radar.trend_scores
  for all to authenticated
  using (
    exists (
      select 1 from trend_radar.social_posts sp
      where sp.id = post_id and trend_radar.can_manage_account(sp.account_id)
    )
  )
  with check (
    exists (
      select 1 from trend_radar.social_posts sp
      where sp.id = post_id and trend_radar.can_manage_account(sp.account_id)
    )
  );

drop policy if exists favorites_own on trend_radar.favorites;
create policy favorites_own on trend_radar.favorites
  for all to authenticated
  using (
    profile_id in (select p.id from trend_radar.profiles p where p.auth_user_id = auth.uid())
    or exists (select 1 from trend_radar.caller_rank() c where c.role_code in ('super_admin', 'admin'))
  )
  with check (
    profile_id in (select p.id from trend_radar.profiles p where p.auth_user_id = auth.uid())
  );

drop policy if exists ideas_own on trend_radar.content_ideas;
create policy ideas_own on trend_radar.content_ideas
  for all to authenticated
  using (
    profile_id in (select p.id from trend_radar.profiles p where p.auth_user_id = auth.uid())
    or exists (select 1 from trend_radar.caller_rank() c where c.role_code in ('super_admin', 'admin'))
  )
  with check (
    profile_id in (select p.id from trend_radar.profiles p where p.auth_user_id = auth.uid())
    and trend_radar.is_module_member()
  );

drop policy if exists analyses_read on trend_radar.content_analyses;
create policy analyses_read on trend_radar.content_analyses
  for select to authenticated
  using (
    profile_id in (select p.id from trend_radar.profiles p where p.auth_user_id = auth.uid())
    or trend_radar.can_write_accounts()
  );

drop policy if exists analyses_admin on trend_radar.content_analyses;
create policy analyses_admin on trend_radar.content_analyses
  for all to authenticated
  using (trend_radar.can_write_accounts())
  with check (trend_radar.can_write_accounts());

drop policy if exists reviews_admin on trend_radar.content_reviews;
create policy reviews_admin on trend_radar.content_reviews
  for all to authenticated
  using (trend_radar.can_write_accounts())
  with check (trend_radar.can_write_accounts());

drop policy if exists connections_read on trend_radar.platform_connections;
create policy connections_read on trend_radar.platform_connections
  for select to authenticated
  using (trend_radar.is_module_member());

drop policy if exists connections_admin on trend_radar.platform_connections;
create policy connections_admin on trend_radar.platform_connections
  for all to authenticated
  using (trend_radar.can_write_accounts())
  with check (trend_radar.can_write_accounts());

drop policy if exists logs_admin on trend_radar.data_collection_logs;
create policy logs_admin on trend_radar.data_collection_logs
  for select to authenticated
  using (trend_radar.can_write_accounts());

drop policy if exists notifications_own on trend_radar.notifications;
create policy notifications_own on trend_radar.notifications
  for select to authenticated
  using (
    profile_id in (select p.id from trend_radar.profiles p where p.auth_user_id = auth.uid())
  );

drop policy if exists notification_prefs_own on trend_radar.notification_preferences;
create policy notification_prefs_own on trend_radar.notification_preferences
  for all to authenticated
  using (
    profile_id in (select p.id from trend_radar.profiles p where p.auth_user_id = auth.uid())
  )
  with check (
    profile_id in (select p.id from trend_radar.profiles p where p.auth_user_id = auth.uid())
  );

drop policy if exists settings_read on trend_radar.system_settings;
create policy settings_read on trend_radar.system_settings
  for select to authenticated
  using (trend_radar.is_module_member());

drop policy if exists settings_super on trend_radar.system_settings;
create policy settings_super on trend_radar.system_settings
  for all to authenticated
  using (exists (select 1 from trend_radar.caller_rank() c where c.role_code = 'super_admin'))
  with check (exists (select 1 from trend_radar.caller_rank() c where c.role_code = 'super_admin'));

revoke all on schema trend_radar from public;
revoke all on all tables in schema trend_radar from public;
grant usage on schema trend_radar to authenticated, service_role;
grant select, insert, update, delete on all tables in schema trend_radar to authenticated;
grant all on all tables in schema trend_radar to service_role;
