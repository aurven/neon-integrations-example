'use strict';
// Daily renewal of social tokens: first run 60s after start, then every 24h. Never throws.
const FIRST_RUN_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function startTokenRenewal({ store, networks, log = console.log, setTimeoutImpl = setTimeout, setIntervalImpl = setInterval } = {}) {
  async function run() {
    try {
      const result = await store.renewAll(networks());
      for (const [network, status] of Object.entries(result || {})) log(`[social-tokens] ${network}: ${status}`);
    } catch (err) {
      log(`[social-tokens] renewal failed: ${String((err && err.message) || err).split('\n')[0]}`);
    }
  }
  let interval = null;
  const first = setTimeoutImpl(() => {
    run();
    interval = setIntervalImpl(run, DAY_MS);
    if (interval && interval.unref) interval.unref();
  }, FIRST_RUN_MS);
  if (first && first.unref) first.unref();
  return function stop() {
    if (first && typeof clearTimeout === 'function') clearTimeout(first);
    if (interval && typeof clearInterval === 'function') clearInterval(interval);
  };
}

module.exports = { startTokenRenewal };
