# Local Kubernetes sandbox (Rancher Desktop)

Runs NIEx (neon-integrations-example) in the local Rancher Desktop Kubernetes cluster as a **guest of an already running Neon sandbox**: it is served by Neon's APISIX gateway under `https://neon-integrations-example-<env>.neon.test` and talks to that sandbox's backoffice (BO). Nothing is created, changed or restarted in the Neon release or its namespace.

This is **sandbox only**. `helmchart/values_sandbox-demorc.yaml` is not a Kubox layer and must never be deployed to a real cluster. For day-to-day development use `npm run dev`.

## Prerequisites

- Rancher Desktop with Kubernetes enabled (kubectl context `rancher-desktop`); the scripts point Docker at `~/.rd/docker.sock`.
- `kubectl`, `helm` (4.x), `docker`, `node` (>= 22.15) on your `PATH`.
- A running Neon sandbox (Helm release `<env>` in namespace `<env>`, for example `demorc`) and its gateway `apisix/apisix-gateway`.
- `ARTIFACTORY_USER` and `ARTIFACTORY_TOKEN` in the environment (used only to pull the `em-generic-chart` dependency; never stored).
- The sandbox env file from the integration kit (`NEON_BO_URL`, `NEON_BO_API_KEY`, `NEON_USER_API_KEY`).

## Quick start

```bash
cp ../neon-integration-kit/.env.sandbox-demorc ./.env.sandbox-demorc && chmod 600 .env.sandbox-demorc
npm run sandbox:up -- --neon demorc          # first run builds the image (a few minutes)
npm run sandbox:down -- --neon demorc        # remove, keeps the data PVC
npm run sandbox:down -- --neon demorc --purge  # also delete the PVC and the namespace
```

`--neon <env>` can be replaced by `NIEX_NEON_ENV=<env>`. `--rebuild` rebuilds the image. `.env.sandbox-demorc` and `.sandbox-values/` are git-ignored; their values are never printed.

## Naming

For Neon environment `<env>` (for example `demorc`):

| Item | Value |
|---|---|
| Namespace | `neon-integrations-example` |
| Deployment / Service / PVC | `neon-integrations-example` / `neon-integrations-example` / `niex-data` |
| Secrets | `neon-integrations-example-secrets`, `neon-integrations-example-envs` |
| Host | `neon-integrations-example-<env>.neon.test` |
| BO / app URL used by NIEx | `https://neon-bo-<env>.neon.test` / `https://neon-app-<env>.neon.test` |
| Image | `neon-integrations-example:sandbox` (built locally, never pushed) |
| Env file | `.env.sandbox-<env>` (repo root, mode 600, git-ignored) |
| Service keys | Third-party keys (Bluesky, Pexels, Transistor, ...) are read from the repo `.env` (the same file as local dev): only variable names listed in `src/helpers/neon-env/services.js` are copied, into the Secret `neon-integrations-example-services` (loaded with `envFrom`, optional). Only their count is printed. |
| Generated keys | `.sandbox-values/ext-apikey` (header `apikey`, bound to the env) and `.sandbox-values/admin-apikey`, mode 600 |

## How Neon calls reach the BO

Neon's gateway routes by Host header, so `neon-bo-<env>.neon.test` must resolve to the gateway, not to 127.0.0.1 and not to an in-cluster Service. The `em-generic-chart` has no `hostAliases` key, so the post-renderer `scripts/sandbox/post-render.mjs` adds `hostAliases` to the Deployment mapping `neon-bo-`, `neon-app-` and `neon-fo-<env>.neon.test` to the **ClusterIP** of `apisix/apisix-gateway` (read at deploy time). The gateway uses a self-signed certificate, so the sandbox layer sets `NODE_TLS_REJECT_UNAUTHORIZED=0`. This is for the sandbox only; the base `values.yaml` does not set it.

`neon-environments.json` (Secret `neon-integrations-example-envs`, mounted at `/etc/secrets`) holds `neon.bo.url` without an `/api` suffix, because NIEx appends API paths itself. The startup fetch of content types, workflows and workfolders from the BO confirms the form.

## Reaching the app

Neon's own sandbox usually already forwards the gateway on `127.0.0.1:443` (an `ssh` listener). Check with `lsof -nP -iTCP:443 -sTCP:LISTEN`. Then, without `sudo` and without touching `/etc/hosts`:

```bash
H=neon-integrations-example-demorc.neon.test
curl -k --resolve $H:443:127.0.0.1 https://$H/healthz
curl -k --resolve $H:443:127.0.0.1 -H "apikey: $(cat .sandbox-values/ext-apikey)" https://$H/neon/config
```

This goes through the gateway and the ApisixRoute. The gateway's LoadBalancer external IP may not be reachable from the host ("Network is unreachable"), so it is not used. For a browser, add `127.0.0.1 <host>` to `/etc/hosts` (the scripts never edit it). Only as a fallback, if nothing listens on 443, run `sudo kubectl port-forward -n apisix service/apisix-gateway 443:443` (the same hint `sandbox-up` prints). As a last resort bypass the gateway (the ApisixRoute is then not exercised):

