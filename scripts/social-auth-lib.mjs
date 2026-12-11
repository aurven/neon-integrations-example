// Pure/testable helpers for scripts/social-auth.mjs (one-time sign-in CLI).
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { hashSeed } = require('../src/helpers/social/token-store.js');

export const NETWORKS = { tiktok: 'tiktok', youtube: 'youtubeshorts', linkedin: 'linkedin', instagram: 'instagram' };

export function parseArgs(argv) {
  const out = { network: null, port: 8765, token: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a === '--port') out.port = Number(argv[++i]);
    else if (a === '--token') out.token = argv[++i] || null;
    else if (a.startsWith('--port=')) out.port = Number(a.slice(7));
    else if (a.startsWith('--token=')) out.token = a.slice(8) || null;
    else if (!a.startsWith('--') && !out.network) out.network = a;
  }
  if (!Number.isInteger(out.port) || out.port < 1 || out.port > 65535) out.port = 8765;
  return out;
}

const b64url = (buf) => buf.toString('base64url');

export function pkcePair() {
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

export function formatEnvLines(lines) {
  return lines.map((l) => String(l).trim()).filter(Boolean).join('\n');
}

// Writes the record so that pasting the printed env value into .env does not reseed the store.
export async function writeRecord(dataDir, key, record, now = Date.now()) {
  const dir = path.join(dataDir, 'social');
  const file = path.join(dir, 'tokens.json');
  let data = {};
  try { data = JSON.parse(await fs.readFile(file, 'utf8')) || {}; } catch { /* new store */ }
  data[key] = { ...record, updatedAt: now, source: 'cli', seedHash: hashSeed(record) };
  await fs.mkdir(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
  return file;
}

// Env keys each network needs before sign-in (id) and before the code exchange (secret).
export const REQUIRED_ENV = {
  tiktok: { id: 'TIKTOK_CLIENT_KEY', secret: 'TIKTOK_CLIENT_SECRET' },
  youtube: { id: 'YOUTUBE_CLIENT_ID', secret: 'YOUTUBE_CLIENT_SECRET' },
  linkedin: { id: 'LINKEDIN_CLIENT_ID', secret: 'LINKEDIN_CLIENT_SECRET' },
  instagram: { id: 'INSTAGRAM_APP_ID', secret: 'INSTAGRAM_APP_SECRET' },
};

export function missingEnv(network, env, which) {
  const name = REQUIRED_ENV[network] && REQUIRED_ENV[network][which];
  return name && !env[name] ? name : null;
}
