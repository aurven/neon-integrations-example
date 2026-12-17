'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const jobs = require('../../src/helpers/social/video-jobs.js');
const realShotstack = require('../../src/connectors/shotstack-connector.js');
const { QuotaExceededError } = require('../../src/helpers/tts/errors.js');

const VIDEO = { script: 'Hello world.', title: 'Big news', beats: [{ text: 'a', keywords: ['k'] }, { text: 'b', keywords: ['j'] }, { text: 'c', keywords: ['m'] }] };
const ALIGNMENT = { characters: [...'Hello world.'], character_start_times_seconds: [...Array(12)].map((_, i) => i * 0.5), character_end_times_seconds: [...Array(12)].map((_, i) => i * 0.5 + 0.5) };

function makeDeps(over = {}) {
    const calls = { steps: [], uploads: [], renders: [], states: [], voice: 0 };
    const job = () => jobs.getVideoJobForArticle('e', 'F1');
    const deps = {
        synthesize: async () => { calls.voice++; calls.steps.push((job() || {}).step); return { audio: Buffer.from('mp3'), alignment: ALIGNMENT }; },
        pickVisuals: async () => [{ type: 'image', src: 'http://img', start: 2.5, length: 1 }],
        cloudinary: {
            uploadBuffer: async (buf, name, opts) => { calls.steps.push((job() || {}).step); calls.uploads.push(['buf', opts]); return { publicId: 'pid-a', secureUrl: 'https://c/a.mp3' }; },
            uploadFromUrl: async (url, opts) => { calls.steps.push((job() || {}).step); calls.uploads.push(['url', url, opts]); return { publicId: 'pid-v', secureUrl: 'https://c/v.mp4', duration: 33.5 }; },
            thumbnailUrl: (id, type) => `thumb:${id}:${type}`,
        },
        shotstack: {
            buildVerticalEdit: realShotstack.buildVerticalEdit,
            submitRender: async (edit) => { calls.steps.push((job() || {}).step); calls.renders.push(edit); return { id: 'r1' }; },
            waitForRender: async () => ({ status: 'done', url: 'https://shotstack/out.mp4' }),
        },
        updateVideoState: async (neon, ref, mutate) => { const s = mutate({ title: 'old' }); calls.states.push([ref, s]); return s; },
        now: () => new Date('2026-12-09T10:00:00Z'),
        ...over,
    };
    return { deps, calls, bind: () => {} };
}

async function run(args, mk = makeDeps()) {
    jobs.__setDepsForTest(mk.deps);
    const { jobId } = jobs.startVideoJob({ neon: {}, env: { id: 'e' }, familyRef: 'F1', demo: false, video: VIDEO, imageUrl: 'http://img', outletName: 'Daily', ...args });
    mk.bind(() => jobs.getVideoJob(jobId));
    await jobs.waitForVideoJob(jobId);
    return { job: jobs.getVideoJob(jobId), mk };
}

test.beforeEach(() => jobs.__resetForTest());
test.after(() => jobs.__resetForTest());

