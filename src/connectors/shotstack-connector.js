'use strict';
/**
 * Shotstack video render connector (Edit API v1).
 * Config: SHOTSTACK_API_KEY, SHOTSTACK_API_URL (base or full /render URL; default stage base).
 * Every function takes an optional last `deps` arg ({ fetchImpl, envVars, sleep, now }) for tests.
 */
const { serviceConfig } = require('../helpers/neon-env');

const DEFAULT_TIMEOUT_MS = 30000;
const MAX_POLL_FAILURES = 3;
const CARD_SEC = 2.5; // title card at 0 and end card at durationSec - CARD_SEC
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
      // 4xx is permanent except 429; network errors, timeouts, 429 and 5xx are retried up to MAX_POLL_FAILURES in a row.
      if ((e.status >= 400 && e.status < 500 && e.status !== 429) || ++failures >= MAX_POLL_FAILURES) throw e;
      if (now() - start >= timeoutMs) throw new Error(`Shotstack render ${id} timed out after ${timeoutMs}ms (poll error: ${e.message})`);
      await sleep(intervalMs * 2 ** failures); // 2x, 4x... per consecutive failure; resets on success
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
function buildVerticalEdit({ audioUrl, durationSec, clips = [], captions = [], title, titleCard, endCard } = {}) {
  const r3 = (n) => Math.round(n * 1000) / 1000;
  const visual = clips.map((c) => {
    const asset = c.type === 'video' ? { type: 'video', src: c.src, volume: 0 } : { type: 'image', src: c.src };
    const clip = { asset, start: r3(c.start), length: r3(c.length), fit: 'cover' };
    if (c.type !== 'video') clip.effect = c.effect || 'zoomIn';
    return clip;
  });
  const captionClips = captions.map((c) => ({
    asset: {
      type: 'html',
      html: `<p>${escapeHtml(c.text)}</p>`,
      css: 'p { font-family: "Open Sans"; font-size: 54px; font-weight: 700; color: #ffffff; text-align: center; -webkit-text-stroke: 3px #000000; paint-order: stroke fill; text-shadow: -2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 2px 2px 0 #000, 0 3px 8px #000; }',
      width: 920,
      height: 360,
    },
    start: r3(c.start),
    length: r3(c.length),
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
  const cards = [];
  if (titleCard && titleCard.text) cards.push(cardClip(0, `<p class="t">${escapeHtml(titleCard.text)}</p>`));
  if (endCard && endCard.text) {
    const sub = endCard.subtext ? `<p class="s">${escapeHtml(endCard.subtext)}</p>` : '';
    cards.push(cardClip(r3(Math.max(0, durationSec - CARD_SEC)), `<p class="t">${escapeHtml(endCard.text)}</p>${sub}`));
  }
  const timeline = {
    background: '#000000',
    // First track renders on top: captions, then cards, then visuals.
    tracks: [{ clips: captionClips }, ...(cards.length ? [{ clips: cards }] : []), { clips: visual }],
  };
  if (audioUrl) timeline.soundtrack = { src: audioUrl, effect: 'fadeOut', volume: 1 };
  const edit = {
    timeline,
    output: { format: 'mp4', size: { width: 1080, height: 1920 }, aspectRatio: '9:16', fps: 25 },
  };
  return edit;
}

function cardClip(start, html) {
  return {
    asset: {
      type: 'html',
      html,
      css: 'p { font-family: "Open Sans"; color: #ffffff; text-align: center; margin: 0 0 24px; } .t { font-size: 76px; font-weight: 800; } .s { font-size: 44px; font-weight: 600; color: #d0d4dc; }',
      width: 1080,
      height: 1920,
      background: '#0b0f1a',
    },
    start,
    length: CARD_SEC,
  };
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}

module.exports = { CARD_SEC, DEFAULT_BASE, normaliseBaseUrl, isConfigured, submitRender, getRender, waitForRender, buildVerticalEdit };
