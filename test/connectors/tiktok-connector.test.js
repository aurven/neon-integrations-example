'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { resetStoreForTests } = require('../../src/helpers/social/tokens');

const VARS = ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET', 'TIKTOK_REFRESH_TOKEN', 'TIKTOK_PRIVACY', 'TIKTOK_PULL_FROM_URL'];
const saved = {};
VARS.forEach((v) => { saved[v] = process.env[v]; delete process.env[v]; });

const connector = require('../../src/connectors/tiktok-connector');

const TOKEN = 'SECRET-TIKTOK-ACCESS-TOKEN';
const MB = 1024 * 1024;
let record;
let saved_records;

function res(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, arrayBuffer: async () => body };
}
const ok = (data) => res(200, { data, error: { code: 'ok', message: '' } });

beforeEach(() => {
  process.env.TIKTOK_CLIENT_KEY = 'ck';
  process.env.TIKTOK_CLIENT_SECRET = 'cs';
  process.env.TIKTOK_REFRESH_TOKEN = 'rt';
  record = { refreshToken: 'rt', extra: { keep: 1 } };
  saved_records = [];
  resetStoreForTests({
    getToken: async () => TOKEN,
    getRecord: async () => record,
    saveRecord: async (n, r) => { saved_records.push([n, r]); record = r; },
    updateExtra: async (n, patch) => { saved_records.push([n, { ...record, extra: { ...record.extra, ...patch } }]); record = saved_records[saved_records.length - 1][1]; },
  });
});
afterEach(() => {
  resetStoreForTests(null);
  VARS.forEach((v) => { if (saved[v] === undefined) delete process.env[v]; else process.env[v] = saved[v]; });
});

const video = { url: 'https://cdn.example.com/v.mp4' };
const noSleep = { sleep: async () => {}, now: () => 0 };

function router(handlers) {
  const calls = [];
  const fetchImpl = async (url, o = {}) => {
    calls.push([url, o]);
    for (const [match, fn] of handlers) if (url.includes(match)) return fn(url, o, calls);
    throw new Error(`unexpected ${url}`);
  };
  return { calls, fetchImpl };
}

test('getStatus requires key, secret, refresh token', () => {
  assert.equal(connector.getStatus().configured, true);
  delete process.env.TIKTOK_REFRESH_TOKEN;
  assert.equal(connector.getStatus().configured, false);
});

test('chunkPlan single chunk up to 64 MB', () => {
  assert.deepEqual(connector.chunkPlan(5), { chunkSize: 5, totalChunkCount: 1, ranges: [[0, 4]] });
  assert.equal(connector.chunkPlan(64 * MB).totalChunkCount, 1);
});

test('chunking for 70 MB uses 10 MB chunks', () => {
  const p = connector.chunkPlan(70 * MB);
  assert.equal(p.chunkSize, 10 * MB);
  assert.equal(p.totalChunkCount, 7);
  assert.deepEqual(p.ranges[0], [0, 10 * MB - 1]);
  assert.deepEqual(p.ranges[6], [60 * MB, 70 * MB - 1]);
  const q = connector.chunkPlan(75 * MB + 5);
  assert.equal(q.totalChunkCount, 7);
  assert.deepEqual(q.ranges[6], [60 * MB, 75 * MB + 4]);
});