test('happy path: steps in order, folders, state written', async () => {
    const mk = makeDeps();
    jobs.__setDepsForTest(mk.deps);
    const { jobId, existing } = jobs.startVideoJob({ neon: {}, env: { id: 'e' }, familyRef: 'F1', demo: false, video: VIDEO, imageUrl: 'http://img', outletName: 'Daily' });
    assert.equal(existing, false);
    mk.bind(() => jobs.getVideoJob(jobId));
    await jobs.waitForVideoJob(jobId);
    const job = jobs.getVideoJob(jobId);
    assert.deepEqual(mk.calls.steps, ['voicing', 'uploading-audio', 'rendering', 'uploading-video']);
    assert.equal(job.status, 'done');
    assert.equal(job.step, 'done');
    assert.equal(mk.calls.uploads[0][1].folder, 'niex/social-video/F1/audio');
    assert.equal(mk.calls.uploads[0][1].resourceType, 'video');
    assert.equal(mk.calls.uploads[1][2].folder, 'niex/social-video/F1/video');
    assert.equal(mk.calls.uploads[1][1], 'https://shotstack/out.mp4');
    const edit = mk.calls.renders[0];
    assert.equal(edit.timeline.soundtrack.src, 'https://c/a.mp3');
    assert.equal(job.result.secureUrl, 'https://c/v.mp4');
    assert.equal(job.result.posterUrl, 'thumb:pid-v:video');
    assert.equal(job.result.durationSec, 33.5);
    assert.deepEqual(job.result, { ...job.result, publicId: 'pid-v', renderedAt: '2026-12-09T10:00:00.000Z' });
    assert.equal(mk.calls.states.length, 1);
    assert.equal(mk.calls.states[0][1].status, 'rendered');
    assert.equal(mk.calls.states[0][1].title, 'old');
    assert.equal(mk.calls.states[0][1].render.secureUrl, 'https://c/v.mp4');
    assert.ok(job.finishedAt);
});

test('901-char script is rejected before ElevenLabs', () => {
    const mk = makeDeps();
    jobs.__setDepsForTest(mk.deps);
    assert.throws(() => jobs.startVideoJob({ neon: {}, env: { id: 'e' }, familyRef: 'F1', video: { ...VIDEO, script: 'a'.repeat(901) }, outletName: 'D' }),
        (e) => e.code === 'INVALID_SCRIPT' && Array.isArray(e.problems) && e.problems.length > 0);
    assert.equal(mk.calls.voice, 0);
});

test('same article while running returns the existing job', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const mk = makeDeps({ synthesize: async () => { await gate; return { audio: Buffer.from('x'), alignment: ALIGNMENT }; } });
    jobs.__setDepsForTest(mk.deps);
    const a = jobs.startVideoJob({ neon: {}, env: { id: 'e' }, familyRef: 'F1', video: VIDEO, outletName: 'D' });
    const b = jobs.startVideoJob({ neon: {}, env: { id: 'e' }, familyRef: 'F1', video: VIDEO, outletName: 'D' });
    assert.deepEqual(b, { jobId: a.jobId, existing: true });
    assert.equal(jobs.getVideoJobForArticle('e', 'F1').id, a.jobId);
    release();
    await jobs.waitForVideoJob(a.jobId);
});

test('third concurrent article gets BUSY', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const mk = makeDeps({ synthesize: async () => { await gate; return { audio: Buffer.from('x'), alignment: ALIGNMENT }; } });
    jobs.__setDepsForTest(mk.deps);
    const a = jobs.startVideoJob({ neon: {}, env: { id: 'e' }, familyRef: 'A', video: VIDEO, outletName: 'D' });
    const b = jobs.startVideoJob({ neon: {}, env: { id: 'e' }, familyRef: 'B', video: VIDEO, outletName: 'D' });
    assert.throws(() => jobs.startVideoJob({ neon: {}, env: { id: 'e' }, familyRef: 'C', video: VIDEO, outletName: 'D' }), (e) => e.code === 'BUSY');
    release();
    await Promise.all([jobs.waitForVideoJob(a.jobId), jobs.waitForVideoJob(b.jobId)]);
    assert.doesNotThrow(() => jobs.startVideoJob({ neon: {}, env: { id: 'e' }, familyRef: 'C', video: VIDEO, outletName: 'D' }));
});

