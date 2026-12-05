# NIEx on Kubernetes (Neon sandbox) - step 1 design

Date: 2026-12-05. Branch: `k8s-sandbox` (off `render-rc`). Remote: `gitlab` only.

## Intent

NIEx runs as a plain Node app (or on Render). Against the local Neon sandbox on Kubernetes it does not work well
(host networking, `*.neon.test` self-signed TLS, no gateway route). Run NIEx **inside** the sandbox cluster, next to
Neon, the way Neon Import Service (NIS) already does, so it reaches the BO by its in-cluster/gateway URL and is
reachable from Neon panels/widgets through the same gateway.

This is **step 1 of several**. Later steps (not in scope here): migrate to the kit's Hono/TypeScript runtime, move
Neon calls to the BO SDK (`neon-bo-ts-sdk`), Kubox layers.

## Goals

- `node scripts/sandbox-up.mjs --neon demorc` builds the image locally, installs the Helm release and prints the URL;
  `sandbox-down.mjs` removes it.
- Namespace and release `neon-integrations-example`; host `neon-integrations-example-demorc.neon.test` via the
  sandbox's APISIX gateway (Neon convention `<service>-<env>.<baseHost>`).
- Chart is the kit's `template/helmchart` (`em-generic-chart` dependency, alias `generic-chart`) plus a
  `values_sandbox-demorc.yaml`-style sandbox layer, so Kubox layers can be added later without rework.
- Node 22 (engines `>=22.15`, Docker base `node:22-*`), for NIS and Kubox compatibility.
- NIEx works in the pod: UI loads, `/in`, `/out`, widgets and panels respond, Neon calls succeed against the
  sandbox BO (existing `neon-bo-api*.js` code, unchanged).

## Non-goals / anti-goals

