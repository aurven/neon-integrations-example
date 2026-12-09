'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { synthesize, QuotaExceededError } = require('../../src/helpers/tts/index.js');
const { createElevenLabsProvider } = require('../../src/helpers/tts/elevenlabs.js');
const { createOpenAiProvider } = require('../../src/helpers/tts/openai.js');

// 5 paragraphs, each ~10 chars; maxChars 12 forces one chunk per paragraph
const TEXT = ['aaaa aaaa.', 'bbbb bbbb.', 'cccc cccc.', 'dddd dddd.', 'eeee eeee.'].join('\n\n');

function fake(name, { apiKey = 'k', failOn, error, tag = name } = {}) {
  const calls = [];
  return {
    name, maxChars: 12, apiKey, calls,
    async synthesizeChunk(t) {
      calls.push(t);
      if (failOn === calls.length) throw error;
      return Buffer.from(`${tag}:${calls.length};`);
    },
  };
}

test('default provider elevenlabs, chunks concatenated in order', async () => {
  const el = fake('elevenlabs'); const oa = fake('openai');
  const r = await synthesize(TEXT, { providers: { elevenlabs: el, openai: oa } });
  assert.equal(r.provider, 'elevenlabs');
  assert.equal(r.fellBack, false);
  assert.equal(r.audio.toString(), 'elevenlabs:1;elevenlabs:2;elevenlabs:3;elevenlabs:4;elevenlabs:5;');
  assert.equal(oa.calls.length, 0);
});

test('quota error on chunk 3 falls back to openai for whole text', async () => {
  const el = fake('elevenlabs', { failOn: 3, error: new QuotaExceededError('q') });
  const oa = fake('openai');
  const r = await synthesize(TEXT, { providers: { elevenlabs: el, openai: oa } });
  assert.equal(r.provider, 'openai');
  assert.equal(r.fellBack, true);
  assert.equal(oa.calls.length, 5);
  assert.ok(!r.audio.toString().includes('elevenlabs'));
});

test('missing elevenlabs apiKey uses openai without calling elevenlabs', async () => {
  const el = fake('elevenlabs', { apiKey: null }); const oa = fake('openai');
  const r = await synthesize(TEXT, { providers: { elevenlabs: el, openai: oa } });
  assert.equal(r.provider, 'openai');
  assert.equal(r.fellBack, true);
  assert.equal(el.calls.length, 0);
});

test('generic elevenlabs error rejects, openai not called', async () => {
  const el = fake('elevenlabs', { failOn: 2, error: new Error('boom') }); const oa = fake('openai');
  await assert.rejects(synthesize(TEXT, { providers: { elevenlabs: el, openai: oa } }), /boom/);
  assert.equal(oa.calls.length, 0);
});

test('provider openai never calls elevenlabs', async () => {
  const el = fake('elevenlabs'); const oa = fake('openai');
  const r = await synthesize(TEXT, { provider: 'openai', providers: { elevenlabs: el, openai: oa } });
  assert.equal(r.provider, 'openai');
  assert.equal(r.fellBack, false);
  assert.equal(el.calls.length, 0);
});

test('empty text rejects', async () => {
  await assert.rejects(synthesize('', { providers: {} }), /empty spoken text/);
});

test('onProgress reports per chunk and restarts on fallback', async () => {
  const el = fake('elevenlabs', { failOn: 3, error: new QuotaExceededError('q') });
  const oa = fake('openai');
  const events = [];
  await synthesize(TEXT, { providers: { elevenlabs: el, openai: oa }, onProgress: (p) => events.push(p) });
  assert.deepEqual(events, [
    { done: 1, total: 5 }, { done: 2, total: 5 },
    { done: 1, total: 5 }, { done: 2, total: 5 }, { done: 3, total: 5 }, { done: 4, total: 5 }, { done: 5, total: 5 },
  ]);
});

function resp(status, body) {
  return { ok: status >= 200 && status < 300, status, async text() { return typeof body === 'string' ? body : JSON.stringify(body); },
    async arrayBuffer() { return Buffer.from('audio'); } };
}

test('elevenlabs provider: 401 quota_exceeded -> QuotaExceededError', async () => {
  const p = createElevenLabsProvider({ apiKey: 'k', voiceId: 'v', fetchImpl: async () => resp(401, { detail: { status: 'quota_exceeded' } }), sleep: async () => {} });
  await assert.rejects(p.synthesizeChunk('hi'), QuotaExceededError);
});

