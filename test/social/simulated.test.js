'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { simulatedPublish, simulatedMetrics } = require('../../src/connectors/simulated');

const t0 = new Date('2026-12-01T10:00:00Z');
const plus = (h) => new Date(t0.getTime() + h * 3.6e6);

test('same postId and time gives same metrics', () => {
  assert.deepEqual(simulatedMetrics('sim-x-1', t0.toISOString(), plus(5)), simulatedMetrics('sim-x-1', t0.toISOString(), plus(5)));
});

test('metrics never decrease over time', () => {
  const a = simulatedMetrics('sim-x-1', t0.toISOString(), plus(3));
  const b = simulatedMetrics('sim-x-1', t0.toISOString(), plus(4));
  for (const k of Object.keys(a)) assert.ok(b[k] >= a[k], k);
});

test('zero at publish time', () => {
  assert.deepEqual(simulatedMetrics('sim-x-1', t0.toISOString(), t0), { likes: 0, reposts: 0, replies: 0, views: 0 });
});

test('simulatedPublish shape', () => {
  const r = simulatedPublish('twitter', 'hi', t0);
  assert.equal(r.simulated, true);
  assert.match(r.postId, /^sim-twitter-/);
  assert.equal(r.postUrl, '/panels/social-suite/sim/twitter/' + r.postId);
  assert.equal(r.publishedAt, t0.toISOString());
});
