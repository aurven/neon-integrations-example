'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildImageEmbed, MAX_BLOB_BYTES } = require('../../src/connectors/bluesky-connector.js');

test('buildImageEmbed uploads the bytes and returns an images embed with alt', async () => {
  const calls = [];
  const upload = async (buffer, contentType) => { calls.push([buffer.length, contentType]); return { $type: 'blob', ref: { $link: 'cid1' }, mimeType: contentType, size: buffer.length }; };
  const embed = await buildImageEmbed({ buffer: Buffer.alloc(10), contentType: 'image/jpeg', alt: 'A bridge' }, upload);
  assert.deepEqual(calls, [[10, 'image/jpeg']]);
  assert.deepEqual(embed, { $type: 'app.bsky.embed.images', images: [{ alt: 'A bridge', image: { $type: 'blob', ref: { $link: 'cid1' }, mimeType: 'image/jpeg', size: 10 } }] });
});

test('buildImageEmbed skips missing, oversize or untyped images without uploading', async () => {
  let n = 0;
  const upload = async () => { n++; return {}; };
  assert.equal(await buildImageEmbed(null, upload), null);
  assert.equal(await buildImageEmbed({ buffer: Buffer.alloc(MAX_BLOB_BYTES + 1), contentType: 'image/jpeg', alt: '' }, upload), null);
  assert.equal(await buildImageEmbed({ buffer: Buffer.alloc(5), contentType: null, alt: '' }, upload), null);
  assert.equal(n, 0);
  assert.ok(MAX_BLOB_BYTES <= 1000000);
});
