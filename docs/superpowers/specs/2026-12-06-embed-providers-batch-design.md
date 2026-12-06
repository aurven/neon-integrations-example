# Embed providers batch (P1) — design

Date: 2026-12-06 · Owner: Neon PM · Status: approved 2026-12-06
Roadmap context: https://claude.ai/artifact/DhbxmJqgjWuZyaWUaAuC25 (provider analysis, phase P1)

## Intent

Neon editors should be able to paste or drop a link from the most common newsroom embed sources (social networks, audio and video platforms, data-viz tools, document hosts) into an article or liveblog and get a native Neon proxy object that renders in the editor and preview, exactly as YouTube, Dailymotion and Transistor do today.

This is a roadmap item for Neon, not a client demo. The goal is broad coverage at low cost by repeating one proven pattern 18 times, while keeping every item identifiable by its source URL and provider.

## Decisions already taken (by the PM)

- **No aggregator.** Iframely and Embedly are out: they collapse every source under one provider, so items can no longer be identified by URL and per-provider policies stop working.
- **One type, one gateway provider and one editor component per network**, following the current pattern (`url/youtube` + `YoutubeVideo/` component). No shared generic renderer.
- **Neon only.** Rendering happens in the Neon editor and preview. Published-site (headless frontend) rendering is out of scope for this batch.
- **This batch goes before** native integrations (JW Player, Brightcove, Mapbox…) and licensed media.

## Goals

- 18 providers importable by URL: Vimeo, Spotify, SoundCloud, Apple Podcasts, TikTok, X, Instagram, Facebook, Threads, Bluesky, Reddit, Datawrapper, Flourish (finish the existing type), Infogram, ThingLink, DocumentCloud, Scribd, Issuu.
- Re-dropping the same URL reuses the existing node (`RETURN_EXISTING`, external reference as dedupe key).
- Each node carries its provider name, so the Providers facet, embargo and per-site blocking work per network.
- Each type lands in a sensible folder family and is listed by the Components folders.

## Non-goals

- Published-site rendering, script loaders, frontend CSP.
- Search/browse panels for these providers (paste/drop only; the External Sources panel is untouched).
- Creating content on the provider side (e.g. Datawrapper chart creation, DocumentCloud upload) — later phases.
- Short or redirecting links (`vm.tiktok.com`, `fb.watch`, `t.co`, `spotify.link`, `on.soundcloud.com`): not matched.

## Anti-goals

- Storing third-party embed HTML in node attributes or rendering it in the editor (breaks `attributeTemplate` JSON and runs third-party scripts in Neon).
- Any item that ends up with a generic provider name or an unidentifiable external reference.
- A provider that only works with an individual's personal token. Tokens must belong to an organisation or service account and live in the gateway config (header or Kubernetes Secret), never in conf repos.

## Constraints

- Neon gateway rule: **one provider = one upstream domain**; provider names use letters, digits and `-`. Auth is either a fixed header or OAuth2 `client_credentials` (body credentials). Doc: `~/Repos/neon/neon/com.eidosmedia.portal.neon-docs/.../features/configuration/external-content-providers.md`.
- `attributeTemplate` must stay valid JSON after substitution: only IDs, slugs and URLs in it, never titles, descriptions or HTML.
- Info endpoint must be derivable from regex named groups alone.
- Each new provider in a real environment means a values change by MSO, a Directory + NeonApp restart and assignment of role `UPLOAD` on `PROVIDER_<NAME>`. Sandbox: `neon reload` + `neon applysetup`.
- Editor CSP `frame-src` (`appDomainsFrame` in sandbox values) must list every iframe host.
- Existing `ContentTypes` in use: `VIDEO`, `AUDIO`, `COMPONENT`.

## Approaches considered

