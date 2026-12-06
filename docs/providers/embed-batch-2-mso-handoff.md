# Embed providers batch 2 - MSO handoff

## Spike: endpoint probe (2026-12-06)

Run: `node scripts/provider-checks/probe-endpoints.mjs scripts/provider-checks/fixtures/embed-batch-2.json`
(first positive fixture case per provider; sample URLs are real public items, unchecked against live Neon).

| Provider | info | iframe | decision |
|---|---|---|---|
| flourishchart | PASS (`provider_name`; oEmbed has no `title`, generic title) | PASS | go |
| datawrapper | PASS (`title`, no token needed) | PASS | go |
| infogram | PASS (`title`) | PASS | go |
| thinglink | PASS (`provider_name` only; oEmbed has no `title`, generic title) | PASS | go |
| documentcloud | FAIL (HTTP 403 "Access blocked", also with browser UA) | FAIL (HTTP 403 on `embed.documentcloud.org`) | Later |
| scribd | PASS (`title`; needs a non-browser User-Agent, browser UAs get an HTML shell) | PASS | go |
| issuu | PASS (`title`) | PASS | go |

Notes:
- ThingLink oEmbed (`/api/oembed`) returns an iframe at `/card/{id}`; the planned `/view/scene/{id}` also loads (200).
- Scribd: the probe sets `probeUserAgent` for scribd. Measured upstream: Scribd returns JSON only for non-Mozilla UAs (Java/21, Apache-HttpClient, Neon/1.0) and an HTML shell for any Mozilla UA, so the route sets a static `User-Agent: Neon/1.0` header (see below).
- Issuu: oEmbed answers 404 for some documents (a removed one); use a live doc.

## Later

- **DocumentCloud**: `api.www.documentcloud.org` and `embed.documentcloud.org` return 403 "Access blocked" to scripted clients from this machine, including with a browser User-Agent. Re-test from the cluster or with an API token before building; its plan task (Task 6) is skipped for now.
- DocumentCloud's fixture entry and cases were removed from `embed-batch-2.json`; re-add them from git history (commit 3b28ebd) when it returns.

## Providers shipped in batch 2

Neon URL proxy types: flourishchart (Neon provider `flourish`), datawrapper, infogram, thinglink, scribd, issuu.
Auth: none. Secret: none (public oEmbed endpoints, no key injected; Datawrapper needs no token).
Role for each: `PROVIDER_<NAME>` with `UPLOAD` for editors, plus `CONFIGURE` for the user running setup (`PROVIDER_FLOURISH` already exists).

| Provider | Upstream domain | NeonApp route | BO route | Static headers | iframe host(s) for `appDomainsFrame` | Role |
|---|---|---|---|---|---|---|
| flourish (type flourishchart) | app.flourish.studio (changes from flo.uri.sh) | `/neon/api/flourish/*` | `/flourish/*` | none | https://flo.uri.sh (must be present) | `PROVIDER_FLOURISH` (existing) |
| datawrapper | api.datawrapper.de | `/neon/api/datawrapper/*` | `/datawrapper/*` | none | https://datawrapper.dwcdn.net | `PROVIDER_DATAWRAPPER` (`UPLOAD`, `CONFIGURE`) |
| infogram | infogram.com | `/neon/api/infogram/*` | `/infogram/*` | none | https://e.infogram.com | `PROVIDER_INFOGRAM` (`UPLOAD`, `CONFIGURE`) |
| thinglink | www.thinglink.com | `/neon/api/thinglink/*` | `/thinglink/*` | none | https://www.thinglink.com | `PROVIDER_THINGLINK` (`UPLOAD`, `CONFIGURE`) |
| scribd | www.scribd.com | `/neon/api/scribd/*` | `/scribd/*` | `User-Agent: Neon/1.0` | https://www.scribd.com | `PROVIDER_SCRIBD` (`UPLOAD`, `CONFIGURE`) |
| issuu | issuu.com | `/neon/api/issuu/*` | `/issuu/*` | none | https://e.issuu.com | `PROVIDER_ISSUU` (`UPLOAD`, `CONFIGURE`) |

Static header: Scribd's oEmbed returns an HTML shell to browser User-Agents, so the route sets `headers.set.User-Agent: "Neon/1.0"` (non-secret) next to `X-Neon-Provider`. Issuu's oEmbed rejects curl's default UA but returns JSON for Java/21, Apache-HttpClient, Neon/1.0-style and browser UAs, so no override is needed there.

Flourish: the existing provider's `domain` changes from `flo.uri.sh` to `app.flourish.studio` (oEmbed lives there); `flo.uri.sh` stays in `appDomainsFrame` because the embed iframe is served from it. Objects created before this batch should still render.

Sandbox: routes, the Flourish domain change and `appDomainsFrame` origins were applied to the demorc `values-minimal.yaml` (the scribd `User-Agent: Neon/1.0` header was added by the controller, equivalent to the fixture `headers` field) with
`node scripts/provider-checks/add-sandbox-providers.mjs <values.yaml> scripts/provider-checks/fixtures/embed-batch-2.json`
(idempotent, writes a `.bak`; a fixture `headers` field adds static headers only to newly created blocks).

## Restart order

After the values change: `neon reload`, then restart Discovery, Contents, Directory, NeonApp (in that order), assign roles, then `neon applysetup`.
The provider catalog lives in the discovery-env configmap; without the Discovery restart env-setup fails with "providerName not deployed".

## Providers search facet

The Search "Providers" filter needs the `providers` entry in `queryPreferences.json`; check it is present, otherwise the new providers are not listed.

## Caveats (shipped)

- **Flourish**: oEmbed has no title; generic title `Flourish visualisation <id>` (or story).
- **ThingLink**: oEmbed has no title; generic title `ThingLink Scene <sceneId>`.
- **Scribd**: title requires the `User-Agent: Neon/1.0` header (see above).
