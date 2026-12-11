'use strict';
const { serviceConfig } = require('../../helpers/neon-env');
const { DAY, resolveDeps, postForm } = require('./common');

const network = 'linkedin';
const TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';
const AUTH_URL = 'https://www.linkedin.com/oauth/v2/authorization';
const SCOPE = 'openid profile w_member_social';
const SIGN_IN = 'npm run social:auth -- linkedin';

const cfg = (envVars) => serviceConfig('linkedin', { envVars });

function seedFromEnv(deps) {
  const c = cfg(resolveDeps(deps).envVars);
  if (!c.accessToken) return null;
  const ms = c.tokenExpiresAt ? Date.parse(c.tokenExpiresAt) : NaN;
  const seed = { accessToken: c.accessToken };
  if (Number.isFinite(ms)) seed.expiresAt = ms;
  return seed;
}

async function renew() {
  throw new Error(`linkedin: cannot renew — run ${SIGN_IN}`);
}

const dueAtUse = () => false;
const dueDaily = () => false;

function health(record) {
  if (!record.expiresAt) return { warning: `expiry unknown — re-run ${SIGN_IN}` };
  return { needsSignInBy: record.expiresAt - 7 * DAY };
}

function authorizeUrl({ redirectUri, state }, deps) {
  const { envVars } = resolveDeps(deps);
  const p = new URLSearchParams({
    response_type: 'code', client_id: cfg(envVars).clientId || '', redirect_uri: redirectUri, state, scope: SCOPE,
  });
  return `${AUTH_URL}?${p.toString()}`;
}

async function exchangeCode({ code, redirectUri }, deps) {
  const { fetchImpl, envVars, now } = resolveDeps(deps);
  const c = cfg(envVars);
  const body = await postForm(network, fetchImpl, TOKEN_URL, {
    grant_type: 'authorization_code', code, redirect_uri: redirectUri,
    client_id: c.clientId || '', client_secret: c.clientSecret || '',
  });
  if (!body.access_token) throw new Error(`${network}: no access token in response`);
  const expiresAt = now() + (Number(body.expires_in) || 0) * 1000;
  return {
    envLines: [`LINKEDIN_ACCESS_TOKEN=${body.access_token}`, `LINKEDIN_TOKEN_EXPIRES_AT=${new Date(expiresAt).toISOString()}`],
    record: { accessToken: body.access_token, expiresAt },
  };
}

module.exports = { network, seedFromEnv, renew, dueAtUse, dueDaily, health, authorizeUrl, exchangeCode };
