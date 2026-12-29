-- 1) Öğretmene özel aday (is_exclusive): reklam kuralıyla öğretmene verilen aday
--    yalnız o öğretmene ve yöneticilere görünür.
-- 2) human_dm_at: yorumdan gelen Instagram/Facebook kişisi kendisi yazdıysa
--    sohbet "PDF · Yorum" yerine "Mesaj" (organic) sayılır.
-- Kod yayınlanmadan ÖNCE çalıştırılır (yeni sütunları okuyor). Tekrar çalıştırılabilir.

alter table public.crm_conversations add column if not exists is_exclusive boolean not null default false;
alter table public.registration_leads add column if not exists is_exclusive boolean not null default false;
alter table public.crm_conversations add column if not exists human_dm_at timestamptz;

create index if not exists registration_leads_exclusive_idx
  on public.registration_leads (institution_id, id) where is_exclusive;

-- Aday kartı sohbete sonradan bağlanırsa kart da öğretmene özel olur
create or replace function public.crm_conversations_sync_lead_exclusive()
returns trigger language plpgsql as $$
begin
  if new.is_exclusive and new.lead_id is not null and new.assigned_user_id is not null then
    update public.registration_leads l
       set is_exclusive = true, assigned_user_id = new.assigned_user_id
     where l.id = new.lead_id and not l.is_exclusive;
  end if;
  return null;
end $$;

drop trigger if exists trg_crm_conversations_sync_lead_exclusive on public.crm_conversations;
create trigger trg_crm_conversations_sync_lead_exclusive
  after insert or update of lead_id, is_exclusive on public.crm_conversations
  for each row execute function public.crm_conversations_sync_lead_exclusive();

-- Kaynak: kişi kendisi yazdıysa yorum değil normal mesaj
create or replace function public.crm_conversations_set_origin()
returns trigger language plpgsql as $$
begin
  new.origin := public.crm_origin_from_source(new.ad_source_data);
  if new.origin = 'organic' and new.channel = 'instagram' then
    begin
      if exists (select 1 from public.crm_comment_automation_logs l
                 where l.ig_user_id = new.contact_identifier) then
        new.origin := 'comment';
      end if;
    exception when others then null;
    end;
  end if;
  if new.origin = 'comment' and new.human_dm_at is not null then
    new.origin := 'organic';
  end if;
  return new;
end $$;

drop trigger if exists trg_crm_conversations_set_origin on public.crm_conversations;
create trigger trg_crm_conversations_set_origin
  before insert or update of ad_source_data, channel, contact_identifier, human_dm_at on public.crm_conversations
  for each row execute function public.crm_conversations_set_origin();

-- origin'i BEFORE tetikleyici değiştirdiği için human_dm_at de listede olmalı (kart da güncellensin)
drop trigger if exists trg_crm_conversations_sync_lead_origin on public.crm_conversations;
create trigger trg_crm_conversations_sync_lead_origin
  after insert or update of origin, lead_id, human_dm_at on public.crm_conversations
  for each row execute function public.crm_conversations_sync_lead_origin();

create or replace function public.crm_comment_logs_mark_origin()
returns trigger language plpgsql as $$
begin
  begin
    if new.ig_user_id is not null then
      update public.crm_conversations c
         set origin = 'comment'
       where c.channel = 'instagram'
         and c.contact_identifier = new.ig_user_id
         and c.origin = 'organic'
         and c.human_dm_at is null;
    end if;
  exception when others then null;
  end;
  return null;
end $$;

create or replace function public.crm_lead_origin(p_lead_id uuid, p_source text)
returns text language sql stable as $$
  select case
    when coalesce(p_source, '') ilike '%\_ad' then 'ad'
    when exists (select 1 from public.crm_conversations c where c.lead_id = p_lead_id and c.origin = 'ad') then 'ad'
    when exists (select 1 from public.crm_conversations c
                 where c.lead_id = p_lead_id and c.origin = 'organic' and c.human_dm_at is not null) then 'organic'
    when exists (select 1 from public.crm_conversations c where c.lead_id = p_lead_id and c.origin = 'comment') then 'comment'
    when coalesce(p_source, '') ilike '%\_inbound' then 'organic'
    -- web formu / telefon / excel kartı, bizim attığımız WhatsApp'la sohbet açsa da "other" kalır
    when coalesce(p_source, '') = '' and exists (select 1 from public.crm_conversations c where c.lead_id = p_lead_id) then 'organic'
    else 'other'
  end
$$;

-- Mevcut kurallar: aday yalnız tanımlı öğretmene düşsün
update public.crm_ad_teacher_routes set assign_to_teacher = true, updated_at = now()
 where is_active and not assign_to_teacher;

-- Zaten reklamının öğretmenine atanmış adaylar ona özel olur (başkasındaki adaylara dokunulmaz)
update public.crm_conversations c
   set is_exclusive = true
  from public.crm_ad_teacher_routes r
 where r.is_active and r.match_type = 'ad_id'
   and r.institution_id = c.institution_id::text
   and c.ad_source_data->>'ad_id' = r.match_value
   and c.assigned_user_id::text = r.teacher_user_id::text
   and not c.is_internal and not c.is_exclusive;

-- Son 14 günde kendisi yazmış yorum kişileri "Mesaj"a geçer (api/_lib/crm-human-dm.js ile aynı kural)
with yazan as (
  select m.conversation_id, max(m.created_at) as at
    from public.crm_messages m
    join public.crm_conversations c on c.id = m.conversation_id
   where c.channel in ('instagram', 'facebook')
     and m.sender_type = 'lead'
     and coalesce(m.message_type, 'text') <> 'comment'
     and m.created_at > now() - interval '14 days'
     and coalesce(m.payload->'message'->'quick_reply'->>'payload', m.payload->'postback'->>'payload', '') not like 'ig_follow_gate:%'
     and coalesce(m.body, '') not like '[Gönderi yorumu]%'
     and coalesce(m.body, '') not like '[Şablon]%'
     and coalesce(m.body, '') !~* '^\s*(🔄\s*)?tekrar kontrol et\s*$'
     and exists (
       select 1 from regexp_split_to_table(
         lower(translate(m.body, 'ıİIçÇğĞöÖşŞüÜâÂîÎûÛ', 'iiiccggoossuuaaiiuu')), '[^[:alnum:]]+') w
        where w <> '' and w not in ('cok','tesekkur','tesekkurler','ederim','ederiz','ediyorum','ettim','sagol','sagolun',
          'sagolunn','sagolasin','tamam','tamamdir','tmm','tmam','ok','okey','eyvallah','hocam','takip','zaten','size','allah','razi','olsun')
     )
   group by m.conversation_id
)
update public.crm_conversations c set human_dm_at = y.at
  from yazan y where y.conversation_id = c.id and c.human_dm_at is null;
