-- Soru Deposu: çözüm videosu olan sorunun bağlantısı (karekod ve "videoyu izle" düğmesi için).
alter table public.soru_deposu add column if not exists video_url text check (video_url ~ '^https://');
