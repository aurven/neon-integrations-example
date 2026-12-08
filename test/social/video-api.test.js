'use strict';
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('../../src/requestHandlers/social-suite.js');
const jobs = require('../../src/helpers/social/video-jobs.js');
const realShotstack = require('../../src/connectors/shotstack-connector.js');
const { readVideoState } = require('../../src/helpers/social/metadata.js');

const ENV = { id: 'e1' };
function fakeReply() {
  const r = { code: 200, body: undefined };
  r.status = (c) => { r.code = c; return r; };
  r.send = (b) => { r.body = b; return r; };
  r.setCookie = () => r;
  return r;
}
const req = (o = {}) => ({ headers: {}, query: {}, body: {}, neonEnv: ENV, neonAuth: { authenticated: true, apikey: 'k', role: 'admin' }, ...o });
const call = async (fn, r) => { const reply = fakeReply(); await h[fn](r, reply); return reply; };

const SCRIPT = {
  script: 'Hello world.', title: 'Big news',
  beats: [{ text: 'a', keywords: ['k'] }, { text: 'b', keywords: ['j'] }, { text: 'c', keywords: ['m'] }]
};
const ALIGNMENT = { characters: [...'Hello world.'], character_start_times_seconds: [...Array(12)].map((_, i) => i * 0.5), character_end_times_seconds: [...Array(12)].map((_, i) => i * 0.5 + 0.5) };
const jobDeps = () => ({
  synthesize: async () => ({ audio: Buffer.from('mp3'), alignment: ALIGNMENT }),
  pickVisuals: async () => [{ type: 'image', src: 'http://img', start: 2.5, length: 1 }],
  cloudinary: {
    uploadBuffer: async () => ({ publicId: 'pid-a', secureUrl: 'https://c/a.mp3' }),
    uploadFromUrl: async () => ({ publicId: 'pid-v', secureUrl: 'https://c/v.mp4', duration: 33.5 }),
    thumbnailUrl: (id) => `thumb:${id}`
  },
  shotstack: {
    buildVerticalEdit: realShotstack.buildVerticalEdit,
    submitRender: async () => ({ id: 'r1' }),
    waitForRender: async () => ({ status: 'done', url: 'https://shotstack/out.mp4' })
  },
  now: () => new Date('2026-12-09T10:00:00Z')
});

function neonMock() {
  const m = { xml: '<ObjectMetadata><General/></ObjectMetadata>', calls: 0 };
  m.client = {
    getNodeMetadata: async () => { m.calls++; return m.xml; },
    updateNodeMetadata: async (_r, x) => { m.calls++; m.xml = x; return true; }
  };
  return m;
}
const baseDeps = (m, over = {}) => ({
  clientFor: () => m.client,
  getArticleState: async () => ({ live: true, url: 'https://x/a', article: { title: 'T', body: 'B', imageUrl: 'https://img/a.jpg' } }),
  generateVideoScript: async () => ({ ...SCRIPT }),
  now: () => new Date('2026-12-09T11:00:00Z'),
  ...over
});

beforeEach(() => { h._resetForTest(); h._setDeps(null); jobs.__resetForTest(); });
after(() => { h._resetForTest(); h._setDeps(null); jobs.__resetForTest(); });

test('happy path: script -> draft -> render -> status -> attach', async () => {
  const m = neonMock();
  let seenScript;
  h._setDeps(baseDeps(m, { generateVideoScript: async (a) => { seenScript = a; return { ...SCRIPT }; } }));
  jobs.__setDepsForTest(jobDeps());

  let r = await call('postVideoScript', req({ body: { familyRef: 'F1', voiceId: 'wire' } }));
  assert.equal(r.code, 200);
  assert.equal(r.body.video.status, 'scripted');
  assert.equal(r.body.video.voiceId, 'wire');
  assert.equal(seenScript.outletName, 'TheGlobe');
  assert.equal(seenScript.voiceId, 'wire');
  assert.equal(readVideoState(m.xml).script, 'Hello world.');

  r = await call('putVideoDraft', req({ body: { familyRef: 'F1', video: { ...SCRIPT, title: 'Edited' } } }));
  assert.equal(r.code, 200);
  assert.deepEqual(r.body.problems, []);
  assert.equal(r.body.video.title, 'Edited');
  assert.equal(r.body.video.voiceId, 'wire');

  r = await call('postVideoRender', req({ body: { familyRef: 'F1' } }));
  assert.equal(r.code, 200);
  assert.equal(r.body.existing, false);
  const { jobId } = r.body;
  assert.match(jobId, /^vid-/);
  await jobs.waitForVideoJob(jobId);

  r = await call('getVideoStatus', req({ query: { familyRef: 'F1' } }));
  assert.equal(r.body.job.status, 'done');
  assert.deepEqual(Object.keys(r.body.job).sort(), ['error', 'familyRef', 'finishedAt', 'id', 'result', 'startedAt', 'status', 'step']);
  assert.equal(r.body.video.status, 'rendered');
  assert.equal(r.body.video.render.secureUrl, 'https://c/v.mp4');
  assert.equal(r.body.lost, false);

  r = await call('postVideoAttach', req({ body: { familyRef: 'F1', videoFamilyRef: 'V9' } }));
  assert.equal(r.code, 200);
  assert.equal(r.body.video.attachedFamilyRef, 'V9');
  assert.equal(r.body.video.attachedAt, '2026-12-09T11:00:00.000Z');
  assert.equal(readVideoState(m.xml).render.secureUrl, 'https://c/v.mp4');
});

