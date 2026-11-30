/**
 * Trend Radar içerik modülü.
 * Anahtar, uygulamanın sunucu istemcisiyle aynıdır: resolveOpenAIKey
 * (OPENAI_API_KEY, boşsa OPEN_API_KEY). Tarayıcı anahtarı okunmaz.
 * Anahtar yoksa çağrı yok, kayıt yok. Şema yoksa OpenAI çağrılmaz.
 * Görüntüleme sayısı başarı nedeni yapılmaz. Başka metin kopyalanmaz.
 */
import { resolveOpenAIKey } from '../openai-key.js';

export const CONTENT_MODEL = 'gpt-4o-mini';
export const CONTENT_ENDPOINT = 'https://api.openai.com/v1/chat/completions';

const SYSTEM_PROMPT = [
  'Sen Online VIP Trend Radar içerik asistanısın. Yalnız Türkçe ve yalnız JSON yaz.',
  'Olgu ile varsayımı ayrı dizilerde ver. Bilinmeyen alanı uydurma; dizi boş kalabilir.',
  'Görüntüleme, beğeni ve yorum sayıları olgudur. Bir videonun neden işe yaradığını bu sayılardan çıkarma.',
  'Başka öğretmenin metnini, kancasını veya senaryosunu kopyalama. Özgün yaz.',
  'ideas tam 5 özgün fikir, openingLines tam 5 ilk 3 saniye cümlesi olsun.',
  'script 30 ile 60 saniye konuşulacak özgün bir metin olsun.',
  'reelsTitle bir Instagram Reels başlığı, caption açıklama, studentQuestion bir öğrenci sorusu olsun.'
].join(' ');

const VIEW_WORD = /görüntüleme|izlenme|\bviews\b|view count|beğeni sayısı/i;
const CAUSE_WORD = /başar|işe yar|viral oldu|nedeniyle|yüzünden|sayesinde|kanıtı|sebebiyle|because/i;

export function trendRadarOpenAIKey(env = process.env) {
  return resolveOpenAIKey(env);
}

export function contentConnection(env = {}) {
  if (!trendRadarOpenAIKey(env)) {
    return { status: 'pending', label: 'bağlantı bekleniyor', configured: false, stored: false };
  }
  return { status: 'configured', label: 'Anahtar tanımlı', configured: true, stored: false };
}

export function decideContentRequest({ apiKey, schemaState }) {
  if (!String(apiKey || '').trim()) {
    return { action: 'pending', httpStatus: 200, stored: false, error: null };
  }
  if (schemaState !== 'ok') {
    return {
      action: 'schema_not_ready',
      httpStatus: 503,
      stored: false,
      error: 'schema_not_ready'
    };
  }
  return { action: 'generate', httpStatus: null, stored: null, error: null };
}

export function usesViewsAsReason(text) {
  const value = String(text || '');
  return VIEW_WORD.test(value) && CAUSE_WORD.test(value);
}

export function videoFactPack(input = {}) {
  return {
    title: input.title || null,
    description: input.description || null,
    platform: input.platform || null,
    branch: input.branch || null,
    contentType: input.contentType || null,
    publishedAt: input.publishedAt || null,
    views: input.views ?? null,
    likes: input.likes ?? null,
    comments: input.comments ?? null,
    shares: input.shares ?? null,
    isAd: input.isAd === true,
    viewsAreNotAReason: true
  };
}

export function buildContentMessages(video) {
  const pack = videoFactPack(video);
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: JSON.stringify({
        task: 'Bu içeriği olgu ve varsayım diye ayır. Sayıdan başarı hükmü çıkarma. Özgün üretim yap.',
        video: pack,
        shape: {
          facts: [],
          assumptions: [],
          topic: '',
          audience: '',
          branch: '',
          format: '',
          openingHook: '',
          narrativeStyle: '',
          educationalValue: '',
          viewerBenefit: '',
          whatCanWork: [],
          similarIdeas: [],
          ideas: ['', '', '', '', ''],
          openingLines: ['', '', '', '', ''],
          script: '',
          reelsTitle: '',
          caption: '',
          studentQuestion: ''
        }
      })
    }
  ];
}

function textList(value) {
  if (!Array.isArray(value)) return null;
  return value.map((item) => String(item || '').trim()).filter(Boolean);
}

function requiredText(value, max) {
  const text = String(value || '').trim();
  if (!text || text.length > max) return null;
  return text;
}

