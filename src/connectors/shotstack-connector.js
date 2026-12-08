'use strict';
/**
 * Shotstack video render connector (Edit API v1).
 * Config: SHOTSTACK_API_KEY, SHOTSTACK_API_URL (base or full /render URL; default stage base).
 * Every function takes an optional last `deps` arg ({ fetchImpl, envVars, sleep, now }) for tests.
 */
const { serviceConfig } = require('../helpers/neon-env');

const DEFAULT_TIMEOUT_MS = 30000;
const MAX_POLL_FAILURES = 3;
const DEFAULT_BASE = 'https://api.shotstack.io/edit/stage';

function normaliseBaseUrl(raw) {
  let u = String(raw || '').trim();
  if (!u) return DEFAULT_BASE;
  u = u.replace(/[?#].*$/, '').replace(/\/+$/, '');
  u = u.replace(/\/render(\/[^/]+)?$/, '');
  return u || DEFAULT_BASE;
}

function config(deps = {}) {
  const cfg = serviceConfig('shotstack', deps.envVars ? { envVars: deps.envVars } : {});
  return { apiKey: cfg.apiKey, base: normaliseBaseUrl(cfg.apiUrl) };
}

function isConfigured(deps = {}) {
  return Boolean(config(deps).apiKey);
}

async function request(method, path, body, deps = {}) {
  const { apiKey, base } = config(deps);
  if (!apiKey) throw new Error('Shotstack not configured: missing SHOTSTACK_API_KEY');
  const fetchImpl = deps.fetchImpl || fetch;
  const res = await fetchImpl(`${base}${path}`, {
    method,
    headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(deps.timeoutMs || DEFAULT_TIMEOUT_MS),
  });
  const text = await res.text().catch(() => '');
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON body */ }
  if (!res.ok) {
    const msg = (json && (json.message || json.error)) || text.slice(0, 200);
    const err = new Error(`Shotstack ${method} ${path} failed: HTTP ${res.status} ${msg}`);
    err.status = res.status;
    throw err;
  }
  return json || {};
}

async function submitRender(edit, deps = {}) {
  const json = await request('POST', '/render', edit, deps);
  const id = json.response && json.response.id;
  if (!id) throw new Error('Shotstack submitRender: no render id in response');
  return { id };
}

async function getRender(id, deps = {}) {
  const json = await request('GET', `/render/${encodeURIComponent(id)}`, undefined, deps);
  const r = json.response || {};
  return { id: r.id || id, status: r.status, url: r.url || null, error: r.error || null };
}

async function waitForRender(id, { intervalMs = 5000, timeoutMs = 300000, deps = {} } = {}) {
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = deps.now || Date.now;
  const start = now();
  let failures = 0;
  for (;;) {
    let r;
    try {
      r = await getRender(id, deps);
      failures = 0;
    } catch (e) {
      // 4xx is permanent; network errors, timeouts and 5xx are retried up to MAX_POLL_FAILURES in a row.
      if ((e.status >= 400 && e.status < 500) || ++failures >= MAX_POLL_FAILURES) throw e;
      if (now() - start >= timeoutMs) throw new Error(`Shotstack render ${id} timed out after ${timeoutMs}ms (poll error: ${e.message})`);
      await sleep(intervalMs);
      continue;
    }
    if (r.status === 'done') return r;
    if (r.status === 'failed') throw new Error(`Shotstack render ${id} failed: ${r.error || 'unknown error'}`);
    if (now() - start >= timeoutMs) throw new Error(`Shotstack render ${id} timed out after ${timeoutMs}ms (last status ${r.status})`);
    await sleep(intervalMs);
  }
}

/**
 * Pure: build a Shotstack edit for a 1080x1920 9:16 mp4.
 * clips: [{ type:'image'|'video', src, start, length }], captions: [{ text, start, length }].
 */
function buildVerticalEdit({ audioUrl, durationSec, clips = [], captions = [], title } = {}) {
  const visual = clips.map((c) => {
    const asset = c.type === 'video' ? { type: 'video', src: c.src, volume: 0 } : { type: 'image', src: c.src };
    const clip = { asset, start: c.start, length: c.length, fit: 'cover' };
    if (c.type !== 'video') clip.effect = 'zoomIn';
    return clip;
  });
  const captionClips = captions.map((c) => ({
    asset: {
      type: 'html',
      html: `<p>${escapeHtml(c.text)}</p>`,
      css: 'p { font-family: "Open Sans"; font-size: 54px; font-weight: 700; color: #ffffff; text-align: center; text-shadow: 0 2px 6px #000000; }',
      width: 920,
      height: 360,
    },
    start: c.start,
    length: c.length,
    position: 'bottom',
    offset: { y: 0.12 },
  }));
  if (title) {
    const len = Math.min(3, durationSec > 0 ? durationSec : 3);
    captionClips.push({
      asset: {
        type: 'html',
        html: `<p>${escapeHtml(title)}</p>`,
        css: 'p { font-family: "Open Sans"; font-size: 64px; font-weight: 800; color: #ffffff; text-align: center; text-shadow: 0 2px 8px #000000; }',
        width: 920,
        height: 300,
      },
      start: 0,
      length: len,
      position: 'top',
      offset: { y: -0.1 },
    });
  }
  const timeline = {
    background: '#000000',
    // First track renders on top: captions, then visuals.
    tracks: [{ clips: captionClips }, { clips: visual }],
  };
  if (audioUrl) timeline.soundtrack = { src: audioUrl, effect: 'fadeOut', volume: 1 };
  const edit = {
    timeline,
    output: { format: 'mp4', size: { width: 1080, height: 1920 }, aspectRatio: '9:16', fps: 25 },
  };
  return edit;
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}

module.exports = { DEFAULT_BASE, normaliseBaseUrl, isConfigured, submitRender, getRender, waitForRender, buildVerticalEdit };
