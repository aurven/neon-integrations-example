// Unit tests for scripts/sandbox/lib.mjs. Synthetic secret values only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import * as yaml from 'js-yaml';
import {
  validEnvId,
  parseEnvFile, buildEnvironmentsJson, buildSecretManifests, serviceEnvVarNames, podEnvVarNames, pickServiceEnv, injectHostAliases, postRendererPluginYaml, checkPrereqs, neonHosts, withTempDir,
} from './lib.mjs';

const require = createRequire(import.meta.url);
const { loadRegistry } = require('../../src/helpers/neon-env/registry.js');

const ENV = { NEON_BO_URL: 'https://neon-bo-demorc.neon.test', NEON_BO_API_KEY: 'synthetic-bo', NEON_USER_API_KEY: 'synthetic-user' };
const OPTS = { envId: 'demorc', extApiKey: 'synthetic-ext', niexHost: 'neon-integrations-example-demorc.neon.test', appUrl: 'https://neon-app-demorc.neon.test' };

test('parseEnvFile handles comments, blanks, quotes', () => {
  const out = parseEnvFile(['# c', '', 'A=1', 'B="two words"', "C='x=y'", '  D = spaced ', 'export E=5', 'F=', 'bad line'].join('\n'));
  assert.deepEqual(out, { A: '1', B: 'two words', C: 'x=y', D: 'spaced', E: '5', F: '' });
});

