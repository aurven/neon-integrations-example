'use strict';
const { serviceConfig, missingServiceFields } = require('../helpers/neon-env');

const API = 'https://api.vimeo.com';
const NAME = 'Vimeo';

function getStatus() {
  const missing = missingServiceFields('vimeo', ['accessToken']);
  if (missing.length > 0) return { configured: false, error: `Missing: ${missing.join(', ')}` };
  return { configured: true };
}

// Sanitized: HTTP status only, never response bodies, URLs or tokens.
async function callJson(fetchImpl, url, opts) {
  let res;
  try {
    res = await fetchImpl(url, opts);
  } catch (err) {
    throw new Error(`${NAME}: request failed${err && err.code ? ` (${err.code})` : ''}`);
  }
  if (!res.ok) throw new Error(`${NAME}: HTTP ${res.status}`);
  try {
    return await res.json();
  } catch (_) {
    throw new Error(`${NAME}: invalid response`);
  }
}

async function publish(text, opts = {}, deps = {}) {
  const video = opts.video;
  if (!video || !video.url) throw new Error(`${NAME}: no rendered video`);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const cfg = serviceConfig('vimeo');
  const privacy = cfg.privacy || 'unlisted';

  const data = await callJson(fetchImpl, `${API}/me/videos`, {
    method: 'POST',
    headers: {
      Authorization: `bearer ${cfg.accessToken}`,
      Accept: 'application/vnd.vimeo.*+json;version=3.4',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      upload: { approach: 'pull', link: video.url },
      name: video.title || String(text || '').slice(0, 60),
      description: text,
      privacy: { view: privacy },
    }),
  });
  const postId = data && typeof data.uri === 'string' ? data.uri.split('/').filter(Boolean).pop() : null;
  if (!postId) throw new Error(`${NAME}: upload created but no id returned`);
  return {
    success: true,
    postId,
    postUrl: data.link,
    visibility: privacy,
    publishedAt: new Date().toISOString(),
  };
}

async function getMetrics() {
  return { metrics: {} };
}

module.exports = {
  platform: 'vimeo',
  displayName: NAME,
  maxLength: 5000,
  requiresImage: false,
  getStatus,
  publish,
  getMetrics
};
