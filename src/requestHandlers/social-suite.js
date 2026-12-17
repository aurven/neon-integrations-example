'use strict';
const { authenticate } = require('../helpers/auth.js');
const { NETWORKS, TEXT_NETWORKS, readSocialMetadata, readVideoState } = require('../helpers/social/metadata.js');
const { RULES, composeText, validateDraft, listVoices } = require('../helpers/social/networks.js');
const { updateSocial, updateVideoState } = require('../helpers/social/neon-write.js');
const demo = require('../helpers/social/demo.js');
const { renderSimPreview, notFoundPage, loadErrorPage } = require('../helpers/social/sim-preview.js');

const REFRESH_MS = 15 * 60 * 1000;
const MAX_TRACKED = 200;

const defaultDeps = () => ({
  clientFor: (env) => require('../helpers/neon-bo-api-v3.js').clientFor(env),
  getArticleState: (...a) => require('../helpers/social/article.js').getArticleState(...a),
  generateDrafts: (...a) => require('../helpers/social/generate.js').generateDrafts(...a),
  publishNetworks: (...a) => require('../helpers/social/publish.js').publishNetworks(...a),
  refreshMetrics: (...a) => require('../helpers/social/publish.js').refreshMetrics(...a),
  generateVideoScript: (...a) => require('../helpers/social/video-script.js').generateVideoScript(...a),
  validateVideoScript: (...a) => require('../helpers/social/video-script.js').validateVideoScript(...a),
  startVideoJob: (...a) => require('../helpers/social/video-jobs.js').startVideoJob(...a),
  getVideoJobForArticle: (...a) => require('../helpers/social/video-jobs.js').getVideoJobForArticle(...a),
  now: () => new Date()
});
let deps = defaultDeps();
function _setDeps(partial) { deps = partial ? { ...deps, ...partial } : defaultDeps(); }

// Background metrics refresh: articles seen by state/publish, refreshed every 15 min. Lost on restart (only loses frequency).
const tracked = new Map(); // `${envId}|${familyRef}` -> { env, familyRef }
let timer = null;

function track(env, familyRef) {
  const key = `${env.id}|${familyRef}`;
  tracked.delete(key);
  tracked.set(key, { env, familyRef });
  while (tracked.size > MAX_TRACKED) tracked.delete(tracked.keys().next().value);
  if (!timer) {
    timer = setInterval(refreshTracked, REFRESH_MS);
    if (timer.unref) timer.unref();
  }
}

async function refreshTracked() {
  const context = require('../helpers/neon-env/context.js');
  for (const { env, familyRef } of [...tracked.values()]) {
    try {
      await context.run(env, () => deps.refreshMetrics({ neon: deps.clientFor(env), envId: env.id, familyRef, now: deps.now() }));
    } catch (err) {
      console.warn(`[social-suite] background metrics refresh failed for ${familyRef}: ${err.message}`);
    }
  }
}

function _resetForTest() {
  if (timer) clearInterval(timer);
  timer = null;
  tracked.clear();
  demo.reset();
}

const isDemo = (request, familyRef) => String(request.query && request.query.demo) === 'true' || familyRef === 'demo';
const knownNetwork = (n) => NETWORKS.includes(n);
const fail = (reply, code, error) => reply.status(code).send({ error });
const UPSTREAM_ERROR = 'Upstream error';
const firstLine = (err) => String((err && err.message) || err).split('\n')[0];

/** Common guard: authenticated; familyRef present; env present unless demo. Returns ctx or null (reply already sent). */
function guard(request, reply, familyRef, { needRef = true } = {}) {
  const auth = authenticate(request, reply);
  if (!auth.authenticated) { fail(reply, 401, 'Unauthorized'); return null; }
  const demoMode = isDemo(request, familyRef);
  if (needRef && !familyRef) { fail(reply, 400, 'familyRef required'); return null; }
  if (!demoMode && !request.neonEnv) { fail(reply, 401, 'No Neon environment'); return null; }
  const env = request.neonEnv || { id: 'demo' };
  try {
    return { demo: demoMode, env, neon: demoMode ? null : deps.clientFor(env) };
  } catch (err) {
    console.error('social-suite guard << ERROR:', firstLine(err));
    fail(reply, 502, UPSTREAM_ERROR);
    return null;
  }
}

