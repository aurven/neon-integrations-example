#!/usr/bin/env node
// One-time sign-in for the live Social Suite networks.
// Usage: npm run social:auth -- <tiktok|youtube|linkedin|instagram|vimeo> [--port 8765] [--token <short-lived>] [--dry-run]
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { parseArgs, pkcePair, formatEnvLines, writeRecord, missingEnv, NETWORKS } from './social-auth-lib.mjs';

const require = createRequire(import.meta.url);
const auth = require('../src/connectors/social-auth');

const USAGE = 'Usage: npm run social:auth -- <tiktok|youtube|linkedin|instagram|vimeo> [--port 8765] [--token <short-lived>] [--dry-run]';
const TIMEOUT_MS = 5 * 60 * 1000;

function finish(result, key) {
  console.log('\nAdd these lines to .env (and to the deployment environment):\n');
  console.log(formatEnvLines(result.envLines));
  const dataDir = path.join(process.cwd(), 'data');
  if (fs.existsSync(dataDir)) {
    return writeRecord(dataDir, key, result.record).then(() => console.log('\nToken store updated (data/social/tokens.json).'));
  }
  console.log('\nNo data/ directory here: token store not written.');
  return Promise.resolve();
}

function waitForCode(port, state) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, `http://localhost:${port}`);
      if (u.pathname !== '/callback') { res.writeHead(404).end(); return; }
      const err = u.searchParams.get('error');
      const ok = !err && u.searchParams.get('state') === state && u.searchParams.get('code');
      res.writeHead(ok ? 200 : 400, { 'content-type': 'text/plain' });
      res.end(ok ? 'Signed in. You can close this tab.' : 'Sign-in failed. See the terminal.');
      clearTimeout(timer);
      server.close();
      if (err) reject(new Error(`provider returned error: ${String(err).slice(0, 60)}`));
      else if (u.searchParams.get('state') !== state) reject(new Error('state mismatch'));
      else if (!ok) reject(new Error('no code in callback'));
      else resolve(u.searchParams.get('code'));
    });
    const timer = setTimeout(() => { server.close(); reject(new Error('timed out waiting for sign-in')); }, TIMEOUT_MS);
    server.on('error', (e) => { clearTimeout(timer); reject(new Error(`cannot listen on port ${port}: ${e.code || e.message}`)); });
    server.listen(port, 'localhost');
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.network === 'vimeo') {
    console.log('Vimeo needs no sign-in. In the Vimeo developer site create an app, then a personal access token with scopes "upload public", and set VIMEO_ACCESS_TOKEN.');
    return;
  }
  const module = NETWORKS[args.network];
  if (!module) { console.error(USAGE); process.exit(1); }
  const mod = auth[module];

  const need = (which) => {
    const name = missingEnv(args.network, process.env, which);
    if (name) { console.error(`Set ${name} in .env first`); process.exit(1); }
  };

  if (args.network === 'instagram') {
    if (args.dryRun || !args.token) {
      console.log(`Get a short-lived token from ${mod.authorizeUrl()}, then run: npm run social:auth -- instagram --token <token>`);
      if (!args.dryRun) process.exit(1);
      return;
    }
    need('id'); need('secret');
    await finish(await mod.exchangeCode({ code: args.token }), module);
    return;
  }

  need('id');
  if (!args.dryRun) need('secret');
  const redirectUri = `http://localhost:${args.port}/callback`;
  const state = crypto.randomBytes(16).toString('hex');
  const { verifier, challenge } = pkcePair();
  const url = mod.authorizeUrl({ redirectUri, state, codeChallenge: args.network === 'tiktok' ? challenge : undefined });
  console.log(`Redirect URI to register in the developer app: ${redirectUri}`);
  console.log(`\nAuthorize URL:\n${url}\n`);
  if (args.dryRun) return;

  const pending = waitForCode(args.port, state);
  pending.catch(() => {});
  if (process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  console.log('Waiting for sign-in in the browser (5 minutes)...');
  const code = await pending;
  const result = await mod.exchangeCode({ code, redirectUri, codeVerifier: args.network === 'tiktok' ? verifier : undefined });
  await finish(result, module);
}

main().catch((err) => { console.error(`social:auth failed: ${err.message}`); process.exit(1); });
