#!/usr/bin/env node
// Brings NIEx up in the local Rancher Desktop Neon sandbox (guest of Neon's APISIX gateway).
//   node scripts/sandbox-up.mjs --neon <env> [--rebuild]      (env default: NIEX_NEON_ENV)
// Needs: kubectl (context rancher-desktop), helm, docker, ARTIFACTORY_USER/ARTIFACTORY_TOKEN, and the env
// file .env.sandbox-<env> (NEON_BO_URL, NEON_BO_API_KEY, NEON_USER_API_KEY; copy it from the kit).
//
// Deploy path (same pattern as NIS): a real Helm release (`helm upgrade --install`, release and namespace
// neon-integrations-example). helm 4 accepts only a post-renderer PLUGIN, so a throwaway plugin dir (temp, found
// through HELM_PLUGINS, never installed globally) points at scripts/sandbox/post-render.mjs (hostAliases, PVC keep).
// --take-ownership adopts resources an earlier kubectl-apply deploy created. Secrets are applied BEFORE helm,
// from stdin, with a server-side apply (no last-applied annotation keeps a plaintext copy; a leftover one from the
// old client-side apply is stripped). Artifactory creds only from env (helm repo add --password-stdin into a temp
// dir removed in finally). Secret values are never printed.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  validEnvId, NAMESPACE, ENVS_NAME, SECRETS_NAME, serviceEnvVarNames, pickServiceEnv, parseEnvFile, buildEnvironmentsJson, buildSecretManifests, checkPrereqs, neonHosts, withTempDir, postRendererPluginYaml,
} from './sandbox/lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const IMAGE = 'neon-integrations-example:sandbox';
const HELM_REPO = process.env.NIEX_HELM_REPO_URL || 'https://artifactory.eidosmedia.sh/artifactory/helm-virtual';
const USAGE = `Usage: node scripts/sandbox-up.mjs --neon <env> [--rebuild]
  --neon <env>  Neon sandbox environment (default: $NIEX_NEON_ENV)
  --rebuild     rebuild the image even if ${IMAGE} exists
  --help        this text`;

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) { console.log(USAGE); process.exit(0); }
const ni = args.indexOf('--neon');
const envId = (ni >= 0 ? args[ni + 1] : process.env.NIEX_NEON_ENV) || '';
const rebuild = args.includes('--rebuild');
if (!validEnvId(envId)) {
  // `npm run sandbox:up --neon demorc` makes npm swallow --neon (it is an npm option) and pass only `demorc`.
  const bare = args.find((a) => validEnvId(a));
  const hint = ni < 0 && bare
    ? `\n\nGot a bare "${bare}" without --neon. npm swallows flags placed before "--": run\n  npm run sandbox:up -- --neon ${bare}\nor set NIEX_NEON_ENV=${bare}.`
    : '';
  console.error(`${USAGE}\n\nmissing or invalid --neon <env> (lowercase letters, digits and dashes, not starting with a dash)${hint}`);
  process.exit(2);
}

const dockerSocket = join(homedir(), '.rd', 'docker.sock');
const dockerEnv = { ...process.env, DOCKER_HOST: `unix://${dockerSocket}` };
const CONTEXT = 'rancher-desktop';
// Every kubectl/helm call is pinned to the sandbox context. A spawn failure (binary missing) becomes status 127.
const run = (cmd, a, o = {}) => {
  const pin = cmd === 'kubectl' ? ['--context', CONTEXT] : cmd === 'helm' ? ['--kube-context', CONTEXT] : [];
  const r = spawnSync(cmd, [...pin, ...a], { encoding: 'utf8', ...o });
  if (r.error) return { status: 127, stdout: '', stderr: `cannot run '${cmd}': ${r.error.code || r.error.message}` };
  return r;
};
const which = (cmd) => (process.env.PATH || '').split(delimiter).some((d) => existsSync(join(d, cmd)));
const envFile = join(root, `.env.sandbox-${envId}`);
const layerFile = join(root, 'helmchart', `values_sandbox-${envId}.yaml`);

