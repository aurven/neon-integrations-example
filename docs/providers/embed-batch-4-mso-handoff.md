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
- Embed iframe `https://lottie.host/embed/{uuid}/{file}.{ext}`; no loop/autoplay settings in the component (optional `fit` only).
- iframe host `lottie.host`; no auth, no UA override.

## Later

LottieFiles page URLs (`lottiefiles.com/...`, `app.lottiefiles.com/...`) carry no uuid/file and need a resolver service.
