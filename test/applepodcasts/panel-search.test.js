'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { applePodcastsSearchUrl } = require('../../src/helpers/applepodcasts/panel-search.js');

test('applies defaults and empty term falls back to news', () => {
  const expected = 'https://itunes.apple.com/search?media=podcast&entity=podcastEpisode&term=news&limit=20&country=us';
  assert.strictEqual(applePodcastsSearchUrl({}), expected);
  assert.strictEqual(applePodcastsSearchUrl({ term: '  ' }), expected);
});

test('passes term and clamps limit', () => {
  assert.match(applePodcastsSearchUrl({ term: 'ai news', limit: '5' }), /term=ai\+news&limit=5&/);
  assert.match(applePodcastsSearchUrl({ limit: '1000' }), /limit=50&/);
  assert.match(applePodcastsSearchUrl({ limit: '0' }), /limit=20&/);
  assert.match(applePodcastsSearchUrl({ limit: '-3' }), /limit=1&/);
  assert.match(applePodcastsSearchUrl({ limit: 'abc' }), /limit=20&/);
});

test('validates country', () => {
  assert.match(applePodcastsSearchUrl({ country: 'IT' }), /country=it$/);
  for (const c of ['usa', 'u1', '', '../']) assert.match(applePodcastsSearchUrl({ country: c }), /country=us$/, c);
});

test('drops unknown params and arrays', () => {
  const u = applePodcastsSearchUrl({ term: 'x', media: 'music', entity: 'song', attribute: 'a', callback: 'f' });
  assert.strictEqual(u, 'https://itunes.apple.com/search?media=podcast&entity=podcastEpisode&term=x&limit=20&country=us');
  assert.match(applePodcastsSearchUrl({ term: ['a', 'b'] }), /term=news/);
});

test('caps term length at 200 chars', () => {
  const u = new URL(applePodcastsSearchUrl({ term: 'a'.repeat(500) }));
  assert.strictEqual(u.searchParams.get('term').length, 200);
});
