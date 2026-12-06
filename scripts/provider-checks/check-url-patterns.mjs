#!/usr/bin/env node
// Usage: check-url-patterns.mjs <Types.groovy> <fixtures.json> [--only <type>]
// Static check of urlSourceBehavior blocks in Types.groovy against fixture cases.
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const onlyIdx = args.indexOf('--only');
const only = onlyIdx >= 0 ? args.splice(onlyIdx, 2)[1] : null;
const [typesPath, fixturesPath] = args;
if (!typesPath || !fixturesPath || (onlyIdx >= 0 && !only)) {
  console.error('usage: check-url-patterns.mjs <TypesGroovy> <fixtures.json> [--only <type>]');
  process.exit(2);
}

const groovy = readFileSync(typesPath, 'utf8');
const fixtures = JSON.parse(readFileSync(fixturesPath, 'utf8'));

const unescape = (s) => s.replace(/\\\\/g, '\u0000').replace(/\\\$/g, '$').replace(/\\"/g, '"').replace(/\u0000/g, '\\');
const STR = '"((?:[^"\\\\]|\\\\.)*)"';

// Strip leading host variable concatenation: neonAppPublicHost+"/x" -> "/x"
function readString(block, key) {
  const m = block.match(new RegExp('\\b' + key + '\\s*:\\s*(?:\\w+\\s*\\+\\s*)?' + STR));
  return m ? unescape(m[1]) : null;
}

// Parse all urlSourceBehavior blocks, keyed by the type name of the following syncType.
const unparseable = new Set();
function parseTypes(src) {
  const types = {};
  const startRe = /urlSourceBehavior\s*=\s*\[/g;
  const syncRe = /tu\.syncType\("([^"]+)"/g;
  const starts = [...src.matchAll(startRe)].map((m) => m.index);
  for (const m of src.matchAll(syncRe)) {
    const prior = starts.filter((i) => i < m.index);
    if (!prior.length) continue;
    const start = prior[prior.length - 1];
    const block = src.slice(start, m.index);
    const pm = block.match(/patterns\s*:\s*\[([\s\S]*?)\]\s*,\s*\n?\s*mimeTypes/);
    if (!pm) { unparseable.add(m[1]); continue; } // block found but patterns not parseable
    const patterns = [...pm[1].matchAll(new RegExp(STR, 'g'))].map((x) => unescape(x[1]));
    types[m[1]] = { patterns };
    for (const k of ['externalReferenceTemplate', 'neonAppInforUrlTemplate', 'neonBoInforUrlTemplate', 'attributeTemplate', 'nameTemplate']) {
      types[m[1]][k] = readString(block, k);
    }
  }
  return types;
}

const types = parseTypes(groovy);
const providerNames = Object.keys(fixtures.providers);
const selected = only ? [only] : providerNames;
const errors = [];
const fail = (msg) => errors.push(msg);

if (only && !providerNames.includes(only)) fail(`unknown type ${only} (not in fixtures providers)`);

// Compile patterns for all known URL types (cross-type matching).
const compiled = {};
for (const [name, t] of Object.entries(types)) {
  compiled[name] = t.patterns.map((p) => {
    try { return new RegExp(p); } catch (e) {
      // Unrelated legacy types may use Java-only syntax; only batch types must compile.
      if (selected.includes(name)) fail(`${name}: invalid pattern ${p}: ${e.message}`);
      return null;
    }
  }).filter(Boolean);
}

for (const name of selected) if (!types[name]) fail(unparseable.has(name) ? `block found for ${name} but patterns not parseable` : `missing type ${name}`);

const render = (tpl, vars) => tpl.replace(/\$\{([^}]+)\}/g, (_, k) => (k in vars ? vars[k] : `<${k}>`));

// Case checks: a case is relevant when its expected type is selected, or it is a null case / any case matching a selected type.
for (const c of fixtures.cases) {
  const matches = [];
  for (const [name, res] of Object.entries(compiled)) {
    for (const re of res) {
      const m = re.exec(c.url);
      if (m) { matches.push({ name, groups: m.groups || {} }); break; }
    }
  }
  if (only) {
    // Only judge the selected type: it must match its own cases and nothing else's.
    const mine = matches.find((m) => m.name === only);
    if (c.type === only) {
      if (!mine) { fail(`no match for ${only}: ${c.url}`); continue; }
    } else if (mine) {
      fail(`${only} wrongly matches ${c.url} (expected ${c.type ?? 'none'})`);
      continue;
    } else continue;
    checkGroups(c, mine);
  } else {
    // Full run: restrict to batch types, ignore unrelated pre-existing types.
    const batch = matches.filter((m) => providerNames.includes(m.name));
    if (c.type === null) {
      if (batch.length) fail(`expected no batch match, got ${batch.map((m) => m.name)}: ${c.url}`);
      continue;
    }
    if (!types[c.type]) continue; // already reported as missing
    if (batch.length !== 1 || batch[0].name !== c.type) {
      fail(`expected ${c.type}, got [${batch.map((m) => m.name)}]: ${c.url}`);
      continue;
    }
    checkGroups(c, batch[0]);
  }
}

function checkGroups(c, m) {
  for (const [k, v] of Object.entries(c.groups || {})) {
    if (m.groups[k] !== v) fail(`${c.type}: group ${k} = ${JSON.stringify(m.groups[k])}, expected ${JSON.stringify(v)}: ${c.url}`);
  }
  const t = types[c.type];
  if (t.externalReferenceTemplate == null) return fail(`${c.type}: no externalReferenceTemplate`);
  const ref = render(t.externalReferenceTemplate, m.groups);
  if (ref !== c.externalRef) fail(`${c.type}: externalRef ${ref}, expected ${c.externalRef}: ${c.url}`);
}

// Template consistency per selected type.
for (const name of selected) {
  const t = types[name];
  if (!t) continue;
  const groupSets = t.patterns.map((p) => new Set([...p.matchAll(/\(\?<(\w+)>/g)].map((x) => x[1])));
  const sample = Object.fromEntries([...new Set(groupSets.flatMap((s) => [...s]))].map((g) => [g, 'x1']));
  for (const key of ['externalReferenceTemplate', 'neonAppInforUrlTemplate', 'neonBoInforUrlTemplate', 'attributeTemplate', 'nameTemplate']) {
    const tpl = t[key];
    if (tpl == null) { fail(`${name}: missing ${key}`); continue; }
    for (const [, x] of tpl.matchAll(/\$\{([^}]+)\}/g)) {
      if (x === 'link') continue;
      if (x.startsWith('source.')) {
        if (key === 'attributeTemplate' && !/(?:\.|^)(?:id|Id|did|url)$/.test(x.slice(7)) && !/(?:id|Id|did|url)$/.test(x)) {
          fail(`${name}: attributeTemplate uses non-id/url source path \${${x}}`);
        }
        continue;
      }
      groupSets.forEach((s, i) => { if (!s.has(x)) fail(`${name}: \${${x}} in ${key} missing from pattern #${i + 1}`); });
    }
  }
  if (t.attributeTemplate) {
    const vals = { ...sample, link: 'https://example.com/x' };
    const rendered = t.attributeTemplate.replace(/\$\{([^}]+)\}/g, (_, k) => vals[k] ?? 'x');
    try { JSON.parse(rendered); } catch (e) { fail(`${name}: attributeTemplate is not valid JSON when rendered: ${rendered}`); }
  }
}

if (errors.length) {
  for (const e of errors) console.error('FAIL ' + e);
  process.exit(1);
}
console.log(`OK ${selected.join(', ')}: ${fixtures.cases.length} cases checked`);
