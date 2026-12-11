'use strict';
const { serviceConfig } = require('../../helpers/neon-env');
const { DAY, resolveDeps, getJson } = require('./common');

const network = 'instagram';
const GRAPH = 'https://graph.facebook.com/v21.0';
const RENEW_WITHIN = 10 * DAY;

const cfg = (envVars) => serviceConfig('instagram', { envVars });

function seedFromEnv(deps) {
  const { accessToken } = cfg(resolveDeps(deps).envVars);
  return accessToken ? { accessToken } : null;
}

function appCreds(envVars) {
  const c = cfg(envVars);
  if (!c.appId || !c.appSecret) throw new Error(`${network}: INSTAGRAM_APP_ID/SECRET needed to renew`);
  return c;
}

async function exchange(accessToken, { fetchImpl, envVars, now }) {
  const c = appCreds(envVars);
  const body = await getJson(network, fetchImpl, `${GRAPH}/oauth/access_token`, {
    grant_type: 'fb_exchange_token', client_id: c.appId, client_secret: c.appSecret, fb_exchange_token: accessToken,
  });
  if (!body.access_token) throw new Error(`${network}: no access token in response`);
  const out = { accessToken: body.access_token };
  if (body.expires_in) out.expiresAt = now() + Number(body.expires_in) * 1000;
  return out;
}

async function renew(record, deps) {
  const d = resolveDeps(deps);
  if (record.extra && record.extra.neverExpires) return record;
  const next = { ...record };
  if (next.expiresAt === undefined && !(next.extra && next.extra.neverExpires)) {
    const cc = cfg(d.envVars);
    if (!cc.appId || !cc.appSecret) return record; // expiry cannot be checked; health() warns
    const c = appCreds(d.envVars);
    const body = await getJson(network, d.fetchImpl, `${GRAPH}/debug_token`, {
      input_token: next.accessToken, access_token: `${c.appId}|${c.appSecret}`,
    });
    const exp = body.data && body.data.expires_at;
    if (exp === 0) return { ...next, extra: { ...next.extra, neverExpires: true } };
    if (exp) next.expiresAt = Number(exp) * 1000;
  }
  if (next.expiresAt !== undefined && next.expiresAt - d.now() > RENEW_WITHIN) return next;
  return { ...next, ...(await exchange(next.accessToken, d)) };
}

const neverExpires = (r) => !!(r.extra && r.extra.neverExpires);
const dueAtUse = () => false;
function dueDaily(record, nowMs) {
  if (neverExpires(record)) return false;
  return record.expiresAt === undefined || record.expiresAt - nowMs < RENEW_WITHIN;
}

function health(record, nowMs, deps) {
  if (neverExpires(record)) return {};
  const { envVars } = resolveDeps(deps);
  const c = cfg(envVars);
  if (record.expiresAt === undefined) {
    return c.appId && c.appSecret ? {} : { warning: 'set INSTAGRAM_APP_ID/SECRET to check token expiry' };
  }
  return c.appId && c.appSecret ? {} : { warning: 'INSTAGRAM_APP_ID/SECRET needed to renew' };
}

// Instagram/Facebook tokens come from the Graph API Explorer; the CLI uses --token instead of a redirect flow.
function authorizeUrl() {
  return 'https://developers.facebook.com/tools/explorer/';
}

async function exchangeCode({ code }, deps) {
  const d = resolveDeps(deps);
  const record = await exchange(code, d);
  return { envLines: [`INSTAGRAM_ACCESS_TOKEN=${record.accessToken}`], record };
}

module.exports = { network, seedFromEnv, renew, dueAtUse, dueDaily, health, authorizeUrl, exchangeCode };