const kubeContext = which('kubectl') ? (spawnSync('kubectl', ['config', 'current-context'], { encoding: 'utf8' }).stdout || '').trim() || null : null;
const problems = checkPrereqs({
  which, exists: existsSync, env: process.env, kubeContext, envId, envFile, dockerSocket, layerFile,
  helmReleaseExists: (_ns, name) => {
    if (!which('helm')) return false;
    const r = run('helm', ['list', '-A', '-o', 'json']);
    try { return JSON.parse(r.stdout).some((x) => x.name === name); } catch { return false; }
  },
});
if (problems.length) {
  console.error('Prerequisites not met, nothing was changed:');
  for (const p of problems) console.error(`  - ${p}`);
  if (!existsSync(envFile)) console.error(`  copy the env file with: cp ../neon-integration-kit/.env.sandbox-${envId} ${envFile} && chmod 600 ${envFile}`);
  process.exit(1);
}

const must = (r, what) => { if (r.status !== 0) { console.error(`${what} failed${r.stderr ? `:\n${r.stderr}` : ''}`); process.exit(1); } return r; };
const step = (m) => console.log(`==> ${m}`);

const env = parseEnvFile(readFileSync(envFile, 'utf8'));
const missingVars = ['NEON_BO_URL', 'NEON_BO_API_KEY', 'NEON_USER_API_KEY'].filter((k) => !env[k]);
if (missingVars.length) { console.error(`${envFile} lacks: ${missingVars.join(', ')}`); process.exit(1); }

const gatewayIp = must(run('kubectl', ['-n', 'apisix', 'get', 'svc', 'apisix-gateway', '-o', 'jsonpath={.spec.clusterIP}']), 'reading the apisix-gateway ClusterIP').stdout.trim();
if (!gatewayIp) { console.error('apisix/apisix-gateway has no ClusterIP'); process.exit(1); }

// Persisted keys (git-ignored .sandbox-values/, mode 600): generated once, reused on reruns. Paths only are printed.
const valuesDir = join(root, '.sandbox-values');
function persisted(name) {
  const f = join(valuesDir, name);
  if (existsSync(f)) return readFileSync(f, 'utf8').trim();
  mkdirSync(valuesDir, { recursive: true });
  const v = randomBytes(24).toString('hex');
  writeFileSync(f, `${v}\n`, { mode: 0o600 });
  chmodSync(f, 0o600);
  return v;
}
const extApiKey = persisted('ext-apikey');
const adminApiKey = persisted('admin-apikey');

const niexHost = `neon-integrations-example-${envId}.neon.test`;
const appUrl = `https://neon-app-${envId}.neon.test`;
const hosts = neonHosts(envId);

if (rebuild || run('docker', ['image', 'inspect', IMAGE], { env: dockerEnv }).status !== 0) {
  step(`Building image ${IMAGE}`);
  must(run('docker', ['build', '-t', IMAGE, root], { env: dockerEnv, stdio: ['ignore', 'inherit', 'inherit'] }), 'docker build');
} else step(`Image ${IMAGE} exists (use --rebuild to rebuild)`);

step('Building chart dependencies');
try {
  withTempDir('niex-helm-', (tmp) => {
    // Throws (never process.exit) so withTempDir removes the dir holding the repo credentials.
    const mustThrow = (r, what) => { if (r.status !== 0) throw new Error(`${what} failed`); };
    const helmEnv = { ...process.env, HELM_REPOSITORY_CONFIG: join(tmp, 'repositories.yaml'), HELM_REPOSITORY_CACHE: join(tmp, 'cache') };
    mustThrow(run('helm', ['repo', 'add', 'em-helm-virtual', HELM_REPO, '--username', process.env.ARTIFACTORY_USER, '--password-stdin'], { env: helmEnv, input: process.env.ARTIFACTORY_TOKEN }), 'helm repo add');
    mustThrow(run('helm', ['dependency', 'build', join(root, 'helmchart')], { env: helmEnv }), 'helm dependency build');
  });
} catch (e) {
  console.error(`${e.message} (credential-free message; temp dir removed). Check ARTIFACTORY_USER/ARTIFACTORY_TOKEN and ${HELM_REPO}`);
  process.exit(1);
}

const applyStdin = (input, what, extra = []) => must(run('kubectl', ['apply', '-n', NAMESPACE, ...extra, '-f', '-'], { input }), what);
const SSA = ['--server-side', '--field-manager=niex-sandbox', '--force-conflicts'];

step(`Creating namespace ${NAMESPACE} (if needed)`);
applyStdin(JSON.stringify({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: NAMESPACE } }), 'kubectl apply namespace');

