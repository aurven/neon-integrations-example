'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const s = require('../../src/connectors/shotstack-connector');

const envVars = { SHOTSTACK_API_KEY: 'k-secret', SHOTSTACK_API_URL: 'https://api.shotstack.io/edit/stage/render' };
const resp = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

test('normaliseBaseUrl handles full render url, base, trailing slash, render id and missing', () => {
  const base = 'https://api.shotstack.io/edit/stage';
  assert.equal(s.normaliseBaseUrl('https://api.shotstack.io/edit/stage/render'), base);
  assert.equal(s.normaliseBaseUrl('https://api.shotstack.io/edit/stage/render/'), base);
  assert.equal(s.normaliseBaseUrl('https://api.shotstack.io/edit/stage/render/abc'), base);
  assert.equal(s.normaliseBaseUrl(base + '/'), base);
  assert.equal(s.normaliseBaseUrl(base), base);
  assert.equal(s.normaliseBaseUrl(''), s.DEFAULT_BASE);
  assert.equal(s.normaliseBaseUrl(undefined), s.DEFAULT_BASE);
});

test('isConfigured false without key, true with', () => {
  assert.equal(s.isConfigured({ envVars: {} }), false);
  assert.equal(s.isConfigured({ envVars }), true);
});

test('submitRender posts edit to {base}/render with x-api-key and maps id', async () => {
  let call;
  const fetchImpl = async (url, init) => { call = { url, init }; return resp(201, { success: true, response: { id: 'r1' } }); };
  const out = await s.submitRender({ timeline: {} }, { envVars, fetchImpl });
  assert.deepEqual(out, { id: 'r1' });
  assert.equal(call.url, 'https://api.shotstack.io/edit/stage/render');
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers['x-api-key'], 'k-secret');
  assert.deepEqual(JSON.parse(call.init.body), { timeline: {} });
});

test('submitRender uses default base when url missing and throws when unconfigured', async () => {
  let url;
  const fetchImpl = async (u) => { url = u; return resp(201, { response: { id: 'r' } }); };
  await s.submitRender({}, { envVars: { SHOTSTACK_API_KEY: 'k' }, fetchImpl });
  assert.equal(url, 'https://api.shotstack.io/edit/stage/render');
  await assert.rejects(() => s.submitRender({}, { envVars: {}, fetchImpl }), /not configured/);
});

test('submitRender surfaces HTTP errors without the key', async () => {
  const fetchImpl = async () => resp(401, { message: 'Unauthorized' });
  await assert.rejects(() => s.submitRender({}, { envVars, fetchImpl }), (e) => /HTTP 401 Unauthorized/.test(e.message) && !e.message.includes('k-secret'));
});

test('getRender maps status, url and error', async () => {
  let url;
  const fetchImpl = async (u) => { url = u; return resp(200, { response: { id: 'r1', status: 'done', url: 'https://cdn/x.mp4' } }); };
  const out = await s.getRender('r1', { envVars, fetchImpl });
  assert.equal(url, 'https://api.shotstack.io/edit/stage/render/r1');
  assert.deepEqual(out, { id: 'r1', status: 'done', url: 'https://cdn/x.mp4', error: null });
});

function sequence(statuses) {
  let i = 0;
  return async () => { const st = statuses[Math.min(i++, statuses.length - 1)]; return resp(200, { response: { id: 'r1', status: st, url: st === 'done' ? 'u' : null, error: st === 'failed' ? 'boom' : null } }); };
}

test('waitForRender resolves on done after polling', async () => {
  const sleeps = [];
  const out = await s.waitForRender('r1', { intervalMs: 10, deps: { envVars, fetchImpl: sequence(['queued', 'rendering', 'done']), sleep: async (ms) => sleeps.push(ms) } });
  assert.equal(out.status, 'done');
  assert.deepEqual(sleeps, [10, 10]);
});

