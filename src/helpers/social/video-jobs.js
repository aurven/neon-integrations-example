'use strict';
/**
 * Social video render jobs: in memory, one active job per article, at most MAX_RUNNING running at once.
 * Steps: voicing -> uploading-audio -> rendering -> uploading-video -> done | failed
 * (the script is written beforehand; `scripting` is only a panel-side label).
 */
const crypto = require('node:crypto');
const context = require('../neon-env/context.js');
const { validateVideoScript } = require('./video-script.js');
const { wordsFromAlignment, chunkCaptions, audioDuration } = require('./captions.js');

const MAX_RUNNING = 2;
const RETENTION_MS = 60 * 60 * 1000;
const CLOUD_ROOT = 'niex/social-video';

const jobs = new Map();
let seq = 0;
let deps = {};

function defaultDeps() {
    return {
        synthesize: (text) => require('../tts/narration.js').synthesizeNarration(text),
        pickVisuals: (...args) => require('./video-visuals.js').pickVisuals(...args),
        cloudinary: require('../../connectors/cloudinary-connector.js'),
        shotstack: require('../../connectors/shotstack-connector.js'),
        updateVideoState: (...args) => require('./neon-write.js').updateVideoState(...args),
        now: () => new Date(),
    };
}
const dep = (name) => (deps[name] !== undefined && deps[name] !== null ? deps[name] : defaultDeps()[name]);

const log = (job, message) => console.log(`[video-job] ${job.id} env=${job.envId} ref=${job.familyRef} ${message}`);
const isActive = (job) => job.status === 'running';

function newJobId() {
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    let id;
    do { id = `vid-${day}-${crypto.randomBytes(3).toString('hex')}`; } while (jobs.has(id));
    return id;
}

function hidden(job, props) {
    for (const [key, value] of Object.entries(props)) Object.defineProperty(job, key, { value, writable: true, enumerable: false });
}

function errorMessage(err) {
    if (err && err.name === 'QuotaExceededError') return 'Voice quota exceeded (ElevenLabs)';
    const msg = (err && err.message) || String(err);
    const m = /^Shotstack render \S+ failed: (.*)$/s.exec(msg);
    return m ? `Render failed: ${m[1]}` : msg;
}

// Cloudinary URL that cuts the Portrait soft crop (fractions of the image) out of the uploaded picture.
function portraitUrl(cloudinary, img, crop) {
    if (!crop || !(img.width > 0) || !(img.height > 0) || !img.publicId) return null;
    const px = (f, n) => Math.max(0, Math.round(f * n));
    const w = px(crop.w, img.width);
    const h = px(crop.h, img.height);
    if (!w || !h) return null;
    const transformation = `c_crop,x_${px(crop.x, img.width)},y_${px(crop.y, img.height)},w_${w},h_${h}`;
    return cloudinary.deliveryUrl(img.publicId, { resourceType: 'image', transformation });
}

function coded(code, message, extra) {
    return Object.assign(new Error(message), { code }, extra);
}

async function pipeline(job) {
    const { video, outletName, demo, familyRef, imageRef, imageCrop, neon } = job._args;
    let imageUrl = job._args.imageUrl;
    const folderBase = demo ? `${CLOUD_ROOT}/demo` : `${CLOUD_ROOT}/${familyRef}`;
    const audioFolder = demo ? folderBase : `${folderBase}/audio`;
    const videoFolder = demo ? folderBase : `${folderBase}/video`;
    const cloudinary = dep('cloudinary');
    const shotstack = dep('shotstack');

    job.step = 'voicing';
    const voice = await dep('synthesize')(video.script);
    const words = voice.words || wordsFromAlignment(voice.alignment);
    if (voice.fellBack) log(job, `voice via ${voice.provider} (fallback: ${voice.fallbackReason})`);
    const durationSec = audioDuration(words);
    if (!(durationSec >= 5)) throw new Error('Voice timing missing');
    const captions = chunkCaptions(words);

    job.step = 'uploading-audio';
    const audio = await cloudinary.uploadBuffer(voice.audio, `${job.id}.mp3`, { resourceType: 'video', folder: audioFolder, publicId: job.id });
    // Neon renditions are not public: copy the main image to Cloudinary so Shotstack can fetch it.
    if (!imageUrl && imageRef && neon && !demo) {
        try {
            const buf = await neon.getNodeFile(imageRef);
            const img = await cloudinary.uploadBuffer(buf, `${job.id}-image`, { resourceType: 'image', folder: `${folderBase}/image` });
            imageUrl = portraitUrl(cloudinary, img, imageCrop) || img.secureUrl;
            log(job, imageUrl === img.secureUrl ? 'main image: full picture (no Portrait crop)' : 'main image: Portrait crop');
        } catch (err) {
            log(job, `main image dropped: ${(err && err.message) || err}`);
            imageUrl = null;
        }
    } else if (!imageUrl) {
        log(job, 'no main image');
    }
    const clips = await dep('pickVisuals')({ imageUrl, beats: video.beats, durationSec });

    job.step = 'rendering';
    const edit = shotstack.buildVerticalEdit({
        audioUrl: audio.secureUrl, durationSec, clips, captions,
        titleCard: { text: video.title }, endCard: { text: outletName, subtext: `Read more on ${outletName}` },
    });
    const { id: renderId } = await shotstack.submitRender(edit);
    const render = await shotstack.waitForRender(renderId);
    if (render.status && render.status !== 'done') throw new Error(`Shotstack render ${renderId} failed: ${render.error || 'unknown error'}`);

    job.step = 'uploading-video';
    const uploaded = await cloudinary.uploadFromUrl(render.url, { resourceType: 'video', folder: videoFolder, publicId: job.id });
    job.result = {
        publicId: uploaded.publicId,
        secureUrl: uploaded.secureUrl,
        posterUrl: cloudinary.thumbnailUrl(uploaded.publicId, 'video'),
        durationSec: uploaded.duration || durationSec,
        renderedAt: dep('now')().toISOString(),
    };
}

