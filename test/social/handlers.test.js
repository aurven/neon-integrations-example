'use strict';
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('../../src/requestHandlers/social-suite.js');

const ENV = { id: 'e1' };
function fakeReply() {
  const r = { code: 200, body: undefined };
  r.status = (c) => { r.code = c; return r; };
  r.send = (b) => { r.body = b; return r; };
  r.setCookie = () => r;
  return r;
}
const req = (o = {}) => ({ headers: {}, query: {}, body: {}, neonEnv: ENV, neonAuth: { authenticated: true, apikey: 'k', role: 'admin' }, ...o });
const NETS = ['bluesky', 'twitter', 'threads', 'instagram', 'facebook', 'linkedin', 'tiktok', 'youtubeshorts', 'reels', 'vimeo'];

beforeEach(() => { h._resetForTest(); h._setDeps(null); });
after(() => { h._resetForTest(); h._setDeps(null); });

test('voices lists five', async () => {
  const reply = fakeReply();
  await h.getVoices(req(), reply);
  assert.equal(reply.body.voices.length, 5);
  assert.deepEqual(Object.keys(reply.body.voices[0]).sort(), ['description', 'id', 'label']);
});

test('networks returns all ten in order', async () => {
  const reply = fakeReply();
  await h.getNetworks(req(), reply);
  assert.deepEqual(reply.body.networks.map((n) => n.platform), NETS);
  assert.equal(reply.body.networks[3].requiresImage, true);
  assert.equal(reply.body.networks[0].maxLength, 300);
  assert.equal(reply.body.networks[0].kind, 'text');
  assert.equal(reply.body.networks[7].kind, 'video');
  assert.equal(reply.body.networks[7].titleMaxLength, 100);
  for (const n of reply.body.networks) assert.ok(['live', 'simulated'].includes(n.mode));
});

test('state 400 without familyRef', async () => {
  const reply = fakeReply();
  await h.getState(req(), reply);
  assert.equal(reply.code, 400);
  assert.deepEqual(reply.body, { error: 'familyRef required' });
});

test('401 without neonEnv', async () => {
  const reply = fakeReply();
  await h.getState(req({ neonEnv: null, query: { familyRef: 'x' } }), reply);
  assert.equal(reply.code, 401);
  assert.deepEqual(reply.body, { error: 'No Neon environment' });
});

test('state reads article and metadata through the env client', async () => {
  h._setDeps({
    clientFor: () => ({ getNodeMetadata: async () => '<ObjectMetadata/>' }),
    getArticleState: async () => ({ live: true, url: 'https://x/a', article: { title: 'T', imageUrl: '/neon/api/i' } })
  });
  const reply = fakeReply();
  await h.getState(req({ query: { familyRef: 'f1' } }), reply);
  assert.equal(reply.code, 200);
  assert.deepEqual(reply.body, { live: true, url: 'https://x/a', article: { title: 'T', imageUrl: '/neon/api/i', images: [] }, draft: {}, hook: {}, video: null });
});

test('publish refuses when not live (409 body)', async () => {
  h._setDeps({
    clientFor: () => ({}),
    publishNetworks: async () => { throw Object.assign(new Error('ARTICLE_NOT_LIVE'), { statusCode: 409 }); }
  });
  const reply = fakeReply();
  await h.postPublish(req({ body: { familyRef: 'f1' } }), reply);
  assert.equal(reply.code, 409);
  assert.deepEqual(reply.body, { error: 'ARTICLE_NOT_LIVE' });
});

test('generate demo works without neon', async () => {
  let seen;
  h._setDeps({
    clientFor: () => { throw new Error('no neon in demo'); },
    generateDrafts: async (args) => { seen = args; return { drafts: { bluesky: { text: 'hi' } }, errors: {} }; }
  });
  const reply = fakeReply();
  await h.postGenerate(req({ neonEnv: null, query: { demo: 'true' }, body: { familyRef: 'demo', voice: 'newsroom', networks: ['bluesky'] } }), reply);
  assert.equal(reply.code, 200);
  assert.deepEqual(reply.body, { drafts: { bluesky: { text: 'hi' } }, errors: {} });
  assert.equal(seen.articleUrl, 'https://example.invalid/demo-article');
  assert.ok(seen.article.title);
});

test('generate rejects unknown network', async () => {
  const reply = fakeReply();
  await h.postGenerate(req({ query: { demo: 'true' }, body: { familyRef: 'demo', networks: ['myspace'] } }), reply);
  assert.equal(reply.code, 400);
  assert.deepEqual(reply.body, { error: 'Unknown network' });
});

test('regenerate returns draft, 502 on failure', async () => {
  h._setDeps({ generateDrafts: async () => ({ drafts: { twitter: { text: 'x' } }, errors: {} }) });
  let reply = fakeReply();
  await h.postRegenerate(req({ query: { demo: 'true' }, body: { familyRef: 'demo', network: 'twitter', voice: 'newsroom' } }), reply);
  assert.deepEqual(reply.body, { draft: { text: 'x' } });
  h._setDeps({ generateDrafts: async () => ({ drafts: {}, errors: { twitter: 'AI down' } }) });
  reply = fakeReply();
  await h.postRegenerate(req({ query: { demo: 'true' }, body: { familyRef: 'demo', network: 'twitter' } }), reply);
  assert.equal(reply.code, 502);
  assert.deepEqual(reply.body, { error: 'Upstream error' });
});

