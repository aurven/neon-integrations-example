'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const VARS = ['LINKEDIN_ACCESS_TOKEN', 'LINKEDIN_AUTHOR', 'LINKEDIN_ORG_ID'];
const saved = {};
VARS.forEach((v) => { saved[v] = process.env[v]; delete process.env[v]; });

const connector = require('../../src/connectors/linkedin-connector');
const { resetStoreForTests } = require('../../src/helpers/social/tokens');

const TOKEN = 'SECRET-LI-TOKEN';
let record, saves;

function fakeStore() {
  return {
    getToken: async () => TOKEN,
    getRecord: async () => record,
    saveRecord: async (n, r) => { saves.push([n, r]); record = r; },
    updateExtra: async (n, patch) => { const r = { ...record, extra: { ...(record.extra || {}), ...patch } }; saves.push([n, r]); record = r; },
  };
}

function res(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  };
}

beforeEach(() => { record = { accessToken: TOKEN }; saves = []; resetStoreForTests(fakeStore()); });
afterEach(() => {
  resetStoreForTests(null);
  VARS.forEach((v) => { if (saved[v] === undefined) delete process.env[v]; else process.env[v] = saved[v]; });
  VARS.forEach((v) => { if (saved[v] === undefined) delete process.env[v]; });
});

test('posts text as person resolved from userinfo and caches author', async () => {
  const calls = [];
  const fetchImpl = async (url, o) => {
    calls.push({ url, o });
    if (url.endsWith('/v2/userinfo')) return res(200, { sub: 'abc123' });
    return res(201, {}, { 'x-restli-id': 'urn:li:share:99' });
  };
  const r = await connector.publish('hello', {}, { fetchImpl });
  assert.equal(r.success, true);
  assert.equal(r.postId, 'urn:li:share:99');
  assert.equal(r.postUrl, 'https://www.linkedin.com/feed/update/urn:li:share:99/');
  const post = calls.find((c) => c.url.endsWith('/rest/posts'));
  const body = JSON.parse(post.o.body);
  assert.equal(body.author, 'urn:li:person:abc123');
  assert.equal(body.commentary, 'hello');
  assert.equal(body.visibility, 'PUBLIC');
  assert.equal(body.lifecycleState, 'PUBLISHED');
  assert.deepEqual(body.distribution, { feedDistribution: 'MAIN_FEED' });
  assert.equal(body.content, undefined);
  assert.equal(post.o.headers['LinkedIn-Version'], '202611');
  assert.equal(post.o.headers['X-Restli-Protocol-Version'], '2.0.0');
  assert.equal(post.o.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(saves.length, 1);
  assert.equal(saves[0][1].extra.authorUrn, 'urn:li:person:abc123');

  // second publish uses the cached author: no userinfo call
  calls.length = 0;
  await connector.publish('again', {}, { fetchImpl });
  assert.ok(!calls.some((c) => c.url.endsWith('/v2/userinfo')));
  assert.equal(JSON.parse(calls[0].o.body).author, 'urn:li:person:abc123');
});

test('uses LINKEDIN_AUTHOR when set', async () => {
  process.env.LINKEDIN_AUTHOR = 'urn:li:organization:555';
  const calls = [];
  const fetchImpl = async (url, o) => { calls.push(url); return res(201, {}, { 'x-restli-id': 'urn:li:share:1' }); };
  await connector.publish('hi', {}, { fetchImpl });
  assert.deepEqual(calls, ['https://api.linkedin.com/rest/posts']);
});

test('uses LINKEDIN_ORG_ID when no author', async () => {
  process.env.LINKEDIN_ORG_ID = '777';
  let body;
  const fetchImpl = async (url, o) => { body = JSON.parse(o.body); return res(201, {}, { 'x-restli-id': 'urn:li:share:1' }); };
  await connector.publish('hi', {}, { fetchImpl });
  assert.equal(body.author, 'urn:li:organization:777');
});

test('uploads image then references image urn', async () => {
  process.env.LINKEDIN_AUTHOR = 'urn:li:person:me';
  const calls = [];
  const buffer = Buffer.from('imgbytes');
  const fetchImpl = async (url, o) => {
    calls.push({ url, o });
    if (url.includes('/rest/images?action=initializeUpload')) {
      return res(200, { value: { uploadUrl: 'https://upload.example/u1', image: 'urn:li:image:IMG1' } });
    }
    if (url === 'https://upload.example/u1') return res(201, {});
    return res(201, {}, { 'x-restli-id': 'urn:li:share:2' });
  };
  await connector.publish('pic', { image: { buffer, contentType: 'image/png', alt: 'an alt' } }, { fetchImpl });
  assert.equal(calls.length, 3);
  assert.deepEqual(JSON.parse(calls[0].o.body), { initializeUploadRequest: { owner: 'urn:li:person:me' } });
  assert.equal(calls[1].o.method, 'PUT');
  assert.equal(calls[1].o.body, buffer);
  assert.equal(calls[1].o.headers['Content-Type'], 'image/png');
  assert.deepEqual(JSON.parse(calls[2].o.body).content, { media: { id: 'urn:li:image:IMG1', altText: 'an alt' } });
});

test('error message never contains the access token', async () => {
  process.env.LINKEDIN_AUTHOR = 'urn:li:person:me';
  const fetchImpl = async () => res(401, { message: `Invalid token ${TOKEN}`, });
  await assert.rejects(
    () => connector.publish('x', {}, { fetchImpl }),
    (err) => { assert.ok(!err.message.includes(TOKEN)); assert.match(err.message, /^LinkedIn: /); assert.match(err.message, /token expired/); return true; }
  );
});

test('getStatus configured with access token only', () => {
  assert.equal(connector.getStatus().configured, false);
  process.env.LINKEDIN_ACCESS_TOKEN = 'tok';
  assert.equal(connector.getStatus().configured, true);
});

test('getMetrics returns empty metrics', async () => {
  assert.deepEqual(await connector.getMetrics('urn:li:share:1'), { metrics: {} });
});

test('HTTP 401 gives a re-auth message', async () => {
  const fetchImpl = async (url) => (url.endsWith('/v2/userinfo') ? res(200, { sub: 'a' }) : res(401, {}));
  await assert.rejects(connector.publish('hi', {}, { fetchImpl }), /LinkedIn: token expired — run npm run social:auth -- linkedin/);
});

test('LinkedIn-Version defaults to 202611 and LINKEDIN_VERSION overrides it', async () => {
  const versions = [];
  const fetchImpl = async (url, o) => {
    if (url.endsWith('/v2/userinfo')) return res(200, { sub: 'a' });
    versions.push(o.headers['LinkedIn-Version']);
    return res(201, {}, { 'x-restli-id': 'urn:li:share:1' });
  };
  await connector.publish('hi', {}, { fetchImpl });
  process.env.LINKEDIN_VERSION = '209901';
  try { await connector.publish('hi', {}, { fetchImpl }); } finally { delete process.env.LINKEDIN_VERSION; }
  assert.deepEqual(versions, ['202611', '209901']);
});
