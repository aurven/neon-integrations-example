# Embed providers batch 1 (audio & video) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Vimeo, TikTok, Spotify, SoundCloud and Apple Podcasts URLs dropped into a Neon article become `url/<name>` proxy objects rendered by their own editor component, in the demorc sandbox.

**Architecture:** Repeat the existing `url/youtube` recipe per provider: gateway provider route to the network's public info endpoint, `urlSourceBehavior` type in `Types.groovy`, metadata template, folder registration, optional insert rule, and an editor component trio that builds an iframe from IDs stored in attributes. Node scripts in NIEx test URL patterns offline and probe live endpoints (spike).

**Tech Stack:** Neon setup Groovy, Neon editorial config (XML `.mt`, `insertinfo.cfg`), React/TypeScript runtime components (`ui-custom/components/editor`), APISIX provider routes in sandbox Helm values, Node 20 scripts (no deps).

**Spec:** `docs/superpowers/specs/2026-12-06-embed-providers-batch-design.md`

## Global Constraints

- Repos: conf work in `~/.neon/data/demorc-neon/conf/application` on branch `poc/demorc` (abbrev. **APP**); scripts and docs in `~/Repos/neon-integrations-example` on its current branch (abbrev. **NIEx**). Commit locally, never push. `system` repo untouched unless a DTD change proves necessary (stop and report if so).
- Sandbox values file `~/.neon/sandboxes/demorc/values.yaml` contains secrets: never `cat`, print or log it; edit only through the Task 7 script. No secrets are needed for this batch.
- Import mode `COMPONENT_PROXY_EXTERNAL_REF`, `contentCreationMode: ContentCreationMode.RETURN_EXISTING`, type name == `providerName` == route prefix.
- `attributeTemplate` holds only regex groups, `${link}` and ID/URL fields — never titles, descriptions or HTML.
- Every `${group}` used in a type's templates must exist in **every** pattern of that type (no optional named groups).
- Renderer rule: iframe `src` built from attributes; no third-party scripts, no stored HTML.
- Short/redirect links (`vm.tiktok.com`, `spotify.link`, `on.soundcloud.com`), Vimeo unlisted (`/{id}/{hash}`), SoundCloud sets and secret links, Apple Podcasts show URLs without `?i=` are out of scope: they must match no type.
- Failure policy: a provider failing the Task 1 spike is removed from this batch (skip its task) and listed in the handoff "Later" section with the reason. No degraded renderer.
- Component files follow `ui-custom/components/AGENTS.md` (copyright header, no app-internal imports, module-level styles, no build files) and copy the structure of `editor/YoutubeVideo/`.
- Groovy blocks are copied from the `url/dailymotion` / `url/transistor` blocks in `setup/example/Types.groovy`, placed after `url/transistor`.

## Review Focus

1. **Locale and tracking variants** (`open.spotify.com/intl-it/track/…?si=…`, `vimeo.com/123?share=copy`, `tiktok.com/@u/video/1?is_from_webapp=1`) must match and yield the same external reference as the clean URL — pinned by fixtures in Task 1.
2. **Near-miss URLs** (Vimeo channel pages, Spotify user pages, SoundCloud `/sets/`, Apple show page without `i=`) must match no type, so Neon does not create broken nodes — pinned by negative fixtures in Task 1.
3. **Re-drop of the same item from a different URL form** (Vimeo player URL vs page URL) must reuse the node — pinned by fixtures asserting identical `externalRef` in Task 1, checked live in Task 7.
4. **Missing attribute** (node created but ID empty) must show the component placeholder, not a blank iframe — pinned in each provider task's renderer step.
5. **Iframe refused by CSP** (host missing from `appDomainsFrame`) shows a blank box with no error — pinned by the Task 7 script's host assertion and the live check.

---

### Task 1: Pattern checker, endpoint probe and spike

**Files:**
- Create: NIEx `scripts/provider-checks/check-url-patterns.mjs`
- Create: NIEx `scripts/provider-checks/probe-endpoints.mjs`
- Create: NIEx `scripts/provider-checks/fixtures/embed-batch-1.json`
- Create: NIEx `docs/providers/embed-batch-1-mso-handoff.md` (spike section only)

**Interfaces:**
- Produces: `node scripts/provider-checks/check-url-patterns.mjs <TypesGroovy> <fixtures.json> [--only <type>]` → exit 0 when all fixtures of the selected types pass. `node scripts/provider-checks/probe-endpoints.mjs <fixtures.json>` → prints `PASS|FAIL <type> info|iframe <reason>` lines. Fixture format:

```json
{ "providers": {
    "vimeo": { "domain": "vimeo.com", "iframeHosts": ["player.vimeo.com"],
               "infoUrl": "https://vimeo.com/api/oembed.json?url=https%3A%2F%2Fvimeo.com%2F{videoId}",
               "titlePath": "title", "iframeSrc": "https://player.vimeo.com/video/{videoId}" } },
  "cases": [
    { "url": "https://vimeo.com/76979871", "type": "vimeo", "groups": { "videoId": "76979871" }, "externalRef": "vimeo-76979871" },
    { "url": "https://vimeo.com/channels/staffpicks", "type": null } ] }
```

- [ ] **Step 1: Write fixtures** — one `providers` entry per batch type (values from Tasks 2–6) and these cases (`type: null` = must match nothing):
  - vimeo: `https://vimeo.com/76979871`, `https://vimeo.com/76979871?share=copy`, `https://player.vimeo.com/video/76979871` (all `externalRef` `vimeo-76979871`); null: `https://vimeo.com/channels/staffpicks`, `https://vimeo.com/76979871/abcdef1234`
  - tiktok: `https://www.tiktok.com/@scout2015/video/6718335390845095173`, same with `?is_from_webapp=1` (`tiktok-6718335390845095173`); null: `https://vm.tiktok.com/ZMabc123/`
  - spotify: `https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT`, `https://open.spotify.com/intl-it/track/4cOdK2wGLETKBW3PvgPWqT?si=x` (`spotify-track-4cOdK2wGLETKBW3PvgPWqT`), `https://open.spotify.com/show/4rOoJ6Egrf8K2IrywzwOMk`; null: `https://open.spotify.com/user/spotify`
  - soundcloud: `https://soundcloud.com/forss/flickermood` (`soundcloud-forss-flickermood`); null: `https://soundcloud.com/forss/sets/soulhack`, `https://soundcloud.com/discover`
  - applepodcasts: an episode URL obtained from `https://itunes.apple.com/lookup?id=1200361736&entity=podcastEpisode&limit=1` (`trackViewUrl` of the episode result; `externalRef` `applepodcasts-<trackId>`); null: `https://podcasts.apple.com/us/podcast/the-daily/id1200361736`
  - cross-provider null: `https://www.youtube.com/watch?v=dQw4w9WgXcQ`
  Mark all as unchecked candidates in a top-level `"note"` field.