async function getVoices(request, reply) {
  if (!authenticate(request, reply).authenticated) return fail(reply, 401, 'Unauthorized');
  return reply.send({ voices: listVoices() });
}

async function getNetworks(request, reply) {
  if (!authenticate(request, reply).authenticated) return fail(reply, 401, 'Unauthorized');
  const registry = require('../connectors/connector-registry.js');
  // Demo never posts for real: every network is simulated there.
  const demoMode = isDemo(request, request.query && request.query.familyRef);
  const modes = Object.fromEntries(registry.networkStatus().map((s) => [s.platform, demoMode ? 'simulated' : s.mode]));
  let health = null;
  if (!demoMode) {
    try { health = await registry.tokenHealth(); } catch (err) { console.warn(`[social] token health unavailable: ${String(err.message).split('\n')[0]}`); }
  }
  return reply.send({
    networks: NETWORKS.map((platform) => ({
      platform,
      ...(health && health[platform] ? { tokenHealth: health[platform] } : {}),
      displayName: RULES[platform].displayName,
      mode: modes[platform] || 'simulated',
      maxLength: RULES[platform].maxLength,
      requiresImage: RULES[platform].requiresImage,
      supportsImage: !!RULES[platform].supportsImage,
      kind: RULES[platform].kind,
      titleMaxLength: RULES[platform].titleMaxLength || null
    }))
  });
}

async function getState(request, reply) {
  const familyRef = request.query && request.query.familyRef;
  const ctx = guard(request, reply, familyRef);
  if (!ctx) return;
  try {
    if (ctx.demo) {
      const s = demo.state();
      return reply.send({ live: s.live, url: s.url, article: { title: s.article.title, imageUrl: s.article.imageUrl, images: s.article.images || [] }, ...demo.snapshot(ctx.env.id), video: syncDemoVideo(ctx, familyRef) });
    }
    const [st, xml] = await Promise.all([
      deps.getArticleState(ctx.neon, familyRef, { imageBase: '' }),
      ctx.neon.getNodeMetadata(familyRef)
    ]);
    const { draft, hook } = readSocialMetadata(xml);
    track(ctx.env, familyRef);
    return reply.send({ live: st.live, url: st.url, article: { title: st.article.title, imageUrl: st.article.imageUrl, images: st.article.images || [] }, draft, hook, video: readVideoState(xml) });
  } catch (err) {
    console.error('social-suite state << ERROR:', err.message);
    return fail(reply, 502, 'Could not read article state');
  }
}

/** HTML preview of a simulated post. Same auth, env and metadata reads as `state`. */
async function getSimPreview(request, reply) {
  const { network, postId } = request.params || {};
  const familyRef = request.query && request.query.familyRef;
  const ctx = guard(request, reply, familyRef);
  if (!ctx) return;
  const page = (code, html) => reply.status(code).type('text/html; charset=utf-8')
    .header('Referrer-Policy', 'no-referrer').header('Cache-Control', 'no-store').send(html);
  if (!knownNetwork(network)) return page(404, notFoundPage());
  let draft, hook, articleUrl = null;
  try {
    if (ctx.demo) {
      ({ draft, hook } = demo.snapshot(ctx.env.id));
      articleUrl = demo.state().url;
    } else {
      ({ draft, hook } = readSocialMetadata(await ctx.neon.getNodeMetadata(familyRef)));
    }
    const entry = hook[network];
    if (!entry || entry.simulated !== true || entry.postId !== postId) return page(404, notFoundPage());
    if (!ctx.demo && draft[network]) {
      // The article URL only decorates the text; a failed lookup must not break the preview.
      try { articleUrl = (await deps.getArticleState(ctx.neon, familyRef, { imageBase: '' })).url; } catch (_) { articleUrl = null; }
    }
    const shown = draft[network] || { enabled: false, text: '(draft removed)', hashtags: [] };
    return page(200, renderSimPreview({ network, draft: shown, hook: entry, articleUrl, familyRef, now: deps.now() }));
  } catch (err) {
    console.error('social-suite sim preview << ERROR:', firstLine(err));
    return page(502, loadErrorPage());
  }
}

async function articleFor(ctx, familyRef) {
  if (ctx.demo) { const s = demo.state(); return { article: s.article, url: s.url }; }
  const st = await deps.getArticleState(ctx.neon, familyRef, { imageBase: '' });
  return { article: st.article, url: st.url };
}

