'use strict';
const { serviceConfig } = require('../../helpers/neon-env');
const { resolveDeps, postForm, accessDueAtUse } = require('./common');

const network = 'youtubeshorts';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const SCOPE = 'https://www.googleapis.com/auth/youtube.upload';

const cfg = (envVars) => serviceConfig('youtubeshorts', { envVars });

function seedFromEnv(deps) {
  const { refreshToken } = cfg(resolveDeps(deps).envVars);
  return refreshToken ? { refreshToken } : null;
}

async function renew(record, deps) {
  const { fetchImpl, envVars, now } = resolveDeps(deps);
  const c = cfg(envVars);
  const body = await postForm(network, fetchImpl, TOKEN_URL, {
    client_id: c.clientId || '', client_secret: c.clientSecret || '',
    grant_type: 'refresh_token', refresh_token: record.refreshToken,
  });
  if (!body.access_token) throw new Error(`${network}: no access token in response`);
  return {
    ...record,
    accessToken: body.access_token,
    expiresAt: now() + (Number(body.expires_in) || 0) * 1000,
    refreshToken: body.refresh_token || record.refreshToken,
  };
}

const dueAtUse = (record, nowMs) => accessDueAtUse(record, nowMs);
const dueDaily = () => false; // Google refresh tokens do not rotate

function authorizeUrl({ redirectUri, state }, deps) {
  const { envVars } = resolveDeps(deps);
  const p = new URLSearchParams({
    client_id: cfg(envVars).clientId || '', redirect_uri: redirectUri, response_type: 'code',
    scope: SCOPE, access_type: 'offline', prompt: 'consent', state,
  });
  return `${AUTH_URL}?${p.toString()}`;
}

async function exchangeCode({ code, redirectUri }, deps) {
  const { fetchImpl, envVars, now } = resolveDeps(deps);
  const c = cfg(envVars);
  const body = await postForm(network, fetchImpl, TOKEN_URL, {
    client_id: c.clientId || '', client_secret: c.clientSecret || '',
    code, grant_type: 'authorization_code', redirect_uri: redirectUri,
  });
  if (!body.refresh_token) throw new Error(`${network}: no refresh token in response`);
  const record = {
    refreshToken: body.refresh_token,
    accessToken: body.access_token,
    expiresAt: now() + (Number(body.expires_in) || 0) * 1000,
  };
  return { envLines: [`YOUTUBE_REFRESH_TOKEN=${record.refreshToken}`], record };
}

module.exports = { network, seedFromEnv, renew, dueAtUse, dueDaily, authorizeUrl, exchangeCode };