test('validate composes text', async () => {
  const reply = fakeReply();
  await h.postValidate(req({ body: { network: 'bluesky', draft: { text: 'Hello', hashtags: ['news'] } } }), reply);
  assert.deepEqual(reply.body, { ok: true, errors: [], composed: 'Hello\n\n#news' });
  const bad = fakeReply();
  await h.postValidate(req({ body: { network: 'nope', draft: {} } }), bad);
  assert.equal(bad.code, 400);
});

test('demo draft save, publish (simulated) and metrics refresh', async () => {
  const q = { demo: 'true' };
  let reply = fakeReply();
  await h.putDraft(req({ query: q, body: { familyRef: 'demo', draft: { bluesky: { enabled: true, text: 'Hi', hashtags: [] }, twitter: { enabled: false, text: 'No' } } } }), reply);
  assert.equal(reply.body.draft.bluesky.text, 'Hi');
  reply = fakeReply();
  await h.postPublish(req({ query: q, body: { familyRef: 'demo' } }), reply);
  assert.equal(reply.body.hook.bluesky.status, 'posted');
  assert.equal(reply.body.hook.bluesky.simulated, true);
  assert.equal(reply.body.hook.twitter, undefined);
  reply = fakeReply();
  await h.postMetricsRefresh(req({ query: q, body: { familyRef: 'demo' } }), reply);
  assert.equal(reply.body.hook.bluesky.metrics.length, 1);
  reply = fakeReply();
  await h.getState(req({ query: { demo: 'true', familyRef: 'demo' } }), reply);
  assert.equal(reply.body.live, true);
  assert.equal(reply.body.hook.bluesky.status, 'posted');
});

test('draft PUT goes through updateSocial and rejects unknown network', async () => {
  let xml = '<ObjectMetadata><General/></ObjectMetadata>';
  h._setDeps({ clientFor: () => ({ getNodeMetadata: async () => xml, updateNodeMetadata: async (_r, x) => { xml = x; return true; } }) });
  let reply = fakeReply();
  await h.putDraft(req({ body: { familyRef: 'f', draft: { foo: {} } } }), reply);
  assert.equal(reply.code, 400);
  reply = fakeReply();
  await h.putDraft(req({ body: { familyRef: 'f', draft: { bluesky: { enabled: true, text: 'Saved' } } } }), reply);
  assert.equal(reply.code, 200);
  assert.equal(reply.body.draft.bluesky.text, 'Saved');
});

test('demo networks are all simulated', async () => {
  const reply = fakeReply();
  await h.getNetworks(req({ query: { demo: 'true' } }), reply);
  assert.equal(reply.body.networks.length, 10);
  for (const n of reply.body.networks) assert.equal(n.mode, 'simulated');
});

test('upstream failures answer a generic 502 body', async () => {
  const origErr = console.error; console.error = () => {};
  try {
    h._setDeps({
      clientFor: () => ({}),
      getArticleState: async () => ({ live: true, url: null, article: {} }),
      generateDrafts: async () => { throw new Error('secret provider detail'); },
      publishNetworks: async () => { throw new Error('neon says: internal path /x'); },
      refreshMetrics: async () => { throw new Error('metrics detail'); }
    });
    for (const [fn, body] of [['postGenerate', { familyRef: 'f1' }], ['postPublish', { familyRef: 'f1' }], ['postMetricsRefresh', { familyRef: 'f1' }]]) {
      const reply = fakeReply();
      await h[fn](req({ body }), reply);
      assert.equal(reply.code, 502, fn);
      assert.deepEqual(reply.body, { error: 'Upstream error' }, fn);
    }
  } finally { console.error = origErr; }
});

test('clientFor throwing in the guard answers 502, not an unhandled error', async () => {
  const origErr = console.error; console.error = () => {};
  try {
    h._setDeps({ clientFor: () => { throw new Error('no creds'); } });
    const reply = fakeReply();
    await h.postPublish(req({ body: { familyRef: 'f1' } }), reply);
    assert.equal(reply.code, 502);
    assert.deepEqual(reply.body, { error: 'Upstream error' });
  } finally { console.error = origErr; }
});

test('a non-409 error whose message is ARTICLE_NOT_LIVE is not treated as not-live', async () => {
  const origErr = console.error; console.error = () => {};
  try {
    h._setDeps({ clientFor: () => ({}), publishNetworks: async () => { throw new Error('ARTICLE_NOT_LIVE'); } });
    const reply = fakeReply();
    await h.postPublish(req({ body: { familyRef: 'f1' } }), reply);
    assert.equal(reply.code, 502);
  } finally { console.error = origErr; }
});

test('metrics refresh passes force and envId through', async () => {
  let seen;
  h._setDeps({ clientFor: () => ({}), refreshMetrics: async (a) => { seen = a; return { hook: {} }; } });
  await h.postMetricsRefresh(req({ body: { familyRef: 'f1', force: true } }), fakeReply());
  assert.equal(seen.force, true);
  assert.equal(seen.envId, 'e1');
  await h.postMetricsRefresh(req({ body: { familyRef: 'f1' } }), fakeReply());
  assert.equal(seen.force, false);
});

test('publish passes assumeLive only when body.editorLive === true', async () => {
  const seen = [];
  h._setDeps({ clientFor: () => ({}), publishNetworks: async (a) => { seen.push(a.assumeLive); return { hook: {} }; } });
  for (const editorLive of [true, 'true', undefined]) {
    await h.postPublish(req({ body: { familyRef: 'f1', editorLive } }), fakeReply());
  }
  assert.deepEqual(seen, [true, false, false]);
});
