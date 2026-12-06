#!/usr/bin/env node
// Usage: probe-endpoints.mjs <fixtures.json>
// For each provider, probes the oEmbed/info endpoint and the iframe src using its first positive case.
import { readFileSync } from 'node:fs';
import https from 'node:https';

const [fixturesPath] = process.argv.slice(2);
if (!fixturesPath) {
  console.error('usage: probe-endpoints.mjs <fixtures.json>');
  process.exit(2);
}
const fixtures = JSON.parse(readFileSync(fixturesPath, 'utf8'));
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const fill = (tpl, groups) => tpl.replace(/\{(\w+)\}/g, (_, k) => groups[k] ?? `{${k}}`);
// Some providers (Scribd) serve an SPA shell to browser UAs on the API path; a provider may set probeUserAgent.
const get = (url, ua = UA) => fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10000), headers: { 'User-Agent': ua, Accept: '*/*' } });
const dig = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[/^\d+$/.test(k) ? Number(k) : k]), obj);

async function probeInfo(p, groups) {
  const url = fill(p.infoUrl, groups);
  const res = await get(url, p.probeUserAgent);
  if (res.status !== 200) return `HTTP ${res.status} ${url}`;
  let json;
  try { json = await res.json(); } catch { return `body is not JSON ${url}`; }
  const v = dig(json, p.titlePath);
  if (v == null || String(v).trim() === '') return `empty ${p.titlePath} ${url}`;
  return { ok: `${p.titlePath}=${JSON.stringify(String(v).slice(0, 60))}` };
}

// Meta (Instagram, Threads, Facebook) serves X-Frame-Options: DENY / 400 unless the request carries the Sec-Fetch headers a browser sends for a framed
// navigation. fetch() forbids Sec-* headers, so the iframe probe uses node:https.
const getFramed = (url, hops = 5) => new Promise((resolve, reject) => {
  const req = https.get(url, { timeout: 10000, headers: { 'User-Agent': UA, Accept: 'text/html,*/*', 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'cross-site' } }, (r) => {
    r.resume();
    if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location) {
      if (hops <= 0) return reject(new Error('too many redirects'));
      let next;
      try { next = new URL(r.headers.location, url).href; } catch (e) { return reject(e); }
      return getFramed(next, hops - 1).then(resolve, reject);
    }
    resolve({ status: r.statusCode, headers: { get: (k) => { const v = r.headers[k.toLowerCase()]; return Array.isArray(v) ? v.join(', ') : v ?? null; } } });
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', reject);
});

async function probeIframe(p, groups) {
  const url = fill(p.iframeSrc, groups);
  const res = await getFramed(url);
  if (res.status !== 200) return `HTTP ${res.status} ${url}`;
  const xfo = res.headers.get('x-frame-options');
  if (xfo) return `x-frame-options: ${xfo} ${url}`;
  const csp = res.headers.get('content-security-policy') || '';
  const fa = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('frame-ancestors'));
  if (fa) {
    const srcs = fa.split(/\s+/).slice(1);
    if (srcs.every((s) => s === "'none'" || s === "'self'")) return `${fa} ${url}`;
  }
  return { ok: `${res.status}${fa ? ' ' + fa : ''}` };
}

let failed = 0;
for (const [name, p] of Object.entries(fixtures.providers)) {
  const c = fixtures.cases.find((x) => x.type === name);
  if (!c) { console.log(`FAIL ${name} info no positive case`); console.log(`FAIL ${name} iframe no positive case`); failed++; continue; }
  for (const [label, fn] of [['info', probeInfo], ['iframe', probeIframe]]) {
    let r;
    try { r = await fn(p, c.groups); } catch (e) { r = `error ${e.name}: ${e.message}`; }
    if (typeof r === 'string') { console.log(`FAIL ${name} ${label} ${r}`); failed++; }
    else console.log(`PASS ${name} ${label} ${r.ok}`);
  }
}
process.exit(failed ? 1 : 0);