1. **Aggregator (Iframely) behind one `url/embed` type** — cheapest, rejected: loses identification by URL and per-provider policy (PM decision).
2. **One generic `url/embed` type with many patterns and one shared renderer, oEmbed per network via NIEx** — rejected: still a single provider/type, same identification problem, and departs from the current pattern.
3. **One type + provider + component per network (chosen)** — repeats the YouTube/Dailymotion recipe. More files, but each network is independent, identifiable, and can be enabled, blocked or dropped on its own.

## Design

### Rendering rule (applies to every provider)

The component builds an **iframe `src` from IDs captured by the URL regex** and stored in `attributeTemplate`. The info endpoint (oEmbed or public API) is used only at import time for title, author and thumbnail in the metadata template. No third-party script runs in the editor; no HTML is stored.

Where a network only offers script embeds officially, the component uses that network's iframe endpoint (listed below). Those endpoints are the main technical risk and are flagged.

### Per-provider recipe (from the `neon-create-provider` skill)

For each provider:

1. Gateway provider in sandbox `values.yaml` (`neonapp` + `backoffice` routes, `X-Neon-Provider` header, auth if any).
2. CSP: add iframe host(s) to `appDomainsFrame`.
3. `Types.groovy`: `urlSourceBehavior` (patterns, `COMPONENT_PROXY_EXTERNAL_REF`, external reference/source, info URL templates, `attributeTemplate`, `providerName`, `RETURN_EXISTING`, content type) + `syncType("<name>", "url", …)` with `label`.
4. Metadata template `editorial-config/contents/metadata/<name>.mt`, copied from `youtube.mt` (by-line, credit `"<Provider>®"`, source URL).
5. `BaseFolderSetup.groovy`: add `new Type("url", "<name>")` to the folder family below.
6. `insertinfo.cfg` rule where needed (see "Open for the builder").
7. Editor component `ui-custom/components/editor/<Pascal>/` with `<Pascal>Settings.ts`, `<Pascal>SettingsPanel.tsx`, `<Pascal>Renderer.tsx` (`meta.type = "url/<name>"`), copied from `YoutubeVideo/`. Settings: layout (Hero/Inline/Compact/Minimal) and caption for all; theme where the network supports it.

### Folder families

- Video base + Library folders (`createVideoFolders`): Vimeo, TikTok.
- Audio base + Library folders (`createAudioFolders`): Spotify, SoundCloud, Apple Podcasts.
- Interactive Components (`createInteractiveComponentsFolders`, where `flourishchart` lives): all social, data-viz and document types.

### Provider table

Type name = provider name unless noted. "Verify" = endpoint or behaviour not confirmed against vendor docs; check first.

