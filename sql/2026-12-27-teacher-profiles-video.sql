-- Öğretmen tanıtım videosu: WhatsApp'tan gelen MP4, yönetici onayıyla herkese açık profil deposuna kopyalanır.
-- Panelden doğrudan yükleme kuralları (teacher-profile-media.js) değişmez; orada video türü yoktur.
UPDATE storage.buckets
SET file_size_limit = 52428800,
    allowed_mime_types = (
      SELECT array_agg(DISTINCT t) FROM unnest(coalesce(allowed_mime_types, '{}') || ARRAY['video/mp4']) t
    )
WHERE id = 'teacher-profiles' AND allowed_mime_types IS NOT NULL;
