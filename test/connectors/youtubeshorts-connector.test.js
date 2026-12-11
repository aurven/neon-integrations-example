'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { resetStoreForTests } = require('../../src/helpers/social/tokens');

const VARS = ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET', 'YOUTUBE_REFRESH_TOKEN', 'YOUTUBE_PRIVACY'];
const saved = {};
VARS.forEach((v) => { saved[v] = process.env[v]; delete process.env[v]; });

const connector = require('../../src/connectors/youtubeshorts-connector');

const TOKEN = 'SECRET-YT-ACCESS-TOKEN';
const BYTES = Buffer.from('mp4-bytes');
const UPLOAD_URL = 'https://upload.example.com/session?upload_id=SECRETSESSION';

function res(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headers[k.toLowerCase()] || null },
    json: async () => body,
    arrayBuffer: async () => body,
  };
}

beforeEach(() => {
  process.env.YOUTUBE_CLIENT_ID = 'ci';
  process.env.YOUTUBE_CLIENT_SECRET = 'cs';
  process.env.YOUTUBE_REFRESH_TOKEN = 'rt';
  resetStoreForTests({ getToken: async () => TOKEN, getRecord: async () => null, saveRecord: async () => {} });
});
afterEach(() => {
  resetStoreForTests(null);
  VARS.forEach((v) => { if (saved[v] === undefined) delete process.env[v]; else process.env[v] = saved[v]; });
});

const video = { url: 'https://cdn.example.com/v.mp4', articleUrl: 'https://example.com/a' };

function happy(overrides = {}) {
  const calls = [];
  const fetchImpl = async (url, o = {}) => {
    calls.push([url, o]);
    if (url === video.url) return overrides.download ? overrides.download() : res(200, BYTES);
    if (url.includes('googleapis.com/upload/youtube/v3/videos')) {
      return overrides.init ? overrides.init() : res(200, {}, { location: UPLOAD_URL });
    }
    if (url === UPLOAD_URL) return overrides.put ? overrides.put() : res(200, { id: 'VID123' });
    throw new Error(`unexpected ${url}`);
  };
  return { calls, fetchImpl };
}

test('getStatus requires client id, secret, refresh token', () => {
  assert.equal(connector.getStatus().configured, true);
  delete process.env.YOUTUBE_REFRESH_TOKEN;
  assert.equal(connector.getStatus().configured, false);
});

