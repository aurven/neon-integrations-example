// Renders helmchart/ (base and sandbox layer) and asserts its shape. Run: npm run chart:test
// Needs helm and the em-generic-chart dependency built (`helm dependency build helmchart`, Artifactory repo configured).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';

const chartDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'helmchart');
const SANDBOX_HOST = 'neon-integrations-example-demorc.neon.test';
const failures = [];
const check = (layer, label, ok) => {
  if (!ok) failures.push(`[${layer}] ${label}`);
};

function helm(args) {
  const r = spawnSync('helm', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (r.error) {
    console.error(`cannot run helm: ${r.error.message}`);
    process.exit(2);
  }
  if (r.status !== 0) {
    console.error(`helm ${args.join(' ')} failed:\n${r.stderr}`);
    process.exit(2);
  }
  return r.stdout;
}

const name = yaml.load(readFileSync(join(chartDir, 'Chart.yaml'), 'utf8')).name;

function render(layerFile) {
  const args = ['template', name, chartDir, '--namespace', 'ns-test'];
  if (layerFile) args.push('-f', join(chartDir, layerFile));
  return yaml.loadAll(helm(args)).filter(Boolean);
}
const ofKind = (docs, kind) => docs.filter((d) => d.kind === kind);

function common(layer, docs) {
  const deps = ofKind(docs, 'Deployment');
  check(layer, 'exactly one Deployment', deps.length === 1);
  const dep = deps[0];
  if (!dep) return {};
  const containers = dep.spec.template.spec.containers ?? [];
  check(layer, 'exactly one container named ' + name, containers.length === 1 && containers[0].name === name);
  const c = containers[0] ?? {};
  check(layer, 'liveness probe GET /healthz', c.livenessProbe?.httpGet?.path === '/healthz');
  check(layer, 'readiness probe GET /healthz', c.readinessProbe?.httpGet?.path === '/healthz');
  check(layer, 'container port 3000', (c.ports ?? []).some((p) => p.containerPort === 3000));
  check(layer, 'strategy Recreate', dep.spec.strategy?.type === 'Recreate');
  check(layer, 'pod fsGroup 1001', dep.spec.template.spec.securityContext?.fsGroup === 1001);
  check(layer, 'readOnlyRootFilesystem', c.securityContext?.readOnlyRootFilesystem === true);
  check(layer, 'PVC rendered', ofKind(docs, 'PersistentVolumeClaim').length === 1);
  const mounts = Object.fromEntries((c.volumeMounts ?? []).map((m) => [m.mountPath, m]));
  for (const p of ['/app/data', '/app/logs', '/app/config', '/app/imports', '/app/tmp', '/tmp', '/etc/secrets']) {
    check(layer, `mount ${p}`, Boolean(mounts[p]));
  }
  check(layer, 'no literal Secret object', ofKind(docs, 'Secret').length === 0);
  const routes = ofKind(docs, 'ApisixRoute');
  check(layer, 'one ApisixRoute', routes.length === 1);
  const env = Object.fromEntries((c.env ?? []).map((e) => [e.name, e]));
  check(layer, 'NEON_EXT_APIKEY from secretKeyRef', Boolean(env.NEON_EXT_APIKEY?.valueFrom?.secretKeyRef));
  return { c, env, routes };
}

const base = render(null);
const b = common('default', base);
check('default', 'NODE_TLS_REJECT_UNAUTHORIZED absent', !('NODE_TLS_REJECT_UNAUTHORIZED' in (b.env ?? {})));

const sbDocs = render('values_sandbox-demorc.yaml');
const s = common('sandbox', sbDocs);
check('sandbox', 'image is neon-integrations-example:sandbox', s.c?.image === 'neon-integrations-example:sandbox');
check('sandbox', 'NODE_TLS_REJECT_UNAUTHORIZED=0 present', s.env?.NODE_TLS_REJECT_UNAUTHORIZED?.value === '0');
check('sandbox', 'no SecretProviderClass', ofKind(sbDocs, 'SecretProviderClass').length === 0);
const hosts = (s.routes ?? []).flatMap((r) => r.spec.http ?? []).flatMap((h) => h.match?.hosts ?? []);
check('sandbox', `ApisixRoute host is ${SANDBOX_HOST}`, hosts.length === 1 && hosts[0] === SANDBOX_HOST);

if (failures.length) {
  console.error(`chart-test: ${failures.length} assertion(s) failed:`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('chart-test: all assertions passed');