test('quota and render failures are readable, state gets failed, no unhandled rejection', async () => {
    const seen = [];
    const spy = (e) => seen.push(e);
    process.on('unhandledRejection', spy);
    try {
        const mk = makeDeps({ synthesize: async () => { throw new QuotaExceededError('quota'); } });
        let { job } = await run({}, mk);
        assert.equal(job.status, 'failed');
        assert.equal(job.error, 'Voice quota exceeded (ElevenLabs)');
        assert.deepEqual(mk.calls.states[0][1], { title: 'old', status: 'failed', error: 'Voice quota exceeded (ElevenLabs)' });
        jobs.__resetForTest();
        const mk2 = makeDeps({ shotstack: { buildVerticalEdit: realShotstack.buildVerticalEdit, submitRender: async () => ({ id: 'r' }), waitForRender: async () => { throw new Error('Shotstack render r failed: bad asset'); } } });
        ({ job } = await run({ familyRef: 'F2' }, mk2));
        assert.equal(job.status, 'failed');
        assert.equal(job.error, 'Render failed: bad asset');
        await new Promise((r) => setImmediate(r));
        assert.deepEqual(seen, []);
    } finally { process.off('unhandledRejection', spy); }
});

test('demo mode: demo folder, Neon never written', async () => {
    const mk = makeDeps();
    const { job } = await run({ demo: true, neon: null }, mk);
    assert.equal(job.status, 'done');
    assert.equal(mk.calls.uploads[0][1].folder, 'niex/social-video/demo');
    assert.equal(mk.calls.uploads[1][2].folder, 'niex/social-video/demo');
    assert.equal(mk.calls.states.length, 0);
});

test('Video/Draft write failure keeps the job done and records writeError', async () => {
    const mk = makeDeps({ updateVideoState: async () => { throw new Error('locked'); } });
    const { job } = await run({}, mk);
    assert.equal(job.status, 'done');
    assert.ok(job.result.secureUrl);
    assert.equal(job.writeError, 'locked');
});

test('pipeline deps run inside the job env context even when started outside one', async () => {
    const context = require('../../src/helpers/neon-env/context.js');
    const seen = [];
    const mk = makeDeps({
        synthesize: async () => { seen.push(context.currentEnv()); return { audio: Buffer.from('x'), alignment: ALIGNMENT }; },
        updateVideoState: async (n, r, mutate) => { seen.push(context.currentEnv()); return mutate(null); },
    });
    const env = { id: 'e', name: 'envE' };
    jobs.__setDepsForTest(mk.deps);
    assert.equal(context.currentEnv(), null);
    const { jobId } = jobs.startVideoJob({ env, neon: {}, familyRef: 'F1', video: VIDEO, outletName: 'D' });
    await jobs.waitForVideoJob(jobId);
    assert.deepEqual(seen, [env, env]);
});

test('while Video/Draft is being written the job is running/saving and still coalesces', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const mk = makeDeps({ updateVideoState: async (n, r, mutate) => { await gate; return mutate(null); } });
    jobs.__setDepsForTest(mk.deps);
    const a = jobs.startVideoJob({ env: { id: 'e' }, neon: {}, familyRef: 'F1', video: VIDEO, outletName: 'D' });
    for (let i = 0; i < 50 && jobs.getVideoJob(a.jobId).step !== 'saving'; i++) await new Promise((r) => setImmediate(r));
    assert.equal(jobs.getVideoJob(a.jobId).status, 'running');
    assert.equal(jobs.getVideoJob(a.jobId).step, 'saving');
    assert.deepEqual(jobs.startVideoJob({ env: { id: 'e' }, neon: {}, familyRef: 'F1', video: VIDEO, outletName: 'D' }), { jobId: a.jobId, existing: true });
    release();
    await jobs.waitForVideoJob(a.jobId);
    assert.equal(jobs.getVideoJob(a.jobId).status, 'done');
});

test('initialPatch is written first with the jobId; a fast failure ends as failed (final write last)', async () => {
    const mk = makeDeps({ synthesize: async () => { throw new Error('no key'); } });
    let state = null;
    const writes = [];
    mk.deps.updateVideoState = async (neon, ref, mutate) => { state = mutate(state); writes.push(state.status); return state; };
    const { job } = await run({ initialPatch: { status: 'rendering' } }, mk);
    assert.equal(job.status, 'failed');
    assert.deepEqual(writes, ['rendering', 'failed']);
    assert.equal(state.status, 'failed');
    assert.equal(state.jobId, job.id);
});

