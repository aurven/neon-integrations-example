'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { articleFromStoryXml, getArticleState } = require('../../src/helpers/social/article.js');

const fx = (f) => path.join(__dirname, 'fixtures', f);
const xml = fs.readFileSync(fx('story.xml'), 'utf8');
const published = JSON.parse(fs.readFileSync(fx('node-published.json'), 'utf8'));
const draft = JSON.parse(fs.readFileSync(fx('node-draft.json'), 'utf8'));
const REF = published.familyRef;

const fakeNeon = (node) => ({
  searchContents: async () => ({ nodes: node ? [node] : [] }),
  getStoryXml: async () => xml
});

test('parses title/body from story fixture', () => {
  const a = articleFromStoryXml(xml);
  assert.equal(a.title, 'First Wire Story');
  assert.equal(a.summary, 'Sample wire story by cfg by code');
  assert.match(a.body, /^This is a generated wire story/);
  assert.equal(a.imageRef, '02ab-222c29e8c75d-fee446e8449f-1000');
  assert.equal(articleFromStoryXml('<doc><story><text><p>x</p></text></story></doc>').imageRef, null);
});

test('live true for published fixture with url', async () => {
  const withUrl = structuredClone(published);
  withUrl.publishInfos.TheGlobe.url = 'https://globe.test/news/first-wire-story';
  const st = await getArticleState(fakeNeon(withUrl), REF);
  assert.equal(st.live, true);
  assert.equal(st.url, 'https://globe.test/news/first-wire-story');
  assert.equal(st.article.title, 'First Wire Story');
  assert.equal(st.article.imageUrl, '/neon/api/contents/nodes/02ab-222c29e8c75d-fee446e8449f-1000/files/lowres');
});

test('published fixture without a url in publish info is live with url null', async () => {
  const st = await getArticleState(fakeNeon(published), REF);
  assert.deepEqual([st.live, st.url], [true, null]);
});

test('live false for draft fixture', async () => {
  const st = await getArticleState(fakeNeon(draft), REF);
  assert.deepEqual([st.live, st.url], [false, null]);
  assert.deepEqual(await getArticleState(fakeNeon(null), REF).then((s) => s.live), false);
});

test('isLivePublishInfos', () => {
  const { isLivePublishInfos } = require('../../src/helpers/social/article.js');
  assert.equal(isLivePublishInfos(undefined), false);
  assert.equal(isLivePublishInfos({}), false);
  assert.equal(isLivePublishInfos({ A: { stageTs: 1, liveTsVersion: -10 } }), false);
  assert.equal(isLivePublishInfos({ A: { livePublicationDate: 'd' } }), true);
  assert.equal(isLivePublishInfos({ A: { liveFirstPublicationDate: 'd' } }), true);
  assert.equal(isLivePublishInfos({ A: { liveUserRef: 'u' } }), true);
  assert.equal(isLivePublishInfos({ A: { liveTsVersion: 3 } }), true);
  assert.equal(isLivePublishInfos({ A: { liveTsVersion: -10 }, B: { liveTsVersion: '2' } }), true);
});
