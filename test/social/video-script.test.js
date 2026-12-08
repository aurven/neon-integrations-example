'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateVideoScript, validateVideoScript, MAX_WORDS, MAX_CHARS, MIN_BEATS, MAX_BEATS } = require('../../src/helpers/social/video-script.js');
const { getVoice } = require('../../src/helpers/social/networks.js');

const article = { title: 'Rome opens new metro line', abstract: 'The C line reaches the Colosseum.', body: 'B '.repeat(5000) };
const good = () => ({
  script: 'Rome just opened a new metro line. It reaches the Colosseum. Commuters save twenty minutes. Read more on the outlet.',
  beats: [
    { text: 'Rome opens a new metro line', keywords: ['rome metro', 'train'] },
    { text: 'It reaches the Colosseum', keywords: ['colosseum'] },
    { text: 'Commuters save twenty minutes', keywords: ['commuters', 'station'] }
  ],
  title: 'Rome metro C opens'
});

test('constants', () => {
  assert.deepEqual([MAX_WORDS, MAX_CHARS, MIN_BEATS, MAX_BEATS], [110, 900, 3, 5]);
});

test('valid model output passes through', async () => {
  const out = await generateVideoScript({ article, voiceId: 'wire', outletName: 'Daily' }, { generateJson: async () => good() });
  assert.deepEqual(out, good());
});

test('bad JSON then good JSON: retried once', async () => {
  let calls = 0;
  const generateJson = async () => { calls++; if (calls === 1) throw new Error('AI response was not valid JSON'); return good(); };
  const out = await generateVideoScript({ article }, { generateJson });
  assert.equal(calls, 2);
  assert.equal(out.title, 'Rome metro C opens');
});

test('invalid shape is retried too', async () => {
  let calls = 0;
  const generateJson = async () => { calls++; return calls === 1 ? { script: 'x' } : good(); };
  await generateVideoScript({ article }, { generateJson });
  assert.equal(calls, 2);
});

test('bad twice: throws "Script generation failed"', async () => {
  let calls = 0;
  const generateJson = async () => { calls++; throw new Error('nope'); };
  await assert.rejects(generateVideoScript({ article }, { generateJson }), /^Error: Script generation failed/);
  assert.equal(calls, 2);
});

test('URLs stripped from script and beats', async () => {
  const g = good();
  g.script += ' See https://example.com/a now';
  g.beats[0].text += ' http://x.io/y';
  const out = await generateVideoScript({ article }, { generateJson: async () => g });
  assert.ok(!/https?:/.test(out.script));
  assert.ok(!/https?:/.test(out.beats[0].text));
  assert.equal(out.beats[0].text, 'Rome opens a new metro line');
});

test('validateVideoScript flags 111 words, 901 chars, 2 beats, beat without keywords', () => {
  assert.deepEqual(validateVideoScript(good()), []);
  assert.equal(validateVideoScript({ ...good(), script: Array(111).fill('w').join(' ') }).length, 1);
  assert.equal(validateVideoScript({ ...good(), script: Array(110).fill('w').join(' ') }).length, 0);
  const chars = validateVideoScript({ ...good(), script: 'a'.repeat(901) });
  assert.equal(chars.length, 1);
  assert.match(chars[0], /900/);
  assert.equal(validateVideoScript({ ...good(), script: 'a'.repeat(900) }).length, 0);
  assert.equal(validateVideoScript({ ...good(), beats: good().beats.slice(0, 2) }).length, 1);
  const b = good(); b.beats[1].keywords = [];
  assert.equal(validateVideoScript(b).length, 1);
  assert.ok(validateVideoScript(null).length > 0);
});

test('voice instructions passed to the prompt', async () => {
  let seen;
  const generateJson = async (prompt, opts) => { seen = { prompt, opts }; return good(); };
  await generateVideoScript({ article, voiceId: 'wire', outletName: 'Daily Planet' }, { generateJson });
  const all = seen.prompt + (seen.opts.system || '');
  assert.ok(all.includes(getVoice('wire').instructions));
  assert.ok(all.includes('Daily Planet'));
  assert.ok(seen.prompt.includes('Rome opens new metro line'));
  assert.ok(seen.prompt.length < 7500, 'body trimmed');
});