test('waitForRender rejects on failed', async () => {
  await assert.rejects(() => s.waitForRender('r1', { deps: { envVars, fetchImpl: sequence(['rendering', 'failed']), sleep: async () => {} } }), /failed: boom/);
});

test('waitForRender times out using injected clock', async () => {
  let t = 0;
  await assert.rejects(
    () => s.waitForRender('r1', { intervalMs: 1000, timeoutMs: 3000, deps: { envVars, fetchImpl: sequence(['rendering']), sleep: async (ms) => { t += ms; }, now: () => t } }),
    /timed out/,
  );
});

test('buildVerticalEdit shape: 1080x1920 mp4, all clips, captions, audio', () => {
  const edit = s.buildVerticalEdit({
    audioUrl: 'https://a/x.mp3', durationSec: 10, title: 'Hello & <world>',
    clips: [{ type: 'image', src: 'https://i/1.jpg', start: 0, length: 5 }, { type: 'video', src: 'https://v/2.mp4', start: 5, length: 5 }],
    captions: [{ text: 'one', start: 0, length: 3 }, { text: 'two', start: 3, length: 3 }],
  });
  assert.deepEqual(edit.output, { format: 'mp4', size: { width: 1080, height: 1920 }, aspectRatio: '9:16', fps: 25 });
  assert.equal(edit.timeline.soundtrack.src, 'https://a/x.mp3');
  const [capTrack, visTrack] = edit.timeline.tracks;
  assert.equal(visTrack.clips.length, 2);
  assert.equal(visTrack.clips[0].asset.type, 'image');
  assert.equal(visTrack.clips[0].effect, 'zoomIn');
  assert.equal(visTrack.clips[1].asset.type, 'video');
  assert.equal(visTrack.clips[1].effect, undefined);
  assert.equal(capTrack.clips.length, 3); // 2 captions + title
  assert.ok(capTrack.clips.every((c) => c.asset.type === 'html' && c.length > 0));
  assert.ok(capTrack.clips.some((c) => c.asset.html.includes('Hello &amp; &lt;world&gt;')));
  assert.equal(capTrack.clips[0].position, 'bottom');
});

test('buildVerticalEdit without audio or title omits them', () => {
  const edit = s.buildVerticalEdit({ clips: [], captions: [] });
  assert.equal(edit.timeline.soundtrack, undefined);
  assert.equal(edit.timeline.tracks[0].clips.length, 0);
});

test('request times out on a hung fetch', async () => {
  const fetchImpl = (url, init) => new Promise((_, rej) => { const keep = setInterval(() => {}, 1000); init.signal.addEventListener('abort', () => { clearInterval(keep); rej(init.signal.reason); }); });
  await assert.rejects(() => s.getRender('r1', { envVars, fetchImpl, timeoutMs: 20 }));
});

test('waitForRender recovers after 2 transient failures', async () => {
  let i = 0;
  const fetchImpl = async () => {
    i++;
    if (i === 1) throw new Error('ECONNRESET');
    if (i === 2) return resp(503, { message: 'down' });
    return resp(200, { response: { id: 'r1', status: 'done', url: 'u' } });
  };
  const out = await s.waitForRender('r1', { deps: { envVars, fetchImpl, sleep: async () => {} } });
  assert.equal(out.status, 'done');
});

test('waitForRender gives up after 3 consecutive failures; success resets count', async () => {
  const bad = async () => { throw new Error('ECONNRESET'); };
  await assert.rejects(() => s.waitForRender('r1', { deps: { envVars, fetchImpl: bad, sleep: async () => {} } }), /ECONNRESET/);
  let i = 0;
  const pattern = ['x', 'x', 'ok', 'x', 'x', 'done'];
  const fetchImpl = async () => {
    const p = pattern[i++];
    if (p === 'x') throw new Error('net');
    return resp(200, { response: { id: 'r1', status: p === 'ok' ? 'rendering' : 'done', url: 'u' } });
  };
  const out = await s.waitForRender('r1', { deps: { envVars, fetchImpl, sleep: async () => {} } });
  assert.equal(out.status, 'done');
});

