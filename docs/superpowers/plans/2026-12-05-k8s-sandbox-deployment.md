# NIEx on Kubernetes (Neon sandbox) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run NIEx (unchanged Fastify app, Node 22) in the local Rancher Desktop Neon sandbox via `node scripts/sandbox-up.mjs --neon demorc`.

**Architecture:** Docker image built locally; Helm release from the kit's `em-generic-chart` wrapper (alias `generic-chart`) plus a sandbox values layer; a Node script creates the Secrets (including `/etc/secrets/neon-environments.json`, which `src/helpers/neon-env/registry.js` already reads first) and installs into namespace `neon-integrations-example`. Pure logic lives in a tested helper module; cluster calls are thin.

**Tech Stack:** Node 22, Fastify 4, `node --test`, Docker (Rancher Desktop socket `~/.rd/docker.sock`), Helm 3, kubectl, APISIX gateway.

**Spec:** `docs/superpowers/specs/2026-12-05-k8s-sandbox-deployment-design.md`

## Global Constraints

- All work on branch `k8s-sandbox`. Commit locally only. **Never `git push`, never touch remote `origin`** (GitHub). Push needs the user's explicit yes.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Node `>=22.15`; Docker base `node:22-alpine` with `BASE_IMAGE` build arg.
- Namespace and release `neon-integrations-example`; host `neon-integrations-example-demorc.neon.test`; image `neon-integrations-example:sandbox`, never pushed.
- Developer scripts are Node `.mjs`, not bash.
- No secret in git, image layers, chart values, docs, plans, or logs, and never write a secret value (not even a prefix) into any file. `ARTIFACTORY_USER`/`ARTIFACTORY_TOKEN` come from the environment only; helm repo config goes in a temp dir removed on exit. `.env.sandbox-*` git-ignored.
- `NODE_TLS_REJECT_UNAUTHORIZED=0` only in the sandbox values layer.
- Only app-code change allowed: `GET /healthz`. Fastify and `neon-bo-api*.js` stay as is.
- Chart dependency: `em-generic-chart` `1.2026.05-95855` from `https://artifactory.eidosmedia.sh/artifactory/helm-virtual` (reference copy unpacked at `/private/tmp/claude-503/s/052288802358/scratchpad/chart/em-generic-chart`; has `persistentVolumes:`, `secrets:`, `volumes:`; **no `hostAliases` found**).
- Kit template to copy: `/Users/aureliano.ventrella/Repos/neon-integration-kit/template` (`helmchart/`, `scripts/chart-test.mjs`). Pattern reference: `/Users/aureliano.ventrella/Repos/neon-import-server/scripts/sandbox-up.sh` (hostAliases/TLS logic near line 1255) and `docs/local-k8s-sandbox.md`.
- Cluster facts: context `rancher-desktop`; Neon release/namespace `demorc`; gateway Service `apisix/apisix-gateway` (read its ClusterIP at run time); Neon hosts `neon-bo-demorc.neon.test`, `neon-app-demorc.neon.test`, `neon-fo-demorc.neon.test` resolve to 127.0.0.1 on the host, so **inside a pod they must be pinned to the gateway ClusterIP**.
- Sandbox secrets: `/Users/aureliano.ventrella/Repos/neon-integration-kit/.env.sandbox-demorc` (keys `NEON_BO_URL`, `NEON_BO_API_KEY`, `NEON_USER_API_KEY`, `NEON_SERVICE_USER_ID`, `NEON_WEBHOOK_SECRET`). Copy to repo root as `.env.sandbox-demorc` (mode 600). Never print values.

## Review Focus

- Missing prerequisite (no docker socket, helm absent, wrong kube context, Neon release absent, env file absent, Artifactory vars unset): script exits non-zero before changing anything, naming the missing item.
- Re-running `sandbox-up` on an existing release is idempotent (upgrade, no duplicate Secrets, PVC kept).
- `sandbox-down` without `--purge` keeps the PVC (`data/`); with `--purge` removes it.
- Env file with quotes/blank lines/comments parses correctly (`NEON_USER_API_KEY` is quoted in the real file).
- Image contains no `.env*`, `ssl/`, `config/neon-environments.json`, `.git`.

