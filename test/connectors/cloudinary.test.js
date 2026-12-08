'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const c = require('../../src/connectors/cloudinary-connector');

const envVars = { CLOUDINARY_CLOUD_NAME: 'democloud', CLOUDINARY_API_KEY: 'key123', CLOUDINARY_API_SECRET: 'sekret-xyz' };
const resp = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

test('isConfigured false when any env missing', () => {
  assert.equal(c.isConfigured({ envVars: {} }), false);
  assert.equal(c.isConfigured({ envVars: { ...envVars, CLOUDINARY_API_SECRET: '' } }), false);
  assert.equal(c.isConfigured({ envVars }), true);
});

test('signParams matches a hand-computed vector and excludes unsigned params', () => {
  const expected = crypto.createHash('sha1').update('folder=niex/tests&public_id=sample&tags=a,b&timestamp=1315060510abcd').digest('hex');
  const sig = c.signParams({ timestamp: 1315060510, public_id: 'sample', tags: 'a,b', folder: 'niex/tests', file: 'http://x', api_key: 'k', resource_type: 'video', cloud_name: 'n' }, 'abcd');
  assert.equal(sig, expected);
  assert.equal(sig.length, 40);
});

test('uploadFromUrl sends signed form, never the secret, and normalises the result', async () => {
  let call;
  const fetchImpl = async (url, init) => {
    call = { url, init };
    return resp(200, { public_id: 'niex/tests/a', resource_type: 'video', secure_url: 'https://res/a.mp4', width: 1080, height: 1920, duration: 3.2, format: 'mp4', bytes: 99 });
  };
  const out = await c.uploadFromUrl('https://src/x.mp4', { resourceType: 'video', folder: 'niex/tests', tags: ['niex-smoke'], context: { k: 'v' } }, { envVars, fetchImpl, now: () => 1315060510000 });
  assert.equal(call.url, 'https://api.cloudinary.com/v1_1/democloud/video/upload');
  const f = call.init.body;
  assert.equal(f.get('file'), 'https://src/x.mp4');
  assert.equal(f.get('api_key'), 'key123');
  assert.equal(f.get('timestamp'), '1315060510');
  assert.equal(f.get('folder'), 'niex/tests');
  assert.equal(f.get('tags'), 'niex-smoke');
  assert.equal(f.get('context'), 'k=v');
  const expectedSig = crypto.createHash('sha1').update('context=k=v&folder=niex/tests&tags=niex-smoke&timestamp=1315060510sekret-xyz').digest('hex');
  assert.equal(f.get('signature'), expectedSig);
  for (const [, v] of f.entries()) assert.ok(!String(v).includes('sekret-xyz'));
  assert.deepEqual(out, { publicId: 'niex/tests/a', resourceType: 'video', secureUrl: 'https://res/a.mp4', width: 1080, height: 1920, duration: 3.2, format: 'mp4', bytes: 99 });
});

test('uploadBuffer sends a file part with the filename', async () => {
  let f;
  const fetchImpl = async (url, init) => { f = init.body; return resp(200, { public_id: 'p', resource_type: 'video', secure_url: 's' }); };
  await c.uploadBuffer(Buffer.from('abc'), 'voice.mp3', { resourceType: 'video', publicId: 'voice1' }, { envVars, fetchImpl });
  const file = f.get('file');
  assert.equal(file.name, 'voice.mp3');
  assert.equal(file.size, 3);
  assert.equal(f.get('public_id'), 'voice1');
  assert.ok(f.get('signature'));
});

test('upload errors surface the Cloudinary message', async () => {
  const fetchImpl = async () => resp(401, { error: { message: 'Invalid Signature' } });
  await assert.rejects(() => c.uploadFromUrl('u', {}, { envVars, fetchImpl }), /HTTP 401 Invalid Signature/);
  await assert.rejects(() => c.uploadFromUrl('u', {}, { envVars: {}, fetchImpl }), /not configured/);
});

test('search normalises items and nextCursor, uses Basic auth', async () => {
  let call;
  const fetchImpl = async (url, init) => {
    call = { url, init };
    return resp(200, { next_cursor: 'cur2', resources: [
      { public_id: 'a/v', resource_type: 'video', secure_url: 'https://res/v.mp4', width: 1, height: 2, duration: 3, format: 'mp4', created_at: '2026-01-01', tags: ['t'] },
      { public_id: 'i', resource_type: 'image', secure_url: 'https://res/i.jpg', format: 'jpg' },
    ] });
  };
  const out = await c.search({ expression: 'tags=niex-smoke', resourceType: 'video', nextCursor: 'cur1' }, { envVars, fetchImpl });
  assert.equal(call.url, 'https://api.cloudinary.com/v1_1/democloud/resources/search');
  assert.equal(call.init.headers.Authorization, 'Basic ' + Buffer.from('key123:sekret-xyz').toString('base64'));
  const body = JSON.parse(call.init.body);
  assert.equal(body.expression, 'resource_type:video AND (tags=niex-smoke)');
  assert.equal(body.max_results, 30);
  assert.equal(body.next_cursor, 'cur1');
  assert.equal(out.nextCursor, 'cur2');
  assert.equal(out.items.length, 2);
  assert.deepEqual(out.items[0], {
    publicId: 'a/v', resourceType: 'video', secureUrl: 'https://res/v.mp4',
    thumbnailUrl: 'https://res.cloudinary.com/democloud/video/upload/so_0,w_480,c_fill/a/v.jpg',
    width: 1, height: 2, duration: 3, format: 'mp4', createdAt: '2026-01-01', tags: ['t'],
  });
  assert.deepEqual(out.items[1].tags, []);
});

