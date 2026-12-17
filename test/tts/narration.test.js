'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { synthesizeNarration, alignScriptWords } = require('../../src/helpers/tts/narration.js');
const { QuotaExceededError } = require('../../src/helpers/tts/errors.js');

const SCRIPT = 'Hello world, again.';
const ALIGN = {
  characters: [...SCRIPT],
  character_start_times_seconds: [...SCRIPT].map((_, i) => i * 0.4),
  character_end_times_seconds: [...SCRIPT].map((_, i) => i * 0.4 + 0.4),
};
const quiet = () => {};

function el({ error, apiKey = 'k' } = {}) {
  return { apiKey, calls: 0, async synthesizeWithTimestamps() { this.calls++; if (error) throw error; return { audio: Buffer.from('el'), alignment: ALIGN }; } };
}
function oa({ words, ttsError, apiKey = 'k' } = {}) {
  return {
    apiKey, calls: 0,
    async synthesizeChunk() { this.calls++; if (ttsError) throw ttsError; return Buffer.from('oa'); },
    async transcribeWords() { return { words: words || [{ text: 'Hello', start: 0, end: 1 }, { text: 'world', start: 1, end: 2 }, { text: 'again', start: 2, end: 6 }], duration: 6.2 }; },
  };
}

test('elevenlabs ok: no fallback', async () => {
  const o = oa();
  const r = await synthesizeNarration(SCRIPT, { providers: { elevenlabs: el(), openai: o }, log: quiet });
  assert.equal(r.provider, 'elevenlabs');
  assert.equal(r.fellBack, false);
  assert.equal(r.words.length, 3);
  assert.equal(o.calls, 0);
});

test('any elevenlabs error falls back to openai with script words + whisper timings', async () => {
  const r = await synthesizeNarration(SCRIPT, { providers: { elevenlabs: el({ error: new Error('HTTP 500') }), openai: oa() }, log: quiet });
  assert.equal(r.provider, 'openai');
  assert.equal(r.fellBack, true);
  assert.equal(r.audio.toString(), 'oa');
  assert.deepEqual(r.words, [{ text: 'Hello', start: 0, end: 1 }, { text: 'world,', start: 1, end: 2 }, { text: 'again.', start: 2, end: 6 }]);
  assert.match(r.fallbackReason, /HTTP 500/);
});

test('quota error and missing elevenlabs key also fall back', async () => {
  const a = await synthesizeNarration(SCRIPT, { providers: { elevenlabs: el({ error: new QuotaExceededError('q') }), openai: oa() }, log: quiet });
  assert.equal(a.provider, 'openai');
  const b = await synthesizeNarration(SCRIPT, { providers: { elevenlabs: el({ apiKey: '' }), openai: oa() }, log: quiet });
  assert.equal(b.provider, 'openai');
});

test('no openai key: original elevenlabs error is rethrown', async () => {
  const err = new QuotaExceededError('q');
  await assert.rejects(synthesizeNarration(SCRIPT, { providers: { elevenlabs: el({ error: err }), openai: oa({ apiKey: '' }) }, log: quiet }), (e) => e === err);
});

test('both fail: combined error', async () => {
  await assert.rejects(
    synthesizeNarration(SCRIPT, { providers: { elevenlabs: el({ error: new Error('down') }), openai: oa({ ttsError: new Error('401') }) }, log: quiet }),
    /Voice failed: ElevenLabs: down; OpenAI: 401/,
  );
});

test('word count mismatch: timings spread by length over spoken span', () => {
  const w = alignScriptWords('aa bb', [{ text: 'aabb', start: 1, end: 5 }], 5);
  assert.deepEqual(w, [{ text: 'aa', start: 1, end: 3 }, { text: 'bb', start: 3, end: 5 }]);
});