---

### Task 1: Node 22 baseline and ignore files

**Files:**
- Modify: `package.json` (`engines.node` -> `">=22.15"`; add scripts `sandbox:up`, `sandbox:down`), `.gitignore` (add `.env.sandbox-*`, `.sandbox-values/`), `AGENTS.md`/`CLAUDE.md` only if they state Node 20
- Create: `.dockerignore`

**Interfaces:** Produces `npm run sandbox:up` -> `node scripts/sandbox-up.mjs`, `npm run sandbox:down` -> `node scripts/sandbox-down.mjs`.

- [ ] **Step 1:** Run `node -v` (expect v22.x) then `npm ci && npm test`. Expected: all pass. If any dependency breaks on 22, fix minimally (bump that dependency) and note it in the commit body.
- [ ] **Step 2:** Edit `package.json`, `.gitignore`. `.dockerignore` excludes: `.env*`, `ssl/`, `node_modules`, `logs`, `.git`, `.worktrees`, `.claude`, `.superpowers`, `.codex`, `.agents`, `config/neon-environments.json`, `docs`, `test`, `.sandbox-values`.
- [ ] **Step 3:** Verify `git check-ignore -v .env.sandbox-demorc` prints a rule and `npm test` still passes.
- [ ] **Step 4:** Commit `chore(k8s): node 22 engines, sandbox ignore rules`.

### Task 2: `GET /healthz`

**Files:**
- Create: `src/requestHandlers/health.js` exporting `registerHealth(fastify)`; `test/health.test.js`
- Modify: `server.js` (register it next to other handlers, before `listen`)

**Interfaces:** Produces `GET /healthz` -> 200 `{"status":"ok"}`, no auth, no Neon call.

- [ ] **Step 1:** Write `test/health.test.js` (node:test): build `require('fastify')()`, call `registerHealth`, `inject({method:'GET',url:'/healthz'})`; assert `statusCode === 200` and `JSON.parse(body).status === 'ok'`; second test asserts a request with no `apikey` header/cookie still gets 200.
- [ ] **Step 2:** Run `node --test test/health.test.js`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement `registerHealth(fastify)`; wire into `server.js`; add `test/health.test.js` to the `npm test` script list.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(k8s): add /healthz`.

### Task 3: Dockerfile and local image smoke test

**Files:** Create `Dockerfile`.

**Interfaces:** Produces image `neon-integrations-example:sandbox`, listens on `PORT` (default 3000), HTTP only (no `ssl/` in image), runs as uid 1001, working dir `/app`, writable `/app/data`, `/app/logs`, `/app/config`.

- [ ] **Step 1:** Write multi-stage `Dockerfile`: `ARG BASE_IMAGE=node:22-alpine`; builder: `npm ci`, then `npm run build:css` and the React widget build (find the existing script that fills `public/js/react`, e.g. in `src/react-widgets`; run it) so `public/` is complete; runner: `npm ci --omit=dev`, copy app + built `public/`, `RUN mkdir -p data logs config && chown -R 1001:1001 data logs config`, `USER 1001`, `EXPOSE 3000`, `ENV PORT=3000 HOST=0.0.0.0`, `CMD ["node","server.js"]`. Registry credentials, if ever needed, via BuildKit secret, not ARG.
- [ ] **Step 2:** Build: `DOCKER_HOST=unix://$HOME/.rd/docker.sock docker build -t neon-integrations-example:sandbox .`. Expected: success.
- [ ] **Step 3:** Smoke: `docker run --rm -d -p 13000:3000 --name niex-smoke neon-integrations-example:sandbox`, `curl -fs localhost:13000/healthz` -> `{"status":"ok"}`, `curl -fs localhost:13000/ | head` returns HTML; check logs show "running in HTTP mode"; stop container. The app must start with no `neon-environments.json` (registry logs a warning only); if it crashes, report and fix minimally in a separate commit.
- [ ] **Step 4:** Verify exclusions: `docker run --rm --entrypoint sh neon-integrations-example:sandbox -c 'ls -a /app; test ! -e /app/ssl && test ! -e /app/.env'` exits 0.
- [ ] **Step 5:** Commit `feat(k8s): dockerfile (node 22)`.

