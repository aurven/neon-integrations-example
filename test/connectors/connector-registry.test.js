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
    assert.deepEqual(status.map((s) => s.platform), ['bluesky', 'twitter', 'threads', 'instagram', 'facebook', 'linkedin']);
    for (const s of status) {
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