// Persist to Video/Draft (non-demo). A write failure never fails the job: it is logged and kept on writeError.
async function writeState(job, patch) {
    if (job._args.demo) return;
    try {
        await dep('updateVideoState')(job._args.neon, job.familyRef, (prev) => ({ ...(prev || {}), ...patch }));
    } catch (err) {
        job.writeError = (err && err.message) || String(err);
        log(job, `could not write Video/Draft: ${job.writeError}`);
    }
}

async function execute(job) {
    // Written first so the 'rendering' marker can never land after the job's own final write.
    if (job._args.initialPatch) await writeState(job, { ...job._args.initialPatch, jobId: job.id });
    try {
        await pipeline(job);
        job.step = 'saving'; // stays 'running' until the Video/Draft write returns
        await writeState(job, { status: 'rendered', render: job.result, error: undefined });
        job.status = 'done';
        job.step = 'done';
    } catch (err) {
        job.error = errorMessage(err);
        log(job, `failed at ${job.step}: ${job.error}`);
        job.failedStep = job.step;
        job.step = 'saving';
        await writeState(job, { status: 'failed', error: job.error });
        job.status = 'failed';
        job.step = 'failed';
    }
}

async function runJob(job) {
    try {
        await context.run(job._args.env, () => execute(job));
    } catch (err) {
        job.status = 'failed';
        job.step = 'failed';
        job.error = (err && err.message) || String(err);
    }
    job.finishedAt = dep('now')().toISOString();
    log(job, job.status);
    const timer = setTimeout(() => jobs.delete(job.id), RETENTION_MS);
    if (timer.unref) timer.unref();
    job._timer = timer;
    job._resolve();
}

function activeJobFor(envId, familyRef) {
    for (const job of jobs.values()) if (job.envId === envId && job.familyRef === familyRef && isActive(job)) return job;
    return null;
}

/** Throws Error with code INVALID_SCRIPT (and `problems`) or BUSY. Same article already active: { jobId, existing: true }. */
function startVideoJob({ env, neon, familyRef, demo = false, video, imageUrl, imageRef, imageCrop, initialPatch, outletName } = {}) {
    const envId = env && env.id;
    const running = activeJobFor(envId, familyRef);
    if (running) return { jobId: running.id, existing: true };
    const problems = validateVideoScript(video);
    if (problems.length) throw coded('INVALID_SCRIPT', `Invalid video script: ${problems.join('; ')}`, { problems });
    let active = 0;
    for (const job of jobs.values()) if (isActive(job)) active += 1;
    if (active >= MAX_RUNNING) throw coded('BUSY', 'Too many videos rendering, try again in a minute');

    seq += 1;
    const job = {
        id: newJobId(), familyRef, status: 'running', step: 'voicing', error: null,
        startedAt: dep('now')().toISOString(), finishedAt: null, result: null, writeError: null,
    };
    let resolve;
    const done = new Promise((r) => { resolve = r; });
    hidden(job, { envId, _args: { env, neon, familyRef, demo: !!demo, video, imageUrl, imageRef, imageCrop, initialPatch, outletName }, _resolve: resolve, _done: done, _timer: null, _seq: seq });
    jobs.set(job.id, job);
    log(job, 'started');
    runJob(job);
    return { jobId: job.id, existing: false };
}

const getVideoJob = (jobId) => jobs.get(jobId) || null;

function getVideoJobForArticle(envId, familyRef) {
    let latest = null;
    for (const job of jobs.values()) {
        if (job.envId !== envId || job.familyRef !== familyRef) continue;
        if (isActive(job)) return job;
        if (!latest || job._seq > latest._seq) latest = job;
    }
    return latest;
}

function waitForVideoJob(jobId) {
    const job = jobs.get(jobId);
    return job ? job._done : Promise.resolve();
}

function __setDepsForTest(next) { deps = next || {}; }

function __resetForTest() {
    for (const job of jobs.values()) clearTimeout(job._timer);
    jobs.clear();
    deps = {};
}

module.exports = { startVideoJob, getVideoJob, getVideoJobForArticle, waitForVideoJob, MAX_RUNNING, RETENTION_MS, __setDepsForTest, __resetForTest };