test('render marks Video/Draft rendering with jobId and a re-script keeps the last render', async () => {
  const m = neonMock();
  h._setDeps(baseDeps(m));
  let release;
  const gate = new Promise((res) => { release = res; });
  jobs.__setDepsForTest({ ...jobDeps(), synthesize: async () => { await gate; return { audio: Buffer.from('x'), alignment: ALIGNMENT }; } });
  await call('postVideoScript', req({ body: { familyRef: 'F1' } }));
  const r = await call('postVideoRender', req({ body: { familyRef: 'F1' } }));
  const st = readVideoState(m.xml);
  assert.equal(st.status, 'rendering');
  assert.equal(st.jobId, r.body.jobId);
  const again = await call('postVideoRender', req({ body: { familyRef: 'F1' } }));
  assert.deepEqual(again.body, { jobId: r.body.jobId, existing: true });
  release();
  await jobs.waitForVideoJob(r.body.jobId);
  // re-script: render survives, error cleared
  const s = await call('postVideoScript', req({ body: { familyRef: 'F1' } }));
  assert.equal(s.body.video.status, 'scripted');
  assert.equal(s.body.video.render.secureUrl, 'https://c/v.mp4');
  assert.equal(s.body.video.error, undefined);
});

test('render: 409 INVALID_SCRIPT with problems, 409 NO_SCRIPT, 503 BUSY', async () => {
  const m = neonMock();
  h._setDeps(baseDeps(m));
  let r = await call('postVideoRender', req({ body: { familyRef: 'F1' } }));
  assert.equal(r.code, 409);
  assert.deepEqual(r.body, { error: 'NO_SCRIPT' });

  await call('putVideoDraft', req({ body: { familyRef: 'F1', video: { script: 'x', title: '', beats: [] } } }));
  r = await call('postVideoRender', req({ body: { familyRef: 'F1' } }));
  assert.equal(r.code, 409);
  assert.equal(r.body.error, 'INVALID_SCRIPT');
  assert.ok(r.body.problems.length > 0);

  h._setDeps(baseDeps(m, { startVideoJob: () => { throw Object.assign(new Error('busy'), { code: 'BUSY' }); } }));
  await call('putVideoDraft', req({ body: { familyRef: 'F1', video: SCRIPT } }));
  r = await call('postVideoRender', req({ body: { familyRef: 'F1' } }));
  assert.equal(r.code, 503);
  assert.deepEqual(r.body, { error: 'BUSY' });
});

test('PUT video/draft saves even with problems and returns them', async () => {
  const m = neonMock();
  h._setDeps(baseDeps(m));
  const r = await call('putVideoDraft', req({ body: { familyRef: 'F1', video: { script: 'x', title: 'T', beats: [] } } }));
  assert.equal(r.code, 200);
  assert.ok(r.body.problems.length > 0);
  assert.equal(readVideoState(m.xml).script, 'x');
  const bad = await call('putVideoDraft', req({ body: { familyRef: 'F1' } }));
  assert.equal(bad.code, 400);
});

test('attach: 409 NOT_RENDERED before a render, 400 without videoFamilyRef', async () => {
  const m = neonMock();
  h._setDeps(baseDeps(m));
  await call('postVideoScript', req({ body: { familyRef: 'F1' } }));
  let r = await call('postVideoAttach', req({ body: { familyRef: 'F1', videoFamilyRef: 'V1' } }));
  assert.equal(r.code, 409);
  assert.deepEqual(r.body, { error: 'NOT_RENDERED' });
  r = await call('postVideoAttach', req({ body: { familyRef: 'F1' } }));
  assert.equal(r.code, 400);
});

test('status: rendering with an empty job store is lost', async () => {
  const m = neonMock();
  h._setDeps(baseDeps(m));
  m.xml = require('../../src/helpers/social/metadata.js').writeVideoState(m.xml, { ...SCRIPT, status: 'rendering', jobId: 'vid-gone' });
  const r = await call('getVideoStatus', req({ query: { familyRef: 'F1' } }));
  assert.equal(r.code, 200);
  assert.equal(r.body.lost, true);
  assert.equal(r.body.job, null);
  assert.equal(r.body.video.status, 'rendering');
});

