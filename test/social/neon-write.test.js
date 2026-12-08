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

test('concurrent updateSocial + updateVideoState on one article serialize (no lost update)', async () => {
  const { updateVideoState } = require('../../src/helpers/social/neon-write.js');
  let xml = BASE;
  const neon = {
    envId: 'e1',
    getNodeMetadata: async () => { const snap = xml; await new Promise((r) => setTimeout(r, 15)); return snap; },
    updateNodeMetadata: async (ref, next) => { await new Promise((r) => setTimeout(r, 5)); xml = next; return true; }
  };
  const [a, b] = await Promise.all([
    updateSocial(neon, 'refC', () => ({ draft: { bluesky: { text: 'hi' } } })),
    updateVideoState(neon, 'refC', (prev) => ({ ...(prev || {}), status: 'rendered' }))
  ]);
  assert.equal(a.draft.bluesky.text, 'hi');
  assert.equal(b.status, 'rendered');
  const { readSocialMetadata, readVideoState } = require('../../src/helpers/social/metadata.js');
  assert.equal(readSocialMetadata(xml).draft.bluesky.text, 'hi');
  assert.equal(readVideoState(xml).status, 'rendered');
});

test('a failed write does not block the next queued write on the same article', async () => {
  const { updateVideoState } = require('../../src/helpers/social/neon-write.js');
  let fail = true;
  const neon = { envId: 'e1', getNodeMetadata: async () => BASE, updateNodeMetadata: async () => { if (fail) { fail = false; throw new Error('boom'); } return true; } };
  const first = updateVideoState(neon, 'refD', () => ({ status: 'x' }));
  const second = updateVideoState(neon, 'refD', () => ({ status: 'y' }));
  await assert.rejects(() => first, /boom/);
  assert.equal((await second).status, 'y');
});
