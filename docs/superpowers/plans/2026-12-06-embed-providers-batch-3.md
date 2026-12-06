# Embed providers batch 3 (social) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** X, Instagram, Facebook, Threads, Bluesky and (after its spike) Reddit post URLs dropped into a Neon article become `url/<name>` proxy objects rendered by their own editor component, in the demorc sandbox.

**Architecture:** Same recipe as batches 1 and 2 (`docs/superpowers/plans/2026-12-06-embed-providers-batch-2.md`). Reuses `scripts/provider-checks/*` with a new fixture file. Social networks only offer script embeds officially; each component uses the network's iframe endpoint, which the spike verifies.

**Tech Stack:** Neon setup Groovy, `.mt` XML, React/TypeScript runtime components, APISIX provider routes in sandbox Helm values, Node 20 scripts (no deps).

**Spec:** `docs/superpowers/specs/2026-12-06-embed-providers-batch-design.md`

## Global Constraints

- All Global Constraints of the batch 2 plan apply unchanged (repos and branches, values-minimal.yaml via script only, no secrets read or printed, `COMPONENT_PROXY_EXTERNAL_REF` + `RETURN_EXISTING`, type == provider == route prefix, attributeTemplate IDs/URLs only, no optional named groups, iframe-from-attributes, `ContentTypes.COMPONENT`, `createInteractiveComponentsFolders`, no `insertinfo.cfg` rule, failure policy, component structure from `editor/VimeoVideo/`).
- Groovy blocks are placed after the last batch 2 block.
- Instagram and Facebook are two providers with distinct route prefixes on the same upstream `graph.facebook.com` (spec settlement). If Neon or the gateway rejects two providers on one domain, Facebook moves to Later and Instagram stays.
- Provider name `x` is used as specified; if Neon rejects it at type creation (Task 8), rename to `xpost` everywhere (type, provider, route, fixture, component `meta.type`) — the spec allows this.
- Short links (`t.co`, `fb.watch`, `instagr.am`, `redd.it`), Facebook `permalink.php`/`share/` links, X `/i/web/status/` links, and Reddit comment permalinks (`/comments/{id}/{slug}/{commentId}`) are out of scope: they must match no type.
- Reddit runs last and only if its Task 1 spike passes without credentials; otherwise it goes to Later (unauthenticated Reddit access is the spec's highest risk).

## Review Focus

1. **Host and tracking variants** (`twitter.com` vs `x.com`, `mobile.twitter.com`, `?s=20&t=…`, `instagram.com/reel/…?igsh=…`, `threads.net` vs `threads.com`) must match and yield the same external reference — fixtures in Task 1.
2. **Profile and hashtag pages** (`x.com/nasa`, `instagram.com/nasa/`, `bsky.app/profile/x`) must match no type — negative fixtures in Task 1.
3. **Facebook kind mapping**: `posts` and `videos` URLs must call `oembed_post` and `oembed_video` respectively and render with `post.php` / `video.php` — pinned in Task 4.
4. **Bluesky DID missing** (info lookup failed, attribute `blueskyDid` empty) must show the placeholder, not a broken iframe — pinned in Task 6.
5. **Deleted or private posts** render the network's own "unavailable" page inside the iframe; the component must not crash — pinned in each renderer step by keeping the iframe dumb (no `onError` logic).

---

### Task 1: Fixtures and spike

**Files:**
- Create: NIEx `scripts/provider-checks/fixtures/embed-batch-3.json`
- Create: NIEx `docs/providers/embed-batch-3-mso-handoff.md` (spike section only)

- [ ] **Step 1: Find real public sample posts** — one per network from a large public institutional account (e.g. NASA, a newspaper), found by web search; plus one Facebook video. Mark unchecked in fixture `note`.
- [ ] **Step 2: Write fixtures** — providers entries from Tasks 2–7 and cases:
  - x: `https://x.com/{user}/status/{id}`, `https://twitter.com/{user}/status/{id}?s=20`, `https://mobile.twitter.com/{user}/status/{id}` → `x-{id}`; null: `https://x.com/{user}`, `https://t.co/abc`.
  - instagram: `https://www.instagram.com/p/{code}/`, `https://www.instagram.com/reel/{code}/?igsh=x` → `instagram-{code}`; null: `https://www.instagram.com/{user}/`.
  - facebook: `https://www.facebook.com/{page}/posts/{id}` → `facebook-{id}` with `kind` `post`; `https://www.facebook.com/{page}/videos/{id}/` → `facebook-{id}` with `kind` `video`; null: `https://www.facebook.com/permalink.php?story_fbid=1&id=2`, `https://fb.watch/abc/`.
  - threads: `https://www.threads.net/@{user}/post/{code}` and `https://www.threads.com/@{user}/post/{code}?xmt=x` → `threads-{code}`; null: `https://www.threads.com/@{user}`.
  - bluesky: `https://bsky.app/profile/{handle}/post/{rkey}` → `bluesky-{handle}-{rkey}`; null: `https://bsky.app/profile/{handle}`.
  - reddit: `https://www.reddit.com/r/{sub}/comments/{id}/{slug}/`, `https://old.reddit.com/r/{sub}/comments/{id}/` → `reddit-{id}`; null: `https://www.reddit.com/r/{sub}/`, `https://redd.it/{id}`.
- [ ] **Step 3: Run the checker — expect `missing type …` for all six.**
- [ ] **Step 4: Run the spike** (`probe-endpoints.mjs` on the new fixtures). Extra checks to record by hand with `curl` (browser UA): X oEmbed host (`publish.x.com` vs `publish.twitter.com` — pick the one answering 200 JSON); Instagram and Facebook oEmbed **without** an access token; Threads oEmbed without a token; Bluesky `getPostThread` returns `thread.post.author.did`; Reddit oEmbed and `embed.reddit.com` without credentials. A provider whose info endpoint needs a token goes to Later (no personal tokens — spec anti-goal).
- [ ] **Step 5: Write the spike section of `docs/providers/embed-batch-3-mso-handoff.md`**; report failures to the controller.
- [ ] **Step 6: Commit (NIEx)** `feat(providers): batch 3 fixtures and spike`

---

Tasks 2–7 share the batch 2 provider-task shape and rules (settings `layout`, `caption`, `height`; placeholder; `.mt` credit `<Provider>®`, by-line `${source.author_name}`, source `${link}`; checker + esbuild verification; one APP commit per task). Upstream hosts below may be corrected by the Task 1 spike — use the fixture values.

### Task 2: X

- Pattern: `https://(?:www\.|mobile\.)?(?:x|twitter)\.com/(?<user>\w{1,15})/status(?:es)?/(?<postId>\d+)/?(?:[?#].*)?$`
- externalReference/Source/name: `x-${postId}`
- Info: `/neon/api/x/oembed?url=https%3A%2F%2Ftwitter.com%2F${user}%2Fstatus%2F${postId}&omit_script=1&dnt=true` (BO `/x/oembed?…`), domain from spike (`publish.x.com` or `publish.twitter.com`); title `${source.author_name} on X`; label `X Post`
- attributeTemplate: `{"xPostId": "${postId}", "xUser": "${user}", "sourceUrl": "${link}"}`
- Component `XPost/`: iframe `https://platform.twitter.com/embed/Tweet.html?id={id}&theme={light|dark}&dnt=true`, height default 500; extra setting `theme` (Light/Dark, default Light); iframe host `platform.twitter.com`.

### Task 3: Instagram

- Pattern: `https://(?:www\.)?instagram\.com/(?<kind>p|reel|tv)/(?<shortcode>[\w-]+)/?(?:[?#].*)?$`
- externalReference/Source/name: `instagram-${shortcode}`
- Info: `/neon/api/instagram/v25.0/instagram_oembed?url=https%3A%2F%2Fwww.instagram.com%2F${kind}%2F${shortcode}%2F&omitscript=true` (BO `/instagram/v25.0/…`), domain `graph.facebook.com`; title `${source.author_name} on Instagram`; label `Instagram Post`
- attributeTemplate: `{"instagramKind": "${kind}", "instagramShortcode": "${shortcode}", "sourceUrl": "${link}"}`
- Component `InstagramPost/`: iframe `https://www.instagram.com/{kind}/{shortcode}/embed/captioned/`, height default 700; extra setting `captioned` (bool, default true; false drops `captioned/`); iframe host `www.instagram.com`.

### Task 4: Facebook

- Pattern: `https://(?:www\.|m\.)?facebook\.com/(?<page>[\w.-]+)/(?<kind>post|video)s/(?<postId>[\w]+)/?(?:[?#].*)?$` (the `s` stays outside the group so `kind` is `post`/`video`)
- externalReference/Source/name: `facebook-${postId}`
- Info: `/neon/api/facebook/v25.0/oembed_${kind}?url=https%3A%2F%2Fwww.facebook.com%2F${page}%2F${kind}s%2F${postId}&omitscript=true` (BO `/facebook/v25.0/…`), domain `graph.facebook.com`; title `${source.author_name} on Facebook`; label `Facebook Post`
- attributeTemplate: `{"facebookKind": "${kind}", "facebookPage": "${page}", "facebookPostId": "${postId}", "sourceUrl": "${link}"}`
- Component `FacebookPost/`: iframe `https://www.facebook.com/plugins/{kind}.php?href=` + `encodeURIComponent("https://www.facebook.com/{page}/{kind}s/{postId}")` + `&show_text=true`, height default 600; iframe host `www.facebook.com`.

### Task 5: Threads

- Pattern: `https://(?:www\.)?threads\.(?:net|com)/@(?<user>[\w.]+)/post/(?<shortcode>[\w-]+)/?(?:[?#].*)?$`
- externalReference/Source/name: `threads-${shortcode}`
- Info: `/neon/api/threads/oembed?url=https%3A%2F%2Fwww.threads.com%2F%40${user}%2Fpost%2F${shortcode}` (BO `/threads/oembed?…`), domain `graph.threads.com`; title `${source.author_name} on Threads`; label `Threads Post`
- attributeTemplate: `{"threadsUser": "${user}", "threadsShortcode": "${shortcode}", "sourceUrl": "${link}"}`
- Component `ThreadsPost/`: iframe `https://www.threads.com/@{user}/post/{shortcode}/embed`, height default 600; iframe host `www.threads.com`.

### Task 6: Bluesky

- Pattern: `https://bsky\.app/profile/(?<handle>[\w.:-]+)/post/(?<rkey>[a-z0-9]+)/?(?:[?#].*)?$`
- externalReference/Source/name: `bluesky-${handle}-${rkey}`
- Info: `/neon/api/bluesky/xrpc/app.bsky.feed.getPostThread?uri=at%3A%2F%2F${handle}%2Fapp.bsky.feed.post%2F${rkey}&depth=0&parentHeight=0` (BO `/bluesky/xrpc/…`), domain `public.api.bsky.app`; title `${source.thread.post.author.displayName} on Bluesky`; label `Bluesky Post`
- attributeTemplate: `{"blueskyHandle": "${handle}", "blueskyRkey": "${rkey}", "blueskyDid": "${source.thread.post.author.did}", "sourceUrl": "${link}"}`
- .mt by-line `${source.thread.post.author.displayName}`.
- Component `BlueskyPost/`: iframe `https://embed.bsky.app/embed/{did}/app.bsky.feed.post/{rkey}`, height default 400; placeholder `No Bluesky post DID` when `blueskyDid` is empty (Review Focus 4); iframe host `embed.bsky.app`.

### Task 7: Reddit (only if the spike passed)

- Pattern: `https://(?:www\.|old\.)?reddit\.com/r/(?<sub>\w+)/comments/(?<postId>[a-z0-9]+)(?:/[^/?#]*)?/?(?:[?#].*)?$`
- externalReference/Source/name: `reddit-${postId}`
- Info: `/neon/api/reddit/oembed?url=https%3A%2F%2Fwww.reddit.com%2Fr%2F${sub}%2Fcomments%2F${postId}%2F` (BO `/reddit/oembed?…`), domain `www.reddit.com`; title `${source.title}`; label `Reddit Post`
- attributeTemplate: `{"redditSub": "${sub}", "redditPostId": "${postId}", "sourceUrl": "${link}"}`
- Component `RedditPost/`: iframe `https://embed.reddit.com/r/{sub}/comments/{postId}/?embed=true&theme={light|dark}`, height default 500; extra setting `theme` (Light/Dark); iframe host `embed.reddit.com`.

---

### Task 8: Sandbox routes, apply, check page and MSO handoff

Same steps as batch 2 Task 9, with `fixtures/embed-batch-3.json`, check page `docs/providers/embed-batch-3-checks.html` and handoff `docs/providers/embed-batch-3-mso-handoff.md`. Extra: after applysetup, confirm both `instagram` and `facebook` routes exist and both types were created (two providers on one domain); if `x` was rejected, apply the `xpost` rename (Global Constraints) and re-run. Commit (NIEx) `feat(providers): batch 3 checks page and MSO handoff`.
