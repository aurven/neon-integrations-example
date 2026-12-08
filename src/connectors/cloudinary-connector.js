'use strict';
/**
 * Cloudinary media connector (signed uploads, Admin/Search API, delivery URLs). No SDK.
 * Config: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET.
 * Every I/O function takes an optional last `deps` arg ({ fetchImpl, envVars, now, timeoutMs, uploadTimeoutMs }) for tests.
 * Audio is uploaded with resourceType 'video' (Cloudinary convention).
 */
const crypto = require('crypto');
const { serviceConfig } = require('../helpers/neon-env');

const TIMEOUT_MS = 30000;
const UPLOAD_TIMEOUT_MS = 120000;
const API_ROOT = 'https://api.cloudinary.com/v1_1';
const UNSIGNED = new Set(['file', 'api_key', 'resource_type', 'cloud_name']);

function config(deps = {}) {
  return serviceConfig('cloudinary', deps.envVars ? { envVars: deps.envVars } : {});
}

function isConfigured(deps = {}) {
  const c = config(deps);
  return Boolean(c.cloudName && c.apiKey && c.apiSecret);
}

function requireConfig(deps) {
  const c = config(deps);
  if (!(c.cloudName && c.apiKey && c.apiSecret)) throw new Error('Cloudinary not configured: missing CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET');
  return c;
}