```bash
kubectl port-forward -n neon-integrations-example svc/neon-integrations-example 13001:3000
curl http://127.0.0.1:13001/healthz
```

## Data persistence

`/app/data` is the PVC `niex-data` (1Gi, storage class `local-path`, `fsGroup` makes it writable by uid 1001). The `local-path` class uses `WaitForFirstConsumer`, so the PVC stays `Pending` until the pod is scheduled; that is normal. `logs`, `config`, `imports`, `tmp` and `apptmp` (`/app/tmp`) are writable emptyDir mounts (the image root filesystem is read-only). `/app/config` is an emptyDir: UI writes to `config/neon-environments.json` are lost on restart and ignored anyway, because `/etc/secrets/neon-environments.json` is read first.

**Seeding:** the PVC hides the image's `data/`, so the image keeps a copy in `/app/data-seed` and `scripts/docker-seed-start.sh` (the container command) copies files missing from `/app/data` at every start, never overwriting existing ones. Tracked defaults such as `data/tag-manager/*.json` therefore appear on a fresh PVC; edits survive restarts. To get new seed files after a change, they are copied on the next start; to reset everything use `--purge`. `sandbox-down` keeps the PVC, so data survives a down/up cycle (checked with a marker file); `--purge` deletes the PVC and the namespace. The generated keys in `.sandbox-values/` are kept either way.

## How the deploy works (and why)

```
helm upgrade --install neon-integrations-example helmchart -n neon-integrations-example \
  -f helmchart/values_sandbox-demorc.yaml --post-renderer niex-hostaliases --take-ownership
```

Same pattern as NIS: a real Helm release (`helm -n neon-integrations-example status neon-integrations-example`). helm 4 accepts only a post-renderer **plugin**, so `sandbox-up` writes a throwaway plugin (`niex-hostaliases`) into a temp dir, points `HELM_PLUGINS` at it for that one call and removes it afterwards; nothing is installed in your Helm. The plugin runs `scripts/sandbox/post-render.mjs`, which adds `hostAliases` to the Deployment and marks the PVC `helm.sh/resource-policy: keep` (so `helm uninstall` keeps the data). `--take-ownership` lets Helm adopt resources created by the earlier kubectl-apply deploy. `sandbox-down` runs `helm uninstall` (and still sweeps by label for a leftover of the old deploy).

The two Secrets are created before Helm, from stdin, never from files in the chart, with a **server-side apply** (`kubectl apply --server-side`): no `last-applied-configuration` annotation keeps a plaintext copy of the values (`sandbox-up` also strips one left by an older client-side apply). The sandbox layer also sets `nodeWorkload: ""` because the Rancher Desktop node has no `eidosmedia.com/workload` label (the chart would otherwise require it and the pod stays `Pending`).

Right after `up`, the gateway may answer `503` on the new host for a few seconds while APISIX picks up the route; retry.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Logs show `fetch failed` / `ECONNREFUSED 127.0.0.1` for the BO | The BO host resolves to localhost inside the pod: hostAliases missing or wrong. Rerun `sandbox-up` (it re-reads the gateway ClusterIP) and check `kubectl -n neon-integrations-example get pod -o jsonpath='{.items[0].spec.hostAliases}'`. |
| Pod `Pending`, PVC `Pending` | PVC waits for the first consumer; look at the pod: `kubectl -n neon-integrations-example describe pod` (e.g. node affinity, see above). |
| `ImagePullBackOff` / `ErrImageNeverPull` | The image is not built locally: `npm run sandbox:up -- --neon demorc --rebuild`. Use the Rancher Desktop docker socket (`~/.rd/docker.sock`). |
| `helm repo add` / `dependency build` fails | Check `ARTIFACTORY_USER` / `ARTIFACTORY_TOKEN`. |
| Registry skips the env | NIEx ignores an env whose ext key equals the admin key; the scripts generate two separate keys. |
| 401 from the app | Send the key in the `apikey` header (or `?apikey=`); use `.sandbox-values/ext-apikey`. |

## Relation to later work (non-goals now)

- Kubox: this mirrors the shape of the real layers (`values.yaml` base, `values_*.yaml` overrides, Secrets `...-secrets` and `...-envs` expected to exist). A later Kubox layer replaces the sandbox layer and the script-created Secrets (AWS Secrets Manager), and drops hostAliases and the TLS override.
- The planned Hono / SDK migration is a separate, later step; nothing here depends on it.

## Known limitations

- The route host in `values_sandbox-demorc.yaml` is hardcoded to `demorc`; another env needs another values layer.
- The Guardian import and similar jobs write only to the mounted writable directories (`data`, `logs`, `config`, `imports`, `tmp`); the root filesystem is read-only.
