'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { publishNetworks, refreshMetrics } = require('../../src/helpers/social/publish.js');
const { writeSocialMetadata, readSocialMetadata } = require('../../src/helpers/social/metadata.js');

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

// ---- fix wave: lock, posted ledger, metrics churn ----
const { _resetForTest } = require('../../src/helpers/social/publish.js');
beforeEach(() => _resetForTest());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('concurrent publishNetworks calls post once', async () => {
  const calls = [];
  const neon = fakeNeon({ draft: { bluesky: en('hi') } });
  const d = deps(true, calls);
  const slow = d.publishVia;
  d.publishVia = async (...a) => { await sleep(20); return slow(...a); };
  const run = () => publishNetworks({ neon, envId: 'e', familyRef: 'r', publishedBy: 'u', deps: d });
  const [a, b] = await Promise.all([run(), run()]);
  assert.deepEqual(calls, ['bluesky']);
  assert.equal(a.hook.bluesky.postId, 'sim-bluesky');
  assert.equal(b.hook.bluesky.postId, 'sim-bluesky');
});

test('write failure after a live post does not lose it: retry does not post again', async () => {
  const calls = [];
  const neon = fakeNeon({ draft: { bluesky: en('hi') } });
  const realUpdate = neon.updateNodeMetadata;
  let fail = true;
  neon.updateNodeMetadata = async function (...a) { if (fail) throw new Error('neon 503'); return realUpdate.apply(this, a); };
  const origErr = console.error; console.error = () => {};
  let first;
  try {
    first = await publishNetworks({ neon, envId: 'e', familyRef: 'r', publishedBy: 'u', deps: deps(true, calls) });
  } finally { console.error = origErr; }
  assert.equal(first.hook.bluesky.status, 'posted');
  fail = false;
  const second = await publishNetworks({ neon, envId: 'e', familyRef: 'r', publishedBy: 'u', deps: deps(true, calls) });
  assert.deepEqual(calls, ['bluesky']);
  assert.equal(second.hook.bluesky.postId, 'sim-bluesky');
  assert.equal(readSocialMetadata(neon.xml).hook.bluesky.status, 'posted'); // merged back into the metadata
});

test('hook lost by an editor save is restored from the ledger, not reposted', async () => {
  const calls = [];
  const neon = fakeNeon({ draft: { bluesky: en('hi') } });
  await publishNetworks({ neon, envId: 'e', familyRef: 'r', publishedBy: 'u', deps: deps(true, calls) });
  neon.xml = writeSocialMetadata(neon.xml, { hook: { bluesky: null } });
  assert.equal(readSocialMetadata(neon.xml).hook.bluesky, undefined);
  const out = await publishNetworks({ neon, envId: 'e', familyRef: 'r', publishedBy: 'u', deps: deps(true, calls) });
  assert.deepEqual(calls, ['bluesky']);
  assert.equal(out.hook.bluesky.status, 'posted');
});

test('refreshMetrics skips a network whose last snapshot is under 10 min old unless forced', async () => {
  const now = new Date('2026-12-02T00:10:00Z');
  const entry = { status: 'posted', postId: 'sim-b', publishedAt: '2026-12-01T00:00:00.000Z', metrics: [{ at: '2026-12-02T00:05:00.000Z', likes: 0, reposts: 0, replies: 0, views: 1 }] };
  const neon = fakeNeon({ draft: {}, hook: { bluesky: entry } });
  const r1 = await refreshMetrics({ neon, familyRef: 'r', now, deps: deps(true, []) });
  assert.equal(neon.writes, 0);
  assert.equal(r1.hook.bluesky.metrics.length, 1);
  const r2 = await refreshMetrics({ neon, familyRef: 'r', now, force: true, deps: deps(true, []) });
  assert.equal(neon.writes, 1);
  assert.equal(r2.hook.bluesky.metrics.length, 2);
  const r3 = await refreshMetrics({ neon, familyRef: 'r', now: new Date('2026-12-02T00:30:00Z'), deps: deps(true, []) });
  assert.equal(r3.hook.bluesky.metrics.length, 3);
});

test('error text is trimmed to its first line', async () => {
  const neon = fakeNeon({ draft: { bluesky: en('hi') } });
  const d = deps(true, []);
  d.publishVia = async () => { throw new Error('first line\nsecret detail'); };
  const { hook } = await publishNetworks({ neon, envId: 'e', familyRef: 'r', publishedBy: 'u', deps: d });
  assert.equal(hook.bluesky.error, 'first line');
});

test('assumeLive posts on a search-stale (not live) state; without it 409', async () => {
  const calls = [];
  const neon = fakeNeon({ draft: { bluesky: en('hi') } });
  await assert.rejects(() => publishNetworks({ neon, familyRef: 'r', publishedBy: 'u', deps: deps(false, calls) }),
    (e) => e.statusCode === 409);
  const { hook } = await publishNetworks({ neon, familyRef: 'r2', publishedBy: 'u', assumeLive: true, deps: deps(false, calls) });
  assert.equal(hook.bluesky.status, 'posted');
});
