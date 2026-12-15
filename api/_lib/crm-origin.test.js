import test from 'node:test';
import assert from 'node:assert/strict';
import { originFromSource, parseOriginFilter, LEAD_ORIGINS } from './crm-origin.js';

test('crm-origin: yorum kaynaklı sohbet PDF/yorum grubuna düşer', () => {
  assert.equal(originFromSource({ source: 'instagram_comment', source_type: 'organic_dm' }), 'comment');
  assert.equal(originFromSource({ source_type: 'post_comment', source_platform: 'instagram' }), 'comment');
  assert.equal(originFromSource({ source: 'facebook_comment' }), 'comment');
});

test('crm-origin: reklam izleri (IG ve WhatsApp) reklam sayılır', () => {
  assert.equal(originFromSource({ source: 'instagram_ad', source_type: 'ad_dm', ad_id: '1' }), 'ad');
  assert.equal(originFromSource({ source: 'ad', ctwa_clid: 'x', headline: 'h' }), 'ad');
  assert.equal(originFromSource({ ads_context_data: { ad_title: 't' } }), 'ad');
  assert.equal(originFromSource({ source_type: 'instagram_ad' }), 'ad');
});

test('crm-origin: iz yoksa normal mesaj', () => {
  assert.equal(originFromSource(null), 'organic');
  assert.equal(originFromSource({}), 'organic');
  assert.equal(originFromSource({ source_type: 'organic_dm', source_platform: 'instagram' }), 'organic');
});

test('crm-origin: süzgeç yalnız bilinen değerleri kabul eder', () => {
  assert.equal(parseOriginFilter('comment'), 'comment');
  assert.equal(parseOriginFilter(' ad '), 'ad');
  assert.equal(parseOriginFilter(''), '');
  assert.equal(parseOriginFilter("x' or 1=1"), '');
  assert.equal(parseOriginFilter('other'), '');
  assert.equal(parseOriginFilter('other', LEAD_ORIGINS), 'other');
});
