import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContentMessages,
  contentConnection,
  decideContentRequest,
  mapContentResult,
  prepareContentCall,
  requestContentCompletion,
  trendRadarOpenAIKey,
  usesViewsAsReason,
  videoFactPack
} from './content.js';

function script() {
  return (
    'Üçgende açıyı tahtaya değil, kapıya yaslanmış bir cetvelle anlatıyorum. ' +
    'Öğrenci önce kendi tahmini söylüyor, sonra birlikte ölçüyoruz. ' +
    'Son cümlede yarınki tek soruyu bırakıyorum ve cevabı yorumda istemiyorum, derste istiyorum.'
  );
}

function validPayload(extra = {}) {
  return {
    facts: ['Başlık: Üçgende açı', 'Görüntüleme: 100000'],
    assumptions: ['Öğrenci tahmini merak uyandırabilir.'],
    topic: 'Üçgende açı',
    audience: 'Lise öğrencisi',
    branch: 'Lise matematik',
    format: 'Reels',
    openingHook: 'Bu kapı bir üçgen.',
    narrativeStyle: 'Soru-cevap',
    educationalValue: 'Açı toplamını ölçerek görür.',
    viewerBenefit: 'Bir soru tipi çözülür.',
    whatCanWork: ['İlk cümlede somut nesne kullanmak.'],
    similarIdeas: ['Cetvelle sınıf kapısını ölçmek.'],
    ideas: ['Kapı üçgeni', 'Cetvel tahmini', 'Eksik açı', 'Yarınki tek soru', 'Sınıf eşiği'],
    openingLines: ['Bu kapı üçgen.', 'Cetveli eğ.', 'Açıyı tahmin et.', 'Bir köşe eksik.', 'Yarın tek soru.'],
    script: script(),
    reelsTitle: 'Kapıdaki üçgen',
    caption: 'Açıyı kapıda ölçüyoruz.',
    studentQuestion: 'Eksik açı kaç derecedir?',
    ...extra
  };
}

describe('anahtar yoksa çağrı ve kayıt yok', () => {
  it('OPENAI_API_KEY boşsa bağlantı bekler', () => {
    const env = { OPEN_API_KEY: 'baska-anahtar', OPENAI_API_KEY: '  ' };
    assert.equal(trendRadarOpenAIKey(env), '');
    assert.equal(contentConnection(env).status, 'pending');
    assert.equal(contentConnection(env).label, 'bağlantı bekleniyor');
    assert.equal(contentConnection(env).stored, false);
  });

  it('şema hazır olsa bile anahtar yokken fetch çağrılmaz', async () => {
    let called = false;
    const prepared = prepareContentCall({
      env: {},
      schemaState: 'ok',
      video: { title: 'Konu' }
    });
    assert.equal(prepared.action, 'pending');
    assert.equal(prepared.stored, false);
    assert.equal(prepared.messages, null);
    if (prepared.action === 'generate') {
      called = true;
      await requestContentCompletion({ apiKey: 'x', messages: prepared.messages, fetchImpl: async () => {
        throw new Error('should not fetch');
      } });
    }
    assert.equal(called, false);
  });

  it('anahtar varken şema yoksa kayıt yok', () => {
    const decision = decideContentRequest({ apiKey: 'sk-test', schemaState: 'not_ready' });
    assert.equal(decision.action, 'schema_not_ready');
    assert.equal(decision.httpStatus, 503);
    assert.equal(decision.stored, false);
  });
});

describe('sonuç eşlemesi uydurma yapmaz', () => {
  it('olguyu varsayımdan ayırır ve beş fikri olduğu gibi alır', () => {
    const mapped = mapContentResult(JSON.stringify(validPayload()), { title: 'Üçgende açı' });
    assert.equal(mapped.ok, true);
    assert.deepEqual(mapped.value.facts, ['Başlık: Üçgende açı', 'Görüntüleme: 100000']);
    assert.equal(mapped.value.assumptions[0].includes('görüntüleme'), false);
    assert.equal(mapped.value.ideas.length, 5);
    assert.equal(mapped.value.openingLines.length, 5);
    assert.equal(mapped.value.viewsAreNotAReason, true);
    assert.equal(mapped.value.studentQuestion, 'Eksik açı kaç derecedir?');
  });

  it('dört fikri beşe tamamlamaz', () => {
    const payload = validPayload();
    payload.ideas = payload.ideas.slice(0, 4);
    const mapped = mapContentResult(payload);
    assert.equal(mapped.ok, false);
    assert.equal(mapped.reason, 'incomplete');
    assert.equal(mapped.value, undefined);
  });

  it('görüntüleme sayısını başarı nedeni saymaz', () => {
    const payload = validPayload({
      whatCanWork: ['100.000 görüntüleme olduğu için başarılı.']
    });
    const mapped = mapContentResult(payload);
    assert.equal(usesViewsAsReason(payload.whatCanWork[0]), true);
    assert.equal(mapped.ok, false);
    assert.equal(mapped.reason, 'views_used_as_reason');
  });

  it('başka metnin aynısını fikir diye kabul etmez', () => {
    const payload = validPayload();
    payload.ideas[0] = 'Üçgende açı';
    const mapped = mapContentResult(payload, { title: 'Üçgende açı' });
    assert.equal(mapped.ok, false);
    assert.equal(mapped.reason, 'copied');
  });

  it('istek metni kopyalamayı ve sayıdan hüküm çıkarmayı yasaklar', () => {
    const messages = buildContentMessages({
      title: 'Konu',
      views: 100000,
      likes: null
    });
    const system = messages[0].content;
    assert.match(system, /kopyalama/);
    assert.match(system, /neden işe yaradığını bu sayılardan çıkarma/);
    const user = JSON.parse(messages[1].content);
    assert.equal(user.video.views, 100000);
    assert.equal(user.video.likes, null);
    assert.equal(user.video.viewsAreNotAReason, true);
    assert.equal(videoFactPack({ views: null }).views, null);
  });
});

describe('model çağrısı anahtarı gövdeye koymaz', () => {
  it('yalnız yetki başlığında taşır', async () => {
    let body = '';
    const result = await requestContentCompletion({
      apiKey: 'sk-gizli',
      messages: buildContentMessages({ title: 'Konu' }),
      fetchImpl: async (_url, options) => {
        body = options.body;
        assert.equal(options.headers.Authorization, 'Bearer sk-gizli');
        return {
          ok: true,
          json: async () => ({ choices: [{ message: { content: JSON.stringify(validPayload()) } }] })
        };
      }
    });
    assert.equal(result.ok, true);
    assert.equal(body.includes('sk-gizli'), false);
    assert.equal(JSON.parse(body).model, 'gpt-4o-mini');
  });
});
