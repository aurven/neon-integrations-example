'use strict';
// Read-only Apple Podcasts (iTunes Search) URL builder for the External Sources panel.
// Fixed media/entity, allowlisted params only.
const BASE_URL = 'https://itunes.apple.com/search';
const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 20;
const MAX_TERM = 200;

function first(v) {
  return v == null || Array.isArray(v) || typeof v === 'object' ? '' : String(v);
}

// Returns the upstream URL (never null for a plain query object; null if query is not an object).
function applePodcastsSearchUrl(query) {
  if (query == null || typeof query !== 'object') return null;
  const term = first(query.term).trim().slice(0, MAX_TERM) || 'news';
  const limit = Math.min(Math.max(parseInt(first(query.limit), 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const cc = first(query.country).trim().toLowerCase();
  const country = /^[a-z]{2}$/.test(cc) ? cc : 'us';
  const params = new URLSearchParams({ media: 'podcast', entity: 'podcastEpisode', term, limit: String(limit), country });
  return `${BASE_URL}?${params.toString()}`;
}

module.exports = { applePodcastsSearchUrl };