test('waitForRender rethrows a 4xx immediately', async () => {
  let n = 0;
  const fetchImpl = async () => { n++; return resp(404, { message: 'nope' }); };
  await assert.rejects(() => s.waitForRender('r1', { deps: { envVars, fetchImpl, sleep: async () => {} } }), /HTTP 404/);
  assert.equal(n, 1);
});

test('waitForRender retries on 429 with increasing delay', async () => {
  let i = 0;
  const sleeps = [];
  const fetchImpl = async () => {
    i++;
    if (i <= 2) return resp(429, { message: 'slow down' });
    if (i === 3) return resp(200, { response: { id: 'r1', status: 'rendering' } });
    return resp(200, { response: { id: 'r1', status: 'done', url: 'u' } });
  };
  const out = await s.waitForRender('r1', { intervalMs: 100, deps: { envVars, fetchImpl, sleep: async (ms) => sleeps.push(ms) } });
  assert.equal(out.status, 'done');
  assert.deepEqual(sleeps, [200, 400, 100]); // doubles per consecutive failure, resets after success
});

test('waitForRender gives up after 3 consecutive 429s', async () => {
  let n = 0;
  const fetchImpl = async () => { n++; return resp(429, { message: 'slow down' }); };
  await assert.rejects(() => s.waitForRender('r1', { deps: { envVars, fetchImpl, sleep: async () => {} } }), /HTTP 429/);
  assert.equal(n, 3);
});

test('buildVerticalEdit with titleCard/endCard adds both at 0 and at the end', () => {
  const edit = s.buildVerticalEdit({
    audioUrl: 'https://a/x.mp3', durationSec: 40,
    titleCard: { text: 'Big <news>' }, endCard: { text: 'Daily & Co', subtext: 'Read more on Daily' },
    clips: [], captions: [{ text: 'hi', start: 3.5000000000000004, length: 1.2000000000000002 }],
  });
  const all = edit.timeline.tracks.flatMap((t) => t.clips);
  const title = all.find((c) => c.asset.html && c.asset.html.includes('Big &lt;news&gt;'));
  const end = all.find((c) => c.asset.html && c.asset.html.includes('Read more on Daily'));
  assert.equal(title.start, 0);
  assert.equal(title.length, s.CARD_SEC);
  assert.equal(end.start, 40 - s.CARD_SEC);
  assert.equal(end.length, s.CARD_SEC);
  assert.ok(end.asset.html.includes('Daily &amp; Co'));
  assert.equal(title.asset.width, 1080);
  assert.equal(title.asset.height, 1920);
  assert.ok(title.asset.background);
  const cap = all.find((c) => c.asset.html && c.asset.html.includes('>hi<'));
  assert.equal(cap.start, 3.5);
  assert.equal(cap.length, 1.2);
  assert.match(cap.asset.css, /font-weight:\s*(700|800|bold)/);
  assert.match(cap.asset.css, /text-stroke|text-shadow/);
  assert.equal(cap.position, 'bottom');
});

test('buildVerticalEdit: clip-level effect passes through for images, default zoomIn', () => {
  const edit = s.buildVerticalEdit({
    audioUrl: 'a', durationSec: 10,
    clips: [{ type: 'image', src: 'i1', start: 0, length: 2, effect: 'slideLeft' }, { type: 'image', src: 'i2', start: 2, length: 2 }, { type: 'video', src: 'v', start: 4, length: 2, effect: 'zoomOut' }],
  });
  const clips = edit.timeline.tracks[1].clips;
  assert.equal(clips[0].effect, 'slideLeft');
  assert.equal(clips[1].effect, 'zoomIn');
  assert.equal(clips[2].effect, undefined);
});
