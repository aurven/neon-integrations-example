'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../../src/connectors/social-auth');
const { missingServiceFields } = require('../../src/helpers/neon-env');

const DAY = 86400000;
const NOW = Date.parse('2026-12-11T10:00:00Z');

function stub(responses) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    const r = responses.shift();
    return { ok: r.ok !== false, status: r.status || 200, json: async () => r.body };
  };
  return { calls, fetchImpl };
}

test('tiktok renew posts refresh_token grant and returns rotated refresh token', async () => {
  const { calls, fetchImpl } = stub([{ body: { access_token: 'A2', expires_in: 86400, refresh_token: 'R2', refresh_expires_in: 31536000 } }]);
  const envVars = { TIKTOK_CLIENT_KEY: 'ck', TIKTOK_CLIENT_SECRET: 'cs' };
  const rec = await auth.tiktok.renew({ refreshToken: 'R1' }, { fetchImpl, envVars, now: () => NOW });
  assert.equal(calls[0].url, 'https://open.tiktokapis.com/v2/oauth/token/');
  const body = new URLSearchParams(calls[0].opts.body);
  assert.equal(body.get('grant_type'), 'refresh_token');
  assert.equal(body.get('refresh_token'), 'R1');
  assert.equal(body.get('client_key'), 'ck');
  assert.equal(rec.accessToken, 'A2');
  assert.equal(rec.refreshToken, 'R2');
  assert.equal(rec.expiresAt, NOW + 86400 * 1000);
  assert.equal(rec.refreshExpiresAt, NOW + 31536000 * 1000);
});

test('tiktok renew error is sanitized', async () => {
  const { fetchImpl } = stub([{ ok: false, status: 400, body: { error: 'invalid_grant', error_description: 'bad R1 token', refresh_token: 'R1' } }]);
  await assert.rejects(
    auth.tiktok.renew({ refreshToken: 'R1' }, { fetchImpl, envVars: {} }),
    (e) => e.message === 'tiktok: invalid_grant' && !e.message.includes('R1'),
  );
});

test('tiktok dueDaily true when updatedAt older than 7 days; dueAtUse covers missing access token', () => {
  const fresh = { refreshToken: 'R', accessToken: 'A', expiresAt: NOW + DAY, refreshExpiresAt: NOW + 300 * DAY, updatedAt: NOW - DAY };
  assert.equal(auth.tiktok.dueDaily(fresh, NOW), false);
  assert.equal(auth.tiktok.dueDaily({ ...fresh, updatedAt: NOW - 8 * DAY }, NOW), true);
  assert.equal(auth.tiktok.dueDaily({ ...fresh, refreshExpiresAt: NOW + 20 * DAY }, NOW), true);
  assert.equal(auth.tiktok.dueAtUse(fresh, NOW), false);
  assert.equal(auth.tiktok.dueAtUse({ refreshToken: 'R' }, NOW), true);
  assert.equal(auth.tiktok.dueAtUse({ ...fresh, expiresAt: NOW + 5 * 60000 }, NOW), true);
});

test('tiktok authorizeUrl includes code_challenge and S256', () => {
  const url = new URL(auth.tiktok.authorizeUrl({ redirectUri: 'http://localhost:8765/callback', state: 's', codeChallenge: 'CH' }, { envVars: { TIKTOK_CLIENT_KEY: 'ck' } }));
  assert.equal(url.origin + url.pathname, 'https://www.tiktok.com/v2/auth/authorize/');
  assert.equal(url.searchParams.get('code_challenge'), 'CH');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('scope'), 'user.info.basic,video.publish');
  assert.equal(url.searchParams.get('client_key'), 'ck');
});

test('youtube renew keeps existing refresh token when response omits it', async () => {
  const { calls, fetchImpl } = stub([{ body: { access_token: 'YA', expires_in: 3600 } }]);
  const rec = await auth.youtubeshorts.renew({ refreshToken: 'YR' }, { fetchImpl, envVars: { YOUTUBE_CLIENT_ID: 'id', YOUTUBE_CLIENT_SECRET: 'sec' }, now: () => NOW });
  assert.equal(calls[0].url, 'https://oauth2.googleapis.com/token');
  assert.equal(rec.refreshToken, 'YR');
  assert.equal(rec.accessToken, 'YA');
  assert.equal(rec.expiresAt, NOW + 3600000);
  assert.equal(auth.youtubeshorts.dueDaily({ refreshToken: 'YR', updatedAt: 0 }, NOW), false);
  assert.equal(auth.youtubeshorts.dueAtUse({ refreshToken: 'YR' }, NOW), true);
  assert.equal(auth.youtubeshorts.network, 'youtubeshorts');
});

const IG_ENV = { INSTAGRAM_APP_ID: 'app', INSTAGRAM_APP_SECRET: 'sec' };

test('instagram debug_token expires_at 0 marks neverExpires and dueDaily false', async () => {
  const { calls, fetchImpl } = stub([{ body: { data: { expires_at: 0 } } }]);
  const rec0 = { accessToken: 'IT' };
  assert.equal(auth.instagram.dueDaily(rec0, NOW), true);
  const rec = await auth.instagram.renew(rec0, { fetchImpl, envVars: IG_ENV, now: () => NOW });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/v21\.0\/debug_token\?/);
  assert.equal(rec.extra.neverExpires, true);
  assert.equal(auth.instagram.dueDaily({ ...rec0, ...rec }, NOW), false);
  assert.equal(auth.instagram.dueAtUse(rec0, NOW), false);
});

