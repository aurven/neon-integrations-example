'use strict';
// Shared helpers for the per-network OAuth modules. Errors are sanitized:
// only the provider's short error code is ever put in a message.

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

function resolveDeps(deps = {}) {
  return {
    fetchImpl: deps.fetchImpl || globalThis.fetch,
    envVars: deps.envVars || process.env,
    now: deps.now || Date.now,
  };
}

function errorCode(body, status) {
  const e = body && body.error;
  let code = null;
  if (typeof e === 'string') code = e;
  else if (e && typeof e === 'object') code = [e.type, e.code].filter((x) => x !== undefined && x !== null).join(' ') || null;
  if (code && /^[\w .:-]{1,60}$/.test(code)) return code;
  return `HTTP ${status}`;
}

async function request(network, fetchImpl, url, opts) {
  let res;
  try {
    res = await fetchImpl(url, opts);
  } catch (err) {
    throw new Error(`${network}: request failed${err && err.code ? ` (${err.code})` : ''}`);
  }
  let body = null;
  try { body = await res.json(); } catch { /* non-JSON body */ }
  if (!res.ok || (body && body.error)) throw new Error(`${network}: ${errorCode(body, res.status)}`);
  return body || {};
}

function postForm(network, fetchImpl, url, params) {
  return request(network, fetchImpl, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
}

function getJson(network, fetchImpl, url, params) {
  return request(network, fetchImpl, `${url}?${new URLSearchParams(params).toString()}`, { method: 'GET' });
}

// Access token needs fetching when absent (refresh token exists) or expires within 10 min.
function accessDueAtUse(record, nowMs) {
  if (!record.accessToken) return !!record.refreshToken;
  return !(record.expiresAt > nowMs + 10 * MIN);
}

module.exports = { MIN, DAY, resolveDeps, postForm, getJson, accessDueAtUse };
