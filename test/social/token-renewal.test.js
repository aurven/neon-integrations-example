'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startTokenRenewal } = require('../../src/helpers/social/token-renewal.js');

test('first run after 60s then daily; logs status only', async () => {
  const timeouts = [];
  const intervals = [];
  const logs = [];
  const calls = [];
  const store = { renewAll: async (nets) => { calls.push(nets); return { tiktok: 'renewed', linkedin: 'failed: not signed in' }; } };
  const stop = startTokenRenewal({
    store, networks: () => ['tiktok', 'linkedin'], log: (l) => logs.push(l),
    setTimeoutImpl: (fn, ms) => { timeouts.push({ fn, ms }); return {}; },
    setIntervalImpl: (fn, ms) => { intervals.push({ fn, ms }); return {}; }
  });
  assert.equal(timeouts.length, 1);
  assert.equal(timeouts[0].ms, 60000);
  assert.equal(calls.length, 0);
  timeouts[0].fn();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls, [['tiktok', 'linkedin']]);
  assert.equal(intervals[0].ms, 86400000);
  assert.deepEqual(logs, ['[social-tokens] tiktok: renewed', '[social-tokens] linkedin: failed: not signed in']);
  stop();
});

test('renewal errors are logged, never thrown', async () => {
  const timeouts = [];
  const logs = [];
  startTokenRenewal({
    store: { renewAll: async () => { throw new Error('boom'); } }, networks: () => [], log: (l) => logs.push(l),
    setTimeoutImpl: (fn) => { timeouts.push(fn); return {}; }, setIntervalImpl: () => ({})
  });
  timeouts[0]();
  await new Promise((r) => setImmediate(r));
  assert.equal(logs.length, 1);
  assert.match(logs[0], /boom/);
});