test('initialPatch write failure is logged and the job continues', async () => {
    const mk = makeDeps();
    let n = 0;
    mk.deps.updateVideoState = async (neon, ref, mutate) => { n++; if (n === 1) throw new Error('locked'); return mutate({}); };
    const { job } = await run({ initialPatch: { status: 'rendering' } }, mk);
    assert.equal(job.status, 'done');
});

test('imageRef: rendition fetched from Neon, uploaded to the /image folder, Cloudinary URL goes to pickVisuals', async () => {
    const mk = makeDeps();
    let seen; const fetched = [];
    mk.deps.pickVisuals = async (a) => { seen = a; return [{ type: 'image', src: 'x', start: 2.5, length: 1 }]; };
    const up = mk.deps.cloudinary.uploadBuffer;
    const uploads = [];
    mk.deps.cloudinary.uploadBuffer = async (buf, name, opts) => { uploads.push(opts); return opts.resourceType === 'image' ? { publicId: 'pid-i', secureUrl: 'https://c/i.jpg' } : up(buf, name, opts); };
    const neon = { getNodeFile: async (ref) => { fetched.push(ref); return Buffer.from('jpg'); } };
    const { job } = await run({ neon, imageUrl: null, imageRef: 'IMG1' }, mk);
    assert.equal(job.status, 'done');
    assert.deepEqual(fetched, ['IMG1']);
    assert.equal(uploads.find((o) => o.resourceType === 'image').folder, 'niex/social-video/F1/image');
    assert.equal(seen.imageUrl, 'https://c/i.jpg');
});

test('imageCrop: Cloudinary crop URL of the Portrait box goes to pickVisuals', async () => {
    const mk = makeDeps();
    let seen;
    mk.deps.pickVisuals = async (a) => { seen = a; return [{ type: 'image', src: 'x', start: 2.5, length: 1 }]; };
    const up = mk.deps.cloudinary.uploadBuffer;
    mk.deps.cloudinary.uploadBuffer = async (buf, name, opts) => (opts.resourceType === 'image' ? { publicId: 'f/pid-i', secureUrl: 'https://c/i.jpg', width: 1500, height: 1061 } : up(buf, name, opts));
    mk.deps.cloudinary.deliveryUrl = (pid, o) => `https://cdn/${o.transformation}/${pid}`;
    const neon = { getNodeFile: async () => Buffer.from('jpg') };
    const { job } = await run({ neon, imageUrl: null, imageRef: 'IMG1', imageCrop: { x: 0.2, y: 0, w: 0.391, h: 0.983 } }, mk);
    assert.equal(job.status, 'done');
    assert.equal(seen.imageUrl, 'https://cdn/c_crop,x_300,y_0,w_587,h_1043/f/pid-i');
});

test('imageRef fetch failure: no image, job still renders', async () => {
    const mk = makeDeps();
    let seen;
    mk.deps.pickVisuals = async (a) => { seen = a; return [{ type: 'image', src: 'x', start: 2.5, length: 1 }]; };
    const neon = { getNodeFile: async () => { throw new Error('404'); } };
    const { job } = await run({ neon, imageUrl: null, imageRef: 'IMG1' }, mk);
    assert.equal(job.status, 'done');
    assert.equal(seen.imageUrl, null);
});

test('missing voice timing (duration < 5 s) fails before any upload or render', async () => {
  const mk = makeDeps({ synthesize: async () => ({ audio: Buffer.from('mp3'), alignment: null }) });
  const { job } = await run({}, mk);
  assert.equal(job.status, 'failed');
  assert.equal(job.error, 'Voice timing missing');
  assert.equal(mk.calls.uploads.length, 0);
  assert.equal(mk.calls.renders.length, 0);
});
