#!/usr/bin/env node
// Usage: check-cloudinary.mjs [--env <path/to/.env>] [--conf <conf/application dir>]
// Live checks for the Cloudinary provider (cloudinaryimage / cloudinaryvideo), against the Cloudinary API directly
// (NOT through Neon: the gateway needs a user with role PROVIDER_CLOUDINARY, see docs/cloudinary-provider.md).
//   1. Admin/Search API shapes the Neon templates and the External Sources normaliser rely on.
//   2. Public delivery URLs (video, video poster frame, image) answer 200 with the right content type.
//   3. The normaliser output (insertUrl) matches the url/cloudinaryimage and url/cloudinaryvideo patterns of Types.groovy.
// Needs network access (the TS source is built with `npx esbuild`). Credentials are read from the NIEx .env and never printed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const here = dirname(fileURLToPath(import.meta.url));
const envPath = opt('--env', join(here, '..', '..', '.env'));
const confApp = opt('--conf', join(homedir(), '.neon/data/demorc-neon/conf/application'));

const env = Object.fromEntries(
  readFileSync(envPath, 'utf8').split('\n').filter((l) => /^CLOUDINARY_\w+=/.test(l)).map((l) => {
    const i = l.indexOf('=');
    return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
  }),
);
for (const k of ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']) {
  if (!env[k]) { console.error(`FAIL ${k} missing in ${envPath}`); process.exit(2); }
}
const cloud = env.CLOUDINARY_CLOUD_NAME;
const auth = 'Basic ' + Buffer.from(`${env.CLOUDINARY_API_KEY}:${env.CLOUDINARY_API_SECRET}`).toString('base64');
const api = (path, init = {}) => fetch(`https://api.cloudinary.com/v1_1/${cloud}${path}`, {
  ...init, headers: { Authorization: auth, ...(init.headers || {}) }, signal: AbortSignal.timeout(20000),
});

let failed = 0;
const check = async (label, fn) => {
  try { const r = await fn(); console.log(`PASS ${label}${r ? ' ' + r : ''}`); }
  catch (e) { failed++; console.log(`FAIL ${label} ${e.message}`); }
};

// 1. API shapes ---------------------------------------------------------------------------------------------------
let imageSearch; let videoSearch;
await check('search images (GET, free text + cursor)', async () => {
  const r = await api('/resources/search?expression=' + encodeURIComponent('resource_type:image') + '&max_results=2');
  assert.equal(r.status, 200);
  imageSearch = await r.json();
  assert.ok(imageSearch.resources.length > 0, 'no images in the account');
  const x = imageSearch.resources[0];
  for (const k of ['asset_id', 'public_id', 'secure_url', 'resource_type', 'format']) assert.ok(x[k], `image.${k}`);
  const r2 = await api('/resources/search?expression=' + encodeURIComponent('resource_type:image') + '&max_results=2&next_cursor=' + encodeURIComponent(imageSearch.next_cursor));
  assert.equal(r2.status, 200);
  assert.notDeepEqual((await r2.json()).resources.map((v) => v.public_id), imageSearch.resources.map((v) => v.public_id), 'cursor did not advance');
  return `total=${imageSearch.total_count}`;
});
await check('search videos (duration present)', async () => {
  const r = await api('/resources/search?expression=' + encodeURIComponent('resource_type:video AND format:mp4') + '&max_results=3');
  assert.equal(r.status, 200);
  videoSearch = await r.json();
  assert.ok(videoSearch.resources.length > 0, 'no mp4 videos in the account');
  assert.ok(videoSearch.resources.every((v) => typeof v.duration === 'number'), 'video without duration');
  return `mp4=${videoSearch.total_count}`;
});

const video = videoSearch?.resources?.[0];
await check('single video info with image_metadata=true (what the type info URL returns)', async () => {
  assert.ok(video, 'no video from the search');
  const r = await api(`/resources/video/upload/${video.public_id}?image_metadata=true`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.public_id, video.public_id);
  assert.ok(j.secure_url, 'secure_url');
  assert.equal(typeof j.duration, 'number', 'duration (needs image_metadata=true)');
  return `public_id=${j.public_id} duration=${j.duration}`;
});
await check('single video info 404 for an unknown public_id', async () => {
  const r = await api('/resources/video/upload/__niex_does_not_exist__');
  assert.equal(r.status, 404);
});

