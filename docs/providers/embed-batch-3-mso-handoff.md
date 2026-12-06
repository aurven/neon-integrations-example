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
- Pattern, externalReference and attributeTemplate values from Tasks 2-7 are unchanged and all fixture cases are pinned in `fixtures/embed-batch-3.json`.

## Probe tooling note

Meta hosts (Instagram, Threads, Facebook plugins) answer a plain GET with `X-Frame-Options: DENY` (Facebook: HTTP 400) unless the request carries the Sec-Fetch headers a browser sends for a framed navigation (`Sec-Fetch-Mode: navigate` is enough). A browser iframe sends them, so the real components are frameable (confirmed: with those headers there is no X-Frame-Options and no frame-ancestors restriction). `probe-endpoints.mjs` now sends them on the iframe probe via `node:https` (`fetch` forbids Sec-* headers). Batch 2 probe results are unchanged.

## Risks

- **Reddit** is the spec's highest risk: oEmbed answers from this machine without credentials, but Reddit rate-limits and blocks datacentre IPs; re-check from the cluster in Task 8 before relying on it. Reddit `.json` endpoints are blocked and are not used.
- **Meta oEmbed (Instagram, Facebook, Threads)** works unauthenticated today; Meta may start requiring an app token. If the gateway sees an OAuth/token error JSON, the provider moves to Later (no personal tokens).
- Unauthenticated Facebook/Instagram oEmbed was observed from a residential IP; verify from the cluster in Task 8.

## Later

None from the spike.
