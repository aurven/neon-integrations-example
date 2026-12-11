'use strict';

// File-backed OAuth token store with env seeding and renewal.
// Token values never leave this module except through getToken/getRecord;
// tokenHealth reports only metadata.

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const NOT_WRITABLE = 'token store not writable';

function hashSeed(seed) {
  const basis = seed && (seed.refreshToken || seed.accessToken);
  return basis ? crypto.createHash('sha256').update(String(basis)).digest('hex') : null;
}

function createTokenStore({ filePath, seeds = {}, renewers = {}, now = Date.now, log = console.log } = {}) {
  let data = null; // { [network]: Record }
  let loading = null;
  let writeError = false;
  let writeErrorLogged = false;
  let writeChain = Promise.resolve();
  const inflight = new Map();

  async function readFile() {
    try {
      const parsed = JSON.parse(await fs.readFile(filePath, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (err) {
      if (err.code !== 'ENOENT') log(`[social-tokens] cannot read token store: ${err.code || 'invalid JSON'}`);
      return {};
    }
  }

  async function ensureLoaded() {
    if (data) return;
    if (!loading) loading = readFile().then((d) => { data = d; });
    await loading;
  }

  async function writeFile() {
    const tmp = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
      await fs.rename(tmp, filePath);
      writeError = false;
    } catch (err) {
      writeError = true;
      if (!writeErrorLogged) {
        writeErrorLogged = true;
        log(`[social-tokens] ${NOT_WRITABLE}: ${err.code || err.message}`);
      }
      await fs.rm(tmp, { force: true }).catch(() => {});
    }
  }

  // Serialised so concurrent writes never race on rename; never throws.
  function persist() {
    writeChain = writeChain.then(writeFile);
    return writeChain;
  }

  async function load(network) {
    await ensureLoaded();
    const seed = seeds[network] ? seeds[network]() : null;
    const seedHash = hashSeed(seed);
    const stored = data[network];
    if (seedHash && (!stored || stored.seedHash !== seedHash)) {
      data[network] = { ...seed, updatedAt: now(), source: 'env', seedHash };
      await persist();
    }
    return data[network] || null;
  }

  function hasToken(rec) {
    return !!(rec && (rec.accessToken || rec.refreshToken));
  }

  function renewOnce(network, record) {
    if (inflight.has(network)) return inflight.get(network);
    const renewer = renewers[network];
    const p = (async () => {
      try {
        const renewed = await renewer.renew(record);
        const next = { ...record, ...renewed, updatedAt: now(), source: 'refresh', seedHash: record.seedHash };
        delete next.lastError;
        data[network] = next;
        await persist();
        return next;
      } catch (err) {
        data[network] = { ...record, lastError: err.message };
        await persist();
        throw err;
      }
    })().finally(() => inflight.delete(network));
    inflight.set(network, p);
    return p;
  }

  async function getToken(network) {
    let rec = await load(network);
    if (!hasToken(rec)) throw new Error(`${network}: not signed in — run npm run social:auth -- ${network}`);
    const renewer = renewers[network];
    if (renewer && (inflight.has(network) || renewer.dueAtUse(rec, now()))) rec = await renewOnce(network, rec);
    if (!rec.accessToken) throw new Error(`${network}: not signed in — run npm run social:auth -- ${network}`);
    return rec.accessToken;
  }

  async function getRecord(network) {
    return load(network);
  }

  async function saveRecord(network, record) {
    await ensureLoaded();
    data[network] = { ...record, updatedAt: now() };
    await persist();
  }

  // Merges into the current in-memory record so a concurrent renewal's tokens and updatedAt survive.
  async function updateExtra(network, patch) {
    await ensureLoaded();
    const current = data[network];
    if (!current) return;
    data[network] = { ...current, extra: { ...(current.extra || {}), ...patch } };
    await persist();
  }

  async function renewAll(networks) {
    const out = {};
    for (const network of networks) {
      try {
        const rec = await load(network);
        const renewer = renewers[network];
        if (!hasToken(rec)) out[network] = 'failed: not signed in';
        else if (!renewer || !renewer.dueDaily(rec, now())) {
          const d = rec.expiresAt ? new Date(rec.expiresAt) : null;
          out[network] = d && !Number.isNaN(d.getTime()) ? `ok until ${d.toISOString().slice(0, 10)}` : 'ok';
        }
        else { await renewOnce(network, rec); out[network] = 'renewed'; }
      } catch (err) {
        out[network] = `failed: ${err.message}`;
      }
    }
    return out;
  }

  async function tokenHealth(networks) {
    const out = {};
    for (const network of networks) {
      const rec = await load(network);
      if (!hasToken(rec)) { out[network] = { ok: false, error: 'not signed in', source: null }; continue; }
      const extra = renewers[network]?.health ? renewers[network].health(rec, now()) || {} : {};
      const error = rec.lastError || (writeError ? NOT_WRITABLE : undefined);
      const h = { ok: !rec.lastError && !writeError, source: rec.source };
      if (rec.expiresAt !== undefined) h.expiresAt = rec.expiresAt;
      if (extra.needsSignInBy !== undefined) h.needsSignInBy = extra.needsSignInBy;
      if (error) h.error = error;
      if (extra.warning) h.warning = extra.warning;
      out[network] = h;
    }
    return out;
  }

  return { getToken, getRecord, saveRecord, updateExtra, renewAll, tokenHealth };
}

module.exports = { createTokenStore, hashSeed };