test('elevenlabs provider: 402 quota_exceeded -> QuotaExceededError', async () => {
  const p = createElevenLabsProvider({ apiKey: 'k', voiceId: 'v', fetchImpl: async () => resp(402, { detail: { status: 'quota_exceeded' } }), sleep: async () => {} });
  await assert.rejects(p.synthesizeChunk('hi'), QuotaExceededError);
});

test('elevenlabs provider: 402 paid_plan_required -> readable plan error, not quota', async () => {
  const p = createElevenLabsProvider({ apiKey: 'k', voiceId: 'libvoice', fetchImpl: async () => resp(402, { detail: { type: 'payment_required', code: 'paid_plan_required', status: 'payment_required', message: 'Free users cannot use library voices via the API. Please upgrade your subscription to use this voice.' } }), sleep: async () => {} });
  await assert.rejects(p.synthesizeChunk('hi'), (e) => !(e instanceof QuotaExceededError)
    && e.code === 'paid_plan_required'
    && /voice libvoice/.test(e.message) && /paid plan/i.test(e.message) && /Free users cannot use library voices/.test(e.message));
});

test('synthesize: elevenlabs paid_plan_required does not fall back to openai', async () => {
  const el = createElevenLabsProvider({ apiKey: 'k', voiceId: 'v', fetchImpl: async () => resp(402, { detail: { type: 'payment_required', code: 'paid_plan_required', status: 'payment_required', message: 'Free users cannot use library voices via the API. Please upgrade your subscription to use this voice.' } }), sleep: async () => {} });
  const oa = fake('openai');
  await assert.rejects(synthesize(TEXT, { providers: { elevenlabs: el, openai: oa }, log: () => {} }), (e) => e.code === 'paid_plan_required');
  assert.equal(oa.calls.length, 0);
});

test('elevenlabs provider: 429 twice then 200 resolves; request shape', async () => {
  const seen = []; let n = 0;
  const p = createElevenLabsProvider({ apiKey: 'k', voiceId: 'v1', fetchImpl: async (url, opts) => { seen.push({ url, opts }); return resp(++n < 3 ? 429 : 200, 'x'); }, sleep: async () => {} });
  const buf = await p.synthesizeChunk('hi');
  assert.equal(buf.toString(), 'audio');
  assert.equal(n, 3);
  assert.equal(seen[0].url, 'https://api.elevenlabs.io/v1/text-to-speech/v1');
  assert.equal(seen[0].opts.headers['xi-api-key'], 'k');
  assert.deepEqual(JSON.parse(seen[0].opts.body), { text: 'hi', model_id: 'eleven_multilingual_v2' });
});

test('elevenlabs provider: persistent 429 throws plain Error after 3 tries', async () => {
  let n = 0;
  const p = createElevenLabsProvider({ apiKey: 'k', voiceId: 'v', fetchImpl: async () => { n++; return resp(429, 'slow'); }, sleep: async () => {} });
  await assert.rejects(p.synthesizeChunk('hi'), (e) => !(e instanceof QuotaExceededError) && /429/.test(e.message));
  assert.equal(n, 3);
});

test('openai provider: request shape', async () => {
  let seen;
  const p = createOpenAiProvider({ apiKey: 'k', fetchImpl: async (url, opts) => { seen = { url, opts }; return resp(200, 'x'); } });
  assert.equal(p.maxChars, 4096);
  await p.synthesizeChunk('hello');
  assert.equal(seen.url, 'https://api.openai.com/v1/audio/speech');
  assert.deepEqual(JSON.parse(seen.opts.body), { model: 'gpt-4o-mini-tts', voice: 'alloy', input: 'hello', response_format: 'mp3' });
});

test('elevenlabs provider: 429 quota_exceeded -> QuotaExceededError, no retries', async () => {
  let n = 0;
  const p = createElevenLabsProvider({ apiKey: 'k', voiceId: 'v', fetchImpl: async () => { n++; return resp(429, { detail: { status: 'quota_exceeded' } }); }, sleep: async () => {} });
  await assert.rejects(p.synthesizeChunk('hi'), QuotaExceededError);
  assert.equal(n, 1);
});

test('synthesize: elevenlabs 429 quota falls back to openai', async () => {
  const el = createElevenLabsProvider({ apiKey: 'k', voiceId: 'v', fetchImpl: async () => resp(429, { detail: { status: 'quota_exceeded' } }), sleep: async () => {} });
  const oa = fake('openai');
  const r = await synthesize(TEXT, { providers: { elevenlabs: el, openai: oa } });
  assert.equal(r.provider, 'openai');
  assert.equal(r.fellBack, true);
});

