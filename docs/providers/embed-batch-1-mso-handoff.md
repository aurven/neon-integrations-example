# Embed providers batch 1 - MSO handoff

## Spike: endpoint probe (2026-12-06)

Run: `node scripts/provider-checks/probe-endpoints.mjs scripts/provider-checks/fixtures/embed-batch-1.json`
(first positive fixture case per provider; fixtures are unchecked candidates).

| Provider | info | iframe | decision |
|---|---|---|---|
| vimeo | PASS (`title`) | PASS | go |
| tiktok | FAIL (oEmbed returns 200 JSON but no `title` field) | PASS | shipped, generic title (see Caveats) |
| spotify | PASS (`title`) | PASS | go |
| soundcloud | PASS (`title`) | PASS | go |
| applepodcasts | FAIL (episode-id lookup returns 0 results); show lookup `lookup?id={showId}` PASS (`results.0.collectionName`) | PASS (`frame-ancestors 'self' https: http:`) | shipped, generic title (see Caveats) |

## Providers shipped in batch 1

All five are Neon URL proxy types. Auth: none. Secret: none (public oEmbed / lookup endpoints, no key injected).
Role for each: `PROVIDER_<NAME>` with `UPLOAD` for editors, plus `CONFIGURE` for the user running setup. Order after the values change: reload, restart Directory and NeonApp, assign roles, then `neon applysetup`.

| Provider | Upstream domain | NeonApp route | BO route | iframe host(s) for `appDomainsFrame` | Role |
|---|---|---|---|---|---|
| vimeo | vimeo.com | `/neon/api/vimeo/*` | `/vimeo/*` | https://player.vimeo.com | `PROVIDER_VIMEO` (`UPLOAD`) |
| tiktok | www.tiktok.com | `/neon/api/tiktok/*` | `/tiktok/*` | https://www.tiktok.com | `PROVIDER_TIKTOK` (`UPLOAD`) |
| spotify | open.spotify.com | `/neon/api/spotify/*` | `/spotify/*` | https://open.spotify.com | `PROVIDER_SPOTIFY` (`UPLOAD`) |
| soundcloud | soundcloud.com | `/neon/api/soundcloud/*` | `/soundcloud/*` | https://w.soundcloud.com | `PROVIDER_SOUNDCLOUD` (`UPLOAD`) |
| applepodcasts | itunes.apple.com | `/neon/api/applepodcasts/*` | `/applepodcasts/*` | https://embed.podcasts.apple.com | `PROVIDER_APPLEPODCASTS` (`UPLOAD`) |

Sandbox: routes and `appDomainsFrame` origins were added to the demorc `values-minimal.yaml` (the live sandbox file) with
`node scripts/provider-checks/add-sandbox-providers.mjs <values.yaml> scripts/provider-checks/fixtures/embed-batch-1.json`
(idempotent, writes a `.bak`). Applying them to the cluster (`neon reload`, `neon applysetup`) is a separate step.

## Caveats (shipped)

- **TikTok**: the oEmbed endpoint returns no title. The Neon object title is generic: `TikTok video <videoId>`. The endpoint also answers 200 for non-existent video ids, so it does not validate the video.
- **Apple Podcasts**: the iTunes lookup cannot resolve a single episode id. The info call is the show lookup `https://itunes.apple.com/lookup?id=<showId>` and the Neon title is generic: `Apple Podcasts episode <episodeId>`.

## Later

Out of scope for batch 1; these URL forms must match no type:

- Short / redirect links: vm.tiktok.com, spotify.link, on.soundcloud.com.
- Vimeo unlisted videos (`/{id}/{hash}`).
- SoundCloud sets (`/sets/`) and secret links.
- Apple Podcasts show-only URLs (without `?i=`).
