'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const jobs = require('../../src/helpers/podcast/jobs.js');
const { readPodcastMetadata } = require('../../src/helpers/podcast/metadata.js');
const { EpisodeNotFoundError } = require('../../src/helpers/transistor/client.js');

const ENV = { id: 'demo' };
const HEAD = '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE ObjectMetadata SYSTEM "/common/rules/classify.dtd">';
const xmlWith = (inner) =>
  `${HEAD}<ObjectMetadata><General/><SEO/><Paywall/><Ads/><DistributionChannels><Podcast>${inner}</Podcast></DistributionChannels><Diffusion/></ObjectMetadata>`;
const ENABLED = xmlWith('<Enabled>true</Enabled>');
const storyXmlOf = (title, summary, body = '<p>Body.</p>') =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<doc>\n  <story>\n    <headgroup><headline><p>${title}</p></headline></headgroup>\n    <summary><p>${summary}</p></summary>\n    <text>${body}</text>\n  </story>\n</doc>`;
const model = (title = 'Title', summary = 'Summary') => ({ title, summary, url: 'https://example.com/a' });

function fakes({ xml = ENABLED, storyXml = storyXmlOf('Title', 'Summary'), updateOk = () => true } = {}) {
  const state = { xml, calls: { synth: [], create: [], replace: [], publish: [], upload: [], update: 0 } };
  state.neon = {
    getStoryXml: async () => (typeof storyXml === 'function' ? storyXml() : storyXml),
    getNodeMetadata: async () => state.xml,
    updateNodeMetadata: async (ref, next) => {
      state.calls.update += 1;
      if (!updateOk(state.calls.update)) return false;
      state.xml = next;
      return true;
    },
  };
  state.synthesize = async (text, opts) => {
    state.calls.synth.push({ text, opts });
    if (opts.onProgress) opts.onProgress({ done: 1, total: 2 });
    return { audio: Buffer.from('mp3'), provider: 'openai', fellBack: true };
  };
  state.transistor = {
    uploadAudio: async (buf, name) => { state.calls.upload.push(name); return 'https://up/audio.mp3'; },
    createEpisode: async (args) => { state.calls.create.push(args); return { id: '100', shareUrl: 'https://share/100', mediaUrl: 'https://media/100.mp3' }; },
    replaceEpisodeAudio: async (id, args) => { state.calls.replace.push({ id, args }); return { id, shareUrl: 'https://share/' + id, mediaUrl: 'https://media/' + id + '.mp3', status: 'published' }; },
    publishEpisode: async (id) => { state.calls.publish.push(id); return { id }; },
  };
  state.install = () => jobs.__setDepsForTest({ neon: state.neon, synthesize: (t, o) => state.synthesize(t, o), transistor: state.transistor });
  state.install();
  return state;
}

async function run(args) {
  const res = await jobs.startPodcastJob({ env: ENV, familyRef: 'ref1', model: model(), ...args });
  await jobs.waitForJob(res.jobId);
  return { res, job: jobs.getJobForArticle('demo', args && args.familyRef ? args.familyRef : 'ref1') };
}

const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const tick = () => new Promise((r) => setImmediate(r));

beforeEach(() => jobs.__resetForTest());

test('no EpisodeId: creates episode and writes metadata', async () => {
  const f = fakes();
  const { res, job } = await run();
  assert.equal(res.status, 'processing');
  assert.equal(job.state, 'done');
  assert.equal(f.calls.create.length, 1);
  assert.equal(f.calls.create[0].title, 'Title');
  assert.match(f.calls.create[0].description, /Summary/);
  assert.match(f.calls.create[0].description, /https:\/\/example\.com\/a/);
  const md = readPodcastMetadata(f.xml);
  assert.equal(md.shareUrl, 'https://share/100');
  assert.equal(md.mediaUrl, 'https://media/100.mp3');
  assert.equal(md.episodeId, '100');
  assert.match(md.textHash, /^sha256:/);
  assert.equal(md.status, 'ready');
  assert.equal(md.provider, 'openai');
  assert.equal(md.enabled, true);
  assert.equal(job.fellBack, true);
  assert.deepEqual(job.chunk, { done: 1, total: 2 });
});

test('stored EpisodeId and different hash: replaces, never creates', async () => {
  const f = fakes({ xml: xmlWith('<Enabled>true</Enabled><EpisodeId>55</EpisodeId><TextHash>sha256:old</TextHash><Status>ready</Status>') });
  const { job } = await run();
  assert.equal(job.state, 'done');
  assert.equal(f.calls.create.length, 0);
  assert.equal(f.calls.replace.length, 1);
  assert.equal(f.calls.replace[0].id, '55');
  assert.equal(f.calls.publish.length, 0);
  assert.equal(readPodcastMetadata(f.xml).episodeId, '55');
});

test('same hash, not forced: unchanged, no synthesis', async () => {
  const f = fakes();
  await run();
  f.calls.synth.length = 0;
  const { job } = await run();
  assert.equal(job.state, 'unchanged');
  assert.equal(f.calls.synth.length, 0);
});

test('same hash, forced: regenerates via replace', async () => {
  const f = fakes();
  await run();
  const { job } = await run({ force: true });
  assert.equal(job.state, 'done');
  assert.equal(f.calls.create.length, 1);
  assert.equal(f.calls.replace.length, 1);
});

test('Enabled=false with force: disabled, nothing called', async () => {
  const f = fakes({ xml: xmlWith('<Enabled>false</Enabled>') });
  const { job } = await run({ force: true });
  assert.equal(job.state, 'disabled');
  assert.equal(f.calls.synth.length, 0);
  assert.equal(f.calls.create.length, 0);
  assert.equal(f.calls.update, 0);
});

test('no Podcast node: disabled', async () => {
  const f = fakes({ xml: `${HEAD}<ObjectMetadata><General/></ObjectMetadata>` });
  const { job } = await run();
  assert.equal(job.state, 'disabled');
  assert.equal(f.calls.synth.length, 0);
});

test('without model, fetches story XML via getStoryXml', async () => {
  const f = fakes({ storyXml: storyXmlOf('Fetched', 'S', '<p>First <b>bold</b> line.</p>\n      <p>Second.</p>') });
  const res = await jobs.startPodcastJob({ env: ENV, familyRef: 'ref1' });
  await jobs.waitForJob(res.jobId);
  assert.equal(f.calls.synth[0].text, 'Fetched\n\nS\n\nFirst bold line.\n\nSecond.');
});

test('replace hits EpisodeNotFoundError: creates new episode, overwrites EpisodeId', async () => {
  const f = fakes({ xml: xmlWith('<Enabled>true</Enabled><EpisodeId>55</EpisodeId><TextHash>sha256:old</TextHash><Status>ready</Status>') });
  f.transistor.replaceEpisodeAudio = async (id) => { throw new EpisodeNotFoundError(id); };
  const { job } = await run();
  assert.equal(job.state, 'done');
  assert.equal(f.calls.create.length, 1);
  assert.equal(readPodcastMetadata(f.xml).episodeId, '100');
});

test('synthesize throws: failed, Status=failed, existing ShareUrl kept', async () => {
  const f = fakes({ xml: xmlWith('<Enabled>true</Enabled><ShareUrl>https://share/old</ShareUrl><EpisodeId>55</EpisodeId><TextHash>sha256:old</TextHash><Status>ready</Status>') });
  f.synthesize = async () => { throw new Error('tts down'); };
  const { job } = await run();
  assert.equal(job.state, 'failed');
  assert.match(job.error, /tts down/);
  const md = readPodcastMetadata(f.xml);
  assert.equal(md.status, 'failed');
  assert.equal(md.shareUrl, 'https://share/old');
  assert.ok(md.updatedAt);
});

test('second start while running coalesces and reruns exactly once', async () => {
  let version = 0;
  const f = fakes({ storyXml: () => storyXmlOf('Second', 'S') });
  const gate = deferred();
  const orig = f.synthesize;
  f.synthesize = async (t, o) => { if (!f.calls.synth.length) await gate.promise; return orig(t, o); };
  const first = await jobs.startPodcastJob({ env: ENV, familyRef: 'ref1', model: model('First') });
  await tick();
  const second = await jobs.startPodcastJob({ env: ENV, familyRef: 'ref1' });
  assert.deepEqual(second, { status: 'queued', jobId: first.jobId });
  assert.equal(jobs.getJobForArticle('demo', 'ref1').rerunRequested, true);
  gate.resolve();
  await jobs.waitForJob(first.jobId);
  const rerun = jobs.getJobForArticle('demo', 'ref1');
  assert.notEqual(rerun.id, first.jobId);
  await jobs.waitForJob(rerun.id);
  assert.equal(f.calls.synth.length, 2);
  assert.match(f.calls.synth[1].text, /^Second/);
  await tick();
  assert.equal(jobs.getJobForArticle('demo', 'ref1').id, rerun.id);
  void version;
});

test('coalescing also applies while a job is waiting for a slot', async () => {
  const f = fakes();
  const gate = deferred();
  const orig = f.synthesize;
  f.synthesize = async (t, o) => { await gate.promise; return orig(t, o); };
  await jobs.startPodcastJob({ env: ENV, familyRef: 'a', model: model('A') });
  await jobs.startPodcastJob({ env: ENV, familyRef: 'b', model: model('B') });
  const c = await jobs.startPodcastJob({ env: ENV, familyRef: 'c', model: model('C') });
  assert.equal(jobs.getJobForArticle('demo', 'c').state, 'waiting');
  const again = await jobs.startPodcastJob({ env: ENV, familyRef: 'c' });
  assert.deepEqual(again, { status: 'queued', jobId: c.jobId });
  gate.resolve();
  await jobs.waitForJob(c.jobId);
});

test('global cap of 2 running; third runs after one finishes', async () => {
  const f = fakes();
  const gates = [deferred(), deferred(), deferred()];
  let active = 0;
  let peak = 0;
  let n = 0;
  const orig = f.synthesize;
  f.synthesize = async (t, o) => {
    const g = gates[n++];
    active += 1; peak = Math.max(peak, active);
    await g.promise;
    active -= 1;
    return orig(t, o);
  };
  const ids = [];
  for (const ref of ['a', 'b', 'c']) ids.push((await jobs.startPodcastJob({ env: ENV, familyRef: ref, model: model(ref) })).jobId);
  await tick();
  assert.equal(n, 2);
  assert.equal(jobs.getJobForArticle('demo', 'c').state, 'waiting');
  gates[0].resolve();
  await jobs.waitForJob(ids[0]);
  await tick();
  assert.equal(n, 3);
  gates[1].resolve(); gates[2].resolve();
  await Promise.all(ids.map((id) => jobs.waitForJob(id)));
  assert.equal(peak, 2);
  assert.ok(ids.every((id) => true));
  assert.equal(jobs.getJobForArticle('demo', 'c').state, 'done');
});

test('updateNodeMetadata fails after createEpisode: failed, no second create', async () => {
  const f = fakes({ updateOk: () => false });
  const { job } = await run();
  assert.equal(job.state, 'failed');
  assert.equal(f.calls.create.length, 1);
});

test('R6a: createEpisode failing with episodeId persists it and Status=failed', async () => {
  const f = fakes();
  f.transistor.createEpisode = async (args) => {
    f.calls.create.push(args);
    const err = new Error('publish failed');
    err.episodeId = '77';
    throw err;
  };
  const { job } = await run();
  assert.equal(job.state, 'failed');
  assert.equal(f.calls.create.length, 1);
  const md = readPodcastMetadata(f.xml);
  assert.equal(md.episodeId, '77');
  assert.equal(md.status, 'failed');
});

test('replace returning status published does not call publish, even after a failed run', async () => {
  const f = fakes({ xml: xmlWith('<Enabled>true</Enabled><EpisodeId>55</EpisodeId><TextHash>sha256:old</TextHash><Status>failed</Status>') });
  f.transistor.replaceEpisodeAudio = async (id, args) => { f.calls.replace.push({ id, args }); return { id, shareUrl: 'https://share/' + id, mediaUrl: 'https://media/' + id + '.mp3', status: 'published' }; };
  const { job } = await run();
  assert.equal(job.state, 'done');
  assert.equal(f.calls.replace.length, 1);
  assert.deepEqual(f.calls.publish, []);
  assert.equal(readPodcastMetadata(f.xml).status, 'ready');
});

test('replace returning status draft publishes once', async () => {
  const f = fakes({ xml: xmlWith('<Enabled>true</Enabled><EpisodeId>55</EpisodeId><TextHash>sha256:old</TextHash><Status>ready</Status>') });
  f.transistor.replaceEpisodeAudio = async (id, args) => { f.calls.replace.push({ id, args }); return { id, shareUrl: 'https://share/' + id, mediaUrl: 'https://media/' + id + '.mp3', status: 'draft' }; };
  const { job } = await run();
  assert.equal(job.state, 'done');
  assert.deepEqual(f.calls.publish, ['55']);
  assert.equal(readPodcastMetadata(f.xml).status, 'ready');
});

test('description includes article url only when absolute', async () => {
  const f = fakes();
  await run({ model: { title: 'T', summary: 'Sum', url: '/news/x/index.html' } });
  assert.equal(f.calls.create[0].description, 'Sum');
  jobs.__resetForTest();
  const g = fakes();
  await run({ model: { title: 'T', summary: 'Sum', url: 'https://example.com/a' } });
  assert.equal(g.calls.create[0].description, 'Sum\n\nhttps://example.com/a');
});

test('forced start coalescing into a running job keeps force on the rerun', async () => {
  const f = fakes();
  const gate = deferred();
  const orig = f.synthesize;
  f.synthesize = async (t, o) => { if (!f.calls.synth.length) await gate.promise; return orig(t, o); };
  const first = await jobs.startPodcastJob({ env: ENV, familyRef: 'ref1', model: model() });
  await tick();
  await jobs.startPodcastJob({ env: ENV, familyRef: 'ref1', force: true });
  await jobs.startPodcastJob({ env: ENV, familyRef: 'ref1' });
  gate.resolve();
  await jobs.waitForJob(first.jobId);
  const rerun = jobs.getJobForArticle('demo', 'ref1');
  assert.notEqual(rerun.id, first.jobId);
  assert.equal(rerun._args.force, true);
  await jobs.waitForJob(rerun.id);
  // text unchanged but forced: second synthesis still happens
  assert.equal(f.calls.synth.length, 2);
});

test('decideWebhook is pure and defaults to start', () => {
  const r = jobs.decideWebhook({ model: model(), force: false });
  assert.equal(r.action, 'start');
  assert.match(r.textHash, /^sha256:/);
  assert.equal(jobs.decideWebhook({ model: { ...model(), podcast: { enabled: false } }, force: true }).action, 'disabled');
  const same = jobs.decideWebhook({ model: model(), force: false });
  assert.equal(jobs.decideWebhook({ model: { ...model(), podcast: { enabled: true, textHash: same.textHash } }, force: false }).action, 'unchanged');
  assert.equal(jobs.decideWebhook({ model: { ...model(), podcast: { enabled: true, textHash: same.textHash } }, force: true }).action, 'start');
});

test('fix1: failed write-back keeps episode id; next run replaces, never creates', async () => {
  let failing = true;
  const f = fakes({ updateOk: () => !failing });
  const first = await run();
  assert.equal(first.job.state, 'failed');
  assert.equal(f.calls.create.length, 1);
  failing = false;
  const second = await run({ model: model('Changed') });
  assert.equal(second.job.state, 'done');
  assert.equal(f.calls.create.length, 1);
  assert.equal(f.calls.replace.length, 1);
  assert.equal(f.calls.replace[0].id, '100');
  assert.equal(readPodcastMetadata(f.xml).episodeId, '100');
});

test('fix2: job stays active while failure write is pending', async () => {
  const f = fakes();
  f.synthesize = async () => { throw new Error('boom'); };
  const gate = deferred();
  const origUpdate = f.neon.updateNodeMetadata;
  f.neon.updateNodeMetadata = async (r, x) => { await gate.promise; return origUpdate(r, x); };
  const first = await jobs.startPodcastJob({ env: ENV, familyRef: 'ref1', model: model() });
  await tick(); await tick();
  const second = await jobs.startPodcastJob({ env: ENV, familyRef: 'ref1' });
  assert.deepEqual(second, { status: 'queued', jobId: first.jobId });
  gate.resolve();
  await jobs.waitForJob(first.jobId);
});

function lockedError(updateContextId) {
  const err = new Error('Request failed with status code 409');
  err.response = { status: 409, data: { error: { code: 6522, data: { lockInfo: { userUpdateRef: { updateContextId } } } } } };
  return err;
}

test('article locked in NeonApp (409/6522): write is retried in the lock owner update context', async () => {
  const f = fakes();
  const seen = [];
  const origGet = f.neon.getNodeMetadata;
  const origUpdate = f.neon.updateNodeMetadata;
  f.neon.getNodeMetadata = async (ref, opts) => { seen.push(['get', opts && opts.updateContextId]); return origGet(ref); };
  f.neon.updateNodeMetadata = async (ref, xml, opts) => {
    seen.push(['put', opts && opts.updateContextId]);
    if (!opts || !opts.updateContextId) throw lockedError('NeonApp-abc');
    return origUpdate(ref, xml);
  };
  const { job } = await run();
  assert.equal(job.state, 'done');
  assert.deepEqual(seen.filter(([op]) => op === 'put'), [['put', undefined], ['put', 'NeonApp-abc']]);
  assert.ok(seen.some(([op, ctx]) => op === 'get' && ctx === 'NeonApp-abc'), 'metadata re-read in the owner context');
  assert.equal(readPodcastMetadata(f.xml).episodeId, '100');
});

test('409 without lock owner context is not retried', async () => {
  const f = fakes();
  f.neon.updateNodeMetadata = async () => { const e = new Error('409'); e.response = { status: 409, data: { error: { code: 1 } } }; throw e; };
  const { job } = await run();
  assert.equal(job.state, 'failed');
});

test('episode without share_url is re-read once via getEpisode', async () => {
  const f = fakes();
  f.transistor.createEpisode = async (args) => { f.calls.create.push(args); return { id: '100', shareUrl: null, mediaUrl: 'https://media/100.mp3', status: 'published' }; };
  f.transistor.getEpisode = async (id) => ({ id, shareUrl: 'https://share.transistor.fm/s/abc', mediaUrl: 'https://media/100.mp3', status: 'published' });
  const { job } = await run();
  assert.equal(job.state, 'done');
  assert.equal(readPodcastMetadata(f.xml).shareUrl, 'https://share.transistor.fm/s/abc');
});

test('ImportUrl is written as the Transistor API episode URL', async () => {
  const f = fakes();
  const { job } = await run();
  assert.equal(job.state, 'done');
  assert.equal(readPodcastMetadata(f.xml).importUrl, 'https://api.transistor.fm/v1/episodes/100');
  assert.match(f.xml, /<EpisodeId>100<\/EpisodeId><ImportUrl>/);
});
