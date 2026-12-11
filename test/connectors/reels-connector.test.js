'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const VARS = ['INSTAGRAM_ACCOUNT_ID', 'INSTAGRAM_ACCESS_TOKEN'];
const saved = {};
VARS.forEach((v) => { saved[v] = process.env[v]; });

const connector = require('../../src/connectors/reels-connector');
const { resetStoreForTests } = require('../../src/helpers/social/tokens');

const TOKEN = 'SECRET-IG-TOKEN';

function res(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

beforeEach(() => {
  process.env.INSTAGRAM_ACCOUNT_ID = 'acc1';
  delete process.env.INSTAGRAM_ACCESS_TOKEN;
  resetStoreForTests({ getToken: async () => TOKEN, getRecord: async () => null, saveRecord: async () => {} });
});
afterEach(() => {
  resetStoreForTests(null);
  VARS.forEach((v) => { if (saved[v] === undefined) delete process.env[v]; else process.env[v] = saved[v]; });
});

test('has connector interface', () => {
  assert.equal(connector.platform, 'reels');
  assert.equal(connector.displayName, 'Instagram Reels');
  assert.equal(connector.requiresImage, false);
  assert.equal(typeof connector.getStatus, 'function');
});

test('creates REELS container, polls, publishes, returns permalink', async () => {
  const calls = [];
  let polls = 0;
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (url.endsWith('/acc1/media')) return res(200, { id: 'c1' });
    if (url.includes('/c1?')) return res(200, { status_code: ++polls < 2 ? 'IN_PROGRESS' : 'FINISHED' });
    if (url.endsWith('/acc1/media_publish')) return res(200, { id: 'm1' });
    if (url.includes('/m1?')) return res(200, { permalink: 'https://www.instagram.com/reel/abc/' });
    throw new Error('unexpected ' + url);
  };
  const sleeps = [];
  const out = await connector.publish('hello', { video: { url: 'https://v/x.mp4', posterUrl: 'https://v/p.jpg' } },
    { fetchImpl, sleep: async (ms) => { sleeps.push(ms); } });
  assert.equal(out.success, true);
  assert.equal(out.postId, 'm1');
  assert.equal(out.postUrl, 'https://www.instagram.com/reel/abc/');
  assert.deepEqual(sleeps, [5000, 5000]);
  const body = new URLSearchParams(calls[0].opts.body);
  assert.equal(calls[0].opts.method, 'POST');
  assert.equal(body.get('media_type'), 'REELS');
  assert.equal(body.get('video_url'), 'https://v/x.mp4');
  assert.equal(body.get('caption'), 'hello');
  assert.equal(body.get('cover_url'), 'https://v/p.jpg');
  assert.equal(body.get('share_to_feed'), 'true');
  assert.equal(body.get('access_token'), TOKEN);
  const pub = new URLSearchParams(calls.find((c) => c.url.endsWith('/media_publish')).opts.body);
  assert.equal(pub.get('creation_id'), 'c1');
});

test('ERROR status throws readable message', async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith('/acc1/media')) return res(200, { id: 'c1' });
    return res(200, { status_code: 'ERROR' });
  };
  await assert.rejects(
    connector.publish('t', { video: { url: 'https://v/x.mp4' } }, { fetchImpl, sleep: async () => {} }),
    (e) => { assert.match(e.message, /^Instagram Reels: video processing failed/); assert.ok(!e.message.includes(TOKEN)); return true; });
});

test('times out after 5 minutes', async () => {
  let t = 0;
  const fetchImpl = async (url) => {
    if (url.endsWith('/acc1/media')) return res(200, { id: 'c1' });
    return res(200, { status_code: 'IN_PROGRESS' });
  };
  await assert.rejects(
    connector.publish('t', { video: { url: 'https://v/x.mp4' } },
      { fetchImpl, now: () => t, sleep: async (ms) => { t += ms; } }),
    /^Error: Instagram Reels: video processing timed out$/);
});

test('throws without rendered video', async () => {
  await assert.rejects(connector.publish('t', {}, { fetchImpl: async () => { throw new Error('no'); } }),
    /Instagram Reels: no rendered video/);
});

test('provider error is sanitized', async () => {
  const fetchImpl = async () => res(400, { error: { type: 'OAuthException', code: 190, message: 'token ' + TOKEN } });
  await assert.rejects(
    connector.publish('t', { video: { url: 'https://v/x.mp4' } }, { fetchImpl, sleep: async () => {} }),
    (e) => { assert.match(e.message, /^Instagram Reels: OAuthException 190$/); return true; });
});

test('getMetrics returns empty metrics', async () => {
  assert.deepEqual(await connector.getMetrics('m1'), { metrics: {} });
});

test('falls back to the Instagram home URL when no permalink is returned', async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith('/acc1/media')) return res(200, { id: 'c1' });
    if (url.includes('/c1?')) return res(200, { status_code: 'FINISHED' });
    if (url.endsWith('/acc1/media_publish')) return res(200, { id: 'm1' });
    if (url.includes('/m1?')) return res(200, {});
    throw new Error('unexpected ' + url);
  };
  const out = await connector.publish('hello', { video: { url: 'https://v/x.mp4' } }, { fetchImpl, sleep: async () => {} });
  assert.equal(out.postUrl, 'https://www.instagram.com/');
});
