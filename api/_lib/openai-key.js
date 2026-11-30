/**
 * Uygulamanın sunucu OpenAI anahtarı.
 * Önce OPENAI_API_KEY, boşsa OPEN_API_KEY.
 * Tarayıcı BYOK anahtarı okunmaz. Değer istemciye gönderilmez.
 */
export function resolveOpenAIKey(env = process.env) {
  return String(env?.OPENAI_API_KEY || env?.OPEN_API_KEY || '').trim();
}
