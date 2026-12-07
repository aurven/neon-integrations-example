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
const tick = () => new Promise((r) => setImmediate(r));

beforeEach(() => h._setDeps(null));
after(() => h._setDeps(null));

test('publish event triggers social publish with familyRef', async () => {
  const calls = [];
  h._setDeps({ clientFor: (env) => ({ env }), publishNetworks: async (a) => { calls.push(a); } });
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
  h._setDeps({ clientFor: () => ({}), publishNetworks: async () => { throw new Error('boom'); } });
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
  h._setDeps({ clientFor: () => ({}), publishNetworks: async () => {} });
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
