'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { updateSocial } = require('../../src/helpers/social/neon-write.js');

const BASE = '<ObjectMetadata><DistributionChannels><Podcast/></DistributionChannels><Diffusion/></ObjectMetadata>';

function lockedError(updateContextId) {
  const err = new Error('Request failed with status code 409');
  err.response = { status: 409, data: { error: { code: 6522, data: { lockInfo: { userUpdateRef: { updateContextId } } } } } };
  return err;
}

function fakeNeon(updateImpl) {
  const calls = [];
  let xml = BASE;
  return {
    calls,
    getNodeMetadata: async (ref, opts) => { calls.push(['get', opts]); return xml; },
    updateNodeMetadata: async (ref, next, opts) => { calls.push(['put', opts]); if (updateImpl) await updateImpl(opts); xml = next; return true; }
  };
}

test('writes mutated metadata', async () => {
  const neon = fakeNeon();
  const out = await updateSocial(neon, 'ref1', (cur) => {
    assert.deepEqual(cur, { draft: {}, hook: {} });
    return { draft: { bluesky: { text: 'hi' } } };
  });
  assert.deepEqual(out, { draft: { bluesky: { text: 'hi' } }, hook: {} });
  assert.equal(neon.calls.length, 2);
});

test('retries in lock owner context on 6522', async () => {
  const neon = fakeNeon(async (opts) => { if (!opts || !opts.updateContextId) throw lockedError('ctx-1'); });
  const out = await updateSocial(neon, 'ref1', () => ({ hook: { bluesky: { ok: true } } }));
  assert.deepEqual(out.hook.bluesky, { ok: true });
  assert.equal(neon.calls.length, 4);
  assert.deepEqual(neon.calls[2], ['get', { updateContextId: 'ctx-1' }]);
  assert.deepEqual(neon.calls[3], ['put', { updateContextId: 'ctx-1' }]);
});

test('rethrows non-lock errors and falsy update result', async () => {
  const neon = fakeNeon(async () => { throw new Error('boom'); });
  await assert.rejects(() => updateSocial(neon, 'r', () => ({})), /boom/);
  const neon2 = { getNodeMetadata: async () => BASE, updateNodeMetadata: async () => false };
  await assert.rejects(() => updateSocial(neon2, 'r', () => ({})), /updateNodeMetadata failed/);
});

test('updateVideoState merges via mutate(prev) and retries in the lock context', async () => {
  const { updateVideoState } = require('../../src/helpers/social/neon-write.js');
  const neon = fakeNeon(async (opts) => { if (!opts || !opts.updateContextId) throw lockedError('ctx-9'); });
  const first = await updateVideoState(neon, 'r', (prev) => { assert.equal(prev, null); return { status: 'rendered', render: { secureUrl: 'u' } }; });
  assert.equal(first.render.secureUrl, 'u');
  assert.deepEqual(neon.calls[3], ['put', { updateContextId: 'ctx-9' }]);
  const second = await updateVideoState(neon, 'r', (prev) => ({ ...prev, title: 't' }));
  assert.deepEqual(second, { status: 'rendered', render: { secureUrl: 'u' }, title: 't' });
});
