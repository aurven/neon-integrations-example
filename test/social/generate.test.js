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

const { buildPrompt } = require('../../src/helpers/social-media-helper.js');

test('buildPrompt with no url never prints null and forbids links', () => {
  const p = buildPrompt('bluesky', { title: 'T', abstract: 'A', body: 'B' }, null);
  assert.equal(/null/i.test(p), false);
  assert.match(p, /do not include any link/i);
  assert.match(p, /do not put hashtags in the text/i);
});

test('buildPrompt with url forbids it in text (appended automatically)', () => {
  const p = buildPrompt('bluesky', { title: 'T', body: 'B' }, 'https://x.test/a');
  assert.match(p, /do not include the URL; it is appended automatically/i);
  assert.equal(/Includes the article URL/i.test(p), false);
});

test('generateDrafts strips URLs from text and maps summary to abstract', async () => {
  let seenArticle;
  const generate = async (net, art) => { seenArticle = art; return { text: 'Hello https://evil.test/x world http://a.b', hashtags: [] }; };
  const out = await generateDrafts({ article: { title: 'T', summary: 'S', body: 'B' }, articleUrl: null, voiceId: 'newsroom', networks: ['bluesky'] }, { generate });
  assert.equal(out.drafts.bluesky.text, 'Hello world');
  assert.equal(seenArticle.abstract, 'S');
});

test('video drafts: title within the network limit, voice, no imageUrl', async () => {
  const generate = async () => ({ text: 'cap', hashtags: ['h'] });
  const long = 'W'.repeat(60) + ' ' + 'x'.repeat(200);
  const out = await generateDrafts({
    article: { title: long, body: 'B', imageUrl: 'http://i/x.png' }, articleUrl: null, voiceId: 'wire',
    networks: ['tiktok', 'youtubeshorts', 'reels', 'vimeo']
  }, { generate });
  for (const net of ['tiktok', 'youtubeshorts', 'reels', 'vimeo']) {
    assert.equal('imageUrl' in out.drafts[net], false, net);
    assert.equal(out.drafts[net].voice, 'wire');
    assert.equal(out.drafts[net].enabled, false);
  }
  assert.equal(out.drafts.tiktok.title, '');
  assert.equal(out.drafts.reels.title, '');
  assert.ok(out.drafts.youtubeshorts.title.length > 0 && out.drafts.youtubeshorts.title.length <= 100);
  assert.ok(out.drafts.vimeo.title.length > 0 && out.drafts.vimeo.title.length <= 128);
});
