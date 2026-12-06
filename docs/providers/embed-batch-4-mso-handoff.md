# Embed providers batch 4 (LottieFiles) - MSO handoff

## Spike: endpoint probe (2026-12-06)

Run: `node scripts/provider-checks/probe-endpoints.mjs scripts/provider-checks/fixtures/embed-batch-4.json`
Sample assets (real, public; found in LottieFiles/dotlottie-web docs and web guides): `.json` `lottie.host/4c2a69ec-47c3-49ae-b296-8a4770ce5cf5/sl7OhHvAbk.json` (nm "SUN 2") and `9041c886-.../P6TBmQ9nvi.json`; `.lottie` `4db68bbd-.../IGmMCqhzpt.lottie` and `1dc6ac7b-.../zt7myBgb8M.lottie`.

| Check | Result |
|---|---|
| `lottie.host/{uuid}/{file}.json` | 200 `application/json`, Lottie JSON with top-level `nm`; same for browser UA and `Neon/1.0`; no CORS header |
| `lottie.host/{uuid}/{file}.lottie` | 200 `application/zip` (binary), both UAs |
| Same uuid/file with the other extension | 403 AccessDenied. An upload exists as EITHER `.json` OR `.lottie`, never both |
| `lottie.host/embed/{uuid}/{file}.json\|.lottie` | 200 `text/html`, no X-Frame-Options, CSP has no `frame-ancestors` (frameable); real animations confirmed |
| oEmbed `https://embed.lottiefiles.com/oembed?url=<embed url>` | 200 JSON for both extensions, both UAs, no auth; fields `provider_name` ("LottieFiles"), `html`, `width`, `height`; NO title/author. Answers 200 even for non-existent assets |
| `lottiefiles.com/oembed` | 404 (the working oEmbed host is `embed.lottiefiles.com`) |
| Embed `?loop=` / `?autoplay=` | NOT supported: page hardcodes `loop: true`, `autoplay: !prefers-reduced-motion`. Only `?fit=` (contain/cover/...) is reflected |

## Decisions for Task 2

- Info endpoint: the LottieFiles oEmbed (`domain embed.lottiefiles.com`), NOT the asset file: the asset is a zip for `.lottie` uploads and exists only for one extension, so `nm` is unusable generically.
- titlePath `provider_name` -> Neon title must be generic: `Lottie animation ${file}` (no `${source.nm}`).
- Embed iframe `https://lottie.host/embed/{uuid}/{file}.{ext}`; no loop/autoplay/fit settings (the iframe uses the player default; a `?fit=` on a pasted URL is matched but ignored). Later: optional Fit setting.
- iframe host `lottie.host`; no auth, no UA override.

## Providers shipped in batch 4

Neon URL proxy type: lottiefiles (content type WIDGET, `<widget-component>`).
Auth: none. Secret: none (public oEmbed, no key injected). No static headers, no User-Agent override.
Role: `PROVIDER_LOTTIEFILES` with `UPLOAD` for editors, plus `CONFIGURE` for the user running setup.

| Provider | Upstream domain | NeonApp route | BO route | Static headers | iframe host(s) for `appDomainsFrame` | Role |
|---|---|---|---|---|---|---|
| lottiefiles | embed.lottiefiles.com | `/neon/api/lottiefiles/*` | `/lottiefiles/*` | none | https://lottie.host | `PROVIDER_LOTTIEFILES` (`UPLOAD`, `CONFIGURE`) |

Folders: the type is registered in the base folder and in the standing `Interactive Components Library` folder (`createInteractiveComponentsFolders`).

Sandbox: route and `appDomainsFrame` origin were applied to the demorc `values-minimal.yaml` with
`node scripts/provider-checks/add-sandbox-providers.mjs <values.yaml> scripts/provider-checks/fixtures/embed-batch-4.json`
(idempotent, writes a `.bak`).

## Restart order

After the values change: `neon reload`, then restart Discovery, Contents, Directory, NeonApp (in that order), assign the role, then `neon applysetup`.
The provider catalog lives in the discovery-env configmap; without the Discovery restart env-setup fails with "providerName not deployed".

## Providers search facet

The Search "Providers" filter needs the `providers` entry in `queryPreferences.json`; check it is present, otherwise lottiefiles is not listed.

## Risks

- Info never validates existence: the oEmbed answers 200 for missing assets, so a link to a deleted animation still creates an object and the player shows its own error.
- Titles are generic (`Lottie animation <file>`): the oEmbed has no title and a `.lottie` upload is a zip with no readable name.
- The player always loops and autoplays (query params ignored), so the component has no loop/autoplay settings.

## Later

LottieFiles page URLs (`lottiefiles.com/...`, `app.lottiefiles.com/...`) carry no uuid/file and need a resolver service.
