'use strict';
// Read-only Bluesky searchPosts param sanitizer for the External Sources panel.
const SORTS = new Set(['latest', 'top']);
const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 20;
const MAX_Q = 200;
const MAX_CURSOR = 500;

function str(v) {
  return v == null || Array.isArray(v) || typeof v === 'object' ? '' : String(v);
}

function blueskySearchParams(query) {
  const q = query && typeof query === 'object' ? query : {};
  const params = {
    q: str(q.q).trim().slice(0, MAX_Q) || 'news',
    limit: Math.min(Math.max(parseInt(str(q.limit), 10) || DEFAULT_LIMIT, 1), MAX_LIMIT),
    sort: SORTS.has(str(q.sort)) ? str(q.sort) : 'top'
  };
  const cursor = str(q.cursor).slice(0, MAX_CURSOR);
  if (cursor) params.cursor = cursor;
  return params;
}

module.exports = { blueskySearchParams };
