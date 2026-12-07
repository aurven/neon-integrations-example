'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { publishNetworks, refreshMetrics } = require('../../src/helpers/social/publish.js');
const { writeSocialMetadata } = require('../../src/helpers/social/metadata.js');

const BASE = '<ObjectMetadata><DistributionChannels><Diffusion/></DistributionChannels></ObjectMetadata>';

function fakeNeon(patch) {
  const neon = {
    xml: writeSocialMetadata(BASE, patch),
    writes: 0,
    async getNodeMetadata() { return this.xml; },
    async updateNodeMetadata(ref, xml) { this.xml = xml; this.writes++; return true; }
  };
  return neon;
}
const en = (text) => ({ enabled: true, text, hashtags: [] });
function deps(live, calls) {
  return {
    getArticleState: async () => ({ live, url: 'https://x.test/a', article: {} }),
    publishVia: async (net, text) => {
      calls.push(net);
      if (net === 'threads') throw new Error('boom');
      return { postId: 'sim-' + net, postUrl: 'u-' + net, publishedAt: '2026-12-01T00:00:00.000Z', simulated: true };
    },
    metricsVia: async (net) => {
      if (net === 'twitter') throw new Error('nope');
      return { likes: 1, reposts: 0, replies: 0, views: 10 };
    }
  };
}

test('publish refuses when not live', async () => {
  const calls = [];
  const neon = fakeNeon({ draft: { bluesky: en('hi') } });
  await assert.rejects(() => publishNetworks({ neon, familyRef: 'r', publishedBy: 'u', deps: deps(false, calls) }),
    (e) => e.message === 'ARTICLE_NOT_LIVE' && e.statusCode === 409);
  assert.equal(calls.length, 0);
});

test('already posted network is skipped', async () => {
  const calls = [];
  const neon = fakeNeon({ draft: { bluesky: en('hi'), twitter: en('yo') }, hook: { bluesky: { status: 'posted', postId: 'p' } } });
  const { hook } = await publishNetworks({ neon, familyRef: 'r', publishedBy: 'u', deps: deps(true, calls) });
  assert.deepEqual(calls, ['twitter']);
  assert.equal(hook.bluesky.postId, 'p');
  assert.equal(hook.twitter.status, 'posted');
  assert.equal(hook.twitter.publishedBy, 'u');
  assert.equal(hook.twitter.simulated, true);
});

test('invalid draft is not posted', async () => {
  const calls = [];
  const neon = fakeNeon({ draft: { twitter: en('x'.repeat(300)) } });
  const { hook } = await publishNetworks({ neon, familyRef: 'r', publishedBy: 'u', deps: deps(true, calls) });
  assert.equal(hook.twitter.status, 'error');
  assert.match(hook.twitter.error, /TOO_LONG/);
  assert.equal(calls.length, 0);
});

test('one connector throwing does not stop others', async () => {
  const calls = [];
  const neon = fakeNeon({ draft: { threads: en('a'), linkedin: en('b') } });
  const { hook } = await publishNetworks({ neon, familyRef: 'r', publishedBy: 'u', deps: deps(true, calls) });
  assert.equal(hook.threads.status, 'error');
  assert.equal(hook.threads.error, 'boom');
  assert.equal(hook.linkedin.status, 'posted');
});

test('requireLive false posts on unpublished state', async () => {
  const calls = [];
  const neon = fakeNeon({ draft: { bluesky: en('hi') } });
  const { hook } = await publishNetworks({ neon, familyRef: 'r', publishedBy: 'u', requireLive: false, deps: deps(false, calls) });
  assert.equal(hook.bluesky.status, 'posted');
});

test('networks filter restricts candidates', async () => {
  const calls = [];
  const neon = fakeNeon({ draft: { bluesky: en('a'), linkedin: en('b') } });
  await publishNetworks({ neon, familyRef: 'r', networks: ['linkedin'], publishedBy: 'u', deps: deps(true, calls) });
  assert.deepEqual(calls, ['linkedin']);
});

test('refreshMetrics appends snapshots, skips failing networks, single write', async () => {
  const posted = (id) => ({ status: 'posted', postId: id, publishedAt: '2026-12-01T00:00:00.000Z', metrics: [] });
  const neon = fakeNeon({ draft: {}, hook: { bluesky: posted('sim-b'), twitter: posted('sim-t') } });
  const { hook } = await refreshMetrics({ neon, familyRef: 'r', now: new Date('2026-12-02T00:00:00Z'), deps: deps(true, []) });
  assert.equal(neon.writes, 1);
  assert.equal(hook.bluesky.metrics.length, 1);
  assert.equal(hook.bluesky.metrics[0].views, 10);
  assert.equal(hook.twitter.metrics.length, 0);
});
