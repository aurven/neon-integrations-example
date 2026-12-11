'use strict';
const { serviceConfig, missingServiceFields } = require('../helpers/neon-env');
const { getStore } = require('../helpers/social/tokens');

const API = 'https://open.tiktokapis.com/v2';
const NAME = 'TikTok';
const MB = 1024 * 1024;
const SINGLE_CHUNK_MAX = 64 * MB;
const CHUNK_SIZE = 10 * MB;
const POLL_INTERVAL_MS = 5000;
const POLL_TIMEOUT_MS = 3 * 60 * 1000;

function getStatus() {
  const missing = missingServiceFields('tiktok', ['clientKey', 'clientSecret', 'refreshToken']);
  if (missing.length > 0) return { configured: false, error: `Missing: ${missing.join(', ')}` };
  return { configured: true };
}

// Single chunk up to 64 MB; otherwise 10 MB chunks, the last one takes the remainder.
function chunkPlan(size) {
  if (size <= SINGLE_CHUNK_MAX) {
    return { chunkSize: size, totalChunkCount: 1, ranges: [[0, size - 1]] };
  }
  const totalChunkCount = Math.floor(size / CHUNK_SIZE);
  const ranges = [];
  for (let i = 0; i < totalChunkCount; i++) {
    const start = i * CHUNK_SIZE;
    const end = i === totalChunkCount - 1 ? size - 1 : start + CHUNK_SIZE - 1;
    ranges.push([start, end]);
  }
  return { chunkSize: CHUNK_SIZE, totalChunkCount, ranges };
}

// Sanitized: provider error code or HTTP status only, never messages, log ids, bodies or tokens.
function apiError(code, status) {
  const c = typeof code === 'string' ? code : '';
  if (c.includes('unaudited') || c.includes('privacy_level_option_mismatch')) {
    return new Error(`${NAME}: unaudited app — set the account to private and use TIKTOK_PRIVACY=SELF_ONLY`);
  }
  if (c.includes('access_token_invalid')) {
    return new Error(`${NAME}: token expired — run npm run social:auth -- tiktok`);
  }
  if (c && c !== 'ok') return new Error(`${NAME}: ${c}`);
  return new Error(`${NAME}: HTTP ${status}`);
}

async function request(fetchImpl, url, opts) {
  let res;
  try {
    res = await fetchImpl(url, opts);
  } catch (err) {
    throw new Error(`${NAME}: request failed${err && err.code ? ` (${err.code})` : ''}`);
  }
  let body = null;
  try {
    body = await res.json();
  } catch (_) {
    body = null;
  }
  const code = body && body.error && body.error.code;
  if (!res.ok || (code && code !== 'ok')) throw apiError(code, res.status);
  if (!body) throw new Error(`${NAME}: invalid response`);
  return body.data || {};
}

async function fetchUsername(fetchImpl, token) {
  const record = await getStore().getRecord('tiktok');
  if (record && record.extra && record.extra.username) return record.extra.username;
  try {
    const data = await request(fetchImpl, `${API}/user/info/?fields=username`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const username = data.user && data.user.username;
    if (username) {
      await getStore().updateExtra('tiktok', { username });
      return username;
    }
  } catch (_) { /* profile link is best-effort */ }
  return null;
}

async function downloadVideo(fetchImpl, url) {
  let res;
  try {
    res = await fetchImpl(url);
  } catch (_) {
    throw new Error(`${NAME}: video download failed`);
  }
  if (!res.ok) throw new Error(`${NAME}: video download failed (HTTP ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length === 0) throw new Error(`${NAME}: empty video`);
  return buf;
}

async function uploadChunks(fetchImpl, uploadUrl, buffer, plan) {
  for (const [start, end] of plan.ranges) {
    let res;
    try {
      res = await fetchImpl(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Range': `bytes ${start}-${end}/${buffer.length}`,
          'Content-Length': String(end - start + 1),
        },
        body: buffer.subarray(start, end + 1),
      });
    } catch (err) {
      throw new Error(`${NAME}: upload failed${err && err.code ? ` (${err.code})` : ''}`);
    }
    if (!res.ok) throw new Error(`${NAME}: upload failed (HTTP ${res.status})`);
  }
}

async function publish(text, opts = {}, deps = {}) {
  const video = opts.video;
  if (!video || !video.url) throw new Error(`${NAME}: no rendered video`);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const now = deps.now || Date.now;
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const cfg = serviceConfig('tiktok');
  const privacy = cfg.privacy || 'SELF_ONLY';
  const pull = cfg.pullFromUrl === 'true';
  const token = await getStore().getToken('tiktok');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' };

  let buffer = null;
  let plan = null;
  let sourceInfo;
  if (pull) {
    sourceInfo = { source: 'PULL_FROM_URL', video_url: video.url };
  } else {
    buffer = await downloadVideo(fetchImpl, video.url);
    plan = chunkPlan(buffer.length);
    sourceInfo = {
      source: 'FILE_UPLOAD',
      video_size: buffer.length,
      chunk_size: plan.chunkSize,
      total_chunk_count: plan.totalChunkCount,
    };
  }

  const init = await request(fetchImpl, `${API}/post/publish/video/init/`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      post_info: { title: String(text || '').slice(0, 2200), privacy_level: privacy },
      source_info: sourceInfo,
    }),
  });
  const publishId = init.publish_id;
  if (!publishId) throw new Error(`${NAME}: no publish id returned`);
  if (!pull) {
    if (!init.upload_url) throw new Error(`${NAME}: no upload url returned`);
    await uploadChunks(fetchImpl, init.upload_url, buffer, plan);
  }

  const deadline = now() + POLL_TIMEOUT_MS;
  for (;;) {
    await sleep(POLL_INTERVAL_MS);
    const st = await request(fetchImpl, `${API}/post/publish/status/fetch/`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ publish_id: publishId }),
    });
    if (st.status === 'PUBLISH_COMPLETE') break;
    if (st.status === 'FAILED') {
      throw new Error(`${NAME}: ${typeof st.fail_reason === 'string' && st.fail_reason ? st.fail_reason : 'publish failed'}`);
    }
    if (now() >= deadline) throw new Error(`${NAME}: publish timed out`);
  }

  const username = await fetchUsername(fetchImpl, token);
  return {
    success: true,
    postId: publishId,
    postUrl: username ? `https://www.tiktok.com/@${username}` : 'https://www.tiktok.com',
    visibility: privacy,
    publishedAt: new Date().toISOString(),
  };
}

async function getMetrics() {
  return { metrics: {} };
}

module.exports = {
  platform: 'tiktok',
  displayName: NAME,
  maxLength: 2200,
  requiresImage: false,
  getStatus,
  publish,
  getMetrics,
  chunkPlan,
};
