'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../../src/connectors/connector-registry');

test('getConnector returns all expected platforms', () => {
  for (const platform of ['twitter', 'facebook', 'instagram', 'threads', 'bluesky', 'linkedin']) {
    const connector = registry.getConnector(platform);
    assert.equal(connector.platform, platform, `connector.platform mismatch for ${platform}`);
    assert.equal(typeof connector.getStatus, 'function', `getStatus missing for ${platform}`);
    assert.equal(typeof connector.publish, 'function', `publish missing for ${platform}`);
    assert.equal(typeof connector.getMetrics, 'function', `getMetrics missing for ${platform}`);
  }
});

test('getConnector throws for unknown platform', () => {
  assert.throws(
    () => registry.getConnector('myspace'),
    { message: 'Unknown platform: myspace' }
  );
});

test('getAllConnectors returns 6 entries', () => {
  const all = registry.getAllConnectors();
  assert.equal(all.length, 6);
});

test('networkStatus marks unconfigured as simulated', () => {
  const saved = { ...process.env };
  delete process.env.LINKEDIN_ORG_ID;
  delete process.env.LINKEDIN_ACCESS_TOKEN;
  try {
    const status = registry.networkStatus();
    assert.deepEqual(status.map((s) => s.platform), ['bluesky', 'twitter', 'threads', 'instagram', 'facebook', 'linkedin', 'tiktok', 'youtubeshorts', 'reels', 'vimeo']);
    for (const s of status.slice(0, 6)) {
      assert.equal(s.mode, registry.getConnector(s.platform).getStatus().configured ? 'live' : 'simulated');
    }
    assert.equal(status.find((s) => s.platform === 'linkedin').mode, 'simulated');
  } finally {
    Object.assign(process.env, saved);
  }
});

test('publishVia falls back to simulated', async () => {
  const saved = { ...process.env };
  delete process.env.LINKEDIN_ORG_ID;
  delete process.env.LINKEDIN_ACCESS_TOKEN;
  try {
    const r = await registry.publishVia('linkedin', 'hello');
    assert.equal(r.simulated, true);
    assert.match(r.postId, /^sim-linkedin-/);
  } finally {
    Object.assign(process.env, saved);
  }
});

test('metricsVia routes sim- ids to simulated and normalises live output', async () => {
  const m = await registry.metricsVia('twitter', 'sim-twitter-abc', new Date().toISOString());
  assert.deepEqual(Object.keys(m).sort(), ['likes', 'replies', 'reposts', 'views']);
});

function withTwitterKeys(fn) {
  const keys = ['TWITTER_API_KEY', 'TWITTER_API_SECRET', 'TWITTER_ACCESS_TOKEN', 'TWITTER_ACCESS_SECRET', 'SOCIAL_LIVE_NETWORKS'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys.slice(0, 4)) process.env[k] = 'x';
  const restore = () => keys.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
  return Promise.resolve().then(fn).finally(restore);
}

test('configured network outside SOCIAL_LIVE_NETWORKS stays simulated (default list is bluesky)', () => withTwitterKeys(async () => {
  delete process.env.SOCIAL_LIVE_NETWORKS;
  assert.equal(registry.networkStatus().find((s) => s.platform === 'twitter').mode, 'simulated');
  const r = await registry.publishVia('twitter', 'hello');
  assert.equal(r.simulated, true);
  assert.match(r.postId, /^sim-twitter-/);
}));

test('SOCIAL_LIVE_NETWORKS opts a configured network into live', () => withTwitterKeys(async () => {
  process.env.SOCIAL_LIVE_NETWORKS = 'bluesky, Twitter';
  assert.equal(registry.networkStatus().find((s) => s.platform === 'twitter').mode, 'live');
  process.env.SOCIAL_LIVE_NETWORKS = '';
  assert.equal(registry.networkStatus().find((s) => s.platform === 'twitter').mode, 'simulated');
}));
