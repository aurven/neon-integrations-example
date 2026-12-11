'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { articleFromStoryXml, getArticleState } = require('../../src/helpers/social/article.js');
const { RULES } = require('../../src/helpers/social/networks.js');
const { publishNetworks } = require('../../src/helpers/social/publish.js');
const { writeSocialMetadata } = require('../../src/helpers/social/metadata.js');
const { imageFromNeonUrl, sniffImageType } = require('../../src/helpers/social/post-image.js');

const story = fs.readFileSync(path.join(__dirname, 'fixtures', 'story.xml'), 'utf8');
const MULTI = `<doc><story>
<web-image-group><web-image class="wide" fileref="/a.jpg?uuid=IMG-A"/><web-image class="square" fileref="/a.jpg?uuid=IMG-A"/>
<web-image-caption><caption><p>Main caption</p></caption><credit><p>Credit A</p></credit></web-image-caption></web-image-group>
<text><p>Body</p><web-image-group><web-image fileref="/b.jpg?uuid=IMG-B"/></web-image-group>
<web-image-group><web-image fileref="/c.jpg?uuid=IMG-C"/><web-image-caption><caption><p>Third</p></caption></web-image-caption></web-image-group>
<web-image-group><web-image fileref="/a.jpg?uuid=IMG-A"/></web-image-group></text>
</story><teaser><web-image-group><web-image fileref="/d.jpg?uuid=IMG-D"/></web-image-group></teaser></doc>`;

test('images: fixture story gives one image (crops and teaser deduped) with its caption', () => {
  const a = articleFromStoryXml(story);
  assert.deepEqual(a.images, [{ ref: '02ab-222c29e8c75d-fee446e8449f-1000', caption: 'my image sample' }]);
});

test('images: every story image in order, deduped by uuid, teaser-only image last; imageRef is the first', () => {
  const a = articleFromStoryXml(MULTI);
  assert.deepEqual(a.images, [
    { ref: 'IMG-A', caption: 'Main caption' },
    { ref: 'IMG-B', caption: '' },
    { ref: 'IMG-C', caption: 'Third' },
    { ref: 'IMG-D', caption: '' },
  ]);
  assert.equal(a.imageRef, 'IMG-A');
  assert.deepEqual(articleFromStoryXml('<doc><story><text><p>x</p></text></story></doc>').images, []);
});

test('getArticleState: images carry a browser URL', async () => {
  const neon = { searchContents: async () => ({ nodes: [] }), getStoryXml: async () => MULTI };
  const st = await getArticleState(neon, 'R');
  assert.equal(st.article.images.length, 4);
  assert.deepEqual(st.article.images[1], { ref: 'IMG-B', caption: '', url: '/neon/api/contents/nodes/IMG-B/files/lowres' });
  assert.equal(st.article.imageUrl, '/neon/api/contents/nodes/IMG-A/files/lowres');
});

test('every text network supports an image, video networks do not', () => {
  for (const [net, r] of Object.entries(RULES)) assert.equal(r.supportsImage, r.kind === 'text', net);
});

test('imageFromNeonUrl / sniffImageType', () => {
  assert.deepEqual(imageFromNeonUrl('/neon/api/contents/nodes/IMG-B/files/lowres'), { ref: 'IMG-B', rendition: 'lowres' });
  assert.equal(imageFromNeonUrl('https://images.pexels.com/x.jpg'), null);
  assert.equal(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0x00])), 'image/jpeg');
  assert.equal(sniffImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d])), 'image/png');
  assert.equal(sniffImageType(Buffer.from('RIFF0000WEBPxxxx')), 'image/webp');
  assert.equal(sniffImageType(Buffer.from('GIF89a')), 'image/gif');
  assert.equal(sniffImageType(Buffer.from('nope')), null);
});

const BASE = '<ObjectMetadata><DistributionChannels><Diffusion/></DistributionChannels></ObjectMetadata>';
function neonWith(draft, file) {
  return {
    xml: writeSocialMetadata(BASE, { draft }),
    fileCalls: [],
    async getNodeMetadata() { return this.xml; },
    async updateNodeMetadata(ref, xml) { this.xml = xml; return true; },
    async getNodeFile(ref, rendition) { this.fileCalls.push([ref, rendition]); if (file instanceof Error) throw file; return file; },
  };
}
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const state = { live: true, url: 'https://x.test/a', article: { images: [{ ref: 'IMG-B', caption: 'Bridge at night', url: '/neon/api/contents/nodes/IMG-B/files/lowres' }] } };

test('publish passes a lazy image loader: Neon rendition bytes, type and caption as alt', async () => {
  const neon = neonWith({ bluesky: { enabled: true, text: 'hi', hashtags: [], imageUrl: '/neon/api/contents/nodes/IMG-B/files/lowres' } }, JPEG);
  let image;
  const deps = {
    getArticleState: async () => state,
    publishVia: async (net, text, opts) => { image = await opts.loadImage(); return { postId: 'p', postUrl: 'u', publishedAt: 't', simulated: false }; },
  };
  const { hook } = await publishNetworks({ neon, familyRef: 'R', publishedBy: 'me', deps });
  assert.equal(hook.bluesky.status, 'posted');
  assert.deepEqual(neon.fileCalls, [['IMG-B', 'lowres']]);
  assert.deepEqual(image, { buffer: JPEG, contentType: 'image/jpeg', alt: 'Bridge at night' });
});

test('publish: no imageUrl -> loader resolves null; image load failure -> null, post still goes out', async () => {
  const seen = [];
  const deps = {
    getArticleState: async () => state,
    publishVia: async (net, text, opts) => { seen.push(await opts.loadImage()); return { postId: 'p' + net, postUrl: 'u', publishedAt: 't', simulated: false }; },
  };
  const n1 = neonWith({ twitter: { enabled: true, text: 'a', hashtags: [], imageUrl: null } }, JPEG);
  await publishNetworks({ neon: n1, familyRef: 'R', publishedBy: 'me', deps });
  const n2 = neonWith({ bluesky: { enabled: true, text: 'b', hashtags: [], imageUrl: '/neon/api/contents/nodes/IMG-B/files/lowres' } }, new Error('404'));
  const { hook } = await publishNetworks({ neon: n2, familyRef: 'R2', publishedBy: 'me', deps });
  assert.deepEqual(seen, [null, null]);
  assert.equal(hook.bluesky.status, 'posted');
});

test('registry publishVia: simulated networks never load the image; live ones pass it to the connector', async () => {
  const registry = require('../../src/connectors/connector-registry.js');
  let loads = 0;
  const res = await registry.publishVia('twitter', 'hello', { loadImage: async () => { loads++; return null; } });
  assert.equal(res.simulated, true);
  assert.equal(loads, 0);
});

test('registry publishVia: video networks are simulated (no connector, no "Unknown platform")', async () => {
  const registry = require('../../src/connectors/connector-registry.js');
  for (const net of ['tiktok', 'youtubeshorts', 'reels', 'vimeo']) {
    const res = await registry.publishVia(net, 'caption', { loadImage: async () => { throw new Error('not called'); } });
    assert.equal(res.simulated, true, net);
    assert.match(res.postId, /^sim-/, net);
  }
});
