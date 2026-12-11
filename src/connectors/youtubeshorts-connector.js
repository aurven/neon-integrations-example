'use strict';
const { serviceConfig, missingServiceFields } = require('../helpers/neon-env');
const { getStore } = require('../helpers/social/tokens');

const UPLOAD_API = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status';
const NAME = 'YouTube Shorts';

function getStatus() {
  const missing = missingServiceFields('youtubeshorts', ['clientId', 'clientSecret', 'refreshToken']);
  if (missing.length > 0) return { configured: false, error: `Missing: ${missing.join(', ')}` };
  return { configured: true };
}

// Sanitized: Google reason/status code or HTTP status only, never error.message, bodies, URLs or tokens.
function apiError(body, status) {
  const err = body && body.error;
  const reason = err && Array.isArray(err.errors) && err.errors[0] && err.errors[0].reason;
  const code = typeof reason === 'string' && reason ? reason : (err && typeof err.status === 'string' ? err.status : '');
  if (code === 'uploadLimitExceeded' || code === 'quotaExceeded') {
    return new Error(`${NAME}: daily upload quota reached`);
  }
  if (code) return new Error(`${NAME}: ${code}`);
  return new Error(`${NAME}: HTTP ${status}`);
}

async function call(fetchImpl, url, opts) {
  try {
    return await fetchImpl(url, opts);
  } catch (err) {
    throw new Error(`${NAME}: request failed${err && err.code ? ` (${err.code})` : ''}`);
  }
}

async function failure(res) {
  let body = null;
  try { body = await res.json(); } catch (_) { body = null; }
  return apiError(body, res.status);
}

async function downloadVideo(fetchImpl, url) {
  let res;
  try {
    res = await fetchImpl(url);
  } catch (_) {
    throw new Error(`${NAME}: video download failed`);
  }
  if (!res.ok) throw new Error(`${NAME}: video download failed (HTTP ${res.status})`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length === 0) throw new Error(`${NAME}: empty video`);
  return buffer;
}

function buildDescription(text, articleUrl) {
  let description = String(text || '');
  if (articleUrl) description += `\n\n${articleUrl}`;
  if (!/#shorts\b/i.test(description)) description += /\n$/.test(description) || !description ? '#Shorts' : ' #Shorts';
  return description;
}

async function publish(text, opts = {}, deps = {}) {
  const video = opts.video;
  if (!video || !video.url) throw new Error(`${NAME}: no rendered video`);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const privacy = serviceConfig('youtubeshorts').privacy || 'private';
  const token = await getStore().getToken('youtubeshorts');

  const buffer = await downloadVideo(fetchImpl, video.url);

  const init = await call(fetchImpl, UPLOAD_API, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': 'video/mp4',
    },
    body: JSON.stringify({
      snippet: {
        title: String(video.title || text || '').slice(0, 100),
        description: buildDescription(text, video.articleUrl),
        categoryId: '25',
      },
      status: { privacyStatus: privacy, selfDeclaredMadeForKids: false },
    }),
  });
  if (!init.ok) throw await failure(init);
  const location = init.headers && init.headers.get && init.headers.get('location');
  if (!location) throw new Error(`${NAME}: no upload url returned`);

  const put = await call(fetchImpl, location, {
    method: 'PUT',
    headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(buffer.length) },
    body: buffer,
  });
  if (!put.ok) throw await failure(put);
  let done = null;
  try { done = await put.json(); } catch (_) { done = null; }
  const id = done && done.id;
  if (!id) throw new Error(`${NAME}: upload finished without an id`);

  return {
    success: true,
    postId: id,
    postUrl: `https://youtube.com/shorts/${id}`,
    visibility: privacy,
    publishedAt: new Date().toISOString(),
  };
}

async function getMetrics() {
  return { metrics: {} };
}

module.exports = {
  platform: 'youtubeshorts',
  displayName: NAME,
  maxLength: 5000,
  requiresImage: false,
  getStatus,
  publish,
  getMetrics,
};