// 2. Delivery URLs ------------------------------------------------------------------------------------------------
await check('video delivery URL', async () => {
  const r = await fetch(video.secure_url, { method: 'HEAD', signal: AbortSignal.timeout(20000) });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type') || '', /^video\//);
});
await check('video poster frame (so_0 transformation, .jpg)', async () => {
  const poster = video.secure_url.replace('/video/upload/', '/video/upload/so_0,w_480,c_fill/').replace(/\.[a-z0-9]+$/i, '.jpg');
  const r = await fetch(poster, { method: 'HEAD', signal: AbortSignal.timeout(20000) });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type') || '', /^image\/jpeg/);
});
await check('image delivery URL with transformation', async () => {
  const u = imageSearch.resources[0].secure_url.replace('/upload/', '/upload/c_fill,w_400,h_300/');
  const r = await fetch(u, { method: 'HEAD', signal: AbortSignal.timeout(20000) });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type') || '', /^image\//);
});

// 3. Normaliser + Types.groovy patterns ---------------------------------------------------------------------------
const bundle = (src) => {
  const out = join(mkdtempSync(join(tmpdir(), 'cld-check-')), 'm.mjs');
  execFileSync('npx', ['--yes', 'esbuild@0.24.0', src, '--bundle', '--format=esm', '--platform=node', `--outfile=${out}`, '--log-level=error'], { stdio: 'inherit' });
  return import(pathToFileURL(out).href);
};
const esDir = join(confApp, 'ui-custom/components/panels/ExternalSources');
const norm = await bundle(join(esDir, 'ExternalSourcesNormalize.ts'));
const settings = await bundle(join(esDir, 'ExternalSourcesSettings.ts'));

const types = readFileSync(join(confApp, 'setup/example/Types.groovy'), 'utf8');
const unescape = (s) => s.replace(/\\\\/g, '\u0000').replace(/\\\$/g, '$').replace(/\u0000/g, '\\');
const pattern = (kind) => {
  const m = types.match(new RegExp(`"(https://res\\\\\\\\\\.cloudinary\\\\\\\\\\.com/[^"/]+/${kind}/upload/[^"]*)"`));
  assert.ok(m, `pattern for ${kind} not found in Types.groovy`);
  return new RegExp(unescape(m[1]));
};

await check('normaliser: images -> insertUrl matches url pattern', async () => {
  const assets = norm.esNormalizeCloudinary(imageSearch, 'photo');
  assert.ok(assets.length > 0);
  const re = pattern('image');
  for (const a of assets) {
    assert.equal(a.provider, 'cloudinary-images');
    assert.equal(a.kind, 'photo');
    assert.match(a.insertUrl, re, a.insertUrl);
    assert.ok(a.thumb.includes('/upload/c_fill,w_400,h_300/'), 'thumb transformation');
  }
  assert.equal(norm.esNormalizeCloudinary(videoSearch, 'photo').length, 0, 'video resources must be dropped from the image list');
  return `${assets.length} assets`;
});
await check('normaliser: videos -> insertUrl matches url pattern, poster thumb is .jpg', async () => {
  const assets = norm.esNormalizeCloudinary(videoSearch, 'video');
  assert.ok(assets.length > 0);
  const re = pattern('video');
  for (const a of assets) {
    assert.equal(a.provider, 'cloudinary-videos');
    assert.match(a.insertUrl, re, a.insertUrl);
    assert.match(a.thumb, /\/video\/upload\/so_0,w_400,h_300,c_fill\/.*\.jpg$/);
    assert.match(a.meta, /^\d+:\d\d/, 'meta starts with the duration');
  }
  return `${assets.length} assets`;
});
await check('normaliser: next cursor + hostile resources', async () => {
  assert.equal(norm.esCloudinaryNextCursor({ next_cursor: 'abc' }), 'abc');
  assert.equal(norm.esCloudinaryNextCursor({}), null);
  assert.equal(norm.esNormalizeCloudinary({ resources: [{ public_id: 'a', resource_type: 'image', secure_url: 'http://x/a.png' }] }, 'photo').length, 0, 'http dropped');
  assert.equal(norm.esNormalizeCloudinary(null, 'video').length, 0);
});
await check('search expression sanitising', async () => {
  assert.equal(settings.esCloudinaryExpression('cloudinary-images', ''), 'resource_type:image');
  assert.equal(settings.esCloudinaryExpression('cloudinary-videos', '  cat   dog '), 'resource_type:video AND (cat AND dog)');
  assert.equal(settings.esCloudinaryExpression('cloudinary-images', 'a") OR (resource_type:raw'), 'resource_type:image AND (a AND resource_typeraw)');
});

process.exit(failed ? 1 : 0);