test('buildEnvironmentsJson loads through the registry loader', () => {
  const doc = buildEnvironmentsJson(ENV, OPTS);
  const dir = mkdtempSync(join(tmpdir(), 'niex-reg-'));
  try {
    const file = join(dir, 'neon-environments.json');
    writeFileSync(file, JSON.stringify(doc));
    const reg = loadRegistry({ paths: [file], envVars: { NEON_EXT_APIKEY: 'synthetic-admin' } });
    const e = reg.list();
    assert.equal(e.length, 1);
    assert.equal(e[0].id, 'demorc');
    assert.deepEqual(e[0].hosts.sort(), ['neon-app-demorc.neon.test', 'neon-integrations-example-demorc.neon.test']);
    assert.equal(e[0].neon.bo.url, ENV.NEON_BO_URL);
    assert.equal(e[0].neon.insecureTls, true);
    assert.deepEqual(reg.skipped, []);
    assert.equal(reg.loadError, undefined);
    assert.equal(reg.source, 'file');
    assert.equal(reg.adminApiKey, 'synthetic-admin');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('buildSecretManifests has the three Secrets of the chart contract', () => {
  const m = buildSecretManifests({ adminApiKey: 'e', boApiKey: 'b', userApiKey: 'u', environmentsJson: { version: 1 } });
  assert.equal(m.length, 3);
  assert.ok(m.every((s) => s.kind === 'Secret' && s.metadata.namespace === 'neon-integrations-example'));
  const byName = Object.fromEntries(m.map((s) => [s.metadata.name, s.stringData]));
  assert.deepEqual(Object.keys(byName).sort(), ['neon-integrations-example-envs', 'neon-integrations-example-secrets', 'neon-integrations-example-services']);
  assert.deepEqual(byName['neon-integrations-example-secrets'], { NEON_EXT_APIKEY: 'e', NEON_BO_API_KEY: 'b', NEON_USER_API_KEY: 'u' });
  assert.deepEqual(Object.keys(byName['neon-integrations-example-envs']), ['neon-environments.json']);
  assert.deepEqual(JSON.parse(byName['neon-integrations-example-envs']['neon-environments.json']), { version: 1 });
});

test('serviceEnvVarNames lists every third-party service variable, flattened', () => {
  const names = serviceEnvVarNames({ a: { k: 'A_KEY', s: 'A_SECRET' }, b: { k: ['B_NEW', 'B_OLD'] }, c: { ids: { x: 'C_X' } } });
  assert.deepEqual(names.sort(), ['A_KEY', 'A_SECRET', 'B_NEW', 'B_OLD', 'C_X']);
});

test('podEnvVarNames adds SOCIAL_LIVE_NETWORKS and LinkedIn/TikTok vars to the service names', () => {
  const { GLOBAL_SERVICES } = require('../../src/helpers/neon-env/services.js');
  const names = podEnvVarNames(GLOBAL_SERVICES);
  for (const n of ['SOCIAL_LIVE_NETWORKS', 'TIKTOK_PULL_FROM_URL', 'LINKEDIN_VERSION']) assert.ok(names.includes(n), n);
  assert.equal(new Set(names).size, names.length);
});

test('.dockerignore keeps data/social (OAuth tokens) out of the image', () => {
  const lines = readFileSync(join(import.meta.dirname, '..', '..', '.dockerignore'), 'utf8').split('\n').map((l) => l.trim());
  assert.ok(lines.includes('data/social/'));
});

test('pickServiceEnv keeps only listed, non-empty variables and never Neon keys', () => {
  const env = { BLUESKY_HANDLE: 'h', BLUESKY_APP_PASSWORD: 'p', PEXELS_APIKEY: '', NEON_BO_API_KEY: 'x', OTHER: 'y' };
  assert.deepEqual(pickServiceEnv(env, ['BLUESKY_HANDLE', 'BLUESKY_APP_PASSWORD', 'PEXELS_APIKEY', 'NEON_BO_API_KEY']),
    { BLUESKY_HANDLE: 'h', BLUESKY_APP_PASSWORD: 'p' });
});

test('buildSecretManifests adds the services Secret only when service env is given', () => {
  const m = buildSecretManifests({ adminApiKey: 'e', boApiKey: 'b', userApiKey: 'u', environmentsJson: {}, serviceEnv: { BLUESKY_HANDLE: 'h' } });
  const byName = Object.fromEntries(m.map((s) => [s.metadata.name, s.stringData]));
  assert.deepEqual(byName['neon-integrations-example-services'], { BLUESKY_HANDLE: 'h' });
  const none = buildSecretManifests({ adminApiKey: 'e', boApiKey: 'b', userApiKey: 'u', environmentsJson: {}, serviceEnv: {} });
  assert.deepEqual(none.find((s) => s.metadata.name === 'neon-integrations-example-services').stringData, {});
});

const RENDERED = [
  'apiVersion: v1\nkind: Service\nmetadata:\n  name: s\nspec:\n  ports: []',
  'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: d\nspec:\n  template:\n    spec:\n      containers:\n        - name: c',
].join('\n---\n');

test('injectHostAliases touches only the Deployment and is idempotent', () => {
  const once = injectHostAliases(RENDERED, '10.0.0.5', ['a.neon.test', 'b.neon.test']);
  const docs = yaml.loadAll(once);
  assert.equal(docs.length, 2);
  assert.equal(docs[0].spec.template, undefined);
  assert.equal(docs[0].spec.hostAliases, undefined);
  assert.deepEqual(docs[1].spec.template.spec.hostAliases, [{ ip: '10.0.0.5', hostnames: ['a.neon.test', 'b.neon.test'] }]);
  assert.equal(docs[1].spec.template.spec.containers[0].name, 'c');
  assert.equal(injectHostAliases(once, '10.0.0.5', ['a.neon.test', 'b.neon.test']), once);
});

test('injectHostAliases marks PVCs resource-policy keep, keeping other annotations', () => {
  const pvc = 'apiVersion: v1\nkind: PersistentVolumeClaim\nmetadata:\n  name: d\n  annotations:\n    a: b\n';
  const out = yaml.loadAll(injectHostAliases(pvc, '10.0.0.5', ['a.neon.test']))[0];
  assert.deepEqual(out.metadata.annotations, { a: 'b', 'helm.sh/resource-policy': 'keep' });
});

test('postRendererPluginYaml is a valid postrenderer/v1 plugin with a quoted script path', () => {
  const doc = yaml.load(postRendererPluginYaml('/p with space/post-render.mjs'));
  assert.equal(doc.type, 'postrenderer/v1');
  assert.equal(doc.runtime, 'subprocess');
  assert.deepEqual(doc.runtimeConfig.platformCommand, [{ command: 'node', args: ['/p with space/post-render.mjs'] }]);
});

test('neonHosts derives the three sandbox hosts', () => {
  assert.deepEqual(neonHosts('demorc'), ['neon-bo-demorc.neon.test', 'neon-app-demorc.neon.test', 'neon-fo-demorc.neon.test']);
});

const OK = {
  which: () => true, exists: () => true,
  env: { ARTIFACTORY_USER: 'u', ARTIFACTORY_TOKEN: 'synthetic-token-value' },
  kubeContext: 'rancher-desktop', helmReleaseExists: () => true,
};
const input = { envId: 'demorc', envFile: '.env.sandbox-demorc', dockerSocket: '/s/docker.sock' };

test('checkPrereqs: empty when all present', () => {
  assert.deepEqual(checkPrereqs({ ...OK, ...input }), []);
});

test('checkPrereqs: one message per missing item, no secret values', () => {
  const bad = checkPrereqs({
    ...input, which: () => false, exists: () => false, env: {}, kubeContext: 'other', helmReleaseExists: () => false,
  });
  assert.equal(bad.length, 3 + 1 + 1 + 1 + 1 + 2);
  const leaky = checkPrereqs({ ...OK, ...input, env: { ARTIFACTORY_USER: 'synthetic-user-xyz', ARTIFACTORY_TOKEN: 'synthetic-token-value' }, kubeContext: null, helmReleaseExists: () => false });
  assert.equal(leaky.length, 2);
  assert.ok(!leaky.join('\n').includes('synthetic-token-value'));
  assert.ok(!leaky.join('\n').includes('synthetic-user-xyz'));
});

test('checkPrereqs: reports a missing values layer file', () => {
  const layerFile = '/r/helmchart/values_sandbox-other.yaml';
  const bad = checkPrereqs({ ...OK, ...input, layerFile, exists: (f) => f !== layerFile });
  assert.equal(bad.length, 1);
  assert.match(bad[0], /values_sandbox-other\.yaml/);
  assert.deepEqual(checkPrereqs({ ...OK, ...input, layerFile }), []);
});

test('validEnvId rejects flags and odd names', () => {
  assert.equal(validEnvId('demorc'), true);
  assert.equal(validEnvId('a-1'), true);
  for (const v of ['--rebuild', '-x', '', 'Demo', 'a b', undefined]) assert.equal(validEnvId(v), false);
});

test('withTempDir removes the dir on success and on throw', () => {
  let seen;
  assert.equal(withTempDir('niex-t-', (d) => { seen = d; writeFileSync(join(d, 'f'), 'x'); return 7; }), 7);
  assert.equal(existsSync(seen), false);
  assert.throws(() => withTempDir('niex-t-', (d) => { seen = d; writeFileSync(join(d, 'f'), 'x'); throw new Error('boom'); }), /boom/);
  assert.equal(existsSync(seen), false);
});
