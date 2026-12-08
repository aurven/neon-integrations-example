'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { RULES, composeText, validateDraft, listVoices, getVoice } = require('../../src/helpers/social/networks.js');

test('rules match spec values', () => {
  assert.deepEqual(Object.keys(RULES).slice(0, 6), ['bluesky', 'twitter', 'threads', 'instagram', 'facebook', 'linkedin']);
  const max = Object.fromEntries(Object.entries(RULES).slice(0, 6).map(([k, v]) => [k, v.maxLength]));
  assert.deepEqual(max, { bluesky: 300, twitter: 280, threads: 500, instagram: 2200, facebook: 63206, linkedin: 3000 });
  assert.deepEqual(Object.entries(RULES).filter(([, v]) => v.requiresImage).map(([k]) => k), ['instagram']);
  assert.equal(RULES.twitter.displayName, 'X');
});

test('composeText appends hashtags and url once', () => {
  const out = composeText('bluesky', { text: 'Hello', hashtags: ['news', '#tech'] }, 'https://x.test/a');
  assert.equal(out, 'Hello\n\n#news #tech\nhttps://x.test/a');
  const already = composeText('bluesky', { text: 'Hello https://x.test/a', hashtags: [] }, 'https://x.test/a');
  assert.equal(already, 'Hello https://x.test/a');
  assert.equal(composeText('bluesky', { text: 'Hi' }, null), 'Hi');
});

test('validateDraft flags TOO_LONG at 281 chars for twitter', () => {
  assert.deepEqual(validateDraft('twitter', { text: 'a'.repeat(280) }), { ok: true, errors: [] });
  assert.deepEqual(validateDraft('twitter', { text: 'a'.repeat(281) }).errors, ['TOO_LONG']);
  assert.deepEqual(validateDraft('twitter', { text: 'a'.repeat(270) }, 'https://x.test/abcdefghij').errors, ['TOO_LONG']);
});

test('validateDraft flags IMAGE_REQUIRED for instagram and EMPTY for blank text', () => {
  assert.deepEqual(validateDraft('instagram', { text: 'hi' }).errors, ['IMAGE_REQUIRED']);
  assert.equal(validateDraft('instagram', { text: 'hi', imageUrl: 'https://i.test/a.jpg' }).ok, true);
  assert.deepEqual(validateDraft('threads', { text: '   ' }).errors, ['EMPTY']);
});

test('voices: list, get, unknown falls back to newsroom', () => {
  assert.deepEqual(listVoices().map((v) => v.id), ['newsroom', 'wire', 'tabloid', 'explainer', 'genz']);
  assert.ok(Object.keys(listVoices()[0]).every((k) => ['id', 'label', 'description'].includes(k)));
  assert.equal(getVoice('wire').id, 'wire');
  assert.equal(getVoice('nope').id, 'newsroom');
  assert.ok(getVoice('genz').instructions.length > 20);
});
