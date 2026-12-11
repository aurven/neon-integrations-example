'use strict';
const { serviceConfig, missingServiceFields } = require('../helpers/neon-env');
const { getStore } = require('../helpers/social/tokens');

const API = 'https://api.linkedin.com';
const NAME = 'LinkedIn';

function getStatus() {
  const missing = missingServiceFields('linkedin', ['accessToken']);
  if (missing.length > 0) return { configured: false, error: `Missing: ${missing.join(', ')}` };
  return { configured: true };
}

const DEFAULT_VERSION = '202611';

function restHeaders(token, extra = {}) {
  return {
    Authorization: `Bearer ${token}`,
    'LinkedIn-Version': serviceConfig('linkedin').version || DEFAULT_VERSION,
    'X-Restli-Protocol-Version': '2.0.0',
    ...extra,
  };
}

// Sanitized: HTTP status only, never response bodies, URLs or tokens.
async function call(fetchImpl, url, opts) {
  let res;
  try {
    res = await fetchImpl(url, opts);
  } catch (err) {
    throw new Error(`${NAME}: request failed${err && err.code ? ` (${err.code})` : ''}`);
  }
  if (res.status === 401) throw new Error(`${NAME}: token expired — run npm run social:auth -- linkedin`);
  if (!res.ok) throw new Error(`${NAME}: HTTP ${res.status}`);
  return res;
}

async function resolveAuthor(token, fetchImpl, store) {
  const cfg = serviceConfig('linkedin');
  if (cfg.author) return cfg.author;
  if (cfg.orgId) return `urn:li:organization:${cfg.orgId}`;
  const record = (await store.getRecord('linkedin')) || {};
  if (record.extra && record.extra.authorUrn) return record.extra.authorUrn;
  const res = await call(fetchImpl, `${API}/v2/userinfo`, { method: 'GET', headers: { Authorization: `Bearer ${token}` } });
  const info = await res.json();
  if (!info || !info.sub) throw new Error(`${NAME}: userinfo returned no subject`);
  const urn = `urn:li:person:${info.sub}`;
  await store.updateExtra('linkedin', { authorUrn: urn });
  return urn;
}

async function uploadImage(token, fetchImpl, author, image) {
  const init = await call(fetchImpl, `${API}/rest/images?action=initializeUpload`, {
    method: 'POST',
    headers: restHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ initializeUploadRequest: { owner: author } }),
  });
  const { value } = await init.json();
  if (!value || !value.uploadUrl || !value.image) throw new Error(`${NAME}: image upload init returned no target`);
  await call(fetchImpl, value.uploadUrl, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': image.contentType || 'application/octet-stream' },
    body: image.buffer,
  });
  return value.image;
}

async function publish(text, opts = {}, deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const store = deps.store || getStore();
  const token = await store.getToken('linkedin');
  const author = await resolveAuthor(token, fetchImpl, store);

  const body = {
    author,
    commentary: text,
    visibility: 'PUBLIC',
    distribution: { feedDistribution: 'MAIN_FEED' },
    lifecycleState: 'PUBLISHED',
  };
  if (opts.image && opts.image.buffer) {
    const id = await uploadImage(token, fetchImpl, author, opts.image);
    body.content = { media: { id, altText: opts.image.alt || '' } };
  }

  const res = await call(fetchImpl, `${API}/rest/posts`, {
    method: 'POST',
    headers: restHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  const postId = res.headers && res.headers.get && res.headers.get('x-restli-id');
  if (!postId) throw new Error(`${NAME}: post created but no id returned`);
  return {
    success: true,
    postId,
    postUrl: `https://www.linkedin.com/feed/update/${postId}/`,
    publishedAt: new Date().toISOString(),
  };
}

async function getMetrics() {
  return { metrics: {} };
}

module.exports = {
  platform: 'linkedin',
  displayName: NAME,
  maxLength: 3000,
  requiresImage: false,
  getStatus,
  publish,
  getMetrics
};
