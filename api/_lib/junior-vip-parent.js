/**
 * Junior VIP — veli paneli konuşma motoru. Yalnız bilgi verir; hiçbir kayıt oluşturmaz.
 * Sıra: "nereden / nasıl" rehberi → çocuğun ders sorgusu → kısa konu adı → (gerekirse) bütçeli model.
 */
import { trNorm } from './junior-vip-text.js';
import { istanbulToday, resolveDateExpression } from './junior-vip-dates.js';
import { isHowQuestion, matchGuide, matchGuideShort } from './junior-vip-guide.js';
import { listLiveLessonsForDate } from './junior-vip-tools.js';
import { formatDateTr, formatLessonLines } from './junior-vip-assistant.js';
import { juniorVipAiTurn } from './junior-vip-chat.js';
import { juniorVipOpenAiKey } from './junior-vip-openai.js';
import { JuniorVipBudgetError } from './junior-vip-budget.js';
import { logJuniorVipEvent } from './junior-vip-events.js';

const LESSON_QUERY =
  /\b(ders|etu[td])\w*.*\b(var|yok mu|ne zaman|kacta|saat\w*|hangi|neler?|bugun|yarin)\b|\b(bugun|yarin|hangi|saat kacta)\b.*\b(ders|etu[td])|\bders program/;

const PROGRAM = { type: 'navigate', path: '/veli-paneli?tab=program', label: 'Ders Programı' };
const FALLBACK =
  'Şunları sorabilirsiniz: "Bugün dersi var mı?", "Canlı derse nasıl girilir?", "Yazılı PDF\'leri nereden indirilir?", "Deneme sonuçları nerede?". Diğer konular için "İstek / Soru" sekmesinden bize yazabilirsiniz.';

async function lessonsReply(children, date, now) {
  const when = formatDateTr(date, now);
  const parts = await Promise.all(
    children.map(async (c) => {
      const name = String(c.name).trim().split(/\s+/)[0] || 'Öğrencimiz';
      let res;
      try {
        res = await listLiveLessonsForDate({ studentId: c.id, date });
      } catch (e) {
        console.error('[junior-vip] parent lessons', e?.message || e);
        res = { lessons: [], failed: [{ source: 'group' }] };
      }
      if (res.failed.length) {
        void logJuniorVipEvent({ type: 'live_lessons_source_error', intent: 'live_lessons', code: res.failed[0].source, panel: 'parent' });
      }
      const lines = formatLessonLines(res.lessons);
      if (!lines.length) {
        return res.failed.length
          ? `${name}: ders bilgisine şu an ulaşamadım, "Ders Programı" sekmesinden kontrol edebilirsiniz.`
          : `${name}: planlanmış canlı ders görünmüyor.`;
      }
      return `${name}: ${lines.join('; ')}.${res.failed.length ? ' (Liste eksik olabilir.)' : ''}`;
    })
  );
  return `${when}\n${parts.join('\n')}`;
}

export async function juniorVipParentTurn({ scope, message, history = [], now = new Date(), buildContext }) {
  const text = String(message || '').trim();
  const done = (reply, actions = [], meta = { engine: 'local' }) => ({ reply, actions, meta });
  if (!text) return done('Merhaba! Bana yazabilir veya mikrofonla konuşabilirsiniz.');

  const how = isHowQuestion(text);
  if (how) {
    const guide = matchGuide(text, 'parent');
    if (guide) return done(guide.reply, guide.actions);
  }

  // Yoklama ve deneme soruları ders sorgusu sanılmasın
  const topic = matchGuide(text, 'parent');
  if (topic && ['devamsizlik', 'deneme_takvim', 'deneme_sonuc'].includes(topic.id)) return done(topic.reply, topic.actions);

  const norm = trNorm(text);
  if (!how && LESSON_QUERY.test(norm)) {
    if (!scope.children.length) return done('Hesabınıza bağlı aktif bir öğrenci göremiyorum. "İstek / Soru" sekmesinden bize yazabilirsiniz.');
    const date = resolveDateExpression(norm, { now, direction: 'future' })?.date || istanbulToday(now);
    return done(await lessonsReply(scope.children, date, now), [{ ...PROGRAM }]);
  }

  const short = matchGuideShort(text, 'parent');
  if (short) return done(short.reply, short.actions);

  if (!juniorVipOpenAiKey()) return done(FALLBACK);
  try {
    const ai = await juniorVipAiTurn({ userMessage: text, ctx: await buildContext(), history, panel: 'parent' });
    return done(ai.reply, ai.actions, ai.meta);
  } catch (e) {
    const budget = e instanceof JuniorVipBudgetError;
    void logJuniorVipEvent({ type: budget ? 'budget_blocked' : 'ai_error', code: budget ? e.reason : 'model_failed', panel: 'parent' });
    return done(FALLBACK);
  }
}