- [ ] **Step 2: Implement `check-url-patterns.mjs`**
  - Parse each `urlSourceBehavior = [ … ]` block followed by its `tu.syncType("<name>"`; read `patterns`, `externalReferenceTemplate`, `neonAppInforUrlTemplate`, `neonBoInforUrlTemplate`, `attributeTemplate`, `nameTemplate`. Unescape Groovy strings (`\\` → `\`, `\$` → `$`); compile patterns as JS `RegExp` (Java named groups are compatible).
  - Per case: the URL matches exactly the expected type (or none for `null`), captured groups equal `groups`, and `externalReferenceTemplate` rendered with them equals `externalRef`.
  - Per selected type: every `${x}` in its templates where `x` is not `link` and does not start with `source.` is a named group present in every pattern; `attributeTemplate` uses only groups, `link`, or `source.` paths ending in `id`, `Id`, `did` or `url`; `attributeTemplate` rendered with sample values is valid JSON.
  - Batch types absent from Types.groovy are a failure, not a skip.

- [ ] **Step 3: Run it — expect failure**
  Run: `node scripts/provider-checks/check-url-patterns.mjs ~/.neon/data/demorc-neon/conf/application/setup/example/Types.groovy scripts/provider-checks/fixtures/embed-batch-1.json`
  Expected: exit 1, `missing type vimeo` (and the other four).
  Sanity: add a temporary `youtube` provider + case to a scratch copy of the fixtures and confirm the existing YouTube type passes; discard the scratch copy.

- [ ] **Step 4: Implement `probe-endpoints.mjs`**
  For each provider, take its first positive case, fill `infoUrl`/`iframeSrc` placeholders from `groups` (URL-encode inside `url=` params as written in the fixture), then:
  - info: GET → 200, JSON body, non-empty value at `titlePath` (dot path; numeric segments index arrays) → `PASS info`.
  - iframe: GET (follow redirects) → final 200, no `x-frame-options` header, no `frame-ancestors` in `content-security-policy` that excludes other origins (`'none'`, `'self'` only) → `PASS iframe`.
  Use Node 20 global `fetch`, browser-like `User-Agent`, 10 s timeout. No dependencies.

- [ ] **Step 5: Run the spike**
  Run: `node scripts/provider-checks/probe-endpoints.mjs scripts/provider-checks/fixtures/embed-batch-1.json`
  Expected: one PASS/FAIL line per provider and check. Also record for applepodcasts whether `results.0.trackName` is reachable (titlePath `results.0.trackName`).

- [ ] **Step 6: Write the spike section of the handoff doc**
  `docs/providers/embed-batch-1-mso-handoff.md`: heading, date, a table `Provider | info | iframe | decision` with the probe output, and a "Later" list for failures with reason. If any provider fails, stop and report to the controller before Task 2 (the failing provider's task is skipped).

- [ ] **Step 7: Commit (NIEx)**
```bash
git add scripts/provider-checks docs/providers/embed-batch-1-mso-handoff.md
git commit -m "feat(providers): URL pattern checker, endpoint probe and batch 1 spike"
```

---

Tasks 2–6 share this shape. Each provider task touches, in **APP**:

- Modify `setup/example/Types.groovy` — new block after the previous batch type (first one after `url/transistor`), with a header comment naming URL forms and info endpoint.
- Create `editorial-config/contents/metadata/<name>.mt` — copy of `youtube.mt`; change `<credit>` to `<Provider>® <Asset>`, `<by-line>` to the author path below, `<source>` to `${link}`, `<contact>` to the author URL path or empty, `<video_duration>`/`<audio_duration>` to the duration path or empty.
- Modify `setup/example/workspace/commonBaseFolder/BaseFolderSetup.groovy` — add `new Type("url", "<name>")` in **both** folders of the named family function.
- Create `ui-custom/components/editor/<Pascal>/{<Pascal>Settings.ts,<Pascal>SettingsPanel.tsx,<Pascal>Renderer.tsx}` — copied from `YoutubeVideo/`; `meta.type = "url/<name>"`, `componentName = "<Pascal>Renderer"`; settings `layout` (Hero/Inline/Compact/Minimal, default Inline) and `caption` plus extras listed; placeholder text `No <Provider> <ID label>` when the main ID attribute is empty.

and verifies with:

- `node <NIEx>/scripts/provider-checks/check-url-patterns.mjs <APP>/setup/example/Types.groovy <NIEx>/scripts/provider-checks/fixtures/embed-batch-1.json --only <name>` → exit 0.
- `npx --yes esbuild@0.24.0 <APP>/ui-custom/components/editor/<Pascal>/*.ts* --outdir=$(mktemp -d) --loader:.tsx=tsx --jsx=automatic` → no errors.
- For audio types: `(echo '<r>'; cat <APP>/editorial-config/contents/templates/rules/insertinfo.cfg; echo '</r>') | xmllint --noout -` → no output.
- Commit in APP: `git add <touched files> && git commit -m "feat(providers): url/<name> type, metadata and editor component"`.

### Task 2: Vimeo

**Interfaces:** Consumes Task 1 checker. Produces type `url/vimeo`, component `VimeoVideoRenderer`.

- Patterns: `https://(?:www\.)?vimeo\.com/(?<videoId>\d+)/?(?:[?#].*)?$`, `https://player\.vimeo\.com/video/(?<videoId>\d+)(?:[?#].*)?$`
- externalReference/externalSource/name: `vimeo-${videoId}`
- Info: `/neon/api/vimeo/api/oembed.json?url=https%3A%2F%2Fvimeo.com%2F${videoId}` (NeonApp), `/vimeo/api/oembed.json?url=…` (BO)
- attributeTemplate: `{"vimeoVideoId": "${videoId}", "sourceUrl": "${link}"}`; title `${source.title}`; `ContentTypes.VIDEO`; label `Vimeo Video`, description `Vimeo® Video - public video page and player URLs`
- .mt: credit `Vimeo® Video`, by-line `${source.author_name}`, contact `${source.author_url}`, video_duration `${source.duration}`
- Folders: `createVideoFolders`
- Component `VimeoVideo/`: iframe `https://player.vimeo.com/video/{id}?dnt=1` (+`&autoplay=1&muted=1` when autoplay), 16:9; extra setting `autoplay` (bool, default false)
- [ ] Steps: implement the four file groups → run the three checks (no xmllint) → commit.

### Task 3: TikTok

**Interfaces:** Produces type `url/tiktok`, component `TiktokVideoRenderer`.

- Pattern: `https://(?:www\.)?tiktok\.com/@(?<user>[\w.-]+)/video/(?<videoId>\d+)(?:[?#].*)?$`
- externalReference/externalSource/name: `tiktok-${videoId}`
- Info: `/neon/api/tiktok/oembed?url=https%3A%2F%2Fwww.tiktok.com%2F%40${user}%2Fvideo%2F${videoId}` (BO `/tiktok/oembed?url=…`)
- attributeTemplate: `{"tiktokVideoId": "${videoId}", "tiktokUser": "${user}", "sourceUrl": "${link}"}`; title `${source.title}`; `ContentTypes.VIDEO`; label `TikTok Video`
- .mt: credit `TikTok® Video`, by-line `${source.author_name}`, contact `${source.author_url}`, no duration
- Folders: `createVideoFolders`
- Component `TiktokVideo/`: iframe `https://www.tiktok.com/player/v1/{id}?music_info=1&description=1`, 9:16 box, max-width 340px in Inline/Compact; no extra settings
- [ ] Steps: implement → checks (no xmllint) → commit.

### Task 4: Spotify

**Interfaces:** Produces type `url/spotify`, component `SpotifyAudioRenderer`.

- Pattern: `https://open\.spotify\.com/(?:intl-[a-z]{2}(?:-[A-Za-z]{2})?/)?(?<kind>episode|show|track|album|playlist)/(?<spotifyId>[A-Za-z0-9]{22})(?:[?#].*)?$`
- externalReference/externalSource/name: `spotify-${kind}-${spotifyId}`
- Info: `/neon/api/spotify/oembed?url=https%3A%2F%2Fopen.spotify.com%2F${kind}%2F${spotifyId}` (BO `/spotify/oembed?url=…`)
- attributeTemplate: `{"spotifyKind": "${kind}", "spotifyId": "${spotifyId}", "sourceUrl": "${link}"}`; title `${source.title}`; `ContentTypes.AUDIO`; label `Spotify Audio`
- .mt: credit `Spotify®`, by-line empty, contact empty, no duration
- Folders: `createAudioFolders`; insert rule copied from `url/transistor`, `id="AUTOID00000011"`, `class="spotify"`, name `Spotify audio`
- Component `SpotifyAudio/`: iframe `https://open.spotify.com/embed/{kind}/{id}?theme={0|1}`, height 152 px for `track`/`episode`, 352 px otherwise; extra setting `theme` (`Default` → `1`, `Dark` → `0`, default `Default`)
- [ ] Steps: implement (incl. insert rule) → checks incl. xmllint → commit.

### Task 5: SoundCloud

**Interfaces:** Produces type `url/soundcloud`, component `SoundcloudAudioRenderer`.

- Pattern: `https://(?:www\.|m\.)?soundcloud\.com/(?<user>[\w-]+)/(?!sets/)(?<slug>[\w-]+)/?(?:[?#].*)?$`
- externalReference/externalSource/name: `soundcloud-${user}-${slug}`
- Info: `/neon/api/soundcloud/oembed?format=json&url=https%3A%2F%2Fsoundcloud.com%2F${user}%2F${slug}` (BO `/soundcloud/oembed?…`)
- attributeTemplate: `{"soundcloudUser": "${user}", "soundcloudSlug": "${slug}", "sourceUrl": "${link}"}`; title `${source.title}`; `ContentTypes.AUDIO`; label `SoundCloud Track`
- .mt: credit `SoundCloud®`, by-line `${source.author_name}`, contact `${source.author_url}`, no duration
- Folders: `createAudioFolders`; insert rule as Task 4 with `AUTOID00000012`, `class="soundcloud"`, name `SoundCloud track`
- Component `SoundcloudAudio/`: iframe `https://w.soundcloud.com/player/?url=` + `encodeURIComponent("https://soundcloud.com/{user}/{slug}")` + `&visual={true|false}&show_comments=false`, height 166 px (visual off) / 300 px (visual on); extra setting `visual` (bool, default false)
- [ ] Steps: implement → checks incl. xmllint → commit.

### Task 6: Apple Podcasts

**Interfaces:** Produces type `url/applepodcasts`, component `ApplePodcastsAudioRenderer`.

- Pattern: `https://podcasts\.apple\.com/(?<cc>[a-z]{2})/podcast/(?<slug>[^/?#]+)/id(?<showId>\d+)\?(?:[^#]*&)?i=(?<episodeId>\d+)(?:[&#].*)?$`
- externalReference/externalSource/name: `applepodcasts-${episodeId}`
- Info: `/neon/api/applepodcasts/lookup?id=${episodeId}&entity=podcastEpisode` (BO `/applepodcasts/lookup?…`); upstream domain `itunes.apple.com`
- attributeTemplate: `{"applePodcastsEpisodeId": "${episodeId}", "applePodcastsShowId": "${showId}", "applePodcastsCountry": "${cc}", "applePodcastsSlug": "${slug}", "sourceUrl": "${link}"}`; title `${source.results.0.trackName}` if Task 1 confirmed array paths reachable in JSON, else `Apple Podcasts episode ${episodeId}` (note in block comment that Neon template array support is checked live in Task 7); `ContentTypes.AUDIO`; label `Apple Podcasts Episode`
- .mt: credit `Apple Podcasts®`, by-line/contact empty, no duration
- Folders: `createAudioFolders`; insert rule as Task 4 with `AUTOID00000013`, `class="applepodcasts"`, name `Apple Podcasts episode`
- Component `ApplePodcastsAudio/`: iframe `https://embed.podcasts.apple.com/{cc}/podcast/{slug}/id{showId}?i={episodeId}&theme={auto|light|dark}`, height 175 px, `sandbox="allow-forms allow-popups allow-same-origin allow-scripts allow-top-navigation-by-user-activation"`; extra setting `theme` (`Auto`/`Light`/`Dark`, default `Auto`)
- [ ] Steps: implement → checks incl. xmllint → commit.

---

### Task 7: Sandbox routes, apply, live check and MSO handoff

**Files:**
- Create: NIEx `scripts/provider-checks/add-sandbox-providers.mjs`
- Modify: `~/.neon/sandboxes/demorc/values.yaml` (via the script only)
- Create: NIEx `docs/providers/embed-batch-1-checks.html`
- Modify: NIEx `docs/providers/embed-batch-1-mso-handoff.md`

**Interfaces:** Consumes `fixtures/embed-batch-1.json` (`providers.*.domain`, `iframeHosts`).

- [ ] **Step 1: Implement `add-sandbox-providers.mjs <values.yaml> <fixtures.json>`**
  - Inserts, right after the `    providers:` line, one block per provider not already present, identical in shape to the `dailymotion:` block (`enabled`, `domain`, `port: 443`, `scheme: "https"`, `neonapp`/`backoffice` `route_path` + `regex_uri`, `headers.set.X-Neon-Provider`).
  - Appends missing `https://<host>` entries from `iframeHosts` to the `appDomainsFrame:` line.
  - Idempotent; writes a `.bak` copy first; prints only provider names and hosts added — never file content.
  - `--dry-run` prints the same summary without writing.

- [ ] **Step 2: Dry run, then apply**
  Run: `node scripts/provider-checks/add-sandbox-providers.mjs ~/.neon/sandboxes/demorc/values.yaml scripts/provider-checks/fixtures/embed-batch-1.json --dry-run`
  Expected: 5 providers and 5 hosts listed (fewer if spike dropped some). Re-run without `--dry-run`; a second real run reports nothing to add.

- [ ] **Step 3: Apply to the sandbox (needs the PM's go — restarts pods)**
  Ask the controller to confirm, then run `neon reload` and `neon applysetup`. Expected: both complete without error; `kubectl get apisixroute -A | grep -E 'vimeo|tiktok|spotify|soundcloud|applepodcasts'` lists the new routes.

- [ ] **Step 4: Build the PM check page `docs/providers/embed-batch-1-checks.html`**
  Standalone HTML (no external assets). Per provider: sample URL (with copy button), and checks with Pass/Fail/Note controls:
  1. In Neon, open any article in the Example workspace, click inside the body text, paste the URL → the provider component appears (player visible, not blank).
  2. Paste the second URL form from the fixtures → the same object is reused (no new object in the Library folder).
  3. Open the component Settings → change layout and caption → the component updates.
  4. Open the provider's Video or Audio Components folder (Library) → the object is listed with a readable title.
  5. In search, filter Providers → the provider name is listed.
  A "Copy results" button producing a plain-text report (`provider – check – result – note`) plus a selectable textarea fallback.

- [ ] **Step 5: Complete the handoff doc** — per provider: provider name, upstream domain, route paths (NeonApp + BO), auth (none), secret (none), iframe hosts for `appDomainsFrame`, role `PROVIDER_<NAME>` with `UPLOAD`, note that Directory and NeonApp must restart before the role is assigned; plus the "Later" list.

- [ ] **Step 6: Commit (NIEx)**
```bash
git add scripts/provider-checks/add-sandbox-providers.mjs docs/providers
git commit -m "feat(providers): sandbox route script, batch 1 checks page and MSO handoff"
```

- [ ] **Step 7: PM sign-off** — hand the check page to the PM; batch 2 planning starts only after they paste back results with all checks passing or explicitly accepted.
