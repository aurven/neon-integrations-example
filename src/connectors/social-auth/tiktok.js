'use strict';
const { serviceConfig } = require('../../helpers/neon-env');
const { DAY, resolveDeps, postForm, accessDueAtUse } = require('./common');

const network = 'tiktok';
const TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';
const AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/';
const SCOPE = 'user.info.basic,video.publish';

const cfg = (envVars) => serviceConfig('tiktok', { envVars });

function seedFromEnv(deps) {
  const { refreshToken } = cfg(resolveDeps(deps).envVars);
  return refreshToken ? { refreshToken } : null;
}

function toRecord(body, base, nowMs) {
  const rec = { ...base };
  rec.accessToken = body.access_token;
  rec.expiresAt = nowMs + (Number(body.expires_in) || 0) * 1000;
  rec.refreshToken = body.refresh_token || base.refreshToken;
  if (body.refresh_expires_in) rec.refreshExpiresAt = nowMs + Number(body.refresh_expires_in) * 1000;
  return rec;
}

async function renew(record, deps) {
  const { fetchImpl, envVars, now } = resolveDeps(deps);
  const c = cfg(envVars);
  const body = await postForm(network, fetchImpl, TOKEN_URL, {
    client_key: c.clientKey || '', client_secret: c.clientSecret || '',
    grant_type: 'refresh_token', refresh_token: record.refreshToken,
  });
  if (!body.access_token) throw new Error(`${network}: no access token in response`);
  return toRecord(body, record, now());
}

const dueAtUse = (record, nowMs) => accessDueAtUse(record, nowMs);

function dueDaily(record, nowMs) {
  if (record.refreshExpiresAt && record.refreshExpiresAt - nowMs < 30 * DAY) return true;
  return !!record.updatedAt && nowMs - record.updatedAt > 7 * DAY;
}

function authorizeUrl({ redirectUri, state, codeChallenge }, deps) {
  const { envVars } = resolveDeps(deps);
  const p = new URLSearchParams({
    client_key: cfg(envVars).clientKey || '', scope: SCOPE, response_type: 'code', redirect_uri: redirectUri, state,
  });
  if (codeChallenge) { p.set('code_challenge', codeChallenge); p.set('code_challenge_method', 'S256'); }
  return `${AUTH_URL}?${p.toString()}`;
}

async function exchangeCode({ code, redirectUri, codeVerifier }, deps) {
  const { fetchImpl, envVars, now } = resolveDeps(deps);
  const c = cfg(envVars);
  const params = {
    client_key: c.clientKey || '', client_secret: c.clientSecret || '',
    code, grant_type: 'authorization_code', redirect_uri: redirectUri,
  };
  if (codeVerifier) params.code_verifier = codeVerifier;
  const body = await postForm(network, fetchImpl, TOKEN_URL, params);
  if (!body.refresh_token) throw new Error(`${network}: no refresh token in response`);
  const record = toRecord(body, {}, now());
  return { envLines: [`TIKTOK_REFRESH_TOKEN=${record.refreshToken}`], record };
}

module.exports = { network, seedFromEnv, renew, dueAtUse, dueDaily, authorizeUrl, exchangeCode };
