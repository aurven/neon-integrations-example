'use strict';
// Default token-store singleton wired to the per-network OAuth modules.
const path = require('node:path');
const { createTokenStore } = require('./token-store');
const auth = require('../../connectors/social-auth');

const KEYS = ['tiktok', 'youtubeshorts', 'instagram', 'linkedin'];

let store = null;

function buildStore() {
  const seeds = {};
  const renewers = {};
  for (const key of KEYS) {
    const m = auth[key];
    seeds[key] = () => m.seedFromEnv();
    renewers[key] = {
      renew: (record) => m.renew(record),
      dueAtUse: (record, nowMs) => m.dueAtUse(record, nowMs),
      dueDaily: (record, nowMs) => m.dueDaily(record, nowMs),
      ...(m.health ? { health: (record, nowMs) => m.health(record, nowMs) } : {}),
    };
  }
  return createTokenStore({ filePath: path.join(process.cwd(), 'data', 'social', 'tokens.json'), seeds, renewers });
}

function getStore() {
  if (!store) store = buildStore();
  return store;
}

function resetStoreForTests(next = null) {
  store = next;
}

module.exports = { getStore, resetStoreForTests };
