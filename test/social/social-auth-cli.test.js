'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const lib = () => import('../../scripts/social-auth-lib.mjs');

test('parseArgs reads network, port, token and dry-run', async () => {
  const { parseArgs } = await lib();
  assert.deepEqual(parseArgs(['tiktok']), { network: 'tiktok', port: 8765, token: null, dryRun: false });
  const a = parseArgs(['instagram', '--token', 'abc', '--port', '9000', '--dry-run']);
  assert.deepEqual(a, { network: 'instagram', port: 9000, token: 'abc', dryRun: true });
  assert.equal(parseArgs(['youtube', '--port=9001']).port, 9001);
  assert.equal(parseArgs(['youtube', '--port', 'nope']).port, 8765);
});

test('pkcePair challenge is base64url sha256 of verifier', async () => {
  const { pkcePair } = await lib();
  const { verifier, challenge } = pkcePair();
  assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
  assert.equal(challenge, crypto.createHash('sha256').update(verifier).digest('base64url'));
  assert.notEqual(pkcePair().verifier, verifier);
});

test('formatEnvLines joins lines and drops blanks', async () => {
  const { formatEnvLines } = await lib();
  assert.equal(formatEnvLines(['A=1', '', ' B=2 ']), 'A=1\nB=2');
});

test('writeRecord stores source cli with seedHash of the new token and keeps other networks', async () => {
  const { writeRecord } = await lib();
  const { hashSeed } = require('../../src/helpers/social/token-store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-'));
  try {
    await writeRecord(dir, 'linkedin', { accessToken: 'li-tok', expiresAt: 5 }, 100);
    await writeRecord(dir, 'tiktok', { accessToken: 'a', refreshToken: 'r-new' }, 200);
    const data = JSON.parse(fs.readFileSync(path.join(dir, 'social', 'tokens.json'), 'utf8'));
    assert.equal(data.linkedin.source, 'cli');
    assert.equal(data.linkedin.seedHash, hashSeed({ accessToken: 'li-tok' }));
    assert.equal(data.tiktok.seedHash, hashSeed({ refreshToken: 'r-new' }));
    assert.equal(data.tiktok.updatedAt, 200);
    const file = path.join(dir, 'social', 'tokens.json');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'social')).filter((f) => f.endsWith('.tmp')), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('missingEnv names the missing key per stage', async () => {
  const { missingEnv } = await lib();
  assert.equal(missingEnv('tiktok', {}, 'id'), 'TIKTOK_CLIENT_KEY');
  assert.equal(missingEnv('tiktok', { TIKTOK_CLIENT_KEY: 'k' }, 'secret'), 'TIKTOK_CLIENT_SECRET');
  assert.equal(missingEnv('instagram', {}, 'id'), 'INSTAGRAM_APP_ID');
  assert.equal(missingEnv('linkedin', { LINKEDIN_CLIENT_ID: 'x' }, 'id'), null);
});

test('token store file is git-ignored', (t) => {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync('git', ['check-ignore', 'data/social/tokens.json'], { cwd: path.join(__dirname, '..', '..') });
  if (r.error) return t.skip('git unavailable');
  assert.equal(r.status, 0);
});
