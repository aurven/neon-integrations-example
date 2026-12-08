'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { wordsFromAlignment, chunkCaptions, audioDuration } = require('../../src/helpers/social/captions.js');

function align(text) {
  const characters = [...text];
  return {
    characters,
    character_start_times_seconds: characters.map((_, i) => i * 0.1),
    character_end_times_seconds: characters.map((_, i) => (i + 1) * 0.1),
  };
}

test('wordsFromAlignment: splits on whitespace, punctuation attached, timings from chars', () => {
  const words = wordsFromAlignment(align('Hello world. This is news'));
  assert.deepEqual(words.map((w) => w.text), ['Hello', 'world.', 'This', 'is', 'news']);
  assert.ok(Math.abs(words[0].start - 0) < 1e-9 && Math.abs(words[0].end - 0.5) < 1e-9);
  assert.ok(Math.abs(words[1].start - 0.6) < 1e-9 && Math.abs(words[1].end - 1.2) < 1e-9);
  assert.ok(Math.abs(words[4].start - 2.1) < 1e-9 && Math.abs(words[4].end - 2.5) < 1e-9);
});

test('wordsFromAlignment: empty/missing alignment -> []; audioDuration', () => {
  assert.deepEqual(wordsFromAlignment({ characters: [], character_start_times_seconds: [], character_end_times_seconds: [] }), []);
  assert.deepEqual(wordsFromAlignment(null), []);
  assert.equal(audioDuration([]), 0);
  assert.equal(audioDuration(wordsFromAlignment(align('a bc'))), 0.4);
});

const mk = (texts) => texts.map((text, i) => ({ text, start: i, end: i + 0.5 }));

test('chunkCaptions: breaks after punctuation once min words, else at max', () => {
  const words = mk(['a', 'b', 'c', 'd.', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l']);
  const chunks = chunkCaptions(words);
  assert.deepEqual(chunks.map((c) => c.text.split(' ').length), [4, 5, 3]);
  assert.equal(chunks[0].text, 'a b c d.');
  assert.equal(chunks[0].start, 0);
  assert.equal(chunks[0].length, 3.5);
  assert.equal(chunks[1].start, 4);
});

test('chunkCaptions: no early break before min; short last chunk allowed; empty -> []', () => {
  assert.deepEqual(chunkCaptions(mk(['a.', 'b', 'c', 'd', 'e', 'f', 'g'])).map((c) => c.text), ['a. b c d e', 'f g']);
  assert.deepEqual(chunkCaptions(mk(['a', 'b', 'c', 'd', 'e', 'f'])).map((c) => c.text), ['a b c d e', 'f']);
  assert.deepEqual(chunkCaptions([]), []);
  const c = chunkCaptions(mk(['a', 'b', 'c', 'd', 'e', 'f', 'g']), { min: 2, max: 3 });
  assert.deepEqual(c.map((x) => x.text), ['a b c', 'd e f', 'g']);
});
