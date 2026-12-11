'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { NETWORKS, TEXT_NETWORKS, VIDEO_NETWORKS, readSocialMetadata, writeSocialMetadata, readVideoState, writeVideoState } = require('../../src/helpers/social/metadata.js');
const { RULES, validateDraft, composeText } = require('../../src/helpers/social/networks.js');
const registry = require('../../src/connectors/connector-registry.js');

const BASE = '<ObjectMetadata><DistributionChannels><Podcast/></DistributionChannels></ObjectMetadata>';

test('NETWORKS lists 10 networks; VIDEO_NETWORKS = [tiktok, youtubeshorts, reels, vimeo]', () => {
  assert.deepEqual(NETWORKS, ['bluesky', 'twitter', 'threads', 'instagram', 'facebook', 'linkedin', 'tiktok', 'youtubeshorts', 'reels', 'vimeo']);
  assert.deepEqual(VIDEO_NETWORKS, ['tiktok', 'youtubeshorts', 'reels', 'vimeo']);
  assert.deepEqual(TEXT_NETWORKS, ['bluesky', 'twitter', 'threads', 'instagram', 'facebook', 'linkedin']);
});

test('RULES kind and limits', () => {
  assert.equal(RULES.tiktok.kind, 'video');
  assert.equal(RULES.tiktok.maxLength, 2200);
  assert.equal(RULES.youtubeshorts.titleMaxLength, 100);
  assert.equal(RULES.youtubeshorts.maxLength, 5000);
  assert.equal(RULES.vimeo.titleMaxLength, 128);
  assert.equal(RULES.reels.maxLength, 2200);
  assert.equal(RULES.bluesky.kind, 'text');
});

test('video state round-trip keeps network drafts and puts Video last', () => {
  const bsky = { enabled: true, text: 'hi', hashtags: ['a'], imageUrl: null, voice: 'wire' };
  const tt = { enabled: true, text: 'clip', title: 'T', hashtags: ['x'], voice: 'wire' };
  let xml = writeSocialMetadata(BASE, { draft: { bluesky: bsky } });
  const state = { status: 'ready', url: 'https://example.test/v.mp4' };
  xml = writeVideoState(xml, state);
  xml = writeSocialMetadata(xml, { draft: { tiktok: tt } });
  assert.deepEqual(readVideoState(xml), state);
  const r = readSocialMetadata(xml);
  assert.deepEqual(r.draft.bluesky, bsky);
  assert.deepEqual(r.draft.tiktok, tt);
  assert.ok(xml.indexOf('<Bluesky>') < xml.indexOf('<Tiktok>'));
  assert.ok(xml.indexOf('<Tiktok>') < xml.indexOf('<Video>'));
  assert.ok(xml.indexOf('<Video>') < xml.indexOf('</Social>'));
  assert.equal(readVideoState(BASE), null);
});

test('validateDraft flags a youtubeshorts title over 100 chars', () => {
  const ok = { text: 'body', title: 'x'.repeat(100) };
  assert.equal(validateDraft('youtubeshorts', ok).ok, true);
  const bad = validateDraft('youtubeshorts', { text: 'body', title: 'x'.repeat(101) });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.includes('TITLE_TOO_LONG'));
});

test('video networks listed in SOCIAL_LIVE_NETWORKS but not configured stay simulated', () => {
  const saved = { l: process.env.SOCIAL_LIVE_NETWORKS, v: process.env.VIMEO_ACCESS_TOKEN };
  process.env.SOCIAL_LIVE_NETWORKS = 'bluesky,vimeo';
  delete process.env.VIMEO_ACCESS_TOKEN;
  try {
    const status = registry.networkStatus();
    for (const net of VIDEO_NETWORKS) {
      const s = status.find((x) => x.platform === net);
      assert.ok(s, `${net} present`);
      assert.equal(s.mode, 'simulated');
    }
  } finally {
    if (saved.l === undefined) delete process.env.SOCIAL_LIVE_NETWORKS; else process.env.SOCIAL_LIVE_NETWORKS = saved.l;
    if (saved.v !== undefined) process.env.VIMEO_ACCESS_TOKEN = saved.v;
  }
});

test('composeText never appends the article URL for video networks', () => {
  assert.equal(composeText('tiktok', { text: 'clip', hashtags: ['a'] }, 'https://x.test/a'), 'clip\n\n#a');
  assert.equal(composeText('bluesky', { text: 'hi' }, 'https://x.test/a'), 'hi\nhttps://x.test/a');
});