- No Hono/TypeScript rewrite, no SDK migration, no kit runtime adoption in step 1. Fastify stays.
- No Eidosmedia deployment data (hosts, ARNs, secret paths, Artifactory URLs beyond the kit's own chart repo) on
  `origin` (GitHub). These changes live only on the `gitlab` remote.
- No secrets in git. `NODE_TLS_REJECT_UNAUTHORIZED=0` exists only in the sandbox layer, never a Kubox layer.
- Anti-goal: a deployment that only works when the author's shell state is right. The script must fail early with a
  clear message for each missing prerequisite.

## Constraints and facts found

- Kit is TS/Hono, Node `>=22.15`, one workload, no persistence, `readOnlyRootFilesystem`. NIEx is JS/Fastify with
  disk state read via `process.cwd()`/`__dirname`: `conf/` (read-only config, ships in image), `data/` (written:
  `data/neon-config/<env>`, `iab-taxonomies`, `tag-manager`), `config/neon-environments.json` (git-ignored, written),
  `logs/`. The kit chart's read-only root FS and 1 replica must be relaxed accordingly (writable PVC for `data/`).
- `config/neon-environments.json` carries per-env Neon credentials: in the sandbox it is generated from the sandbox
  secrets file into a Secret/volume, never baked into the image.
- NIEx currently authenticates to Neon with `NEON_BASEURL`, `NEON_USERNAME`/`NEON_PASSWORD`, `NEON_BO_APIKEY`; the
  kit/SDK uses `NEON_BO_URL`, `NEON_BO_API_KEY`, `NEON_USER_API_KEY`. Step 1 maps the sandbox file onto the names
  NIEx already reads (an env translation in the script), and does not change code.
- `ssl/` (dev cert) is git-ignored; in the pod TLS ends at the gateway and `server.js` runs HTTP (it already does when
  no cert is present; verify).
- Sandbox env file: copy `neon-integration-kit/.env.sandbox-demorc` to git-ignored `.env.sandbox-demorc` here. The
  repo's `.gitignore` ignores only `.env`; add `.env.sandbox-*`.
- Artifactory credentials: `ARTIFACTORY_USER` / `ARTIFACTORY_TOKEN` are already exported in the user's shell
  (`~/.zshrc`); the script reads them from the environment (needed for `helm dependency build`) and never writes
  them to disk or to chart values.
- Cluster: Rancher Desktop context `rancher-desktop`; Neon sandbox release `demorc` in namespace `demorc`;
  gateway `apisix/apisix-gateway`; hosts need `/etc/hosts`/port-forward as for NIS.

## Approaches considered

1. **Kit chart + sandbox layer (chosen).** Same chart shape NIS/Kubox use; later Kubox layers drop in.
   Cost: needs Artifactory for the dependency (available) and relaxing kit defaults (writable volume).
2. Own chart modelled on NIS: full control, diverges from kit, redone later. Rejected.
3. Plain manifests/kustomize: fastest, throwaway, no Kubox path. Rejected.

## Design

Files added on the branch (all new, no change to app code except Node version metadata):

| Path | Purpose |
|---|---|
| `Dockerfile` | multi-stage `node:22-alpine` (`BASE_IMAGE` arg for Artifactory mirror), `npm ci --omit=dev`, non-root uid 1001, `EXPOSE 3000`, `CMD node server.js`; Tailwind/React widget builds run in the builder stage |
| `.dockerignore` | excludes `.env*`, `ssl/`, `node_modules`, `logs`, `.git`, `config/neon-environments.json` |
| `helmchart/` | kit template chart renamed `neon-integrations-example`; `values.yaml` adapted: port 3000, `/healthz`-equivalent probes (NIEx has none yet: add a tiny `GET /healthz` route, the only app-code change), PVC for `data/`, `readOnlyRootFilesystem` off or `data/`+`logs/`+`/tmp` writable, route prefix `/` instead of only `/webhooks/neon/*` |
| `helmchart/values_sandbox-demorc.yaml` | sandbox layer: local image `neon-integrations-example:sandbox`, `pullPolicy: IfNotPresent`, no pull secret, `NODE_TLS_REJECT_UNAUTHORIZED=0`, host `neon-integrations-example-demorc.neon.test`, BO URL `https://neon-bo-demorc.neon.test`, plain Secrets (no CSI) |
| `scripts/sandbox-up.mjs` / `sandbox-down.mjs` | Node (cross-platform, kit rule). up: checks `kubectl`/`helm`/`docker`/context/Neon release, reads `.env.sandbox-<env>`, builds image into Rancher Desktop's Docker, `helm dependency build` with env creds (temp repo config), creates Secrets from the file, renders `config/neon-environments.json` into a Secret, `helm upgrade --install` to namespace `neon-integrations-example`, waits for rollout, prints URL and curl check. down: `helm uninstall`, namespace removed, `--purge` also drops the PVC |
| `docs/k8s-sandbox.md` | how to run, naming, troubleshooting |
| `.gitignore` | add `.env.sandbox-*` |
| `package.json` | `engines.node` `>=22.15`; scripts `sandbox:up` / `sandbox:down` |

Node 22: run the existing `npm test` under Node 22.22 (local) first; fix any dependency breakage before the image
build. `nodemon`/`--env-file` already work on 22.

## Verification (step 1 done when)

- `npm test` passes on Node 22.
- `helm template`/`lint` clean for the sandbox layer.
- `sandbox-up.mjs --neon demorc` ends with a Ready pod; `curl -k https://neon-integrations-example-demorc.neon.test/healthz`
  returns 200; the UI index loads; a call that uses the Neon BO (e.g. a sites/workspace listing from a widget or
  `/utilities` endpoint) returns data from the sandbox.
- A Neon panel/widget URL pointing at the new host loads inside the sandbox Neon UI.
- `git log` on `k8s-sandbox` shows commits only; `git push` is never run without the user's explicit yes, and the
  push remote is `gitlab`.

## Left to the builder

Exact probe/route wiring for NIEx's endpoint auth (`apikey` header) vs. gateway route, PVC size, whether to keep
`readOnlyRootFilesystem` with explicit writable mounts, and how the gateway/hosts entry is reached on the user's
machine (same method as NIS: sudo port-forward 443 or Neon's own forward).

## Decisions by the user

- Namespace `neon-integrations-example`; Node 22; approach 1; changes only on a dedicated branch, committed to the
  new origin only.

## Calls I made (check these)

- Branch off `render-rc`; added remote `gitlab`, and set `branch.k8s-sandbox.pushRemote=gitlab`.
- Release name equals namespace; host `neon-integrations-example-demorc.neon.test`.
- Env translation instead of code change; one app-code change (`/healthz`).
- PVC for `data/` rather than ConfigMaps.
