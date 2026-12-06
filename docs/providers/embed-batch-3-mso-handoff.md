# Embed providers batch 3 (social) - MSO handoff

## Spike: endpoint probe (2026-12-06)

Run: `node scripts/provider-checks/probe-endpoints.mjs scripts/provider-checks/fixtures/embed-batch-3.json`
(first positive fixture case per provider; sample URLs are real public posts, unchecked against live Neon).
Sample posts: X `NASA/status/1896614250543522043`; Instagram `p/ChDathNIIdh` (a NASA video, served as `/tv/`); Facebook post `NASA/posts/pfbid02p2BAN...` and video `NASA/videos/1778846712474114`; Threads `@nasa/post/Dfc_lfaAgnE`; Bluesky `nasa.gov.web.brid.gy/post/3mv2gsxc3nkd2` (NASA's own Bluesky account was not found; this is the bridged NASA mirror); Reddit `r/funny/comments/1abc23`.

| Provider | info | iframe | UA notes | decision |
|---|---|---|---|---|
| x | PASS (`author_name`) via `publish.x.com` | PASS | browser UA and `Neon/1.0` both 200 | go |
| instagram | PASS without token (`provider_name` only) | PASS | both UAs work | go |
| facebook | PASS without token for `oembed_post` and `oembed_video` (`provider_name` only) | PASS (post.php and video.php) | both UAs work | go |
| threads | PASS without token (`provider_name` only) | PASS | both UAs work | go |
| bluesky | PASS (`thread.post.author.did` and `displayName` present) | PASS | both UAs work | go |
| reddit | PASS without credentials (`title`, `author_name`) | PASS (`frame-ancestors *`) | both UAs work | go (see risk) |

No provider needs a User-Agent override at the gateway.

## Corrections to the plan values

- **X**: the host is `publish.x.com` (200 JSON). `publish.twitter.com` answers 301 to `publish.x.com`; use `publish.x.com` as the domain. Title `${source.author_name} on X` works (`author_name` present).
- **Instagram, Facebook, Threads**: unauthenticated oEmbed works but returns NO `author_name` and no `title` (fields: `provider_name`, `html`, `type`, `width`, ...; Facebook video returns the caption inside `html` only). `${source.author_name}` would be empty, so the planned titles `${source.author_name} on Instagram|Facebook|Threads` and the `.mt` by-line `${source.author_name}` must change: use a title built from groups (e.g. `Instagram ${shortcode}`, `Facebook ${kind} ${postId}`, `Threads ${shortcode}`) or `${source.provider_name}`, and no by-line from `source`. Fixture `titlePath` is `provider_name`.
- **Instagram**: the `kind` path segment in the `/p/` oEmbed URL is accepted; the returned permalink is normalised (a `p` video shows as `/tv/`). Not an issue for the iframe (`/p/{code}/embed/captioned/` returns 200).
- **Facebook**: `oembed_post` rejects invented numeric post ids with `(#100) Invalid parameter`; it works with real ids including `pfbid...` ones. `postId` pattern `[\w]+` matches `pfbid` ids. The oEmbed `html` of a post has no caption; do not depend on it.
- **Threads**: both `threads.net` and `threads.com` URLs yield the same oEmbed when called with `www.threads.com`; planned info path correct.
- **Bluesky**: `thread.post.author.did` is present. A handle (including a dotted bridged handle) works in the `at://` URI, so `${handle}` is fine. `displayName` present.
- **Reddit**: `https://www.reddit.com/oembed?url=...` works with only the post id (subreddit in the URL is ignored and resolved to the real subreddit). Returns `title`, `author_name`, `height`. `embed.reddit.com/r/{sub}/comments/{postId}/?embed=true` returns 200.
- **Titles shipped**: X `${source.author_name} on X`; Instagram `Instagram ${kind} ${shortcode}`; Facebook `Facebook ${kind} by ${page}`; Threads `Threads post by @${user}`; Bluesky `@${handle} on Bluesky` (ruling: handle always present, displayName may be empty; by-line keeps displayName); Reddit `${source.title}`. These supersede the suggested titles above.
- Pattern, externalReference and attributeTemplate values from Tasks 2-7 are unchanged and all fixture cases are pinned in `fixtures/embed-batch-3.json`.

## Probe tooling note

Meta hosts (Instagram, Threads, Facebook plugins) answer a plain GET with `X-Frame-Options: DENY` (Facebook: HTTP 400) unless the request carries the Sec-Fetch headers a browser sends for a framed navigation (`Sec-Fetch-Mode: navigate` is enough). A browser iframe sends them, so the real components are frameable (confirmed: with those headers there is no X-Frame-Options and no frame-ancestors restriction). `probe-endpoints.mjs` now sends them on the iframe probe via `node:https` (`fetch` forbids Sec-* headers). Batch 2 probe results are unchanged.

## Providers shipped in batch 3

Neon URL proxy types: x, instagram, facebook, threads, bluesky, reddit.
Auth: none. Secret: none (public oEmbed / API endpoints, no key injected).
Role for each: `PROVIDER_<NAME>` with `UPLOAD` for editors, plus `CONFIGURE` for the user running setup.

| Provider | Upstream domain | NeonApp route | BO route | Static headers | iframe host(s) for `appDomainsFrame` | Role |
|---|---|---|---|---|---|---|
| x | publish.x.com | `/neon/api/x/*` | `/x/*` | none | https://platform.twitter.com | `PROVIDER_X` (`UPLOAD`, `CONFIGURE`) |
| instagram | graph.facebook.com | `/neon/api/instagram/*` | `/instagram/*` | none | https://www.instagram.com | `PROVIDER_INSTAGRAM` (`UPLOAD`, `CONFIGURE`) |
| facebook | graph.facebook.com | `/neon/api/facebook/*` | `/facebook/*` | none | https://www.facebook.com | `PROVIDER_FACEBOOK` (`UPLOAD`, `CONFIGURE`) |
| threads | graph.threads.com | `/neon/api/threads/*` | `/threads/*` | none | https://www.threads.com | `PROVIDER_THREADS` (`UPLOAD`, `CONFIGURE`) |
| bluesky | public.api.bsky.app | `/neon/api/bluesky/*` | `/bluesky/*` | none | https://embed.bsky.app | `PROVIDER_BLUESKY` (`UPLOAD`, `CONFIGURE`) |
| reddit | www.reddit.com | `/neon/api/reddit/*` | `/reddit/*` | none | https://embed.reddit.com | `PROVIDER_REDDIT` (`UPLOAD`, `CONFIGURE`) |

Instagram and Facebook are two Neon providers on the same upstream `graph.facebook.com` (distinct route prefixes). The sandbox gateway accepted this and all 12 routes (NeonApp + BO) are live.
Provider name `x` is used; rename to `xpost` only if Neon rejects `x` at type creation.

Sandbox: routes and `appDomainsFrame` origins were applied to the demorc `values-minimal.yaml` with
`node scripts/provider-checks/add-sandbox-providers.mjs <values.yaml> scripts/provider-checks/fixtures/embed-batch-3.json`
(idempotent, writes a `.bak`). Cluster probe from the neonapp pod (UA `Neon/1.0`, 2026-12-06): x, instagram, facebook, threads, bluesky and reddit info all return 200 JSON.

## Restart order

After the values change: `neon reload`, then restart Discovery, Contents, Directory, NeonApp (in that order), assign roles, then `neon applysetup`.
The provider catalog lives in the discovery-env configmap; without the Discovery restart env-setup fails with "providerName not deployed".

## Providers search facet

The Search "Providers" filter needs the `providers` entry in `queryPreferences.json`; check it is present, otherwise the new providers are not listed.

## Risks

- **Meta oEmbed (Instagram, Facebook, Threads)** works unauthenticated today (also from the cluster); Meta may start requiring an app token. If the gateway sees an OAuth/token error JSON, the provider moves to Later (no personal tokens).
- **Reddit** rate-limits and blocks datacentre IPs; the cluster probe returned 200 on 2026-12-06 but a block may be intermittent (a missing title is the symptom). Reddit `.json` endpoints are blocked and are not used.
- **X** iframe endpoint `platform.twitter.com/embed/Tweet.html` is unofficial (not a documented API); it could change.
- **Bluesky**: the iframe needs the DID from the nested `thread.post.author.did` attribute; if Neon does not resolve the nested path the component shows "No Bluesky post DID" (checked on the checks page).
- Generic titles for Instagram, Facebook and Threads (oEmbed has no title/author), built from the URL groups.

## Later

- X status links with /photo/N or /video/N suffix match no type (safe); possible pattern extension `(?:/(?:photo|video)/\d+)?`.