step('Applying Secrets (server-side, via stdin)');
const envsJson = buildEnvironmentsJson(env, { envId, extApiKey, niexHost, appUrl });
// Third-party service keys come from the repo .env (same file as local dev); only names in services.js are copied.
const dotenvFile = join(root, '.env');
const { GLOBAL_SERVICES } = createRequire(import.meta.url)('../src/helpers/neon-env/services.js');
const serviceEnv = existsSync(dotenvFile) ? pickServiceEnv(parseEnvFile(readFileSync(dotenvFile, 'utf8')), serviceEnvVarNames(GLOBAL_SERVICES)) : {};
step(`Service keys from .env: ${Object.keys(serviceEnv).length}` + (existsSync(dotenvFile) ? '' : ' (no .env found)'));
const secrets = buildSecretManifests({ adminApiKey, boApiKey: env.NEON_BO_API_KEY, userApiKey: env.NEON_USER_API_KEY, environmentsJson: envsJson, serviceEnv });
applyStdin(JSON.stringify({ apiVersion: 'v1', kind: 'List', items: secrets }), 'kubectl apply secrets', SSA);
// An earlier client-side apply left the stringData in this annotation; drop it (no-op when absent).
run('kubectl', ['-n', NAMESPACE, 'annotate', 'secret', SECRETS_NAME, ENVS_NAME, 'kubectl.kubernetes.io/last-applied-configuration-', '--overwrite']);

step('helm upgrade --install (hostAliases post-renderer plugin)');
try {
  withTempDir('niex-plugins-', (plugins) => {
    const dir = join(plugins, 'niex-hostaliases');
    mkdirSync(dir);
    writeFileSync(join(dir, 'plugin.yaml'), postRendererPluginYaml(join(root, 'scripts', 'sandbox', 'post-render.mjs')));
    const r = run('helm', [
      'upgrade', '--install', 'neon-integrations-example', join(root, 'helmchart'), '-n', NAMESPACE, '-f', layerFile,
      '--post-renderer', 'niex-hostaliases', '--take-ownership', '--timeout', '300s',
    ], { env: { ...process.env, HELM_PLUGINS: plugins, SANDBOX_GATEWAY_IP: gatewayIp, SANDBOX_NEON_HOSTS: hosts.join(',') } });
    process.stdout.write(r.stdout || '');
    if (r.status !== 0) throw new Error(`helm upgrade --install failed:\n${r.stderr}`);
  });
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

{
  // The image tag is fixed and Secrets are read only at pod start (envFrom), so helm often sees no spec change: always force new pods.
  step('Restarting deployment to pick up the image and Secrets');
  must(run('kubectl', ['--context', CONTEXT, '-n', NAMESPACE, 'rollout', 'restart', 'deployment/neon-integrations-example']), 'kubectl rollout restart');
}

step('Waiting for rollout');
await new Promise((resolve) => {
  const p = spawn('kubectl', ['--context', CONTEXT, '-n', NAMESPACE, 'rollout', 'status', 'deployment/neon-integrations-example', '--timeout=300s'], { stdio: 'inherit' });
  p.on('exit', (code) => { if (code !== 0) { console.error('rollout did not complete (kubectl -n neon-integrations-example describe pod)'); process.exit(1); } resolve(); });
});

const kpf = process.getuid && process.getuid() === 0 ? 'kubectl port-forward -n apisix service/apisix-gateway 443:443'
  : process.platform === 'win32' ? 'kubectl port-forward -n apisix service/apisix-gateway 443:443'
    : 'sudo kubectl port-forward -n apisix service/apisix-gateway 443:443';
const curlHint = `curl -k --resolve ${niexHost}:443:127.0.0.1 https://${niexHost}/healthz`;
console.log(`
==> Ready. Neon's own gateway listener on 127.0.0.1:443 usually already serves this host. Try:
    ${curlHint}
For a browser add this line to /etc/hosts (the script never edits it):
    127.0.0.1 ${niexHost}
Only if nothing listens on 443, forward the gateway (keep it running; a second forward fails with "address already in use"):
    ${kpf}
Then open:
    https://${niexHost}/
Ext apikey (header 'apikey') stored in: ${join(valuesDir, 'ext-apikey')}
Admin apikey stored in: ${join(valuesDir, 'admin-apikey')}
Secrets: ${SECRETS_NAME}, ${ENVS_NAME} in namespace ${NAMESPACE}. Helm release: neon-integrations-example (helm -n ${NAMESPACE} status neon-integrations-example). Tear down: node scripts/sandbox-down.mjs --neon ${envId} [--purge]`);
