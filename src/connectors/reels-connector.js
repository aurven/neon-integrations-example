'use strict';
const { serviceConfig, missingServiceFields } = require('../helpers/neon-env');
const { getStore } = require('../helpers/social/tokens');
const { postForm, getJson } = require('./social-auth/common');

const GRAPH_BASE = 'https://graph.facebook.com/v21.0';
const NAME = 'Instagram Reels';
const POLL_INTERVAL_MS = 5000;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;

function getStatus() {
  const missing = missingServiceFields('instagram', ['accountId', 'accessToken']);
  if (missing.length > 0) return { configured: false, error: `Missing: ${missing.join(', ')}` };
  return { configured: true };
}

async function publish(text, opts = {}, deps = {}) {
  const video = opts.video;
  if (!video || !video.url) throw new Error(`${NAME}: no rendered video`);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const now = deps.now || Date.now;
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const { accountId } = serviceConfig('instagram');
  const token = await getStore().getToken('instagram');

  const params = {
    media_type: 'REELS',
    video_url: video.url,
    caption: text || '',
    share_to_feed: 'true',
    access_token: token,
  };
  if (video.posterUrl) params.cover_url = video.posterUrl;
  const container = await postForm(NAME, fetchImpl, `${GRAPH_BASE}/${accountId}/media`, params);
  const containerId = container.id;
  if (!containerId) throw new Error(`${NAME}: no container id returned`);

  const deadline = now() + POLL_TIMEOUT_MS;
  for (;;) {
    await sleep(POLL_INTERVAL_MS);
    const st = await getJson(NAME, fetchImpl, `${GRAPH_BASE}/${containerId}`, { fields: 'status_code', access_token: token });
    if (st.status_code === 'FINISHED') break;
    if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') {
      throw new Error(`${NAME}: video processing failed (${st.status_code})`);
    }
    if (now() >= deadline) throw new Error(`${NAME}: video processing timed out`);
  }

  const published = await postForm(NAME, fetchImpl, `${GRAPH_BASE}/${accountId}/media_publish`, {
    creation_id: containerId,
    access_token: token,
  });
  const postId = published.id;
  if (!postId) throw new Error(`${NAME}: no media id returned`);
  const media = await getJson(NAME, fetchImpl, `${GRAPH_BASE}/${postId}`, { fields: 'permalink', access_token: token });
  return {
    success: true,
    postId,
    postUrl: media.permalink || 'https://www.instagram.com/',
    publishedAt: new Date().toISOString(),
  };
}

async function getMetrics() {
  return { metrics: {} };
}

module.exports = {
  platform: 'reels',
  displayName: NAME,
  maxLength: 2200,
  requiresImage: false,
  getStatus,
  publish,
  getMetrics,
};
