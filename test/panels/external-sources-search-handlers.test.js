'use strict';
// Handler tests: stub auth, axios and the bluesky connector by patching the (cached) module objects before loading panels.js.
const test = require('node:test');
const assert = require('node:assert');
const axios = require('axios');
const auth = require('../../src/helpers/auth.js');
const neonEnv = require('../../src/helpers/neon-env');
const blueskyConnector = require('../../src/connectors/bluesky-connector.js');

let authed = true;
auth.authenticate = () => ({ authenticated: authed });
const { applePodcastsSearchHandler, blueskySearchHandler } = require('../../src/requestHandlers/panels.js');

function makeReply() {
  const r = { code: 200, body: undefined };
  r.status = (c) => { r.code = c; return r; };
  r.send = (b) => { r.body = b; return r; };
  return r;
}

test.beforeEach(() => { authed = true; });

test('apple: unauthenticated -> 401', async () => {
  authed = false;
  const r = makeReply();
  await applePodcastsSearchHandler({ query: {} }, r);
  assert.strictEqual(r.code, 401);
});

test('bluesky: unauthenticated -> 401', async () => {
  authed = false;
  const r = makeReply();
  await blueskySearchHandler({ query: {} }, r);
  assert.strictEqual(r.code, 401);
});

test('bluesky: unconfigured -> 503', async () => {
  const orig = neonEnv.missingServiceFields;
  neonEnv.missingServiceFields = () => ['handle'];
  try {
    const r = makeReply();
    await blueskySearchHandler({ query: {} }, r);
    assert.strictEqual(r.code, 503);
  } finally { neonEnv.missingServiceFields = orig; }
});

test('bluesky: upstream 401 twice -> one retry then generic 502', async () => {
  const origMissing = neonEnv.missingServiceFields;
  const origGet = axios.get;
  const origSession = blueskyConnector.getSession;
  const origClear = blueskyConnector.clearSession;
  let gets = 0, clears = 0;
  neonEnv.missingServiceFields = () => [];
  blueskyConnector.getSession = async () => ({ accessJwt: 'jwt' });
  blueskyConnector.clearSession = () => { clears++; };
  axios.get = async () => { gets++; const e = new Error('nope'); e.response = { status: 401 }; throw e; };
  const origErr = console.error;
  console.error = () => {};
  try {
    const r = makeReply();
    await blueskySearchHandler({ query: { q: 'x' } }, r);
    assert.strictEqual(gets, 2);
    assert.strictEqual(clears, 1);
    assert.strictEqual(r.code, 502);
    assert.deepStrictEqual(r.body, { error: 'Bluesky API error', status: 502 });
  } finally {
    console.error = origErr;
    neonEnv.missingServiceFields = origMissing;
    axios.get = origGet;
    blueskyConnector.getSession = origSession;
    blueskyConnector.clearSession = origClear;
  }
});
