'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateDrafts } = require('../../src/helpers/social/generate.js');
const { getVoice } = require('../../src/helpers/social/networks.js');

const ALL = ['bluesky', 'twitter', 'threads', 'instagram', 'facebook', 'linkedin'];
const article = { title: 'T', body: 'B', imageUrl: null };

test('returns a draft per requested network', async () => {
  const generate = async () => ({ text: 't', hashtags: ['h'] });
  const out = await generateDrafts({ article: { ...article, imageUrl: 'http://i/x.png' }, articleUrl: 'http://a', voiceId: 'wire', networks: ALL }, { generate });
  assert.deepEqual(Object.keys(out.drafts), ALL);
  assert.deepEqual(out.drafts.bluesky, { enabled: false, text: 't', hashtags: ['h'], imageUrl: 'http://i/x.png', voice: 'wire' });
  assert.deepEqual(out.errors, {});
});

test('one network failure does not sink the batch', async () => {
  const generate = async (net) => { if (net === 'twitter') throw new Error('boom'); return { text: 't', hashtags: [] }; };
  const out = await generateDrafts({ article, articleUrl: null, voiceId: 'newsroom', networks: ALL }, { generate });
  assert.equal(out.errors.twitter, 'boom');
  assert.equal(Object.keys(out.drafts).length, 5);
  assert.equal(out.drafts.twitter, undefined);
  assert.equal(out.drafts.bluesky.imageUrl, null);
});

test('unknown voice falls back to newsroom; instruction is passed through', async () => {
  const seen = [];
  const generate = async (net, art, url, options) => { seen.push(options); return { text: 't', hashtags: [] }; };
  const out = await generateDrafts({ article, articleUrl: null, voiceId: 'nope', networks: ['bluesky'], instruction: 'shorter' }, { generate });
  assert.equal(seen[0].voiceInstructions, getVoice('newsroom').instructions);
  assert.equal(seen[0].instruction, 'shorter');
  assert.equal(out.drafts.bluesky.voice, 'newsroom');
});
