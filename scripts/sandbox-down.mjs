#!/usr/bin/env node
// Removes NIEx from the local sandbox: `helm uninstall` of the release neon-integrations-example (sandbox-up.mjs),
// then the two Secrets. The PVC niex-data carries helm.sh/resource-policy=keep, so it survives unless --purge
// (which also deletes the namespace). A leftover from the old kubectl-apply deploy (no release) is removed by label.
//   node scripts/sandbox-down.mjs --neon <env> [--purge]
import { spawnSync } from 'node:child_process';
import { validEnvId, NAMESPACE, ENVS_NAME, SECRETS_NAME } from './sandbox/lib.mjs';

const USAGE = 'Usage: node scripts/sandbox-down.mjs --neon <env> [--purge]';
const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) { console.log(USAGE); process.exit(0); }
const ni = args.indexOf('--neon');
const envId = (ni >= 0 ? args[ni + 1] : process.env.NIEX_NEON_ENV) || '';
if (!validEnvId(envId)) {
  // `npm run sandbox:down --neon demorc` makes npm swallow --neon and pass only `demorc`.
  const bare = args.find((a) => validEnvId(a));
  const hint = ni < 0 && bare
    ? `\n\nGot a bare "${bare}" without --neon. npm swallows flags placed before "--": run\n  npm run sandbox:down -- --neon ${bare}\nor set NIEX_NEON_ENV=${bare}.`
    : '';
  console.error(`${USAGE}\nmissing or invalid --neon <env> (lowercase letters, digits and dashes, not starting with a dash)${hint}`);
  process.exit(2);
}
const purge = args.includes('--purge');

const CONTEXT = 'rancher-desktop';
const spawned = (a) => {
  const r = spawnSync('kubectl', a, { encoding: 'utf8' });
  if (r.error) { console.error(`cannot run 'kubectl': ${r.error.code || r.error.message}. Is kubectl installed and on PATH? Nothing changed.`); process.exit(1); }
  return r;
};
const ctx = (spawned(['config', 'current-context']).stdout || '').trim();
// From here on every call is pinned to the sandbox context.
const kubectl = (a) => spawned(['--context', CONTEXT, ...a]);
if (ctx !== 'rancher-desktop') { console.error(`kubectl context is '${ctx || 'none'}', expected 'rancher-desktop'. Nothing changed.`); process.exit(1); }
if (kubectl(['get', 'ns', NAMESPACE]).status !== 0) { console.log(`Namespace ${NAMESPACE} not found: nothing to do.`); process.exit(0); }

const label = 'app.kubernetes.io/name=neon-integrations-example';
const hasRelease = (() => {
  const r = spawnSync('helm', ['--kube-context', CONTEXT, '-n', NAMESPACE, 'status', 'neon-integrations-example'], { encoding: 'utf8' });
  if (r.error) { console.error(`cannot run 'helm': ${r.error.code || r.error.message}. Nothing changed.`); process.exit(1); }
  return r.status === 0;
})();
if (hasRelease) {
  const r = spawnSync('helm', ['--kube-context', CONTEXT, '-n', NAMESPACE, 'uninstall', 'neon-integrations-example'], { encoding: 'utf8' });
  if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
  process.stdout.write(r.stdout);
}
const del = (a) => { const r = kubectl(a); if (r.status !== 0) { console.error(r.stderr); process.exit(1); } process.stdout.write(r.stdout); };
// Legacy sweep (no-op after a helm uninstall). The PVC is excluded and deleted only with --purge.
del(['-n', NAMESPACE, 'delete', 'deployment,service,configmap,serviceaccount,apisixroute', '-l', label, '--ignore-not-found']);
del(['-n', NAMESPACE, 'delete', 'secret', SECRETS_NAME, ENVS_NAME, '--ignore-not-found']);
if (purge) {
  del(['-n', NAMESPACE, 'delete', 'pvc', '-l', label, '--ignore-not-found']);
  del(['delete', 'namespace', NAMESPACE, '--ignore-not-found']);
  console.log(`Purged: PVC and namespace ${NAMESPACE} deleted. Local keys in .sandbox-values/ were kept.`);
} else {
  console.log(`Removed. The PVC niex-data was kept (data survives); use --purge to delete it and the namespace.`);
}