test('resumable init then upload, returns shorts url', async () => {
  const { calls, fetchImpl } = happy();
  const r = await connector.publish('Hello world', { video }, { fetchImpl });
  assert.equal(r.success, true);
  assert.equal(r.postId, 'VID123');
  assert.equal(r.postUrl, 'https://youtube.com/shorts/VID123');
  assert.equal(r.visibility, 'private');
  const [, init] = calls[1];
  assert.equal(calls[1][0], 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(init.headers['X-Upload-Content-Type'], 'video/mp4');
  const body = JSON.parse(init.body);
  assert.equal(body.snippet.title, 'Hello world');
  assert.equal(body.snippet.categoryId, '25');
  assert.equal(body.snippet.description, 'Hello world\n\nhttps://example.com/a #Shorts');
  assert.deepEqual(body.status, { privacyStatus: 'private', selfDeclaredMadeForKids: false });
  const [putUrl, put] = calls[2];
  assert.equal(putUrl, UPLOAD_URL);
  assert.equal(put.method, 'PUT');
  assert.equal(put.headers['Content-Type'], 'video/mp4');
  assert.deepEqual(Buffer.from(put.body), BYTES);
});

test('uses video.title sliced to 100 chars, falls back to text', async () => {
  const h = happy();
  await connector.publish('t'.repeat(150), { video }, { fetchImpl: h.fetchImpl });
  assert.equal(JSON.parse(h.calls[1][1].body).snippet.title.length, 100);
  const h2 = happy();
  await connector.publish('t', { video: { ...video, title: 'x'.repeat(120) } }, { fetchImpl: h2.fetchImpl });
  assert.equal(JSON.parse(h2.calls[1][1].body).snippet.title, 'x'.repeat(100));
});

test('appends #Shorts once', async () => {
  const h = happy();
  await connector.publish('Hi #shorts', { video }, { fetchImpl: h.fetchImpl });
  assert.equal(JSON.parse(h.calls[1][1].body).snippet.description, 'Hi #shorts\n\nhttps://example.com/a');
  const h2 = happy();
  await connector.publish('Hi', { video: { url: video.url } }, { fetchImpl: h2.fetchImpl });
  assert.equal(JSON.parse(h2.calls[1][1].body).snippet.description, 'Hi #Shorts');
});

test('defaults to private, honours configured privacy', async () => {
  process.env.YOUTUBE_PRIVACY = 'unlisted';
  const h = happy();
  const r = await connector.publish('Hi', { video }, { fetchImpl: h.fetchImpl });
  assert.equal(JSON.parse(h.calls[1][1].body).status.privacyStatus, 'unlisted');
  assert.equal(r.visibility, 'unlisted');
});

test('throws without rendered video or on empty download', async () => {
  await assert.rejects(connector.publish('Hi', {}, { fetchImpl: happy().fetchImpl }), /YouTube Shorts: no rendered video/);
  const h = happy({ download: () => res(200, Buffer.alloc(0)) });
  await assert.rejects(connector.publish('Hi', { video }, { fetchImpl: h.fetchImpl }), /YouTube Shorts: empty video/);
});

test('quota error is mapped and sanitized', async () => {
  const h = happy({ init: () => res(403, { error: { message: `leak ${TOKEN}`, errors: [{ reason: 'uploadLimitExceeded', message: 'leak' }] } }) });
  await assert.rejects(connector.publish('Hi', { video }, { fetchImpl: h.fetchImpl }), (e) => {
    assert.equal(e.message, 'YouTube Shorts: daily upload quota reached');
    return true;
  });
});

test('other errors use reason or HTTP status only', async () => {
  const h = happy({ init: () => res(401, { error: { message: `leak ${TOKEN}` } }) });
  await assert.rejects(connector.publish('Hi', { video }, { fetchImpl: h.fetchImpl }), (e) => {
    assert.equal(e.message, 'YouTube Shorts: HTTP 401');
    return true;
  });
  const h2 = happy({ init: () => res(400, { error: { errors: [{ reason: 'invalidTitle' }] } }) });
  await assert.rejects(connector.publish('Hi', { video }, { fetchImpl: h2.fetchImpl }), /^Error: YouTube Shorts: invalidTitle$/);
  const h3 = happy({ put: () => res(500, null) });
  await assert.rejects(connector.publish('Hi', { video }, { fetchImpl: h3.fetchImpl }), (e) => {
    assert.equal(e.message, 'YouTube Shorts: HTTP 500');
    assert.ok(!e.message.includes('SECRETSESSION'));
    return true;
  });
});

test('missing location or missing final id fail clearly', async () => {
  const h = happy({ init: () => res(200, {}, {}) });
  await assert.rejects(connector.publish('Hi', { video }, { fetchImpl: h.fetchImpl }), /YouTube Shorts: no upload url returned/);
  const h2 = happy({ put: () => res(200, {}) });
  await assert.rejects(connector.publish('Hi', { video }, { fetchImpl: h2.fetchImpl }), /YouTube Shorts: upload finished without an id/);
});

test('getMetrics returns empty metrics', async () => {
  assert.deepEqual(await connector.getMetrics(), { metrics: {} });
});

test('title falls back to text when video.title is absent', async () => {
  const h = happy();
  await connector.publish('From text', { video: { url: video.url } }, { fetchImpl: h.fetchImpl });
  assert.equal(JSON.parse(h.calls[1][1].body).snippet.title, 'From text');
});

test('#shortsfeed does not count as #Shorts', async () => {
  const h = happy();
  await connector.publish('Hi #shortsfeed', { video: { url: video.url } }, { fetchImpl: h.fetchImpl });
  assert.equal(JSON.parse(h.calls[1][1].body).snippet.description, 'Hi #shortsfeed #Shorts');
});
