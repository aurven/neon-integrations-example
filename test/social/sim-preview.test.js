'use strict';
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('../../src/requestHandlers/social-suite.js');
const { writeSocialMetadata } = require('../../src/helpers/social/metadata.js');
const { simulatedPublish } = require('../../src/connectors/simulated.js');
const { publishNetworks } = require('../../src/helpers/social/publish.js');

const BASE = '<ObjectMetadata><DistributionChannels><Diffusion/></DistributionChannels></ObjectMetadata>';
const NOW = new Date('2026-12-08T12:00:00Z');
const hookOf = (o = {}) => ({
  status: 'posted', postId: 'sim-twitter-abc', url: '/x', publishedAt: '2026-12-08T10:00:00.000Z', publishedBy: 'tester', simulated: true,
  metrics: [{ at: 'a', likes: 1, reposts: 0, replies: 0, views: 5 }, { at: 'b', likes: 7, reposts: 3, replies: 2, views: 123 }], ...o
});
const draftOf = (text = 'Hello world') => ({ enabled: true, text, hashtags: ['news'], imageUrl: 'https://img.test/a.jpg' });

function setup(patch) {
  const neon = { async getNodeMetadata() { return writeSocialMetadata(BASE, patch); } };
  h._setDeps({ clientFor: () => neon, getArticleState: async () => ({ url: 'https://site.test/a' }), now: () => NOW });
}
function fakeReply() {
  const r = { code: 200, body: undefined, headers: {} };
  r.status = (c) => { r.code = c; return r; };
  r.type = (t) => { r.headers.type = t; return r; };
  r.send = (b) => { r.body = b; return r; };
  r.setCookie = () => r;
  return r;
}
const req = (network, postId, query = { familyRef: 'fr1' }) => ({
  headers: {}, query, params: { network, postId }, neonEnv: { id: 'e1' }, neonAuth: { authenticated: true, apikey: 'k', role: 'admin' }
});
async function get(network, postId, query) {
  const reply = fakeReply();
  await h.getSimPreview(req(network, postId, query), reply);
  return reply;
}

beforeEach(() => { h._resetForTest(); h._setDeps(null); });
after(() => { h._resetForTest(); h._setDeps(null); });

test('200 page for a matching simulated hook', async () => {
  setup({ draft: { twitter: draftOf('Hello <b>world</b>') }, hook: { twitter: hookOf() } });
  const r = await get('twitter', 'sim-twitter-abc');
  assert.equal(r.code, 200);
  assert.match(r.headers.type, /text\/html/);
  assert.ok(r.body.includes('Simulated post — not published on X. Real posting turns on when X API keys are configured.'));
  assert.ok(r.body.includes('Your newsroom'));
  assert.ok(r.body.includes('Hello &lt;b&gt;world&lt;/b&gt;'));
  assert.ok(r.body.includes('123 views') && r.body.includes('7 likes') && r.body.includes('3 reposts') && r.body.includes('2 replies'));
  assert.ok(r.body.includes('2 snapshots'));
  assert.ok(r.body.includes('2h ago'));
  assert.ok(r.body.includes('https://img.test/a.jpg'));
  assert.ok(r.body.includes('Post ID: sim-twitter-abc') && r.body.includes('tester') && r.body.includes('fr1'));
});

test('no metrics shows placeholder', async () => {
  setup({ draft: { twitter: draftOf() }, hook: { twitter: hookOf({ metrics: [] }) } });
  assert.ok((await get('twitter', 'sim-twitter-abc')).body.includes('No metrics yet'));
});

test('404 on postId mismatch', async () => {
  setup({ draft: { twitter: draftOf() }, hook: { twitter: hookOf() } });
  const r = await get('twitter', 'sim-other');
  assert.equal(r.code, 404);
  assert.ok(r.body.includes('Post not found'));
});

test('404 when the hook is live (not simulated)', async () => {
  setup({ draft: { bluesky: draftOf() }, hook: { bluesky: hookOf({ postId: 'at://x', simulated: false }) } });
  assert.equal((await get('bluesky', 'at://x')).code, 404);
});

test('404 when there is no hook', async () => {
  setup({ draft: { twitter: draftOf() } });
  assert.equal((await get('twitter', 'sim-twitter-abc')).code, 404);
});

test('404 for an unknown network', async () => {
  setup({});
  assert.equal((await get('myspace', 'x')).code, 404);
});

test('script in the draft text is escaped', async () => {
  setup({ draft: { twitter: draftOf('<script>alert(1)</script>') }, hook: { twitter: hookOf({ publishedBy: '<img onerror=x>' }) } });
  const r = await get('twitter', 'sim-twitter-abc');
  assert.equal(r.code, 200);
  assert.ok(!r.body.includes('<script>'));
  assert.ok(r.body.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!r.body.includes('<img onerror'));
});

test('requires familyRef', async () => {
  setup({});
  assert.equal((await get('twitter', 'x', {})).code, 400);
});

test('simulatedPublish returns a relative preview URL', () => {
  const r = simulatedPublish('linkedin', 'hi', NOW);
  assert.equal(r.postUrl, '/panels/social-suite/sim/linkedin/' + r.postId);
});

test('publish stores hook.url with the familyRef', async () => {
  const neon = {
    xml: writeSocialMetadata(BASE, { draft: { twitter: draftOf() } }),
    async getNodeMetadata() { return this.xml; },
    async updateNodeMetadata(ref, xml) { this.xml = xml; return true; }
  };
  const deps = {
    getArticleState: async () => ({ live: true, url: 'https://site.test/a', article: {} }),
    publishVia: async (net, text) => simulatedPublish(net, text)
  };
  const { hook } = await publishNetworks({ neon, familyRef: 'a b&c', publishedBy: 'u', deps });
  assert.equal(hook.twitter.url, `/panels/social-suite/sim/twitter/${hook.twitter.postId}?familyRef=a%20b%26c`);
});
