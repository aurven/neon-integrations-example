'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readSocialMetadata, writeSocialMetadata, SOCIAL_PATH, NETWORKS, ELEMENT } = require('../../src/helpers/social/metadata.js');

const BASE = '<ObjectMetadata><DistributionChannels><Podcast/></DistributionChannels><Diffusion/></ObjectMetadata>';
const BSKY = { enabled: true, text: 'hi', hashtags: ['a'], imageUrl: null, voice: 'wire' };

test('constants', () => {
  assert.equal(SOCIAL_PATH, '/ObjectMetadata/DistributionChannels/Social');
  assert.deepEqual(NETWORKS.slice(0, 6), ['bluesky', 'twitter', 'threads', 'instagram', 'facebook', 'linkedin']);
  assert.equal(ELEMENT.twitter, 'Twitter');
  assert.equal(ELEMENT.linkedin, 'Linkedin');
});

test('round-trips draft and hook per network', () => {
  const xml = writeSocialMetadata(BASE, { draft: { bluesky: BSKY }, hook: { bluesky: { posted: true } } });
  assert.deepEqual(readSocialMetadata(xml), { draft: { bluesky: BSKY }, hook: { bluesky: { posted: true } } });
  assert.ok(xml.indexOf('<Social>') > xml.indexOf('<Podcast'));
  assert.ok(xml.indexOf('<Social>') < xml.indexOf('</DistributionChannels>'));
  assert.ok(xml.indexOf('<Draft>') < xml.indexOf('<Hook>'));
});

test('Social is last child even when Podcast is absent or Draft written after Hook', () => {
  let xml = writeSocialMetadata('<ObjectMetadata><DistributionChannels/></ObjectMetadata>', { hook: { bluesky: { a: 1 } } });
  xml = writeSocialMetadata(xml, { draft: { bluesky: BSKY } });
  assert.ok(xml.indexOf('<Draft>') < xml.indexOf('<Hook>'));
  assert.deepEqual(readSocialMetadata(xml).hook.bluesky, { a: 1 });
});

test('creates DistributionChannels before Diffusion when absent', () => {
  const xml = writeSocialMetadata('<ObjectMetadata><Diffusion/></ObjectMetadata>', { draft: { bluesky: BSKY } });
  assert.ok(xml.indexOf('<DistributionChannels>') < xml.indexOf('<Diffusion'));
  assert.deepEqual(readSocialMetadata(xml).draft.bluesky, BSKY);
});

test('preserves other networks on patch', () => {
  let xml = writeSocialMetadata(BASE, { draft: { bluesky: BSKY } });
  xml = writeSocialMetadata(xml, { draft: { twitter: { text: 'tw' } } });
  const r = readSocialMetadata(xml);
  assert.deepEqual(r.draft.bluesky, BSKY);
  assert.deepEqual(r.draft.twitter, { text: 'tw' });
});

test('null removes', () => {
  let xml = writeSocialMetadata(BASE, { draft: { bluesky: BSKY }, hook: { bluesky: { x: 1 } } });
  xml = writeSocialMetadata(xml, { hook: { bluesky: null } });
  const r = readSocialMetadata(xml);
  assert.equal(r.hook.bluesky, undefined);
  assert.deepEqual(r.draft.bluesky, BSKY);
});

test('ignores invalid JSON', () => {
  const xml = '<ObjectMetadata><DistributionChannels><Social><Bluesky><Draft>{oops</Draft></Bluesky></Social></DistributionChannels></ObjectMetadata>';
  assert.deepEqual(readSocialMetadata(xml), { draft: {}, hook: {} });
});

test('escapes XML-special characters in JSON text', () => {
  const xml = writeSocialMetadata(BASE, { draft: { bluesky: { text: 'a <b> & "c"' } } });
  assert.equal(readSocialMetadata(xml).draft.bluesky.text, 'a <b> & "c"');
});
