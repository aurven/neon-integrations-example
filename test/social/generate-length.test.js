'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateDrafts, textBudget, fitToLimit } = require('../../src/helpers/social/generate.js');
const { composeText, RULES } = require('../../src/helpers/social/networks.js');
const { buildPrompt } = require('../../src/helpers/social-media-helper.js');

const article = { title: 'T', body: 'B', imageUrl: null };
const URL = 'https://theglobe.test/news/2026/12/11/city-unveils-plan-to-turn-old-rail-yards-into-park';
const words = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

test('textBudget: limit minus link line and blank line before hashtags; video networks keep no link', () => {
  assert.equal(textBudget('bluesky', URL), 300 - (URL.length + 1) - 2);
  assert.equal(textBudget('bluesky', null), 298);
  assert.equal(textBudget('tiktok', URL), 2200 - 2);
});

test('the prompt gets the budget as a hard limit and a lower target', async () => {
  const seen = [];
  const generate = async (net, art, url, options) => { seen.push(options); return { text: 'ok', hashtags: ['a'] }; };
  await generateDrafts({ article, articleUrl: URL, voiceId: 'newsroom', networks: ['bluesky'] }, { generate });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].maxChars, textBudget('bluesky', URL));
  assert.equal(seen[0].targetChars, Math.floor(textBudget('bluesky', URL) * 0.85));
  const p = buildPrompt('bluesky', { title: 'T' }, URL, seen[0]);
  assert.match(p, new RegExp(`at most ${seen[0].maxChars} characters`));
  assert.match(p, new RegExp(`about ${seen[0].targetChars} characters`));
  assert.doesNotMatch(p, /Maximum Length: 300 characters/);
});

test('over-length draft: one retry that states the overrun; the shorter retry is kept', async () => {
  const calls = [];
  const generate = async (net, art, url, options) => {
    calls.push(options);
    return calls.length === 1 ? { text: words(80), hashtags: ['a', 'b'] } : { text: 'Short and sweet.', hashtags: ['a'] };
  };
  const out = await generateDrafts({ article, articleUrl: URL, voiceId: 'newsroom', networks: ['bluesky'], instruction: 'punchy' }, { generate });
  assert.equal(calls.length, 2);
  assert.match(calls[1].instruction, /punchy/);
  assert.match(calls[1].instruction, /characters/);
  assert.match(calls[1].instruction, new RegExp(String(textBudget('bluesky', URL))));
  assert.equal(out.drafts.bluesky.text, 'Short and sweet.');
});

test('still over after the retry: trimmed so the composed post fits, hashtags dropped first', async () => {
  const generate = async () => ({ text: words(120), hashtags: ['alpha', 'beta', 'gamma'] });
  const out = await generateDrafts({ article, articleUrl: URL, voiceId: 'newsroom', networks: ['bluesky', 'twitter'] }, { generate });
  for (const net of ['bluesky', 'twitter']) {
    const d = out.drafts[net];
    assert.ok(composeText(net, d, URL).length <= RULES[net].maxLength, net);
    assert.ok(d.text.endsWith('…'), net);
    assert.ok(!/\bword\d*…$/.test(d.text) || /word\d+…$/.test(d.text));
  }
});

test('fitToLimit: drops hashtags from the end before touching the text', () => {
  const text = 'x'.repeat(265); // 265 + 2 + '#one #two #three' (16) = 283 > 280
  const d = fitToLimit('twitter', { text, hashtags: ['one', 'two', 'three'] }, null);
  assert.equal(d.text, text);
  assert.ok(composeText('twitter', d, null).length <= 280);
  assert.deepEqual(d.hashtags, ['one', 'two']);
});

test('fitToLimit: cuts the text at a word boundary with an ellipsis', () => {
  const d = fitToLimit('bluesky', { text: words(100), hashtags: [] }, URL);
  assert.ok(composeText('bluesky', d, URL).length <= 300);
  assert.match(d.text, /word\d+…$/);
});

test('within the limit: no retry, unchanged', async () => {
  let n = 0;
  const generate = async () => { n++; return { text: 'Fine.', hashtags: ['a'] }; };
  const out = await generateDrafts({ article, articleUrl: URL, voiceId: 'newsroom', networks: ['bluesky'] }, { generate });
  assert.equal(n, 1);
  assert.equal(out.drafts.bluesky.text, 'Fine.');
});
