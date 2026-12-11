const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTokenStore } = require('../../src/helpers/social/token-store');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tokstore-'));
const quiet = () => {};

function mk(opts = {}) {
  const dir = opts.dir || tmp();
  const filePath = opts.filePath || path.join(dir, 'sub', 'tokens.json');
  const renew = opts.renew || (async () => ({ accessToken: 'AT2', refreshToken: 'RT2', expiresAt: 9e15 }));
  const calls = { renew: 0 };
  const store = createTokenStore({
    filePath,
    seeds: opts.seeds || { net: () => ({ accessToken: 'AT1', refreshToken: 'RT1', expiresAt: 1000 }) },
    renewers: opts.renewers || {
      net: {
        renew: async (r) => { calls.renew++; return renew(r); },
        dueAtUse: opts.dueAtUse || ((r, now) => r.expiresAt <= now),
        dueDaily: opts.dueDaily || (() => true),
      },
    },
    now: () => 5000,
    log: opts.log || quiet,
  });
  return { store, filePath, calls, dir };
}

test('seeds from env on first read and persists with mode 0600', async () => {
  const { store, filePath } = mk({ dueAtUse: () => false });
  assert.equal(await store.getToken('net'), 'AT1');
  const onDisk = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  assert.equal(onDisk.net.accessToken, 'AT1');
  assert.equal(onDisk.net.source, 'env');
  assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
});

test('reseeds when env seed hash changes', async () => {
  const dir = tmp();
  const filePath = path.join(dir, 'tokens.json');
  const mkWith = (rt) => createTokenStore({
    filePath, log: quiet, now: () => 5000,
    seeds: { net: () => ({ accessToken: 'A-' + rt, refreshToken: rt }) },
    renewers: { net: { renew: async () => ({}), dueAtUse: () => false, dueDaily: () => false } },
  });
  assert.equal(await mkWith('r1').getToken('net'), 'A-r1');
  assert.equal(await mkWith('r1').getToken('net'), 'A-r1');
  assert.equal(await mkWith('r2').getToken('net'), 'A-r2');
});

test('renews when dueAtUse and persists rotated refresh token', async () => {
  const { store, filePath, calls } = mk();
  assert.equal(await store.getToken('net'), 'AT2');
  assert.equal(calls.renew, 1);
  const onDisk = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  assert.equal(onDisk.net.refreshToken, 'RT2');
  assert.equal(onDisk.net.source, 'refresh');
  assert.equal(await store.getToken('net'), 'AT2');
  assert.equal(calls.renew, 1);
});

test('concurrent getToken calls share one renew', async () => {
  const { store, calls } = mk({
    renew: async () => { await new Promise((r) => setTimeout(r, 20)); return { accessToken: 'AT2', expiresAt: 9e15 }; },
  });
  const [a, b] = await Promise.all([store.getToken('net'), store.getToken('net')]);
  assert.equal(a, 'AT2');
  assert.equal(b, 'AT2');
  assert.equal(calls.renew, 1);
});

test('renew failure keeps old record and reports lastError in tokenHealth', async () => {
  const { store } = mk({ renew: async () => { throw new Error('boom'); } });
  await assert.rejects(store.getToken('net'), /boom/);
  const rec = await store.getRecord('net');
  assert.equal(rec.accessToken, 'AT1');
  assert.equal(rec.refreshToken, 'RT1');
  assert.match(rec.lastError, /boom/);
  const h = await store.tokenHealth(['net']);
  assert.equal(h.net.ok, false);
  assert.match(h.net.error, /boom/);
});

test('unwritable store serves token from memory and reports error', async (t) => {
  if (process.getuid?.() === 0) return t.skip('running as root');
  const logs = [];
  const dir = tmp();
  fs.chmodSync(dir, 0o500);
  try {
    const { store } = mk({ filePath: path.join(dir, 'tokens.json'), dueAtUse: () => false, log: (l) => logs.push(l) });
    assert.equal(await store.getToken('net'), 'AT1');
    await store.saveRecord('net', { accessToken: 'AT1' });
    const h = await store.tokenHealth(['net']);
    assert.equal(h.net.error, 'token store not writable');
    assert.equal(h.net.ok, false);
    assert.equal(logs.filter((l) => l.includes('not writable')).length, 1);
  } finally {
    fs.chmodSync(dir, 0o700);
  }
});

