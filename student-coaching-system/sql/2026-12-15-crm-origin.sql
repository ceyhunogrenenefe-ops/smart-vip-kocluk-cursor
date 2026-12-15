-- CRM kaynak (origin) alanı — gelen kutusu ve pipeline'da
-- "PDF / Yorum", "Reklam", "Normal mesaj", "Diğer" ayrımı için.
--
-- crm_conversations.origin : comment | ad | organic
-- registration_leads.origin: comment | ad | organic | other
--
-- Kurallar
--  * Sohbet: ad_source_data ilk temastır. Yorumdan açıldıysa "comment",
--    reklam izi (ad_id, ctwa_clid, ads_context_data, source_type ad_*) varsa "ad".
--    Yorum otomasyonu kaydı olan (PDF istemiş) Instagram kişisi, sohbeti
--    "organic" görünse bile "comment" sayılır (otomasyon DM'i sohbeti
--    yorum kaydından birkaç saniye önce açabiliyor).
--  * Kart (lead): bağlı sohbetlerden reklam > yorum > normal; sohbet yoksa
--    source '..._ad' ise reklam, '*_inbound' ise normal, kalan (form, telefon,
--    excel, referans) "other".
--  * Yan etki tetikleyicileri hata verirse asıl yazma işlemini durdurmaz.
--  * updated_at'e dokunulmaz (pipeline tarih süzgeci etkilenmesin).

create or replace function public.crm_origin_from_source(d jsonb)
returns text language sql immutable as $$
  select case
    when d is null or jsonb_typeof(d) <> 'object' then 'organic'
    when d->>'source' in ('instagram_comment', 'instagram_live_comment', 'facebook_comment')
      or d->>'source_type' = 'post_comment' then 'comment'
    when d ? 'ad_id' or d ? 'ctwa_clid' or d ? 'campaign_id' or d ? 'ads_context_data'
      or coalesce(d->>'source_type', '') like 'ad%'
      or d->>'source_type' = 'instagram_ad'
      or d->>'source' in ('ad', 'instagram_ad', 'facebook_ad') then 'ad'
    else 'organic'
  end
$$;

alter table public.crm_conversations add column if not exists origin text not null default 'organic';
alter table public.registration_leads add column if not exists origin text not null default 'other';

create index if not exists crm_conversations_origin_idx
  on public.crm_conversations (institution_id, origin, last_message_at desc);
create index if not exists registration_leads_origin_idx
  on public.registration_leads (institution_id, origin);

-- Kartın kaynağını hesapla
create or replace function public.crm_lead_origin(p_lead_id uuid, p_source text)
returns text language sql stable as $$
  select case
    when coalesce(p_source, '') ilike '%\_ad' then 'ad'
    when exists (select 1 from public.crm_conversations c where c.lead_id = p_lead_id and c.origin = 'ad') then 'ad'
    when exists (select 1 from public.crm_conversations c where c.lead_id = p_lead_id and c.origin = 'comment') then 'comment'
    when coalesce(p_source, '') ilike '%\_inbound' then 'organic'
    -- web formu / telefon / excel kartı, bizim attığımız WhatsApp'la sohbet açsa da "other" kalır
    when coalesce(p_source, '') = '' and exists (select 1 from public.crm_conversations c where c.lead_id = p_lead_id) then 'organic'
    else 'other'
  end
$$;

-- 1) Sohbet yazılırken kaynağı belirle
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
  return new;
end $$;

drop trigger if exists trg_crm_conversations_set_origin on public.crm_conversations;
create trigger trg_crm_conversations_set_origin
  before insert or update of ad_source_data, channel, contact_identifier on public.crm_conversations
  for each row execute function public.crm_conversations_set_origin();

-- 2) Sohbetin kaynağı / kartı değişince kartın kaynağını güncelle
create or replace function public.crm_conversations_sync_lead_origin()
returns trigger language plpgsql as $$
begin
  begin
    if new.lead_id is not null then
      update public.registration_leads l
         set origin = public.crm_lead_origin(l.id, l.source)
       where l.id = new.lead_id
         and l.origin is distinct from public.crm_lead_origin(l.id, l.source);
    end if;
    if tg_op = 'UPDATE' and old.lead_id is not null and old.lead_id is distinct from new.lead_id then
      update public.registration_leads l
         set origin = public.crm_lead_origin(l.id, l.source)
       where l.id = old.lead_id
         and l.origin is distinct from public.crm_lead_origin(l.id, l.source);
    end if;
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists trg_crm_conversations_sync_lead_origin on public.crm_conversations;
create trigger trg_crm_conversations_sync_lead_origin
  after insert or update of origin, lead_id on public.crm_conversations
  for each row execute function public.crm_conversations_sync_lead_origin();

-- 3) Yorum otomasyonu çalışınca (PDF istendi) o kişinin normal sohbetini "comment" yap
create or replace function public.crm_comment_logs_mark_origin()
returns trigger language plpgsql as $$
begin
  begin
    if new.ig_user_id is not null then
      update public.crm_conversations c
         set origin = 'comment'
       where c.channel = 'instagram'
         and c.contact_identifier = new.ig_user_id
         and c.origin = 'organic';
    end if;
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists trg_crm_comment_logs_mark_origin on public.crm_comment_automation_logs;
create trigger trg_crm_comment_logs_mark_origin
  after insert on public.crm_comment_automation_logs
  for each row execute function public.crm_comment_logs_mark_origin();

-- 4) Kart elle açılırken / kaynağı değişirken
create or replace function public.registration_leads_set_origin()
returns trigger language plpgsql as $$
begin
  begin
    new.origin := public.crm_lead_origin(new.id, new.source);
  exception when others then null;
  end;
  return new;
end $$;

drop trigger if exists trg_registration_leads_set_origin on public.registration_leads;
create trigger trg_registration_leads_set_origin
  -- Her güncellemede yeniden hesaplanır: kart ve sohbet aynı anda yazılınca
  -- (yorum → kart → sohbet) kartın kaynağı eski kalabiliyordu.
  before insert or update on public.registration_leads
  for each row execute function public.registration_leads_set_origin();

create index if not exists crm_conversations_lead_id_idx
  on public.crm_conversations (lead_id) where lead_id is not null;

-- 5) Mevcut kayıtları doldur (updated_at değişmez)
update public.crm_conversations c
   set origin = case
     when public.crm_origin_from_source(c.ad_source_data) = 'organic'
      and c.channel = 'instagram'
      and exists (select 1 from public.crm_comment_automation_logs l where l.ig_user_id = c.contact_identifier)
     then 'comment'
     else public.crm_origin_from_source(c.ad_source_data)
   end;

update public.registration_leads l
   set origin = public.crm_lead_origin(l.id, l.source)
 where l.origin is distinct from public.crm_lead_origin(l.id, l.source);