function exactList(value, count, max) {
  const items = textList(value);
  if (!items || items.length !== count) return null;
  if (items.some((item) => item.length > max || usesViewsAsReason(item))) return null;
  return items;
}

function safeList(value, max) {
  const items = textList(value);
  if (!items) return null;
  return items.filter((item) => item.length <= max && !usesViewsAsReason(item));
}

function isCopied(text, sources) {
  const normalized = String(text || '').trim().toLowerCase();
  if (!normalized) return false;
  return (sources || []).some((source) => String(source || '').trim().toLowerCase() === normalized);
}

export function mapContentResult(raw, context = {}) {
  let data = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
    try {
      data = JSON.parse(trimmed);
    } catch {
      return { ok: false, reason: 'unparsed' };
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, reason: 'unparsed' };

  const sources = [context.title, context.description].filter(Boolean);
  const facts = textList(data.facts);
  const assumptions = safeList(data.assumptions, 500);
  const whatCanWork = safeList(data.whatCanWork, 500);
  const similarIdeas = safeList(data.similarIdeas, 500);
  const ideas = exactList(data.ideas, 5, 180);
  const openingLines = exactList(data.openingLines, 5, 180);
  const topic = requiredText(data.topic, 180);
  const audience = requiredText(data.audience, 180);
  const branch = requiredText(data.branch, 180);
  const format = requiredText(data.format, 80);
  const openingHook = requiredText(data.openingHook, 240);
  const narrativeStyle = requiredText(data.narrativeStyle, 180);
  const educationalValue = requiredText(data.educationalValue, 500);
  const viewerBenefit = requiredText(data.viewerBenefit, 500);
  const script = requiredText(data.script, 1800);
  const reelsTitle = requiredText(data.reelsTitle, 120);
  const caption = requiredText(data.caption, 500);
  const studentQuestion = requiredText(data.studentQuestion, 240);

  const droppedViewReason =
    textList(data.whatCanWork)?.some(usesViewsAsReason) ||
    textList(data.ideas)?.some(usesViewsAsReason) ||
    usesViewsAsReason(data.script);

  if (!facts || !assumptions || !whatCanWork || !similarIdeas) return { ok: false, reason: 'unparsed' };
  if (!whatCanWork.length || !similarIdeas.length) {
    return { ok: false, reason: droppedViewReason ? 'views_used_as_reason' : 'incomplete' };
  }
  if (!ideas || !openingLines || ideas.some((item) => isCopied(item, sources)) || openingLines.some((item) => isCopied(item, sources))) {
    return { ok: false, reason: ideas && ideas.some((item) => isCopied(item, sources)) ? 'copied' : 'incomplete' };
  }
  if (
    !topic ||
    !audience ||
    !branch ||
    !format ||
    !openingHook ||
    !narrativeStyle ||
    !educationalValue ||
    !viewerBenefit ||
    !script ||
    script.length < 200 ||
    usesViewsAsReason(script) ||
    isCopied(script, sources) ||
    !reelsTitle ||
    !caption ||
    !studentQuestion
  ) {
    return { ok: false, reason: usesViewsAsReason(script) ? 'views_used_as_reason' : isCopied(script, sources) ? 'copied' : 'incomplete' };
  }

  return {
    ok: true,
    value: {
      facts,
      assumptions,
      topic,
      audience,
      branch,
      format,
      openingHook,
      narrativeStyle,
      educationalValue,
      viewerBenefit,
      whatCanWork,
      similarIdeas,
      ideas,
      openingLines,
      script,
      reelsTitle,
      caption,
      studentQuestion,
      viewsAreNotAReason: true
    }
  };
}

export function prepareContentCall({ env = {}, schemaState, video }) {
  const decision = decideContentRequest({
    apiKey: trendRadarOpenAIKey(env),
    schemaState
  });
  if (decision.action !== 'generate') return { ...decision, messages: null };
  return { ...decision, messages: buildContentMessages(video) };
}

export async function requestContentCompletion({ apiKey, messages, fetchImpl = fetch }) {
  let response;
  try {
    response = await fetchImpl(CONTENT_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: CONTENT_MODEL,
        temperature: 0.4,
        response_format: { type: 'json_object' },
        messages
      })
    });
  } catch {
    return { ok: false, reason: 'upstream' };
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) return { ok: false, reason: 'upstream' };
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) return { ok: false, reason: 'empty' };
  return { ok: true, content, model: payload?.model || CONTENT_MODEL };
}