### Task 4: Helm chart and sandbox values layer

**Files:**
- Create: `helmchart/Chart.yaml`, `helmchart/values.yaml`, `helmchart/values_sandbox-demorc.yaml` (copied from kit template then adapted), `scripts/chart-test.mjs` (adapted from the kit's)
- Modify: `package.json` (`chart:test` script)

**Interfaces:** Consumes image from Task 3 and `/healthz` from Task 2. Produces chart `neon-integrations-example` with the Secrets it expects pre-created in the namespace: `neon-integrations-example-secrets` (keys `NEON_EXT_APIKEY`, `NEON_BO_API_KEY`, `NEON_USER_API_KEY`) and `neon-integrations-example-envs` (key `neon-environments.json`, mounted at `/etc/secrets/neon-environments.json`).

- [ ] **Step 1:** Copy the kit's `template/helmchart`, replace `__INTEGRATION_NAME__` with `neon-integrations-example` and `__CUSTOMER__` with `eidosmedia`. Keep the base layer Kubox-shaped; the sandbox layer must disable the AWS Secrets Manager block (`awsSecrets: {}`); verify with `helm template` that the sandbox layer renders no SecretProviderClass.
- [ ] **Step 2:** Adapt `values.yaml`: port 3000, probes `GET /healthz`, route paths `/*` (all methods) on host `neon-integrations-example.example.invalid`, `persistentVolumes.niex-data` (`mountPath: /app/data`, 1Gi), writable `/app/logs`, `/app/config` and `/tmp` via emptyDir, `readOnlyRootFilesystem: true` kept only if every written path is a mount; otherwise set false with a comment. Env: `NEON_EXT_APIKEY` from the Secret, `PORT=3000`, `HOST=0.0.0.0`; ConfigMap carries non-secret settings. The `neon-integrations-example-envs` Secret mounts at `/etc/secrets`. Resources: 100m/256Mi requests, 1 CPU/512Mi limits.
- [ ] **Step 3:** Pod must resolve `neon-*-demorc.neon.test` to the gateway ClusterIP. Check the reference chart's `templates/workload.yaml` for any hostAliases-capable key (`grep -rn -i hostalias`). If absent, use a `helm --post-renderer`: `scripts/sandbox/post-render.mjs` reads manifests from stdin, injects `spec.template.spec.hostAliases` into the Deployment, writes to stdout; `ip` comes from env `SANDBOX_GATEWAY_IP`, hostnames from `SANDBOX_NEON_HOSTS` (comma separated). Pointing URLs at the in-cluster gateway Service is NOT acceptable (Host-based routing). Document the choice in the layer header. Unit-test it in Task 5.
- [ ] **Step 4:** `values_sandbox-demorc.yaml`: image `neon-integrations-example:sandbox`, `pullPolicy: IfNotPresent`, `imagePullSecrets: []`, `NODE_TLS_REJECT_UNAUTHORIZED: "0"` in env, `awsSecrets: {}`, APISIX route host `neon-integrations-example-demorc.neon.test`, header comment: sandbox only, never a Kubox layer.
- [ ] **Step 5:** Adapt `chart-test.mjs` so it renders the chart directly (name already valid); assertions: Deployment present, one `neon-integrations-example` container with image `neon-integrations-example:sandbox` in the sandbox layer, probes hit `/healthz`, PVC rendered, env `NODE_TLS_REJECT_UNAUTHORIZED` present in sandbox layer and **absent** in base `values.yaml` render, no SecretProviderClass in sandbox layer, ApisixRoute host equals the sandbox host.
- [ ] **Step 6:** Add the helm repo into a temp config using env credentials (`--password-stdin`), `helm dependency build helmchart`, then `npm run chart:test`. Expected: pass. Git-ignore `helmchart/charts/*.tgz`; decide on `Chart.lock` like NIS (commit it).
- [ ] **Step 7:** Commit `feat(k8s): helm chart and demorc sandbox layer`.

### Task 5: Sandbox library, tests and scripts

**Files:**
- Create: `scripts/sandbox/lib.mjs`, `scripts/sandbox/lib.test.mjs`, `scripts/sandbox/post-render.mjs` (if Task 4 step 3 needed it), `scripts/sandbox-up.mjs`, `scripts/sandbox-down.mjs`
- Modify: `package.json` (`test` script also runs `node --test scripts/sandbox/*.test.mjs`)

**Interfaces (Produces, all in `lib.mjs`, ESM named exports):**
- `parseEnvFile(text: string): Record<string,string>`: `KEY=VALUE` lines, `#` comments, blank lines, optional single/double quotes stripped.
- `buildEnvironmentsJson(env: Record<string,string>, opts: {envId: string, extApiKey: string, niexHost: string, appUrl: string}): object`: registry document `{version:1, adminApiKey, environments:[{id, label, default:true, hosts:[niexHost, hostname of appUrl], extApiKey, neon:{insecureTls:true, app:{url:appUrl}, bo:{url: env.NEON_BO_URL, apiKey: env.NEON_BO_API_KEY, userApiKey: env.NEON_USER_API_KEY}}}]}`; must pass the validation in `src/helpers/neon-env/registry.js` (test by writing it to a temp file and loading it through that module's loader; read its exports first). Check what `neon.bo.url` NIEx expects (the example file shows a `/api` suffix, the sandbox var does not) by reading how `neon-bo-api*.js` builds URLs, and encode the right form.
- `buildSecretManifests(opts): object[]`: the two Secrets from Task 4 interfaces (`stringData`), namespace `neon-integrations-example`.
- `injectHostAliases(manifestsYaml: string, ip: string, hostnames: string[]): string` (post-render logic, only if needed).
- `checkPrereqs(deps: {which(cmd):boolean, exists(path):boolean, env: object, kubeContext: string|null, helmReleaseExists(ns,name):boolean}): string[]` returns a list of problems (empty = ok): missing `kubectl`/`helm`/`docker`, docker socket absent, context not `rancher-desktop`, Neon release `<env>` missing, env file missing, `ARTIFACTORY_USER`/`ARTIFACTORY_TOKEN` unset.

CLI: `sandbox-up.mjs --neon <env> [--rebuild]`, `sandbox-down.mjs --neon <env> [--purge]`; env default from `NIEX_NEON_ENV`; extApiKey generated once with `crypto.randomBytes(24).toString('hex')` and persisted in git-ignored `.sandbox-values/ext-apikey` (reused on reruns).

- [ ] **Step 1:** Write `lib.test.mjs` first: (a) `parseEnvFile` handles quoted values, comments, blanks (use synthetic values, never the real keys); (b) `buildEnvironmentsJson` output loads without errors via the registry loader and yields env id `demorc`, with both hosts; (c) `checkPrereqs` returns one message per missing item and `[]` when all present, and never includes secret values; (d) `buildSecretManifests` has exactly the two names/keys from Task 4; (e) `injectHostAliases` adds `hostAliases` to the Deployment only and is idempotent.
- [ ] **Step 2:** Run `node --test scripts/sandbox/lib.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement `lib.mjs` to pass.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Implement `sandbox-up.mjs`: parse args; `checkPrereqs` (exit 1 listing all problems, nothing changed); read env file `.env.sandbox-<env>` (if absent print the exact `cp` command from the kit path); resolve gateway ClusterIP via `kubectl -n apisix get svc apisix-gateway -o jsonpath={.spec.clusterIP}`; build image (skip if exists unless `--rebuild`) with `DOCKER_HOST=unix://$HOME/.rd/docker.sock`; temp dir for `HELM_REPOSITORY_CONFIG`/`HELM_REPOSITORY_CACHE`, `helm repo add` with `--password-stdin`, `helm dependency build helmchart`, remove temp dir in `finally`; create namespace; `kubectl apply` the Secrets (stdin, no files); `helm upgrade --install neon-integrations-example helmchart -n neon-integrations-example -f helmchart/values_sandbox-demorc.yaml --wait --timeout 5m` (with `--post-renderer` if Task 4 chose it); print the host URL, where the extApiKey is stored, and the same hosts/port-forward note NIS prints. Never log secret values.
- [ ] **Step 6:** Implement `sandbox-down.mjs`: `helm uninstall`, delete Secrets; `--purge` also deletes the PVC and namespace. Without `--purge` the PVC stays and the message says so.
- [ ] **Step 7:** `node scripts/sandbox-up.mjs --help` and a negative run (`ARTIFACTORY_TOKEN` unset in a subshell) must exit non-zero listing the problem and change nothing (`kubectl get ns neon-integrations-example` still NotFound).
- [ ] **Step 8:** Commit `feat(k8s): sandbox up/down scripts`.

### Task 6: Live deployment, verification and docs

**Files:** Create `docs/k8s-sandbox.md`; modify `README.md` (one-paragraph pointer), `.claude/CLAUDE.md` (Commands: sandbox up/down line).

- [ ] **Step 1:** `cp /Users/aureliano.ventrella/Repos/neon-integration-kit/.env.sandbox-demorc ./.env.sandbox-demorc && chmod 600 .env.sandbox-demorc`; confirm `git status` does not list it.
- [ ] **Step 2:** `node scripts/sandbox-up.mjs --neon demorc`. Expected: Helm release deployed, pod Ready (`kubectl -n neon-integrations-example get pods`).
- [ ] **Step 3:** Verify: pod logs show registry loaded env `demorc` with no warnings about invalid entries; `curl -k --resolve neon-integrations-example-demorc.neon.test:443:127.0.0.1 https://neon-integrations-example-demorc.neon.test/healthz` -> 200 (if port 443 is not forwarded, use `kubectl port-forward` and say so); UI index returns HTML; run one read-only authenticated endpoint that calls the Neon BO (find one via `server.js` / `src/requestHandlers/neon-config.js`) with the generated ext apikey and confirm data from the sandbox; if it fails on TLS or DNS, diagnose with `kubectl exec ... -- node -e` fetching the BO URL and fix the layer/post-renderer, not the app. Do not print the apikey in any output you keep.
- [ ] **Step 4:** Rerun `sandbox-up` (idempotent, still Ready). `sandbox-down` then `sandbox-up` again: `data/` PVC content survives (write a marker file via `kubectl exec`, check after the cycle).
- [ ] **Step 5:** Write `docs/k8s-sandbox.md` (prereqs, commands, naming table, hosts access, troubleshooting incl. `fetch failed`/ECONNREFUSED 127.0.0.1, how this maps to later Kubox layers and later Hono/SDK steps). Add README/CLAUDE.md pointers.
- [ ] **Step 6:** `npm test`, `npm run chart:test`; `git status --short` shows only intended files. Secret leak check without writing secrets anywhere: in a shell, read the values of `NEON_BO_API_KEY`, `NEON_USER_API_KEY`, `NEON_WEBHOOK_SECRET` from `.env.sandbox-demorc` into variables and run `git grep -n -I -F -e "$V1" -e "$V2" -e "$V3"` (and the same over `git log -p` for the branch); expect no output, and do not echo the variables.
- [ ] **Step 7:** Commit `docs(k8s): sandbox deployment guide`. Do **not** push.
