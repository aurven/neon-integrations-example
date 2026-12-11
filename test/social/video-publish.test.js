'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { publishNetworks, _resetForTest } = require('../../src/helpers/social/publish.js');
const { writeSocialMetadata, writeVideoState } = require('../../src/helpers/social/metadata.js');
const webhook = require('../../src/requestHandlers/social-webhook.js');
const demo = require('../../src/helpers/social/demo.js');

const BASE = '<ObjectMetadata><DistributionChannels><Diffusion/></DistributionChannels></ObjectMetadata>';
const RENDER = { publicId: 'p', secureUrl: 'https://res.cloudinary.com/x/video/upload/v1/a.mp4', posterUrl: 'https://res.cloudinary.com/x/video/upload/v1/a.jpg', durationSec: 20 };
const en = (text, o = {}) => ({ enabled: true, text, hashtags: [], ...o });
function fakeNeon(draft, render) {
  let xml = writeSocialMetadata(BASE, { draft });
  if (render) xml = writeVideoState(xml, { status: 'done', render });
  return { xml, async getNodeMetadata() { return this.xml; }, async updateNodeMetadata(r, x) { this.xml = x; return true; } };
}
function deps(calls) {
  return {
    getArticleState: async () => ({ live: true, url: 'https://x.test/a', article: {} }),
    publishVia: async (net) => { calls.push(net); return { postId: 'sim-' + net, postUrl: '/p/' + net, publishedAt: '2026-12-01T00:00:00.000Z', simulated: true }; }
  };
}
beforeEach(() => { _resetForTest(); demo.reset(); webhook._setDeps(null); });

test('Post now: bluesky posts, tiktok NO_VIDEO without render', async () => {
  const calls = [];
  const neon = fakeNeon({ bluesky: en('hi'), tiktok: en('clip') });
  const { hook } = await publishNetworks({ neon, familyRef: 'r', publishedBy: 'u', networks: ['bluesky', 'tiktok'], deps: deps(calls) });
  assert.deepEqual(calls, ['bluesky']);
  assert.equal(hook.bluesky.status, 'posted');
  assert.equal(hook.tiktok.status, 'error');
  assert.equal(hook.tiktok.error, 'NO_VIDEO');
  assert.ok(hook.tiktok.at);
});

test('with render tiktok hook has videoUrl, posterUrl, simulated', async () => {
  const calls = [];
  const neon = fakeNeon({ tiktok: en('clip'), vimeo: en('v', { title: 'T' }) }, RENDER);
  const { hook } = await publishNetworks({ neon, familyRef: 'r', publishedBy: 'u', deps: deps(calls) });
  assert.equal(hook.tiktok.status, 'posted');
  assert.equal(hook.tiktok.videoUrl, RENDER.secureUrl);
  assert.equal(hook.tiktok.posterUrl, RENDER.posterUrl);
  assert.equal(hook.tiktok.simulated, true);
  assert.equal(hook.tiktok.title, undefined);
  assert.equal(hook.vimeo.title, 'T');
});

const tick = () => new Promise((r) => setImmediate(r));
test('webhook posts reels with a render', async () => {
  const calls = [];
  const neon = fakeNeon({ reels: en('r'), bluesky: en('b') }, RENDER);
  webhook._setDeps({ clientFor: () => neon, delay: async () => {}, getArticleState: async () => ({ live: true }), publishNetworks: (a) => publishNetworks({ ...a, deps: deps(calls) }) });
  const reply = { status() { return this; }, send() { return this; } };
  await webhook.postSocialWebhook({ headers: {}, query: {}, body: { model: { data: { id: 'f' } } }, neonEnv: { id: 'e1' }, neonAuth: { authenticated: true, role: 'admin' } }, reply);
  await tick(); await tick();
  assert.deepEqual(calls.sort(), ['bluesky', 'reels']);
});

test('webhook skips reels without render, posts bluesky, writes no error', async () => {
  const calls = [];
  const neon = fakeNeon({ reels: en('r'), bluesky: en('b') });
  webhook._setDeps({ clientFor: () => neon, delay: async () => {}, getArticleState: async () => ({ live: true }), publishNetworks: (a) => publishNetworks({ ...a, deps: deps(calls) }) });
  const reply = { status() { return this; }, send() { return this; } };
  await webhook.postSocialWebhook({ headers: {}, query: {}, body: { model: { data: { id: 'f' } } }, neonEnv: { id: 'e1' }, neonAuth: { authenticated: true, role: 'admin' } }, reply);
  await tick(); await tick();
  assert.deepEqual(calls, ['bluesky']);
  assert.equal(/NO_VIDEO/.test(neon.xml), false);
});

test('demo publish applies NO_VIDEO then posts with render', () => {
  demo.saveDraft('d', { tiktok: en('clip') });
  const nv = demo.publish('d', ['tiktok']).hook.tiktok;
  assert.equal(nv.error, 'NO_VIDEO');
  assert.ok(nv.at);
  demo.updateVideo('d', () => ({ render: RENDER }));
  const { hook } = demo.publish('d', ['tiktok']);
  assert.equal(hook.tiktok.status, 'posted');
  assert.equal(hook.tiktok.videoUrl, RENDER.secureUrl);
});

test('video network without render stays NO_VIDEO and connector not called', async () => {
  const calls = [];
  const neon = fakeNeon({ vimeo: en('clip') });
  const { hook } = await publishNetworks({ neon, familyRef: 'r', publishedBy: 'u', networks: ['vimeo'], deps: deps(calls) });
  assert.deepEqual(calls, []);
  assert.equal(hook.vimeo.error, 'NO_VIDEO');
});

test('passes video url/poster/title/articleUrl and stores visibility on patch', async () => {
  const seen = [];
  const d = {
    getArticleState: async () => ({ live: true, url: 'https://x.test/a', article: {} }),
    publishVia: async (net, text, opts) => { seen.push({ net, opts }); return { postId: 'v1', postUrl: 'https://vimeo.com/v1', publishedAt: '2026-12-01T00:00:00.000Z', simulated: false, visibility: 'unlisted' }; }
  };
  const neon = fakeNeon({ vimeo: en('clip', { title: 'My title' }) }, RENDER);
  const { hook } = await publishNetworks({ neon, familyRef: 'r', publishedBy: 'u', networks: ['vimeo'], deps: d });
  assert.deepEqual(seen[0].opts, { video: { url: RENDER.secureUrl, posterUrl: RENDER.posterUrl, title: 'My title', articleUrl: 'https://x.test/a' } });
  assert.equal(hook.vimeo.status, 'posted');
  assert.equal(hook.vimeo.visibility, 'unlisted');
});