test('instagram renew uses fb_exchange_token with app id and secret', async () => {
  const { calls, fetchImpl } = stub([
    { body: { data: { expires_at: Math.floor((NOW + 5 * DAY) / 1000) } } },
    { body: { access_token: 'IT2', expires_in: 5184000 } },
  ]);
  const rec = await auth.instagram.renew({ accessToken: 'IT' }, { fetchImpl, envVars: IG_ENV, now: () => NOW });
  assert.equal(calls.length, 2);
  const u = new URL(calls[1].url);
  assert.equal(u.pathname, '/v21.0/oauth/access_token');
  assert.equal(u.searchParams.get('grant_type'), 'fb_exchange_token');
  assert.equal(u.searchParams.get('client_id'), 'app');
  assert.equal(u.searchParams.get('client_secret'), 'sec');
  assert.equal(u.searchParams.get('fb_exchange_token'), 'IT');
  assert.equal(rec.accessToken, 'IT2');
  assert.equal(rec.expiresAt, NOW + 5184000 * 1000);
});

test('instagram health warns when app id/secret missing and expiry known', () => {
  const h = auth.instagram.health({ accessToken: 'IT', expiresAt: NOW + 30 * DAY }, NOW, { envVars: {} });
  assert.equal(h.warning, 'INSTAGRAM_APP_ID/SECRET needed to renew');
});

test('instagram renew with unknown expiry and no app creds returns the record unchanged; health warns', async () => {
  const rec = { accessToken: 'IT' };
  assert.deepEqual(await auth.instagram.renew(rec, { envVars: {}, now: () => NOW }), rec);
  assert.deepEqual(auth.instagram.health(rec, NOW, { envVars: {} }), { warning: 'set INSTAGRAM_APP_ID/SECRET to check token expiry' });
});

test('linkedin renew throws sign-in message; health needsSignInBy is expiry minus 7 days', async () => {
  await assert.rejects(auth.linkedin.renew({ accessToken: 'L' }), { message: 'linkedin: cannot renew — run npm run social:auth -- linkedin' });
  const exp = NOW + 60 * DAY;
  assert.deepEqual(auth.linkedin.health({ accessToken: 'L', expiresAt: exp }, NOW), { needsSignInBy: exp - 7 * DAY });
  assert.equal(auth.linkedin.dueAtUse({ accessToken: 'L' }, NOW), false);
  assert.equal(auth.linkedin.dueDaily({ accessToken: 'L' }, NOW), false);
});

test('linkedin health warns when expiry unknown', () => {
  assert.deepEqual(auth.linkedin.health({ accessToken: 'L' }, NOW), { warning: 'expiry unknown — re-run npm run social:auth -- linkedin' });
});

test('seedFromEnv returns null when empty and parses linkedin expiry', () => {
  assert.equal(auth.linkedin.seedFromEnv({ envVars: {} }), null);
  const s = auth.linkedin.seedFromEnv({ envVars: { LINKEDIN_ACCESS_TOKEN: 'L', LINKEDIN_TOKEN_EXPIRES_AT: '2027-01-01T00:00:00Z' } });
  assert.equal(s.accessToken, 'L');
  assert.equal(s.expiresAt, Date.parse('2027-01-01T00:00:00Z'));
  assert.equal(auth.tiktok.seedFromEnv({ envVars: { TIKTOK_REFRESH_TOKEN: 'R' } }).refreshToken, 'R');
  assert.equal(auth.tiktok.seedFromEnv({ envVars: {} }), null);
});

test('index shares one store key for reels and instagram', () => {
  assert.equal(auth.storeKey('reels'), 'instagram');
  assert.equal(auth.storeKey('tiktok'), 'tiktok');
  assert.equal(auth.reels, auth.instagram);
});

test('services: linkedin configured with access token only', () => {
  assert.deepEqual(missingServiceFields('linkedin', ['accessToken'], { envVars: { LINKEDIN_ACCESS_TOKEN: 'x' } }), []);
});

test('instagram renew on neverExpires record makes no calls', async () => {
  const { calls, fetchImpl } = stub([]);
  const rec = { accessToken: 'IT', extra: { neverExpires: true } };
  const out = await auth.instagram.renew(rec, { fetchImpl, envVars: IG_ENV, now: () => NOW });
  assert.deepEqual(out, rec);
  assert.equal(calls.length, 0);
});

test('instagram renew keeps expiresAt when response omits expires_in', async () => {
  const { fetchImpl } = stub([{ body: { access_token: 'IT2' } }]);
  const exp = NOW + 5 * DAY;
  const out = await auth.instagram.renew({ accessToken: 'IT', expiresAt: exp }, { fetchImpl, envVars: IG_ENV, now: () => NOW });
  assert.equal(out.accessToken, 'IT2');
  assert.equal(out.expiresAt, exp);
});