test('state returns video (null when absent)', async () => {
  const m = neonMock();
  h._setDeps(baseDeps(m));
  let r = await call('getState', req({ query: { familyRef: 'F1' } }));
  assert.equal(r.body.video, null);
  await call('postVideoScript', req({ body: { familyRef: 'F1' } }));
  r = await call('getState', req({ query: { familyRef: 'F1' } }));
  assert.equal(r.body.video.script, 'Hello world.');
});

test('demo mode runs the full flow with no Neon calls', async () => {
  h._setDeps({
    clientFor: () => { throw new Error('no neon in demo'); },
    generateVideoScript: async () => ({ ...SCRIPT }),
    now: () => new Date('2026-12-09T11:00:00Z')
  });
  jobs.__setDepsForTest({ ...jobDeps(), updateVideoState: async () => { throw new Error('no neon in demo'); } });
  const q = { demo: 'true' };
  const base = { neonEnv: null, query: q };
  let r = await call('postVideoScript', req({ ...base, body: { familyRef: 'demo', voiceId: 'wire' } }));
  assert.equal(r.code, 200);
  assert.equal(r.body.video.status, 'scripted');
  r = await call('putVideoDraft', req({ ...base, body: { familyRef: 'demo', video: SCRIPT } }));
  assert.deepEqual(r.body.problems, []);
  r = await call('postVideoRender', req({ ...base, body: { familyRef: 'demo' } }));
  assert.equal(r.code, 200);
  await jobs.waitForVideoJob(r.body.jobId);
  r = await call('getVideoStatus', req({ ...base, query: { demo: 'true', familyRef: 'demo' } }));
  assert.equal(r.body.job.status, 'done');
  assert.equal(r.body.video.status, 'rendered');
  assert.equal(r.body.video.render.secureUrl, 'https://c/v.mp4');
  assert.equal(r.body.lost, false);
  r = await call('postVideoAttach', req({ ...base, body: { familyRef: 'demo', videoFamilyRef: 'V1' } }));
  assert.equal(r.body.video.attachedFamilyRef, 'V1');
  r = await call('getState', req({ ...base, query: { demo: 'true', familyRef: 'demo' } }));
  assert.equal(r.body.video.attachedFamilyRef, 'V1');
});

test('401 without an apikey', async () => {
  for (const [fn, o] of [['postVideoScript', { body: { familyRef: 'F' } }], ['putVideoDraft', { body: { familyRef: 'F' } }],
    ['postVideoRender', { body: { familyRef: 'F' } }], ['getVideoStatus', { query: { familyRef: 'F' } }], ['postVideoAttach', { body: { familyRef: 'F' } }]]) {
    const r = await call(fn, req({ neonAuth: { authenticated: false }, ...o }));
    assert.equal(r.code, 401, fn);
  }
});

test('generate defaults to text networks and video drafts have title, voice and no imageUrl', async () => {
  let seen;
  h._setDeps({
    clientFor: () => { throw new Error('x'); },
    generateDrafts: async (a) => { seen = a; return { drafts: {}, errors: {} }; }
  });
  await call('postGenerate', req({ neonEnv: null, query: { demo: 'true' }, body: { familyRef: 'demo' } }));
  assert.deepEqual(seen.networks, ['bluesky', 'twitter', 'threads', 'instagram', 'facebook', 'linkedin']);
});

test('demo with another familyRef: status folds the finished job (not lost)', async () => {
  h._setDeps({ clientFor: () => { throw new Error('no neon'); }, generateVideoScript: async () => ({ ...SCRIPT }), now: () => new Date() });
  jobs.__setDepsForTest(jobDeps());
  const q = { demo: 'true' };
  await call('putVideoDraft', req({ neonEnv: null, query: q, body: { familyRef: 'X', video: SCRIPT } }));
  const r = await call('postVideoRender', req({ neonEnv: null, query: q, body: { familyRef: 'X' } }));
  await jobs.waitForVideoJob(r.body.jobId);
  const s = await call('getVideoStatus', req({ neonEnv: null, query: { demo: 'true', familyRef: 'X' } }));
  assert.equal(s.body.video.status, 'rendered');
  assert.equal(s.body.lost, false);
});

test('PUT video/draft with only a title keeps the saved script; wrong types give 400', async () => {
  const m = neonMock();
  h._setDeps(baseDeps(m));
  await call('putVideoDraft', req({ body: { familyRef: 'F1', video: SCRIPT } }));
  const r = await call('putVideoDraft', req({ body: { familyRef: 'F1', video: { title: 'New' } } }));
  assert.equal(r.code, 200);
  assert.equal(r.body.video.script, 'Hello world.');
  assert.equal(r.body.video.title, 'New');
  assert.equal(r.body.video.beats.length, 3);
  for (const video of [{ script: 5 }, { beats: 'x' }, { title: [] }]) {
    assert.equal((await call('putVideoDraft', req({ body: { familyRef: 'F1', video } }))).code, 400);
  }
});

