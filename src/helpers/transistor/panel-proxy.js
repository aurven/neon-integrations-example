'use strict';
// Read-only Transistor.fm proxy for the External Sources panel.
// The panel never sees the API key: NIEx adds x-api-key server-side. Only listing/reading
// shows and episodes is allowed, with a fixed set of query params, so the proxy can't be
// used to create, publish or delete anything on the connected account.
const BASE_URL = 'https://api.transistor.fm';
const PATHS = [/^v1\/shows$/, /^v1\/shows\/[\w-]+$/, /^v1\/episodes$/, /^v1\/episodes\/\d+$/];
const PARAMS = new Set(['query', 'show_id', 'status', 'order', 'private', 'pagination[page]', 'pagination[per]']);
const MAX_PER = 50;

// Returns the upstream URL, or null when the path is not allowed.
function transistorProxyUrl(endpoint, query = {}) {
  const path = String(endpoint || '').replace(/^\/+|\/+$/g, '');
  if (!PATHS.some((re) => re.test(path))) return null;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query || {})) {
    if (!PARAMS.has(k) || v == null || Array.isArray(v)) continue;
    let value = String(v);
    if (k === 'pagination[per]') value = String(Math.min(Math.max(parseInt(value, 10) || 10, 1), MAX_PER));
    params.set(k, value);
  }
  const qs = params.toString();
  return `${BASE_URL}/${path}${qs ? `?${qs}` : ''}`;
}

module.exports = { transistorProxyUrl };
