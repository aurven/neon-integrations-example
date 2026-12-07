'use strict';
const { NETWORKS, readSocialMetadata } = require('./metadata.js');
const { validateDraft, composeText } = require('./networks.js');
const { isPosted, appendMetrics } = require('./hook.js');
const { updateSocial } = require('./neon-write.js');

function defaultDeps() {
  const registry = require('../../connectors/connector-registry');
  return {
    getArticleState: require('./article.js').getArticleState,
    publishVia: registry.publishVia,
    metricsVia: registry.metricsVia
  };
}

async function publishNetworks({ neon, familyRef, networks, publishedBy, requireLive = true, deps = {} }) {
  const d = { ...defaultDeps(), ...deps };
  const state = await d.getArticleState(neon, familyRef);
  if (requireLive && !state.live) {
    throw Object.assign(new Error('ARTICLE_NOT_LIVE'), { statusCode: 409 });
  }
  const { draft, hook } = readSocialMetadata(await neon.getNodeMetadata(familyRef));
  const wanted = networks && networks.length ? networks : NETWORKS;
  const candidates = NETWORKS.filter((n) => wanted.includes(n) && draft[n] && draft[n].enabled && !isPosted(hook[n]));

  const patch = {};
  for (const net of candidates) {
    const at = new Date().toISOString();
    try {
      const { ok, errors } = validateDraft(net, draft[net], state.url);
      if (!ok) {
        patch[net] = { status: 'error', error: errors.join(','), at };
        continue;
      }
      const res = await d.publishVia(net, composeText(net, draft[net], state.url));
      patch[net] = {
        status: 'posted', postId: res.postId, url: res.postUrl, publishedAt: res.publishedAt,
        publishedBy, simulated: !!res.simulated, metrics: []
      };
    } catch (err) {
      patch[net] = { status: 'error', error: err.message, at };
    }
  }
  if (!Object.keys(patch).length) return { hook };
  const next = await updateSocial(neon, familyRef, () => ({ hook: patch }));
  return { hook: next.hook };
}

async function refreshMetrics({ neon, familyRef, now = new Date(), deps = {} }) {
  const d = { ...defaultDeps(), ...deps };
  const at = now.toISOString();
  const { hook } = readSocialMetadata(await neon.getNodeMetadata(familyRef));
  const snapshots = {};
  for (const net of NETWORKS.filter((n) => isPosted(hook[n]))) {
    try {
      snapshots[net] = await d.metricsVia(net, hook[net].postId, hook[net].publishedAt);
    } catch (err) {
      console.warn(`[social] metrics refresh failed for ${net}: ${err.message}`);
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
}

module.exports = { publishNetworks, refreshMetrics };