test('elevenlabs without voiceId uses the default voice and is configured', async () => {
  const seen = [];
  const p = createElevenLabsProvider({ apiKey: 'k', fetchImpl: async (url) => { seen.push(url); return resp(200, 'x'); }, sleep: async () => {} });
  assert.equal(p.configured, true);
  const oa = fake('openai');
  const r = await synthesize('hello world.', { providers: { elevenlabs: p, openai: oa } });
  assert.equal(r.provider, 'elevenlabs');
  assert.equal(r.fellBack, false);
  assert.equal(seen[0], 'https://api.elevenlabs.io/v1/text-to-speech/JBFqnCBsd6RMkjVDRZzb');
  assert.equal(oa.calls.length, 0);
});

test('fallback reason is logged and returned: elevenlabs unconfigured', async () => {
  const el = fake('elevenlabs', { apiKey: '' }); const oa = fake('openai');
  const lines = [];
  const r = await synthesize(TEXT, { providers: { elevenlabs: el, openai: oa }, log: (m) => lines.push(m) });
  assert.equal(r.provider, 'openai');
  assert.match(r.fallbackReason, /ELEVENLABS_API_KEY missing/);
  assert.ok(lines.some((l) => /falling back to openai: elevenlabs not configured/.test(l)));
  assert.ok(lines.some((l) => /openai: chunk 5\/5/.test(l)));
});

test('fallback reason is logged and returned: elevenlabs quota', async () => {
  const el = fake('elevenlabs', { failOn: 1, error: new QuotaExceededError('ElevenLabs quota exceeded (HTTP 402)') });
  const oa = fake('openai');
  const lines = [];
  const r = await synthesize(TEXT, { providers: { elevenlabs: el, openai: oa }, log: (m) => lines.push(m) });
  assert.match(r.fallbackReason, /HTTP 402/);
  assert.ok(lines.some((l) => /falling back to openai: ElevenLabs quota exceeded/.test(l)));
});

test('elevenlabs synthesizeWithTimestamps: request shape, base64 audio decoded, alignment returned', async () => {
  const seen = [];
  const alignment = { characters: ['h', 'i'], character_start_times_seconds: [0, 0.1], character_end_times_seconds: [0.1, 0.2] };
  const p = createElevenLabsProvider({
    apiKey: 'k', voiceId: 'v1',
    fetchImpl: async (url, opts) => { seen.push({ url, opts }); return resp(200, { audio_base64: Buffer.from('mp3bytes').toString('base64'), alignment }); },
    sleep: async () => {},
  });
  const out = await p.synthesizeWithTimestamps('hi');
  assert.equal(seen[0].url, 'https://api.elevenlabs.io/v1/text-to-speech/v1/with-timestamps');
  assert.equal(seen[0].opts.method, 'POST');
  assert.equal(seen[0].opts.headers['xi-api-key'], 'k');
  assert.deepEqual(JSON.parse(seen[0].opts.body), { text: 'hi', model_id: 'eleven_multilingual_v2' });
  assert.equal(out.audio.toString(), 'mp3bytes');
  assert.deepEqual(out.alignment, alignment);
});

test('elevenlabs synthesizeWithTimestamps: 402 quota -> QuotaExceededError, 402 plan -> plan error; 429 retried', async () => {
  const q = createElevenLabsProvider({ apiKey: 'k', voiceId: 'v', fetchImpl: async () => resp(402, { detail: { status: 'quota_exceeded' } }), sleep: async () => {} });
  await assert.rejects(q.synthesizeWithTimestamps('hi'), QuotaExceededError);
  const pp = createElevenLabsProvider({ apiKey: 'k', voiceId: 'v', fetchImpl: async () => resp(402, { detail: { type: 'payment_required', code: 'paid_plan_required', status: 'payment_required', message: 'Free users cannot use library voices via the API. Please upgrade your subscription to use this voice.' } }), sleep: async () => {} });
  await assert.rejects(pp.synthesizeWithTimestamps('hi'), (e) => e.code === 'paid_plan_required');
  let n = 0;
  const p = createElevenLabsProvider({ apiKey: 'k', voiceId: 'v', fetchImpl: async () => { n++; return n < 3 ? resp(429, 'slow') : resp(200, { audio_base64: '', alignment: {} }); }, sleep: async () => {} });
  await p.synthesizeWithTimestamps('hi');
  assert.equal(n, 3);
});