| Type | URL patterns (named groups) | Info endpoint (gateway domain) | Auth | Content type | Iframe src | Notes |
|---|---|---|---|---|---|---|
| `vimeo` | `vimeo.com/{id}`, `vimeo.com/{id}/{hash}`, `player.vimeo.com/video/{id}` | `vimeo.com/api/oembed.json?url=…` | none | VIDEO | `player.vimeo.com/video/{id}?h={hash}` | Unlisted videos need the hash |
| `spotify` | `open.spotify.com/(intl-xx/)?{kind}/{id}`, kind = episode, show, track, album, playlist | `open.spotify.com/oembed?url=…` | none | AUDIO | `open.spotify.com/embed/{kind}/{id}` | Height depends on kind |
| `soundcloud` | `soundcloud.com/{user}/{slug}`, `soundcloud.com/{user}/sets/{slug}` | `soundcloud.com/oembed?format=json&url=…` | none | AUDIO | `w.soundcloud.com/player/?url={encoded sourceUrl}` | No numeric ID in URL; external ref = user + slug |
| `applepodcasts` | `podcasts.apple.com/{cc}/podcast/{slug}/id{showId}` with optional `?i={episodeId}` | `itunes.apple.com/lookup?id={showId}` | none | AUDIO | `embed.podcasts.apple.com/{cc}/podcast/{slug}/id{showId}?i={episodeId}` | Verify optional-group substitution; may need two patterns |
| `tiktok` | `www.tiktok.com/@{user}/video/{id}` | `www.tiktok.com/oembed?url=…` | none | VIDEO | `www.tiktok.com/player/v1/{id}` | Vertical 9:16 layout |
| `x` | `(x\|twitter).com/{user}/status/{id}` | `publish.x.com/oembed?url=…&omit_script=1` | none | COMPONENT | `platform.twitter.com/embed/Tweet.html?id={id}` | Iframe endpoint unofficial — verify; title from `author_name` |
| `instagram` | `www.instagram.com/(p\|reel\|tv)/{shortcode}` | `graph.facebook.com/v25.0/instagram_oembed?url=…` | none (tokenless since June 2026) | COMPONENT | `www.instagram.com/{kind}/{shortcode}/embed/captioned` | Shares upstream domain with Facebook — verify two providers on one domain |
| `facebook` | `www.facebook.com/{page}/posts/{id}`, `/videos/{id}` | `graph.facebook.com/v25.0/oembed_post` or `oembed_video` | none (tokenless) | COMPONENT | `www.facebook.com/plugins/post.php?href=…` / `video.php?href=…` | `permalink.php` and share links out of scope |
| `threads` | `www.threads.(net\|com)/@{user}/post/{shortcode}` | `graph.threads.com/oembed?url=…` | none (tokenless since March 2026) | COMPONENT | `www.threads.com/@{user}/post/{shortcode}/embed` | Iframe endpoint — verify |
| `bluesky` | `bsky.app/profile/{handle}/post/{rkey}` | `public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=at://{handle}/app.bsky.feed.post/{rkey}&depth=0` | none | COMPONENT | `embed.bsky.app/embed/{did}/app.bsky.feed.post/{rkey}` | Embed needs the DID: store `source.thread.post.author.did` in attributes |
| `reddit` | `www.reddit.com/r/{sub}/comments/{postId}/{slug}` | `www.reddit.com/oembed?url=…` | none, maybe OAuth | COMPONENT | `embed.reddit.com/r/{sub}/comments/{postId}/{slug}/` | Highest risk: unauthenticated access blocked since May 2026; build last, spike first |
| `datawrapper` | `datawrapper.dwcdn.net/{id}/{version}/`, `www.datawrapper.de/_/{id}/` | `api.datawrapper.de/v3/oembed?url=…` | Bearer token header | COMPONENT | `datawrapper.dwcdn.net/{id}/` | Verify the token can read public charts of other accounts |
| `flourishchart` (existing) | unchanged | currently `flo.uri.sh/{kind}/{id}` — returns HTML (403 on probe) | none | COMPONENT | `flo.uri.sh/{kind}/{id}/embed` | Fix info source (Flourish oEmbed or public API), add component, `.mt`, CSP |
| `infogram` | `infogram.com/{slug}` | `infogram.com/oembed?url=…` | none | COMPONENT | `e.infogram.com/{slug}?src=embed` | |
| `thinglink` | `www.thinglink.com/scene/{id}` | `www.thinglink.com/api/oembed?url=…` | none | COMPONENT | `www.thinglink.com/view/scene/{id}` | Endpoints — verify |
| `documentcloud` | `www.documentcloud.org/documents/{id}-{slug}` | `api.www.documentcloud.org/api/documents/{id}/` | none (public docs) | COMPONENT | `embed.documentcloud.org/documents/{id}-{slug}/?embed=1` | Public documents only |
| `scribd` | `www.scribd.com/(document\|doc)/{id}/{slug}` | `www.scribd.com/services/oembed?url=…&format=json` | none | COMPONENT | `www.scribd.com/embeds/{id}/content` | |
| `issuu` | `issuu.com/{user}/docs/{doc}` | `issuu.com/oembed?url=…` | none | COMPONENT | `e.issuu.com/embed.html?u={user}&d={doc}` | oEmbed path — verify |

Provider names that collide with other meanings (`x`) may be renamed (e.g. `xpost`) if Neon rejects one-letter names; the type and provider name must stay equal.