async function postGenerate(request, reply) {
  const { familyRef, voice, networks } = request.body || {};
  const ctx = guard(request, reply, familyRef);
  if (!ctx) return;
  if (networks && !(Array.isArray(networks) && networks.every(knownNetwork))) return fail(reply, 400, 'Unknown network');
  try {
    const { article, url } = await articleFor(ctx, familyRef);
    const result = await deps.generateDrafts({
      article, articleUrl: url, voiceId: voice, networks: networks && networks.length ? networks : TEXT_NETWORKS
    });
    return reply.send({ drafts: result.drafts, errors: result.errors });
  } catch (err) {
    console.error('social-suite generate << ERROR:', err.message);
    return fail(reply, 502, UPSTREAM_ERROR);
  }
}

async function postRegenerate(request, reply) {
  const { familyRef, network, voice, instruction } = request.body || {};
  const ctx = guard(request, reply, familyRef);
  if (!ctx) return;
  if (!knownNetwork(network)) return fail(reply, 400, 'Unknown network');
  try {
    const { article, url } = await articleFor(ctx, familyRef);
    const { drafts, errors } = await deps.generateDrafts({ article, articleUrl: url, voiceId: voice, networks: [network], instruction });
    if (!drafts[network]) {
      console.error('social-suite regenerate << ERROR:', errors[network] || 'Generation failed');
      return fail(reply, 502, UPSTREAM_ERROR);
    }
    return reply.send({ draft: drafts[network] });
  } catch (err) {
    console.error('social-suite regenerate << ERROR:', err.message);
    return fail(reply, 502, UPSTREAM_ERROR);
  }
}

async function postValidate(request, reply) {
  if (!authenticate(request, reply).authenticated) return fail(reply, 401, 'Unauthorized');
  const { network, draft, familyRef } = request.body || {};
  if (!knownNetwork(network)) return fail(reply, 400, 'Unknown network');
  // The article URL, when the panel passes it, so length checks count the appended link.
  const url = (request.body && request.body.url) || (familyRef === 'demo' ? demo.DEMO_URL : null);
  const { ok, errors } = validateDraft(network, draft, url);
  return reply.send({ ok, errors, composed: composeText(network, draft, url) });
}

async function putDraft(request, reply) {
  const { familyRef, draft } = request.body || {};
  const ctx = guard(request, reply, familyRef);
  if (!ctx) return;
  if (!draft || typeof draft !== 'object' || !Object.keys(draft).every(knownNetwork)) return fail(reply, 400, 'Unknown network');
  try {
    if (ctx.demo) return reply.send(demo.saveDraft(ctx.env.id, draft));
    const next = await updateSocial(ctx.neon, familyRef, () => ({ draft }));
    return reply.send({ draft: next.draft, hook: next.hook });
  } catch (err) {
    console.error('social-suite draft << ERROR:', err.message);
    return fail(reply, 502, 'Could not save draft');
  }
}

async function postPublish(request, reply) {
  const { familyRef, networks, editorLive } = request.body || {};
  const ctx = guard(request, reply, familyRef);
  if (!ctx) return;
  if (networks && !(Array.isArray(networks) && networks.every(knownNetwork))) return fail(reply, 400, 'Unknown network');
  try {
    if (ctx.demo) return reply.send(demo.publish(ctx.env.id, networks, deps.now()));
    const auth = request.neonAuth || {};
    const { hook } = await deps.publishNetworks({
      neon: ctx.neon, envId: ctx.env.id, familyRef, networks, publishedBy: auth.role || 'panel',
      // POC trust: the editor (behind the Neon gateway session) reports live from its own publish infos; Neon's search index lags.
      assumeLive: editorLive === true
    });
    track(ctx.env, familyRef);
    return reply.send({ hook });
  } catch (err) {
    if (err && err.statusCode === 409) return fail(reply, 409, 'ARTICLE_NOT_LIVE');
    console.error('social-suite publish << ERROR:', err.message);
    return fail(reply, 502, UPSTREAM_ERROR);
  }
}

async function postMetricsRefresh(request, reply) {
  const { familyRef, force } = request.body || {};
  const ctx = guard(request, reply, familyRef);
  if (!ctx) return;
  try {
    if (ctx.demo) return reply.send(demo.refreshMetrics(ctx.env.id, deps.now()));
    const { hook } = await deps.refreshMetrics({ neon: ctx.neon, envId: ctx.env.id, familyRef, now: deps.now(), force: force === true });
    return reply.send({ hook });
  } catch (err) {
    console.error('social-suite metrics << ERROR:', err.message);
    return fail(reply, 502, UPSTREAM_ERROR);
  }
}

