'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const VARS = ['VIMEO_ACCESS_TOKEN', 'VIMEO_PRIVACY'];
const saved = {};
VARS.forEach((v) => { saved[v] = process.env[v]; delete process.env[v]; });

const connector = require('../../src/connectors/vimeo-connector');

const TOKEN = 'SECRET-VIMEO-TOKEN';

function res(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

beforeEach(() => { process.env.VIMEO_ACCESS_TOKEN = TOKEN; delete process.env.VIMEO_PRIVACY; });
afterEach(() => {
  VARS.forEach((v) => { if (saved[v] === undefined) delete process.env[v]; else process.env[v] = saved[v]; });
});

const video = { url: 'https://cdn.example.com/v.mp4', posterUrl: 'https://cdn.example.com/p.jpg', title: 'My title' };

test('pull upload body and returned link', async () => {
  process.env.VIMEO_PRIVACY = 'anybody';
  const calls = [];
  const fetchImpl = async (url, o) => { calls.push([url, o]); return res(201, { uri: '/videos/12345', link: 'https://vimeo.com/12345' }); };
  const out = await connector.publish('Hello world', { video }, { fetchImpl });
  assert.equal(calls.length, 1);
  const [url, o] = calls[0];
  assert.equal(url, 'https://api.vimeo.com/me/videos');
  assert.equal(o.method, 'POST');
  assert.equal(o.headers.Authorization, `bearer ${TOKEN}`);
  assert.equal(o.headers.Accept, 'application/vnd.vimeo.*+json;version=3.4');
  assert.deepEqual(JSON.parse(o.body), {
    upload: { approach: 'pull', link: video.url },
    name: 'My title',
    description: 'Hello world',
    privacy: { view: 'anybody' },
  });
  assert.equal(out.success, true);
  assert.equal(out.postId, '12345');
  assert.equal(out.postUrl, 'https://vimeo.com/12345');
  assert.equal(out.visibility, 'anybody');
});

test('defaults privacy to unlisted and name to first 60 chars of text', async () => {
  const text = 'x'.repeat(100);
  let sent;
  const fetchImpl = async (u, o) => { sent = JSON.parse(o.body); return res(201, { uri: '/videos/9', link: 'https://vimeo.com/9' }); };
  const out = await connector.publish(text, { video: { url: video.url } }, { fetchImpl });
  assert.equal(sent.privacy.view, 'unlisted');
  assert.equal(sent.name, 'x'.repeat(60));
  assert.equal(out.visibility, 'unlisted');
});

test('fails without video', async () => {
  const fetchImpl = async () => { throw new Error('should not be called'); };
  await assert.rejects(() => connector.publish('t', {}, { fetchImpl }), { message: 'Vimeo: no rendered video' });
});

test('errors are sanitized', async () => {
  const bad = async () => res(401, { error: TOKEN });
  await assert.rejects(() => connector.publish('t', { video }, { fetchImpl: bad }), { message: 'Vimeo: HTTP 401' });
  const malformed = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError(`bad ${TOKEN}`); } });
  await assert.rejects(() => connector.publish('t', { video }, { fetchImpl: malformed }), (e) => /^Vimeo: /.test(e.message) && !e.message.includes(TOKEN));
});

test('status and metrics', async () => {
  assert.deepEqual(connector.getStatus(), { configured: true });
  delete process.env.VIMEO_ACCESS_TOKEN;
  assert.equal(connector.getStatus().configured, false);
  assert.deepEqual(await connector.getMetrics(), { metrics: {} });
  assert.equal(connector.platform, 'vimeo');
  assert.equal(connector.displayName, 'Vimeo');
});
