// Pure helpers for scripts/sandbox-up.mjs / sandbox-down.mjs (local Rancher Desktop Neon sandbox).
// No I/O except where injected, so everything is unit-testable (lib.test.mjs). Never logs secret values.
//
// neon.bo.url form: NIEx appends API paths directly to it (neon-bo-api-v3.js: baseURL + '/contents/...',
// neon-bo-api.js: `${NEON_BO_URL}/directory/...`). The sandbox variable NEON_BO_URL
// (https://neon-bo-<env>.neon.test, same one NIS and the kit use) is the API base, so it is encoded as is.
// The '/api' suffix in config/neon-environments.example.json belongs to a differently hosted Neon.
import * as yaml from 'js-yaml';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const NAMESPACE = 'neon-integrations-example';
export const SECRETS_NAME = 'neon-integrations-example-secrets';
export const ENVS_NAME = 'neon-integrations-example-envs';
export const SERVICES_NAME = 'neon-integrations-example-services';

export function parseEnvFile(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if (v.length >= 2 && ((v[0] === '"' && v.at(-1) === '"') || (v[0] === "'" && v.at(-1) === "'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

// plugin.yaml of the throwaway Helm 4 post-renderer plugin (helm only accepts a plugin name, not an executable).
// scriptPath is JSON-quoted so a path with spaces or quotes stays one argv element.
export function postRendererPluginYaml(scriptPath) {
  return [
    'apiVersion: v1', 'name: niex-hostaliases', 'type: postrenderer/v1', 'version: 0.1.0', 'runtime: subprocess',
    'runtimeConfig:', '  platformCommand:', '    - command: node', `      args: [${JSON.stringify(scriptPath)}]`, '',
  ].join('\n');
}

export function neonHosts(envId) {
  return ['bo', 'app', 'fo'].map((k) => `neon-${k}-${envId}.neon.test`);
}

export function buildEnvironmentsJson(env, { envId, extApiKey, niexHost, appUrl }) {
  return {
    version: 1,
    adminApiKey: 'env:NEON_EXT_APIKEY',
    environments: [{
      id: envId,
      label: `Sandbox ${envId}`,
      default: true,
      hosts: [niexHost, new URL(appUrl).hostname],
      extApiKey,
      neon: {
        insecureTls: true,
        app: { url: appUrl },
        bo: { url: env.NEON_BO_URL, apiKey: env.NEON_BO_API_KEY, userApiKey: env.NEON_USER_API_KEY },
      },
    }],
  };
}

// Env var names of every third-party service in src/helpers/neon-env/services.js (GLOBAL_SERVICES), flattened.
export function serviceEnvVarNames(services) {
  const out = [];
  const walk = (v) => {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(services);
  return [...new Set(out)];
}

// Non-service settings the pod also needs from .env (not in GLOBAL_SERVICES).
export const EXTRA_POD_ENV_NAMES = ['SOCIAL_LIVE_NETWORKS'];

// Everything copied from .env into the services Secret: all service variables plus the extras.
export function podEnvVarNames(services) {
  return [...new Set([...serviceEnvVarNames(services), ...EXTRA_POD_ENV_NAMES])];
}

// Keeps the listed, non-empty variables from a parsed .env; Neon keys always come from .env.sandbox-<env>.
export function pickServiceEnv(env, names) {
  const out = {};
  for (const n of names) if (!n.startsWith('NEON_') && env[n]) out[n] = env[n];
  return out;
}

export function buildSecretManifests({ adminApiKey, boApiKey, userApiKey, environmentsJson, serviceEnv = {} }) {
  const labels = { 'app.kubernetes.io/name': NAMESPACE };
  const secret = (name, stringData) => ({ apiVersion: 'v1', kind: 'Secret', metadata: { name, namespace: NAMESPACE, labels }, type: 'Opaque', stringData });
  return [
    secret(SECRETS_NAME, { NEON_EXT_APIKEY: adminApiKey, NEON_BO_API_KEY: boApiKey, NEON_USER_API_KEY: userApiKey }),
    secret(ENVS_NAME, { 'neon-environments.json': JSON.stringify(environmentsJson) }),
    // Third-party service keys (Bluesky, Pexels, Transistor, ...) from the repo .env; loaded with envFrom.
    secret(SERVICES_NAME, serviceEnv),
  ];
}

// Helm post-render logic: annotates PVCs helm.sh/resource-policy=keep and adds spec.template.spec.hostAliases to Deployments; replaces an existing entry
// for the same ip, so reruns are idempotent.
export function injectHostAliases(manifestsYaml, ip, hostnames) {
  const docs = yaml.loadAll(manifestsYaml).filter((d) => d != null);
  for (const d of docs) {
    if (d.kind === 'PersistentVolumeClaim') {
      // Sandbox only: `helm uninstall` must keep the data PVC (sandbox-down --purge deletes it explicitly).
      d.metadata.annotations = { ...(d.metadata.annotations || {}), 'helm.sh/resource-policy': 'keep' };
      continue;
    }
    if (d.kind !== 'Deployment') continue;
    const spec = d.spec.template.spec;
    spec.hostAliases = [...(spec.hostAliases || []).filter((a) => a.ip !== ip), { ip, hostnames: [...hostnames] }];
  }
  return docs.map((d) => yaml.dump(d, { lineWidth: -1, noRefs: true })).join('---\n');
}

export function checkPrereqs({ which, exists, env, kubeContext, helmReleaseExists, envId, envFile, dockerSocket, layerFile }) {
  const problems = [];
  for (const cmd of ['kubectl', 'helm', 'docker']) if (!which(cmd)) problems.push(`'${cmd}' not found on PATH`);
  if (!exists(dockerSocket)) problems.push(`docker socket ${dockerSocket} not found (is Rancher Desktop running with the dockerd engine?)`);
  if (kubeContext !== 'rancher-desktop') problems.push(`kubectl context is '${kubeContext ?? 'none'}', expected 'rancher-desktop'`);
  if (!helmReleaseExists(envId, envId)) problems.push(`Neon sandbox release '${envId}' not found (helm -n ${envId} status ${envId}); bring the Neon sandbox up first`);
  if (layerFile && !exists(layerFile)) problems.push(`values layer ${layerFile} not found (only environments with a helmchart/values_sandbox-<env>.yaml layer are supported)`);
  if (!exists(envFile)) problems.push(`env file ${envFile} not found`);
  if (!env.ARTIFACTORY_USER) problems.push('ARTIFACTORY_USER is not set');
  if (!env.ARTIFACTORY_TOKEN) problems.push('ARTIFACTORY_TOKEN is not set');
  return problems;
}

// Env id: lowercase alphanumerics and dashes, not starting with a dash (so a flag is never taken as a name).
export function validEnvId(v) {
  return typeof v === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(v);
}

// Runs fn(dir) with a fresh temp dir and always removes it, on success and when fn throws.
export function withTempDir(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