test('file upload single chunk then completes', async () => {
  const bytes = new Uint8Array([1, 2, 3, 4, 5]).buffer;
  let polls = 0;
  const { calls, fetchImpl } = router([
    ['v.mp4', () => res(200, bytes)],
    ['/video/init/', () => ok({ publish_id: 'p1', upload_url: 'https://upload.tiktok.example/u?x=1' })],
    ['upload.tiktok.example', () => res(201, {})],
    ['/status/fetch/', () => ok({ status: ++polls < 2 ? 'PROCESSING_UPLOAD' : 'PUBLISH_COMPLETE' })],
    ['/user/info/', () => ok({ user: { username: 'neonuser' } })],
  ]);
  const out = await connector.publish('Hello', { video }, { fetchImpl, ...noSleep });
  const init = calls.find(([u]) => u.includes('/video/init/'));
  assert.equal(init[1].headers.Authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(JSON.parse(init[1].body), {
    post_info: { title: 'Hello', privacy_level: 'SELF_ONLY' },
    source_info: { source: 'FILE_UPLOAD', video_size: 5, chunk_size: 5, total_chunk_count: 1 },
  });
  const put = calls.find(([u]) => u.includes('upload.tiktok.example'));
  assert.equal(put[1].method, 'PUT');
  assert.equal(put[1].headers['Content-Range'], 'bytes 0-4/5');
  assert.equal(put[1].headers['Content-Type'], 'video/mp4');
  assert.equal(polls, 2);
  assert.equal(out.success, true);
  assert.equal(out.postId, 'p1');
  assert.equal(out.postUrl, 'https://www.tiktok.com/@neonuser');
  assert.equal(out.visibility, 'SELF_ONLY');
  assert.equal(saved_records.length, 1);
  assert.deepEqual(saved_records[0][1].extra, { keep: 1, username: 'neonuser' });
});

test('pull from url when enabled', async () => {
  process.env.TIKTOK_PULL_FROM_URL = 'true';
  process.env.TIKTOK_PRIVACY = 'PUBLIC_TO_EVERYONE';
  record.extra.username = 'cached';
  const { calls, fetchImpl } = router([
    ['/video/init/', () => ok({ publish_id: 'p2' })],
    ['/status/fetch/', () => ok({ status: 'PUBLISH_COMPLETE' })],
  ]);
  const out = await connector.publish('x'.repeat(3000), { video }, { fetchImpl, ...noSleep });
  const body = JSON.parse(calls[0][1].body);
  assert.deepEqual(body.source_info, { source: 'PULL_FROM_URL', video_url: video.url });
  assert.equal(body.post_info.title.length, 2200);
  assert.equal(body.post_info.privacy_level, 'PUBLIC_TO_EVERYONE');
  assert.equal(calls.some(([u]) => u.includes('/user/info/')), false);
  assert.equal(out.postUrl, 'https://www.tiktok.com/@cached');
});

test('maps unaudited error', async () => {
  process.env.TIKTOK_PULL_FROM_URL = 'true';
  const { fetchImpl } = router([
    ['/video/init/', () => res(403, { error: { code: 'unaudited_client_can_only_post_to_private_accounts', message: 'secret msg' } })],
  ]);
  await assert.rejects(
    connector.publish('t', { video }, { fetchImpl, ...noSleep }),
    { message: 'TikTok: unaudited app — set the account to private and use TIKTOK_PRIVACY=SELF_ONLY' }
  );
});

test('maps expired token error', async () => {
  process.env.TIKTOK_PULL_FROM_URL = 'true';
  const { fetchImpl } = router([['/video/init/', () => res(401, { error: { code: 'access_token_invalid' } })]]);
  await assert.rejects(
    connector.publish('t', { video }, { fetchImpl, ...noSleep }),
    { message: 'TikTok: token expired — run npm run social:auth -- tiktok' }
  );
});

test('FAILED status throws reason', async () => {
  process.env.TIKTOK_PULL_FROM_URL = 'true';
  const { fetchImpl } = router([
    ['/video/init/', () => ok({ publish_id: 'p3' })],
    ['/status/fetch/', () => ok({ status: 'FAILED', fail_reason: 'file_format_check_failed' })],
  ]);
  await assert.rejects(connector.publish('t', { video }, { fetchImpl, ...noSleep }), { message: 'TikTok: file_format_check_failed' });
});

test('poll times out after 3 minutes', async () => {
  process.env.TIKTOK_PULL_FROM_URL = 'true';
  let t = 0;
  const { fetchImpl } = router([
    ['/video/init/', () => ok({ publish_id: 'p4' })],
    ['/status/fetch/', () => ok({ status: 'PROCESSING_DOWNLOAD' })],
  ]);
  await assert.rejects(
    connector.publish('t', { video }, { fetchImpl, sleep: async (ms) => { t += ms; }, now: () => t }),
    { message: 'TikTok: publish timed out' }
  );
});

test('error message never contains the access token', async () => {
  process.env.TIKTOK_PULL_FROM_URL = 'true';
  const f1 = async () => { throw Object.assign(new Error(`boom ${TOKEN}`), { code: 'ECONNRESET' }); };
  await assert.rejects(connector.publish('t', { video }, { fetchImpl: f1, ...noSleep }), (e) => {
    assert.ok(!e.message.includes(TOKEN));
    return true;
  });
  const f2 = async () => res(500, { error: { code: 'x', message: `bad ${TOKEN}`, log_id: TOKEN } });
  await assert.rejects(connector.publish('t', { video }, { fetchImpl: f2, ...noSleep }), (e) => {
    assert.ok(!e.message.includes(TOKEN));
    return true;
  });
});

test('getMetrics is empty', async () => {
  assert.deepEqual(await connector.getMetrics('p'), { metrics: {} });
});

test('empty downloaded video fails before any API call', async () => {
  const { calls, fetchImpl } = router([
    ['v.mp4', () => ({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0) })],
  ]);
  await assert.rejects(connector.publish('Hello', { video }, { fetchImpl, ...noSleep }), /^Error: TikTok: empty video$/);
  assert.equal(calls.length, 1);
});