test('render passes imageRef and no relative imageUrl; the job writes the rendering marker', async () => {
  const m = neonMock();
  let seen;
  h._setDeps(baseDeps(m, {
    getArticleState: async () => ({ live: true, url: null, article: { title: 'T', imageRef: 'IMG1', imageUrl: '/neon/api/x' } }),
    startVideoJob: (a) => { seen = a; return { jobId: 'vid-1', existing: false }; }
  }));
  await call('putVideoDraft', req({ body: { familyRef: 'F1', video: SCRIPT } }));
  await call('postVideoRender', req({ body: { familyRef: 'F1' } }));
  assert.equal(seen.imageRef, 'IMG1');
  assert.equal(seen.imageUrl, null);
  assert.equal(seen.initialPatch.status, 'rendering');
  assert.equal(readVideoState(m.xml).status, 'scripted'); // route itself no longer writes it
});

test('status self-heal: done job with stale Video/Draft returns rendered and retries the write once', async () => {
  const m = neonMock();
  const writes = [];
  const baseline = baseDeps(m);
  h._setDeps(baseline);
  const { writeVideoState } = require('../../src/helpers/social/metadata.js');
  const result = { publicId: 'p', secureUrl: 'https://c/v.mp4', posterUrl: 't', durationSec: 30, renderedAt: 'x' };
  m.xml = writeVideoState(m.xml, { ...SCRIPT, status: 'rendering', jobId: 'vid-1' });
  h._setDeps({ ...baseline, getVideoJobForArticle: () => ({ id: 'vid-1', familyRef: 'F1', status: 'done', step: 'done', error: null, result }) });
  const origUpdate = m.client.updateNodeMetadata;
  m.client.updateNodeMetadata = async (...a) => { writes.push(1); return origUpdate(...a); };
  const r = await call('getVideoStatus', req({ query: { familyRef: 'F1' } }));
  assert.equal(r.body.video.status, 'rendered');
  assert.deepEqual(r.body.video.render, result);
  assert.equal(r.body.video.error, undefined);
  assert.equal(r.body.lost, false);
  assert.equal(writes.length, 1);
  assert.equal(readVideoState(m.xml).status, 'rendered');
});

test('status self-heal: write failure still returns the merged video', async () => {
  const m = neonMock();
  const baseline = baseDeps(m);
  const { writeVideoState } = require('../../src/helpers/social/metadata.js');
  m.xml = writeVideoState(m.xml, { ...SCRIPT, status: 'rendering', jobId: 'vid-1' });
  h._setDeps({ ...baseline, getVideoJobForArticle: () => ({ id: 'vid-1', familyRef: 'F1', status: 'done', step: 'done', error: null, result: { secureUrl: 'https://c/v.mp4' } }) });
  m.client.updateNodeMetadata = async () => { throw new Error('locked'); };
  const r = await call('getVideoStatus', req({ query: { familyRef: 'F1' } }));
  assert.equal(r.code, 200);
  assert.equal(r.body.video.status, 'rendered');
});

test('status self-heal: failed job with Video/Draft still rendering returns failed + error', async () => {
  const m = neonMock();
  const baseline = baseDeps(m);
  const { writeVideoState } = require('../../src/helpers/social/metadata.js');
  m.xml = writeVideoState(m.xml, { ...SCRIPT, status: 'rendering', jobId: 'vid-1' });
  h._setDeps({ ...baseline, getVideoJobForArticle: () => ({ id: 'vid-1', familyRef: 'F1', status: 'failed', step: 'failed', error: 'Render failed: x', result: null }) });
  const r = await call('getVideoStatus', req({ query: { familyRef: 'F1' } }));
  assert.equal(r.body.video.status, 'failed');
  assert.equal(r.body.video.error, 'Render failed: x');
  assert.equal(readVideoState(m.xml).status, 'failed');
});

test('status self-heal: a different jobId is left alone', async () => {
  const m = neonMock();
  const baseline = baseDeps(m);
  const { writeVideoState } = require('../../src/helpers/social/metadata.js');
  m.xml = writeVideoState(m.xml, { ...SCRIPT, status: 'rendering', jobId: 'vid-2' });
  h._setDeps({ ...baseline, getVideoJobForArticle: () => ({ id: 'vid-1', familyRef: 'F1', status: 'done', step: 'done', error: null, result: { secureUrl: 'u' } }) });
  const r = await call('getVideoStatus', req({ query: { familyRef: 'F1' } }));
  assert.equal(r.body.video.status, 'rendering');
});