function signParams(params, apiSecret) {
  const str = Object.keys(params)
    .filter((k) => !UNSIGNED.has(k) && params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort()
    .map((k) => `${k}=${Array.isArray(params[k]) ? params[k].join(',') : params[k]}`)
    .join('&');
  return crypto.createHash('sha1').update(str + apiSecret).digest('hex');
}

function contextString(context) {
  if (!context) return undefined;
  if (typeof context === 'string') return context;
  return Object.entries(context).map(([k, v]) => `${k}=${String(v).replace(/([=|])/g, '\\$1')}`).join('|');
}

function normaliseUpload(r) {
  return {
    publicId: r.public_id, resourceType: r.resource_type, secureUrl: r.secure_url,
    width: r.width, height: r.height, duration: r.duration, format: r.format, bytes: r.bytes,
  };
}

function normaliseResource(r, cloudName) {
  const rt = r.resource_type || 'image';
  return {
    publicId: r.public_id, resourceType: rt, secureUrl: r.secure_url,
    thumbnailUrl: thumbnailUrl(r.public_id, rt, { cloudName }),
    width: r.width, height: r.height, duration: r.duration, format: r.format,
    createdAt: r.created_at, tags: r.tags || [],
  };
}

async function parse(res, what) {
  const text = await res.text().catch(() => '');
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
  if (!res.ok) {
    const msg = (json && json.error && json.error.message) || text.slice(0, 200);
    throw new Error(`Cloudinary ${what} failed: HTTP ${res.status} ${msg}`);
  }
  return json || {};
}

function signedFields(opts, deps) {
  const { folder, publicId, tags, context } = opts;
  const fields = { timestamp: Math.floor((deps.now ? deps.now() : Date.now()) / 1000) };
  if (folder) fields.folder = folder;
  if (publicId) fields.public_id = publicId;
  if (tags && tags.length) fields.tags = [].concat(tags).join(',');
  const ctx = contextString(context);
  if (ctx) fields.context = ctx;
  return fields;
}

async function postUpload(resourceType, fields, file, filename, deps, c) {
  const signature = signParams(fields, c.apiSecret);
  const fetchImpl = deps.fetchImpl || fetch;
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
  form.append('api_key', c.apiKey);
  form.append('signature', signature);
  if (typeof file === 'string') form.append('file', file);
  else form.append('file', new Blob([file]), filename || 'upload.bin');
  const res = await fetchImpl(`${API_ROOT}/${c.cloudName}/${resourceType}/upload`, { method: 'POST', body: form, signal: AbortSignal.timeout(deps.uploadTimeoutMs || UPLOAD_TIMEOUT_MS) });
  return normaliseUpload(await parse(res, 'upload'));
}

async function uploadFromUrl(remoteUrl, opts = {}, deps = {}) {
  const c = requireConfig(deps);
  const resourceType = opts.resourceType || 'image';
  return postUpload(resourceType, signedFields(opts, deps), remoteUrl, null, deps, c);
}

async function uploadBuffer(buffer, filename, opts = {}, deps = {}) {
  const c = requireConfig(deps);
  const resourceType = opts.resourceType || 'image';
  return postUpload(resourceType, signedFields(opts, deps), buffer, filename, deps, c);
}

function basicAuth(c) {
  return 'Basic ' + Buffer.from(`${c.apiKey}:${c.apiSecret}`).toString('base64');
}

async function search({ expression, resourceType, maxResults = 30, nextCursor } = {}, deps = {}) {
  const c = requireConfig(deps);
  const fetchImpl = deps.fetchImpl || fetch;
  let expr = expression || '';
  if (resourceType) expr = `resource_type:${resourceType}` + (expr ? ` AND (${expr})` : '');
  const body = { expression: expr, max_results: maxResults, sort_by: [{ created_at: 'desc' }] };
  if (nextCursor) body.next_cursor = nextCursor;
  const res = await fetchImpl(`${API_ROOT}/${c.cloudName}/resources/search`, {
    method: 'POST',
    headers: { Authorization: basicAuth(c), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(deps.timeoutMs || TIMEOUT_MS),
  });
  const json = await parse(res, 'search');
  return { items: (json.resources || []).map((r) => normaliseResource(r, c.cloudName)), nextCursor: json.next_cursor || null };
}

async function getResource(publicId, resourceType = 'image', deps = {}) {
  const c = requireConfig(deps);
  const fetchImpl = deps.fetchImpl || fetch;
  const path = String(publicId).split('/').map(encodeURIComponent).join('/');
  const res = await fetchImpl(`${API_ROOT}/${c.cloudName}/resources/${resourceType}/upload/${path}`, {
    method: 'GET', headers: { Authorization: basicAuth(c) }, signal: AbortSignal.timeout(deps.timeoutMs || TIMEOUT_MS),
  });
  return normaliseResource(await parse(res, 'getResource'), c.cloudName);
}

async function deleteResource(publicId, resourceType = 'image', { invalidate = false, ...deps } = {}) {
  const c = requireConfig(deps);
  const fetchImpl = deps.fetchImpl || fetch;
  const fields = { public_id: publicId, timestamp: Math.floor((deps.now ? deps.now() : Date.now()) / 1000) };
  if (invalidate) fields.invalidate = 'true';
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
  form.append('api_key', c.apiKey);
  form.append('signature', signParams(fields, c.apiSecret));
  const res = await fetchImpl(`${API_ROOT}/${c.cloudName}/${resourceType}/destroy`, { method: 'POST', body: form, signal: AbortSignal.timeout(deps.timeoutMs || TIMEOUT_MS) });
  const json = await parse(res, 'destroy');
  return { result: json.result };
}

function deliveryUrl(publicId, { resourceType = 'image', transformation, cloudName, format } = {}, deps = {}) {
  const cn = cloudName || config(deps).cloudName;
  const parts = [`https://res.cloudinary.com/${cn}`, resourceType, 'upload'];
  if (transformation) parts.push(transformation);
  const encoded = String(publicId).split('/').map(encodeURIComponent).join('/');
  parts.push(format ? `${encoded}.${format}` : encoded);
  return parts.join('/');
}

function thumbnailUrl(publicId, resourceType = 'image', { cloudName } = {}) {
  if (resourceType === 'video') return deliveryUrl(publicId, { resourceType: 'video', transformation: 'so_0,w_480,c_fill', format: 'jpg', cloudName });
  return deliveryUrl(publicId, { resourceType: 'image', transformation: 'w_480,c_fill', cloudName });
}

module.exports = { isConfigured, signParams, uploadFromUrl, uploadBuffer, search, getResource, deleteResource, deliveryUrl, thumbnailUrl };