### Delivery order

Each batch is shipped and checked in the sandbox before the next starts.

1. **Audio and video** — Vimeo, Spotify, SoundCloud, Apple Podcasts, TikTok. Closest to existing types; validates the recipe and settings conventions.
2. **Data viz and documents** — Flourish fix, Datawrapper, Infogram, ThingLink, DocumentCloud, Scribd, Issuu.
3. **Social** — X, Instagram, Facebook, Threads, Bluesky, then Reddit after a spike.

### Verification per provider

- `curl` through the backoffice route returns the info JSON (route and auth OK).
- Paste and drop a sample URL into an article: node of type `url/<name>` created, title and attributes filled, provider set; second drop reuses the node.
- Component renders in the editor and preview; settings panel changes layout and caption.
- Node listed in its folder family; Providers facet shows the provider.
- A sample-URL list per provider is kept in the plan for repeatable checks.

### Roles in the sandbox

- The executor edits `Types.groovy`, `.mt`, `BaseFolderSetup.groovy`, `insertinfo.cfg`, components (committed on `poc/demorc`, not pushed) and the non-secret parts of sandbox `values.yaml` (routes, `X-Neon-Provider`, `appDomainsFrame`).
- The PM pastes any secret value (Datawrapper token) and creates any Kubernetes Secret. The executor never reads or prints secrets.
- One `neon reload` + `neon applysetup` per delivery batch, not per provider.
- The PM runs the editor checks from click-by-click steps with a copy-results button, and signs off each batch before the next starts.

### Failure policy (PM decision)

Each delivery batch starts with a spike that checks the info endpoint, auth and iframe endpoint of its flagged providers. A provider that fails moves to a "later" list with the reason, and the batch ships without it. No degraded renderer (link card, thumbnail only) is built.

### Deliverables (PM decision)

- Sandbox configuration in the demorc `application` repo (`system` only if a DTD change proves necessary) plus local sandbox `values.yaml`.
- One MSO handoff file per batch in this repo, `docs/providers/embed-batch-<n>-mso-handoff.md`, listing per provider: provider name, upstream domain, route paths, auth and secret needed, iframe hosts for CSP, role `PROVIDER_<NAME>`, restart note.

### Specific settlements

- **Datawrapper:** token from an organisation/service Datawrapper account, set as a fixed `Authorization: Bearer` header. If that token cannot read public charts of other accounts, Datawrapper moves out of P1.
- **Instagram and Facebook:** two providers (`instagram`, `facebook`) with distinct route prefixes, both upstream `graph.facebook.com`. Facebook picks `oembed_post` or `oembed_video` through a `kind` group in its info URL template. Tested in the batch spike.
- **Flourish:** changed in place. Provider name `flourish`, type `flourishchart` and external reference format `flourish-<kind>-<id>` stay unchanged; label, `.mt`, info source and component are added or fixed. Existing sandbox nodes need no migration.
- **Sample URLs:** the plan lists candidate public URLs per provider, marked unchecked until the first successful import; the PM may replace them.

## Calls made by the designer (not decided by the PM)

- Delivery order (audio/video → data viz/docs → social, Reddit last).
- Folder families as above; no new folder family.
- Iframe-from-ID rule instead of rendering oEmbed HTML.
- Bluesky info from the public AppView API instead of oEmbed, to get the DID.
- Short/redirecting links out of scope.
- Roles, reload cadence and the settlements above (Datawrapper token, Instagram/Facebook domain sharing, Flourish in place, sample URLs).

## Left to the builder

- Exact regexes, `externalReferenceTemplate` formats, and component settings beyond layout and caption.
- Whether an `insertinfo.cfg` rule is needed per type (YouTube and Dailymotion have none; Pexels video and Transistor do).
- Metadata field mapping per provider in each `.mt`.
- Where conf changes live: demorc sandbox `application` repo, branch `poc/demorc`; values changes are local and unversioned.
