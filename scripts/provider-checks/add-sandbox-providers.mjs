#!/usr/bin/env node
// Usage: add-sandbox-providers.mjs <values.yaml> <fixtures.json> [--dry-run]
// Adds missing Neon URL proxy providers (shape of the dailymotion block) right after the
// `    providers:` line, and appends missing https://<host> origins to the `appDomainsFrame:` line.
// A fixture provider may set providerName when the Neon provider differs from the type key
// (flourishchart -> flourish). If a provider block already exists with a different `domain:`,
// only that line is replaced (`updated <name> domain <old> -> <new>`). Idempotent.
// A fixture provider may set "headers": {"Name": "value"} (non-secret static headers, e.g. User-Agent);
// they are written under headers.set next to X-Neon-Provider when the block is created (existing blocks
// are not modified). Header names matching /authorization|token|secret|key|cookie/i are rejected (exit 1).
// Writes <values.yaml>.bak before changing anything. Prints only names and hosts, never file content (the values file contains secrets).
// Assumes provider keys under `providers:` are indented 6 spaces (providers: at 4). Refuses to write
// (exit 1) if the appDomainsFrame value starts with a quote or contains `#` (unsafe to append to).
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const [valuesPath, fixturesPath] = args.filter((a) => a !== '--dry-run');
if (!valuesPath || !fixturesPath) {
  console.error('usage: add-sandbox-providers.mjs <values.yaml> <fixtures.json> [--dry-run]');
  process.exit(2);
}

const fixtures = JSON.parse(readFileSync(fixturesPath, 'utf8'));
const text = readFileSync(valuesPath, 'utf8');
const lines = text.split('\n');

const provIdx = lines.findIndex((l) => /^ {4}providers:\s*$/.test(l));
if (provIdx < 0) { console.error('FAIL no "    providers:" line found'); process.exit(1); }
const frameIdx = lines.findIndex((l) => /^\s*appDomainsFrame:\s*\S/.test(l));
if (frameIdx < 0) { console.error('FAIL no single-line "appDomainsFrame:" found'); process.exit(1); }

// Existing provider keys: 6-space-indented keys directly under providers:.
const existing = new Set();
const blockStart = {}; // provider name -> line index of its key line
for (let i = provIdx + 1; i < lines.length; i++) {
  const l = lines[i];
  if (l.trim() === '') continue;
  const indent = l.match(/^ */)[0].length;
  if (indent <= 4) break;
  const m = l.match(/^ {6}([A-Za-z0-9_-]+):\s*$/);
  if (m) { existing.add(m[1]); blockStart[m[1]] = i; }
}

const SECRET_HEADER = /authorization|token|secret|key|cookie/i;
for (const [key, p] of Object.entries(fixtures.providers)) {
  for (const [h, v] of Object.entries(p.headers || {})) {
    if (!/^[A-Za-z0-9-]+$/.test(h)) { console.error(`FAIL provider ${key}: invalid header name "${h}" (allowed: letters, digits, hyphen)`); process.exit(1); }
    if (SECRET_HEADER.test(h)) { console.error(`FAIL provider ${key}: header "${h}" looks like a secret; static fixture headers must be non-secret`); process.exit(1); }
    if (/[\r\n"]/.test(String(v))) { console.error(`FAIL provider ${key}: header "${h}" value has quotes or newlines`); process.exit(1); }
  }
}

const block = (name, p) => [
  `      ${name}:`,
  '        enabled: true',
  `        domain: ${p.domain}`,
  '        port: 443',
  '        scheme: "https"',
  '        neonapp:',
  '          route_path:',
  `            - "/neon/api/${name}/*"`,
  '          regex_uri:',
  `            - "^/neon/api/${name}/(.*)"`,
  '            - "/$1"',
  '        backoffice:',
  '          route_path:',
  `            - "/${name}/*"`,
  '          regex_uri:',
  `            - "^/${name}/(.*)"`,
  '            - "/$1"',
  '        headers:',
  '          set:',
  `            X-Neon-Provider: "${name}"`,
  ...Object.entries(p.headers || {}).map(([h, v]) => `            ${h}: "${v}"`),
];

const addedProviders = [];
const newLines = [];
const domainUpdates = [];
for (const [key, p] of Object.entries(fixtures.providers)) {
  const name = p.providerName || key;
  if (existing.has(name)) {
    for (let i = blockStart[name] + 1; i < lines.length; i++) {
      const l = lines[i];
      if (/^ {6}[A-Za-z0-9_-]+:\s*$/.test(l) || (l.trim() !== '' && l.match(/^ */)[0].length <= 6)) break;
      const dm = l.match(/^( {8}domain:\s*)(\S+)\s*$/);
      if (dm) {
        if (dm[2] !== p.domain) domainUpdates.push({ name, i, old: dm[2], prefix: dm[1], next: p.domain });
        break;
      }
    }
    continue;
  }
  addedProviders.push(name);
  newLines.push(...block(name, p));
}

const frameLine = lines[frameIdx];
const frameValue = frameLine.replace(/^\s*appDomainsFrame:\s*/, '');
if (/^["']/.test(frameValue) || frameValue.includes('#')) {
  console.error('FAIL appDomainsFrame value is quoted or has a comment; edit it manually');
  process.exit(1);
}
const present = new Set(frameLine.split(/\s+/));
const addedHosts = [];
let frameNew = frameLine;
for (const p of Object.values(fixtures.providers)) {
  for (const h of p.iframeHosts || []) {
    const origin = `https://${h}`;
    if (present.has(origin)) continue;
    present.add(origin);
    addedHosts.push(h);
    frameNew += ` ${origin}`;
  }
}

console.log(`${dryRun ? '[dry-run] ' : ''}providers to add: ${addedProviders.length ? addedProviders.join(', ') : 'none'}`);
for (const u of domainUpdates) console.log(`${dryRun ? '[dry-run] ' : ''}updated ${u.name} domain ${u.old} -> ${u.next}`);
console.log(`${dryRun ? '[dry-run] ' : ''}iframe hosts to add: ${addedHosts.length ? addedHosts.join(', ') : 'none'}`);

if (dryRun || (!addedProviders.length && !addedHosts.length && !domainUpdates.length)) {
  if (!dryRun) console.log('nothing to add');
  process.exit(0);
}

copyFileSync(valuesPath, valuesPath + '.bak');
lines[frameIdx] = frameNew;
for (const u of domainUpdates) lines[u.i] = u.prefix + u.next;
lines.splice(provIdx + 1, 0, ...newLines);
writeFileSync(valuesPath, lines.join('\n'));
console.log(`written (backup: ${valuesPath}.bak)`);