// ---- Video ----
const OUTLET_NAME = 'TheGlobe';

/** Video/Draft: demo memory or Neon metadata. */
async function loadVideo(ctx, familyRef) {
  if (ctx.demo) return demo.getVideo(ctx.env.id);
  return readVideoState(await ctx.neon.getNodeMetadata(familyRef));
}

/** mutate(prev|null) -> next, on Video/Draft. */
async function saveVideo(ctx, familyRef, mutate) {
  if (ctx.demo) return demo.updateVideo(ctx.env.id, mutate);
  return updateVideoState(ctx.neon, familyRef, mutate);
}

// Demo jobs never write state themselves: fold a finished demo job into the in-memory Video/Draft.
function syncDemoVideo(ctx, familyRef) {
  const video = demo.getVideo(ctx.env.id);
  if (!video || video.status !== 'rendering') return video;
  const job = deps.getVideoJobForArticle(ctx.env.id, familyRef);
  if (!job || job.status === 'running') return video;
  return demo.updateVideo(ctx.env.id, (prev) => (job.status === 'done'
    ? { ...prev, status: 'rendered', render: job.result, error: undefined }
    : { ...prev, status: 'failed', error: job.error }));
}

const jobJson = (job) => (job ? {
  id: job.id, familyRef: job.familyRef, status: job.status, step: job.step, error: job.error,
  startedAt: job.startedAt, finishedAt: job.finishedAt, result: job.result
} : null);

// Only the keys present; undefined would wipe saved fields.
const cleanVideoInput = (v) => {
  const out = {};
  for (const k of ['script', 'beats', 'title']) if (v[k] !== undefined) out[k] = v[k];
  return out;
};
const videoInputOk = (v) => (v.script === undefined || typeof v.script === 'string')
  && (v.title === undefined || typeof v.title === 'string')
  && (v.beats === undefined || Array.isArray(v.beats));

async function postVideoScript(request, reply) {
  const { familyRef, voiceId } = request.body || {};
  const ctx = guard(request, reply, familyRef);
  if (!ctx) return;
  try {
    const { article } = await articleFor(ctx, familyRef);
    const { script, beats, title } = await deps.generateVideoScript({ article, voiceId, outletName: OUTLET_NAME });
    const video = await saveVideo(ctx, familyRef, (prev) => {
      const next = { ...(prev || {}), script, beats, title, voiceId, status: 'scripted' };
      delete next.error;
      return next;
    });
    return reply.send({ video });
  } catch (err) {
    console.error('social-suite video script << ERROR:', firstLine(err));
    return fail(reply, 502, UPSTREAM_ERROR);
  }
}

async function putVideoDraft(request, reply) {
  const { familyRef, video } = request.body || {};
  const ctx = guard(request, reply, familyRef);
  if (!ctx) return;
  if (!video || typeof video !== 'object' || !videoInputOk(video)) return fail(reply, 400, 'video required');
  try {
    const input = cleanVideoInput(video);
    const saved = await saveVideo(ctx, familyRef, (prev) => {
      const next = { ...(prev || {}), ...input };
      // An edit makes a finished render stale (the render itself is kept); a running job keeps its status.
      if (!prev || prev.status !== 'rendering') next.status = 'scripted';
      return next;
    });
    return reply.send({ video: saved, problems: deps.validateVideoScript(input) });
  } catch (err) {
    console.error('social-suite video draft << ERROR:', firstLine(err));
    return fail(reply, 502, 'Could not save video draft');
  }
}

