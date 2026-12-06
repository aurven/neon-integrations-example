'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { blueskySearchParams } = require('../../src/helpers/bluesky/panel-search.js');

test('defaults', () => {
  assert.deepStrictEqual(blueskySearchParams({}), { q: 'news', limit: 20, sort: 'top' });
  assert.deepStrictEqual(blueskySearchParams({ q: ' ' }), { q: 'news', limit: 20, sort: 'top' });
  assert.deepStrictEqual(blueskySearchParams(undefined), { q: 'news', limit: 20, sort: 'top' });
});

test('clamps limit', () => {
  assert.strictEqual(blueskySearchParams({ limit: '1000' }).limit, 50);
  assert.strictEqual(blueskySearchParams({ limit: '-2' }).limit, 1);
  assert.strictEqual(blueskySearchParams({ limit: 'x' }).limit, 20);
  assert.strictEqual(blueskySearchParams({ limit: '7' }).limit, 7);
});

test('sort allowlist', () => {
  assert.strictEqual(blueskySearchParams({ sort: 'latest' }).sort, 'latest');
  assert.strictEqual(blueskySearchParams({ sort: 'evil' }).sort, 'top');
});

test('cursor passthrough and unknown dropped', () => {
  const p = blueskySearchParams({ q: 'ai', cursor: 'abc', author: 'me', did: 'x', q2: 'y' });
  assert.deepStrictEqual(p, { q: 'ai', limit: 20, sort: 'top', cursor: 'abc' });
});

test('caps q at 200 and cursor at 500 chars', () => {
  const p = blueskySearchParams({ q: 'a'.repeat(500), cursor: 'c'.repeat(900) });
  assert.strictEqual(p.q.length, 200);
  assert.strictEqual(p.cursor.length, 500);
});
