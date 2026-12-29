/**
 * Yorum → PDF otomasyonundan gelen kişi KENDİSİ bir şey yazdı mı?
 * Yazdıysa sohbet "PDF · Yorum"dan "Mesaj" bölümüne geçer ve sesli bildirim gider.
 * Yorumun kendisi, takip kapısı butonu, yalnız teşekkür / emoji sayılmaz
 * (bunlar "PDF · Yorum"da okunmamış olarak durmaya devam eder).
 */
import { foldTr } from './turkish-search.js';

const COURTESY = new Set(
  ('cok tesekkur tesekkurler ederim ederiz ediyorum ettim sagol sagolun sagolunn sagolasin tamam tamamdir tmm tmam ok okey ' +
    'eyvallah hocam takip zaten size allah razi olsun').split(' ')
);

export function isFollowGateMessage(body, quickReplyPayload = '') {
  return (
    String(quickReplyPayload || '').startsWith('ig_follow_gate:') ||
    /^\s*(✅\s*)?takip ettim\s*$|^\s*(🔄\s*)?tekrar kontrol et\s*$/i.test(String(body || ''))
  );
}

export function isHumanDm({ body, messageType = 'text', quickReplyPayload = '' } = {}) {
  if (messageType === 'comment' || isFollowGateMessage(body, quickReplyPayload)) return false;
  const text = String(body || '').trim();
  if (!text || text.startsWith('[Gönderi yorumu]') || text.startsWith('[Şablon]')) return false;
  const words = foldTr(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
  return words.some((w) => !COURTESY.has(w));
}