test('search last page gives nextCursor null', async () => {
  const out = await c.search({}, { envVars, fetchImpl: async () => resp(200, { resources: [] }) });
  assert.deepEqual(out, { items: [], nextCursor: null });
});

test('getResource GETs the admin endpoint and normalises', async () => {
  let call;
  const fetchImpl = async (url, init) => { call = { url, init }; return resp(200, { public_id: 'niex/tests/a', resource_type: 'video', secure_url: 's', tags: ['x'] }); };
  const out = await c.getResource('niex/tests/a', 'video', { envVars, fetchImpl });
  assert.equal(call.url, 'https://api.cloudinary.com/v1_1/democloud/resources/video/upload/niex/tests/a');
  assert.equal(call.init.method, 'GET');
  assert.equal(out.publicId, 'niex/tests/a');
  assert.deepEqual(out.tags, ['x']);
});

test('deleteResource sends a signed destroy without the secret', async () => {
  let call;
  const fetchImpl = async (url, init) => { call = { url, init }; return resp(200, { result: 'ok' }); };
  const out = await c.deleteResource('p1', 'video', { envVars, fetchImpl, now: () => 1000000 });
  assert.equal(call.url, 'https://api.cloudinary.com/v1_1/democloud/video/destroy');
  const expected = crypto.createHash('sha1').update('public_id=p1&timestamp=1000sekret-xyz').digest('hex');
  assert.equal(call.init.body.get('signature'), expected);
  assert.deepEqual(out, { result: 'ok' });
});

test('thumbnailUrl and deliveryUrl', () => {
  const o = { cloudName: 'democloud' };
  assert.equal(c.thumbnailUrl('niex/a', 'video', o), 'https://res.cloudinary.com/democloud/video/upload/so_0,w_480,c_fill/niex/a.jpg');
  assert.equal(c.thumbnailUrl('niex/a', 'image', o), 'https://res.cloudinary.com/democloud/image/upload/w_480,c_fill/niex/a');
  assert.equal(c.deliveryUrl('niex/a', { resourceType: 'video', cloudName: 'democloud' }), 'https://res.cloudinary.com/democloud/video/upload/niex/a');
  assert.equal(c.deliveryUrl('a', { resourceType: 'video', transformation: 'w_100', cloudName: 'democloud' }), 'https://res.cloudinary.com/democloud/video/upload/w_100/a');
});

const hang = (url, init) => new Promise((_, rej) => { const keep = setInterval(() => {}, 1000); init.signal.addEventListener('abort', () => { clearInterval(keep); rej(init.signal.reason); }); });

test('hung fetches time out (upload, search, get, delete)', async () => {
  await assert.rejects(() => c.uploadFromUrl('u', {}, { envVars, fetchImpl: hang, uploadTimeoutMs: 20 }));
  await assert.rejects(() => c.uploadBuffer(Buffer.from('a'), 'a.mp3', {}, { envVars, fetchImpl: hang, uploadTimeoutMs: 20 }));
  await assert.rejects(() => c.search({}, { envVars, fetchImpl: hang, timeoutMs: 20 }));
  await assert.rejects(() => c.getResource('p', 'image', { envVars, fetchImpl: hang, timeoutMs: 20 }));
  await assert.rejects(() => c.deleteResource('p', 'image', { envVars, fetchImpl: hang, timeoutMs: 20 }));
});

test('deliveryUrl and thumbnailUrl encode each segment, keep slashes', () => {
  const o = { cloudName: 'democloud' };
  assert.equal(c.deliveryUrl('my folder/a#b', { resourceType: 'video', cloudName: 'democloud' }), 'https://res.cloudinary.com/democloud/video/upload/my%20folder/a%23b');
  assert.equal(c.thumbnailUrl('my folder/a#b', 'video', o), 'https://res.cloudinary.com/democloud/video/upload/so_0,w_480,c_fill/my%20folder/a%23b.jpg');
});

test('deleteResource invalidate is opt-in and signed', async () => {
  let f;
  const fetchImpl = async (u, init) => { f = init.body; return resp(200, { result: 'ok' }); };
  await c.deleteResource('p1', 'video', { envVars, fetchImpl, now: () => 1000000, invalidate: true });
  assert.equal(f.get('invalidate'), 'true');
  const expected = crypto.createHash('sha1').update('invalidate=true&public_id=p1&timestamp=1000sekret-xyz').digest('hex');
  assert.equal(f.get('signature'), expected);
  await c.deleteResource('p1', 'video', { envVars, fetchImpl, now: () => 1000000 });
  assert.equal(f.get('invalidate'), null);
});