async function postVideoRender(request, reply) {
  const { familyRef } = request.body || {};
  const ctx = guard(request, reply, familyRef);
  if (!ctx) return;
  let started;
  try {
    const saved = await loadVideo(ctx, familyRef);
    if (!saved || !saved.script) return fail(reply, 409, 'NO_SCRIPT');
    const { article } = await articleFor(ctx, familyRef);
    try {
      started = deps.startVideoJob({
        env: ctx.env, neon: ctx.neon, familyRef, demo: ctx.demo,
        video: cleanVideoInput(saved),
        // Shotstack fetches the image from the internet: a relative Neon rendition is of no use to it,
        // so the job copies it (imageRef) to Cloudinary. Absolute URLs (demo) are used as they are.
        imageUrl: /^https?:\/\//i.test((article && article.imageUrl) || '') ? article.imageUrl : null,
        imageRef: (article && article.imageRef) || null,
        imageCrop: (article && article.imageCrop) || null, // Portrait soft crop, applied on Cloudinary
        // Written by the job itself before its pipeline starts, so it can never land after the job's final write.
        initialPatch: ctx.demo ? undefined : { status: 'rendering', error: undefined },
        outletName: OUTLET_NAME
      });
    } catch (err) {
      if (err && err.code === 'INVALID_SCRIPT') return reply.status(409).send({ error: 'INVALID_SCRIPT', problems: err.problems || [] });
      if (err && err.code === 'BUSY') return fail(reply, 503, 'BUSY');
      throw err;
    }
  } catch (err) {
    console.error('social-suite video render << ERROR:', firstLine(err));
    return fail(reply, 502, UPSTREAM_ERROR);
  }
  if (!started.existing && ctx.demo) {
    // Demo jobs write no state; the in-memory marker has no concurrent writer.
    demo.updateVideo(ctx.env.id, (prev) => { const next = { ...(prev || {}), status: 'rendering', jobId: started.jobId }; delete next.error; return next; });
  }
  return reply.send({ jobId: started.jobId, existing: started.existing });
}

// The job's final Video/Draft write can lose a race or fail; the job result in memory is the truth for its own jobId.
// Return the merged state and retry the write once (a failure is logged, the merged state is still returned).
async function healVideo(ctx, familyRef, video, job) {
  if (ctx.demo || !video || !job || video.jobId !== job.id) return video;
  let patch = null;
  if (job.status === 'done' && job.result && video.status !== 'rendered') patch = { status: 'rendered', render: job.result, error: undefined };
  else if (job.status === 'failed' && video.status === 'rendering') patch = { status: 'failed', error: job.error || 'The render did not finish.' };
  if (!patch) return video;
  const merged = { ...video, ...patch };
  if (patch.error === undefined) delete merged.error;
  try {
    await saveVideo(ctx, familyRef, (prev) => {
      const next = { ...(prev || {}), ...patch };
      if (patch.error === undefined) delete next.error;
      return next;
    });
  } catch (err) {
    console.error('social-suite video status heal << ERROR:', firstLine(err));
  }
  return merged;
}

async function getVideoStatus(request, reply) {
  const familyRef = request.query && request.query.familyRef;
  const ctx = guard(request, reply, familyRef);
  if (!ctx) return;
  try {
    let video = ctx.demo ? syncDemoVideo(ctx, familyRef) : await loadVideo(ctx, familyRef);
    const job = deps.getVideoJobForArticle(ctx.env.id, familyRef);
    video = await healVideo(ctx, familyRef, video, job);
    const lost = !!video && video.status === 'rendering' && !job;
    return reply.send({ job: jobJson(job), video, lost });
  } catch (err) {
    console.error('social-suite video status << ERROR:', firstLine(err));
    return fail(reply, 502, 'Could not read video state');
  }
}

async function postVideoAttach(request, reply) {
  const { familyRef, videoFamilyRef } = request.body || {};
  const ctx = guard(request, reply, familyRef);
  if (!ctx) return;
  if (typeof videoFamilyRef !== 'string' || !videoFamilyRef.trim()) return fail(reply, 400, 'videoFamilyRef required');
  try {
    const attachedAt = deps.now().toISOString();
    let notRendered = false;
    const video = await saveVideo(ctx, familyRef, (prev) => {
      if (!prev || !prev.render) { notRendered = true; return prev; }
      return { ...prev, attachedFamilyRef: videoFamilyRef.trim(), attachedAt };
    });
    if (notRendered) return fail(reply, 409, 'NOT_RENDERED');
    return reply.send({ video });
  } catch (err) {
    console.error('social-suite video attach << ERROR:', firstLine(err));
    return fail(reply, 502, 'Could not save video state');
  }
}

module.exports = {
  postVideoScript, putVideoDraft, postVideoRender, getVideoStatus, postVideoAttach,
  getVoices, getNetworks, getState, getSimPreview, postGenerate, postRegenerate, postValidate, putDraft, postPublish, postMetricsRefresh,
  _setDeps, _resetForTest
};
