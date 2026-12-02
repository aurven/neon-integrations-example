'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { transistorProxyUrl } = require('../../src/helpers/transistor/panel-proxy.js');

test('allows listing shows and episodes with whitelisted params', () => {
  assert.strictEqual(transistorProxyUrl('v1/shows', { 'pagination[per]': '50' }),
    'https://api.transistor.fm/v1/shows?pagination%5Bper%5D=50');
  assert.strictEqual(
    transistorProxyUrl('v1/episodes', { show_id: '123', query: 'ai news', status: 'published', apikey: 'x', 'fields[episode][]': 'title' }),
    'https://api.transistor.fm/v1/episodes?show_id=123&query=ai+news&status=published');
});

test('allows reading a single show or episode', () => {
  assert.strictEqual(transistorProxyUrl('/v1/episodes/42/'), 'https://api.transistor.fm/v1/episodes/42');
  assert.strictEqual(transistorProxyUrl('v1/shows/my-show'), 'https://api.transistor.fm/v1/shows/my-show');
});

test('rejects write and other endpoints', () => {
  for (const p of ['v1/episodes/42/publish', 'v1/episodes/authorize_upload', 'v1/subscribers', 'v1/analytics/1', '../v1/shows', 'v1/shows/../episodes', '']) {
    assert.strictEqual(transistorProxyUrl(p), null, p);
  }
});

test('clamps page size', () => {
  assert.match(transistorProxyUrl('v1/episodes', { 'pagination[per]': '1000' }), /pagination%5Bper%5D=50$/);
  assert.match(transistorProxyUrl('v1/episodes', { 'pagination[per]': 'abc' }), /pagination%5Bper%5D=10$/);
});
