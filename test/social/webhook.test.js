'use strict';
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('../../src/requestHandlers/social-webhook.js');

const ENV = { id: 'e1' };
function fakeReply() {
  const r = { code: 200, body: undefined };
  r.status = (c) => { r.code = c; return r; };
  r.send = (b) => { r.body = b; return r; };
  return r;
}
const req = (o = {}) => ({
  headers: {}, query: {}, body: { model: { data: { id: 'fam-1' } } }, neonEnv: ENV,
  neonAuth: { authenticated: true, role: 'admin' }, ...o,
});
const LIVE = { getArticleState: async () => ({ live: true }), delay: async () => {} };
const tick = () => new Promise((r) => setImmediate(r));

beforeEach(() => h._setDeps(null));
after(() => h._setDeps(null));

test('publish event triggers social publish with familyRef', async () => {
  const calls = [];
  h._setDeps({ clientFor: (env) => ({ env }), ...LIVE, publishNetworks: async (a) => { calls.push(a); } });
  const reply = fakeReply();
  await h.postSocialWebhook(req(), reply);
  await tick();
  assert.equal(reply.code, 200);
  assert.equal(reply.body.action, 'writeback');
  assert.equal(reply.body.payload.status, 'queued');
  assert.equal('Hook' in reply.body.payload, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].familyRef, 'fam-1');
  assert.equal(calls[0].requireLive, false);
  assert.deepEqual(calls[0].neon, { env: ENV });
});

test('missing id returns 400 and does not publish', async () => {
  let called = false;
  h._setDeps({ clientFor: () => ({}), publishNetworks: async () => { called = true; } });
  const reply = fakeReply();
  await h.postSocialWebhook(req({ body: { model: { data: {} } } }), reply);
  await tick();
  assert.equal(reply.code, 400);
  assert.equal(called, false);
});

test('social failure does not fail the webhook response', async () => {
  h._setDeps({ clientFor: () => ({}), ...LIVE, publishNetworks: async () => { throw new Error('boom'); } });
  const origErr = console.error; console.error = () => {};
  try {
    const reply = fakeReply();
    await h.postSocialWebhook(req(), reply);
    await tick();
    assert.equal(reply.code, 200);
    assert.equal(reply.body.payload.status, 'queued');
  } finally { console.error = origErr; }
});

test('unauthenticated is rejected unless legacy', async () => {
  h._setDeps({ clientFor: () => ({}), ...LIVE, publishNetworks: async () => {} });
  const r1 = fakeReply();
  await h.postSocialWebhook(req({ neonAuth: { authenticated: false } }), r1);
  assert.equal(r1.code, 401);
  const r2 = fakeReply();
  await h.postSocialWebhookLegacy(req({ neonAuth: { authenticated: false } }), r2);
  assert.equal(r2.code, 200);
});

test('GET probe', async () => {
  assert.deepEqual(await h.getSocialWebhookHandler(), { status: 'success' });
});

const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };

test('waits for live: retries with delay and publishes once live', async () => {
  const delays = []; let checks = 0; const calls = [];
  h._setDeps({
    clientFor: () => ({}),
    getArticleState: async () => ({ live: ++checks >= 3 }),
    delay: async (ms) => { delays.push(ms); },
    publishNetworks: async (a) => { calls.push(a); }
  });
  await h.postSocialWebhook(req(), fakeReply());
  await settle();
  assert.equal(checks, 3);
  assert.deepEqual(delays, [15000, 15000]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].envId, 'e1');
});

test('never live after 3 checks: logs and skips (both routes)', async () => {
  const origWarn = console.warn; console.warn = () => {};
  try {
    for (const route of ['postSocialWebhook', 'postSocialWebhookLegacy']) {
      let checks = 0; const calls = [];
      h._setDeps({
        clientFor: () => ({}),
        getArticleState: async () => { checks++; return { live: false }; },
        delay: async () => {},
        publishNetworks: async (a) => { calls.push(a); }
      });
      const reply = fakeReply();
      await h[route](req(), reply);
      await settle();
      assert.equal(reply.code, 200);
      assert.equal(checks, 3, route);
      assert.equal(calls.length, 0, route);
    }
  } finally { console.warn = origWarn; }
});

test('model with publishInfos: live decided from it, search not consulted', async () => {
  const calls = []; let searched = 0;
  h._setDeps({ clientFor: () => ({}), getArticleState: async () => { searched++; return { live: false }; }, delay: async () => {}, publishNetworks: async (a) => { calls.push(a); } });
  await h.postSocialWebhook(req({ body: { model: { data: { id: 'fam-1', publishInfos: { S: { liveTsVersion: 4 } } } } } }), fakeReply());
  await tick();
  assert.equal(calls.length, 1);
  assert.equal(searched, 0);
});

test('model with staged-only publishInfos is skipped without search', async () => {
  const calls = []; let searched = 0;
  h._setDeps({ clientFor: () => ({}), getArticleState: async () => { searched++; return { live: true }; }, delay: async () => {}, publishNetworks: async (a) => { calls.push(a); } });
  await h.postSocialWebhook(req({ body: { model: { data: { id: 'fam-1', publishInfos: { S: { stageTs: 1, liveTsVersion: -10 } } } } } }), fakeReply());
  await tick();
  assert.equal(calls.length, 0);
  assert.equal(searched, 0);
});

test('model without publishInfos falls back to search-based waitUntilLive', async () => {
  const calls = []; let searched = 0;
  h._setDeps({ clientFor: () => ({}), getArticleState: async () => { searched++; return { live: true }; }, delay: async () => {}, publishNetworks: async (a) => { calls.push(a); } });
  await h.postSocialWebhook(req(), fakeReply());
  await tick();
  assert.equal(calls.length, 1);
  assert.equal(searched, 1);
});
