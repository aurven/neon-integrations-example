'use strict';
const { NETWORKS, readSocialMetadata, readVideoState } = require('./metadata.js');
const { RULES, validateDraft, composeText } = require('./networks.js');
const { isPosted, appendMetrics } = require('./hook.js');
const { updateSocial } = require('./neon-write.js');
const { loadPostImage } = require('./post-image.js');

const METRICS_MIN_AGE_MS = 10 * 60 * 1000;
const LEDGER_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_LEDGER = 2000;

function defaultDeps() {
  const registry = require('../../connectors/connector-registry');
  return {
    getArticleState: require('./article.js').getArticleState,
    publishVia: registry.publishVia,
    metricsVia: registry.metricsVia
  };
}

// In-process, per `${envId}|${familyRef}`: serialises publish/metrics runs so two triggers (webhook + Post now) cannot double-post.
const locks = new Map();
function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  locks.set(key, tail);
  tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
  return run;
}

// Recently posted `${envId}|${familyRef}|${net}` -> { entry, at }. Restores a Hook that was never written or was later
// overwritten (e.g. by an editor save) so the same network is never posted twice. Lost on restart.
const ledger = new Map();
function remember(key, entry, now) {
  ledger.delete(key);
  ledger.set(key, { entry, at: now });
  while (ledger.size > MAX_LEDGER) ledger.delete(ledger.keys().next().value);
}
function recall(key, now) {
  const hit = ledger.get(key);
  if (!hit) return null;
  if (now - hit.at > LEDGER_TTL_MS) { ledger.delete(key); return null; }
  return hit.entry;
}

const firstLine = (err) => String((err && err.message) || err).split('\n')[0];

async function publishNetworks({ neon, envId = 'default', familyRef, networks, publishedBy, requireLive = true, assumeLive = false, skipNoVideo = false, deps = {} }) {
  return withLock(`${envId}|${familyRef}`, async () => {
    const d = { ...defaultDeps(), ...deps };
    const state = await d.getArticleState(neon, familyRef);
    if (requireLive && !assumeLive && !state.live) {
      throw Object.assign(new Error('ARTICLE_NOT_LIVE'), { statusCode: 409 });
    }
    const xml = await neon.getNodeMetadata(familyRef);
    const { draft, hook } = readSocialMetadata(xml);
    const render = (readVideoState(xml) || {}).render || {};
    const wanted = networks && networks.length ? networks : NETWORKS;
    const nowMs = Date.now();
    const patch = {};
    const effective = { ...hook };
    // Posts the metadata lost: restore them from the ledger instead of posting again.
    for (const net of NETWORKS) {
      if (isPosted(hook[net])) continue;
      const known = recall(`${envId}|${familyRef}|${net}`, nowMs);
      if (known) { patch[net] = known; effective[net] = known; }
    }
    const candidates = NETWORKS.filter((n) => wanted.includes(n) && draft[n] && draft[n].enabled && !isPosted(effective[n]));

    for (const net of candidates) {
      const at = new Date().toISOString();
      const isVideo = RULES[net].kind === 'video';
      if (isVideo && !render.secureUrl) {
        if (skipNoVideo) console.log(`[social] ${familyRef}: skipping ${net}, no rendered video yet`);
        else patch[net] = { status: 'error', error: 'NO_VIDEO', at };
        continue;
      }
      try {
        const { ok, errors } = validateDraft(net, draft[net], state.url);
        if (!ok) {
          patch[net] = { status: 'error', error: errors.join(','), at };
          continue;
        }
        // Lazy: only a live connector asks for the bytes; simulated posts keep just the URL in the draft.
        const imageUrl = !isVideo && RULES[net].supportsImage ? draft[net].imageUrl : null;
        const images = (state.article && state.article.images) || [];
        const loadImage = () => loadPostImage({ neon, imageUrl, images });
        const opts = isVideo
          ? { video: { url: render.secureUrl, posterUrl: render.posterUrl, title: draft[net].title, articleUrl: state.url } }
          : { loadImage };
        const res = await d.publishVia(net, composeText(net, draft[net], state.url), opts);
        patch[net] = {
          status: 'posted', postId: res.postId, url: res.simulated ? `${res.postUrl}?familyRef=${encodeURIComponent(familyRef)}` : res.postUrl, publishedAt: res.publishedAt,
          publishedBy, simulated: !!res.simulated, metrics: []
        };
        if (res.visibility) patch[net].visibility = res.visibility;
        if (isVideo) {
          patch[net].videoUrl = render.secureUrl;
          if (render.posterUrl) patch[net].posterUrl = render.posterUrl;
          if (draft[net].title && RULES[net].titleMaxLength) patch[net].title = draft[net].title;
        }
        remember(`${envId}|${familyRef}|${net}`, patch[net], Date.now());
      } catch (err) {
        patch[net] = { status: 'error', error: firstLine(err), at };
      }
    }
    if (!Object.keys(patch).length) return { hook };
    try {
      const next = await updateSocial(neon, familyRef, () => ({ hook: patch }));
      return { hook: next.hook };
    } catch (err) {
      const posted = Object.keys(patch).filter((n) => isPosted(patch[n]) && !isPosted(hook[n]));
      if (!posted.length) throw err;
      // The post is public but the Hook could not be saved: keep it in memory (ledger) and report it as posted.
      console.error(`[social] POSTED but hook write failed for ${familyRef} (${posted.join(',')}): ${firstLine(err)}`);
      return { hook: { ...hook, ...patch } };
    }
  });
}

async function refreshMetrics({ neon, envId = 'default', familyRef, now = new Date(), force = false, deps = {} }) {
  return withLock(`${envId}|${familyRef}`, async () => {
    const d = { ...defaultDeps(), ...deps };
    const at = now.toISOString();
    const { hook } = readSocialMetadata(await neon.getNodeMetadata(familyRef));
    const fresh = (entry) => {
      const last = entry.metrics && entry.metrics[entry.metrics.length - 1];
      const lastMs = last && Date.parse(last.at);
      return Number.isFinite(lastMs) && now.getTime() - lastMs < METRICS_MIN_AGE_MS;
    };
    const snapshots = {};
    for (const net of NETWORKS.filter((n) => isPosted(hook[n]) && (force || !fresh(hook[n])))) {
      try {
        snapshots[net] = await d.metricsVia(net, hook[net].postId, hook[net].publishedAt);
      } catch (err) {
        console.warn(`[social] metrics refresh failed for ${net}: ${firstLine(err)}`);
      }
    }
    if (!Object.keys(snapshots).length) return { hook };
    // Append onto the entries as they are at write time, in case the hook changed meanwhile.
    const next = await updateSocial(neon, familyRef, (current) => {
      const patch = {};
      for (const [net, snap] of Object.entries(snapshots)) {
        if (isPosted(current.hook[net])) patch[net] = appendMetrics(current.hook[net], snap, at);
      }
      return { hook: patch };
    });
    return { hook: next.hook };
  });
}

function _resetForTest() { locks.clear(); ledger.clear(); }

module.exports = { publishNetworks, refreshMetrics, _resetForTest };
