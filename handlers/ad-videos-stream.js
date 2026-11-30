/**
 * GET /api/ad-videos-stream?t=<imzalı belirteç>
 * Drive'daki videoyu panelde oynatmak için parça parça (HTTP Range) aktarır.
 * Dosya herkese açılmaz; erişim, ?op=stream_url'in yetki kontrolünden sonra verdiği belirteçle olur.
 */
import { supabaseAdmin } from '../api/_lib/supabase-admin.js';
import { verifyStreamToken } from '../api/_lib/ad-videos-stream-token.js';
import { clampRange, fetchDriveRange, getDriveFile } from '../api/_lib/ad-videos-drive.js';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).json({ error: 'Method not allowed' });
  const tok = verifyStreamToken(req.query?.t);
  if (!tok) return res.status(403).json({ error: 'Bağlantının süresi doldu; sayfayı yenileyin' });
  try {
    const { data: sub } = await supabaseAdmin
      .from('ad_video_submissions')
      .select('id, drive_file_id, mime_type, size_bytes')
      .eq('id', tok.sid)
      .maybeSingle();
    if (!sub?.drive_file_id) return res.status(404).json({ error: 'Video bulunamadı' });
    // Bağlantıyla eklenen videoda boyut/tür kayıtlı değildir: Drive'dan okunup kaydedilir
    if (!sub.size_bytes || !sub.mime_type) {
      const f = await getDriveFile(sub.drive_file_id).catch(() => null);
      if (f?.size) {
        sub.size_bytes = Number(f.size);
        sub.mime_type = sub.mime_type || f.mimeType || null;
        await supabaseAdmin
          .from('ad_video_submissions')
          .update({ size_bytes: sub.size_bytes, mime_type: sub.mime_type })
          .eq('id', sub.id);
      }
    }
    const range = clampRange(req.headers?.range, sub.size_bytes);
    if (!range) {
      res.setHeader('Content-Range', `bytes */${sub.size_bytes}`);
      return res.status(416).end();
    }
    const r = await fetchDriveRange(sub.drive_file_id, range.start, range.end);
    if (!r.ok && r.status !== 206) {
      const t = await r.text().catch(() => '');
      console.warn('[ad-videos-stream]', r.status, t.slice(0, 200));
      return res.status(502).json({ error: 'Video Drive’dan okunamadı' });
    }
    const buf = Buffer.from(await r.arrayBuffer());
    const total = range.total || Number(String(r.headers.get('content-range') || '').split('/')[1]) || 0;
    const end = range.start + buf.length - 1;
    res.setHeader('Content-Type', sub.mime_type || r.headers.get('content-type') || 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Content-Range', `bytes ${range.start}-${end}/${total || '*'}`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.statusCode = 206;
    return res.end(req.method === 'HEAD' ? undefined : buf);
  } catch (e) {
    console.error('[ad-videos-stream]', e instanceof Error ? e.message : e);
    return res.status(500).json({ error: 'Video aktarılamadı' });
  }
}
