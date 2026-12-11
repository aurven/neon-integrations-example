'use strict';
const { NETWORKS } = require('./metadata.js');
const { RULES, validateDraft, composeText } = require('./networks.js');
const { isPosted, appendMetrics } = require('./hook.js');
const { simulatedPublish, simulatedMetrics } = require('../../connectors/simulated.js');

const DEMO_URL = 'https://example.invalid/demo-article';
const MAX_ENVS = 50;

const article = {
  title: 'City unveils plan to turn old rail yards into a public park',
  summary: 'The council approved a ten-year project that will replace disused rail yards with green space, cycle paths and a market hall.',
  body: 'The council approved on Monday a ten-year plan to convert the disused rail yards into a public park.\n\n'
    + 'The project includes cycle paths, a covered market hall and 4,000 new trees. Work starts next spring.',
  imageRef: null,
  imageUrl: 'https://images.pexels.com/photos/1105019/pexels-photo-1105019.jpeg?auto=compress&cs=tinysrgb&w=800',
  images: [
    { ref: 'demo-1', caption: 'Seedlings for the 4,000 new trees', url: 'https://images.pexels.com/photos/1105019/pexels-photo-1105019.jpeg?auto=compress&cs=tinysrgb&w=800' },
    { ref: 'demo-2', caption: 'Tree-lined road next to the rail yards', url: 'https://images.pexels.com/photos/1563356/pexels-photo-1563356.jpeg?auto=compress&cs=tinysrgb&w=800' },
    { ref: 'demo-3', caption: 'The city skyline from the river', url: 'https://images.pexels.com/photos/290595/pexels-photo-290595.jpeg?auto=compress&cs=tinysrgb&w=800' }
  ]
};

/** Canned article state: always live. */
function state() {
  return { live: true, url: DEMO_URL, article: { ...article, images: article.images.map((i) => ({ ...i })) } };
}

// env id -> { draft, hook }; in memory only.
const store = new Map();
function slot(envId) {
  const key = String(envId || 'demo');
  if (!store.has(key)) {
    store.set(key, { draft: {}, hook: {}, video: null });
    while (store.size > MAX_ENVS) store.delete(store.keys().next().value);
  }
  return store.get(key);
}

function snapshot(envId) {
  const s = slot(envId);
  return { draft: structuredClone(s.draft), hook: structuredClone(s.hook) };
}

function saveDraft(envId, draft) {
  const s = slot(envId);
  for (const [net, d] of Object.entries(draft || {})) {
    if (d === null) delete s.draft[net]; else s.draft[net] = d;
  }
  return snapshot(envId);
}

/** Simulated publish for every enabled, not-yet-posted network. */
function publish(envId, networks, now = new Date()) {
  const s = slot(envId);
  const wanted = networks && networks.length ? networks : NETWORKS;
  for (const net of NETWORKS.filter((n) => wanted.includes(n) && s.draft[n] && s.draft[n].enabled && !isPosted(s.hook[n]))) {
    const at = now.toISOString();
    const isVideo = RULES[net].kind === 'video';
    const render = (s.video && s.video.render) || {};
    if (isVideo && !render.secureUrl) { s.hook[net] = { status: 'error', error: 'NO_VIDEO', at }; continue; }
    const { ok, errors } = validateDraft(net, s.draft[net], DEMO_URL);
    if (!ok) { s.hook[net] = { status: 'error', error: errors.join(','), at }; continue; }
    const res = simulatedPublish(net, composeText(net, s.draft[net], DEMO_URL), now);
    s.hook[net] = {
      status: 'posted', postId: res.postId, url: `${res.postUrl}?familyRef=demo`, publishedAt: res.publishedAt,
      publishedBy: 'demo', simulated: true, metrics: []
    };
    if (isVideo) {
      s.hook[net].videoUrl = render.secureUrl;
      if (render.posterUrl) s.hook[net].posterUrl = render.posterUrl;
      if (s.draft[net].title && RULES[net].titleMaxLength) s.hook[net].title = s.draft[net].title;
    }
  }
  return { hook: snapshot(envId).hook };
}

function refreshMetrics(envId, now = new Date()) {
  const s = slot(envId);
  for (const net of NETWORKS.filter((n) => isPosted(s.hook[n]))) {
    s.hook[net] = appendMetrics(s.hook[net], simulatedMetrics(s.hook[net].postId, s.hook[net].publishedAt, now), now.toISOString());
  }
  return { hook: snapshot(envId).hook };
}

/** Demo Video/Draft: mutate(prev|null) -> next, kept in memory. */
function updateVideo(envId, mutate) {
  const s = slot(envId);
  s.video = structuredClone(mutate(s.video ? structuredClone(s.video) : null));
  return structuredClone(s.video);
}

function getVideo(envId) {
  const s = slot(envId);
  return s.video ? structuredClone(s.video) : null;
}

function reset() { store.clear(); }

module.exports = { DEMO_URL, state, snapshot, saveDraft, publish, refreshMetrics, updateVideo, getVideo, reset };