test('tokenHealth never contains token values', async () => {
  const { store } = mk({ dueAtUse: () => false });
  await store.getToken('net');
  const h = await store.tokenHealth(['net', 'missing']);
  const s = JSON.stringify(h);
  for (const v of ['AT1', 'RT1', 'AT2', 'RT2']) assert.ok(!s.includes(v));
  assert.equal(h.net.ok, true);
  assert.equal(h.net.source, 'env');
  assert.equal(h.net.expiresAt, 1000);
  assert.equal(h.missing.ok, false);
});

test('getToken throws not-signed-in when no token', async () => {
  const { store } = mk({ seeds: { net: () => null } });
  await assert.rejects(store.getToken('net'), /net: not signed in — run npm run social:auth -- net/);
});

test('saveRecord persists extra and getRecord returns it', async () => {
  const { store, filePath } = mk({ dueAtUse: () => false });
  const rec = await store.getRecord('net');
  await store.saveRecord('net', { ...rec, extra: { urn: 'urn:li:person:1' } });
  assert.deepEqual((await store.getRecord('net')).extra, { urn: 'urn:li:person:1' });
  assert.equal(JSON.parse(fs.readFileSync(filePath, 'utf8')).net.extra.urn, 'urn:li:person:1');
});

test('renewAll uses dueDaily and returns per-network status', async () => {
  const mkR = (due, fail) => ({
    renew: async () => { if (fail) throw new Error('nope'); return { accessToken: 'NEW', expiresAt: 9e15 }; },
    dueAtUse: () => false,
    dueDaily: () => due,
  });
  const seed = () => ({ accessToken: 'A', refreshToken: 'R', expiresAt: 1800000000000 });
  const store = createTokenStore({
    filePath: path.join(tmp(), 'tokens.json'), log: quiet, now: () => 5000,
    seeds: { a: seed, b: seed, c: seed },
    renewers: { a: mkR(true, false), b: mkR(false, false), c: mkR(true, true) },
  });
  assert.deepEqual(await store.renewAll(['a', 'b', 'c']), { a: 'renewed', b: 'ok until 2027-01-15', c: 'failed: nope' });
  assert.equal(await store.getToken('a'), 'NEW');
  assert.equal(await store.getToken('b'), 'A');
});

test('renewAll reports plain ok when there is no expiry', async () => {
  const store = createTokenStore({
    filePath: path.join(tmp(), 'tokens.json'), log: quiet, now: () => 5000,
    seeds: { a: () => ({ accessToken: 'A' }) },
    renewers: { a: { renew: async () => ({}), dueAtUse: () => false, dueDaily: () => false } },
  });
  assert.deepEqual(await store.renewAll(['a']), { a: 'ok' });
});

test('tokenHealth returns the renewer warning separately from error', async () => {
  const { store } = mk({
    dueAtUse: () => false,
    renewers: { net: { renew: async () => ({}), dueAtUse: () => false, dueDaily: () => false, health: () => ({ warning: 'heads up' }) } },
  });
  const h = (await store.tokenHealth(['net'])).net;
  assert.equal(h.warning, 'heads up');
  assert.equal(h.error, undefined);
  assert.equal(h.ok, true);
});

test('updateExtra merges into the current record, keeping a concurrently renewed token and updatedAt', async () => {
  let t = 5000;
  const filePath = path.join(tmp(), 'tokens.json');
  const store = createTokenStore({
    filePath, log: quiet, now: () => t,
    seeds: { net: () => ({ accessToken: 'AT1', refreshToken: 'RT1', expiresAt: 1000, extra: { keep: 1 } }) },
    renewers: { net: { renew: async () => ({ accessToken: 'AT2', refreshToken: 'RT2' }), dueAtUse: (r) => r.accessToken === 'AT1', dueDaily: () => true } },
  });
  await store.getRecord('net');            // stale snapshot would hold AT1
  t = 6000;
  assert.equal(await store.getToken('net'), 'AT2'); // renewal replaces the record
  await store.updateExtra('net', { username: 'u' });
  const rec = await store.getRecord('net');
  assert.equal(rec.accessToken, 'AT2');
  assert.equal(rec.refreshToken, 'RT2');
  assert.equal(rec.updatedAt, 6000);
  assert.deepEqual(rec.extra, { keep: 1, username: 'u' });
  assert.deepEqual(JSON.parse(fs.readFileSync(filePath, 'utf8')).net.extra, { keep: 1, username: 'u' });
});
