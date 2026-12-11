# Social live publishing (video networks + LinkedIn) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Real publishing for LinkedIn, TikTok, YouTube Shorts, Instagram Reels and Vimeo from the Social Suite, with tokens renewed automatically and a one-time sign-in CLI.

**Architecture:** A file-backed token store (`data/social/tokens.json`) seeded from `.env` and renewed by per-network auth modules; five connectors with the existing connector shape, registered in `connector-registry.js`; video connectors get the rendered Cloudinary video through `publishVia` opts; a daily timer renews tokens; `/networks` exposes token health (no secrets) and the Social panel shows warnings.

**Tech Stack:** Node 22 CommonJS, Fastify, global `fetch` (injected as `deps.fetchImpl` in tests, like `cloudinary-connector.js`), `node:test` + `node:assert/strict`.

**Spec:** `docs/superpowers/specs/2026-12-11-social-live-video-linkedin-design.md` (read its "Settled after the builder check" section: it overrides earlier sections where they differ).

## Global Constraints

- Never log, return over HTTP, store in Neon, or commit any token/secret. `tokenHealth()` and `/networks` carry only `ok`, `expiresAt`, `needsSignInBy`, `error`, `warning`, `source`.
- Keys alone never make a network live: live = platform in `SOCIAL_LIVE_NETWORKS` (default `bluesky`) AND connector `getStatus().configured === true`.
- Platform ids exactly: `linkedin`, `tiktok`, `youtubeshorts`, `reels`, `vimeo` (from `VIDEO_NETWORKS = ['tiktok', 'youtubeshorts', 'reels', 'vimeo']` in `src/helpers/social/metadata.js`).
- Connector shape: `{ platform, displayName, getStatus(), publish(text, opts), getMetrics(postId) }`; `publish` resolves `{ success: true, postId, postUrl, publishedAt, visibility? }`.
- Static config via `serviceConfig(name)` / `missingServiceFields(name, fields)` from `src/helpers/neon-env`; empty string = missing.
- I/O functions take an optional last `deps` arg (`{ fetchImpl, envVars, now, store }`) for tests; no live HTTP in tests.
- Token store file: `path.join(process.cwd(), 'data', 'social', 'tokens.json')`, mode `0600`, atomic write (temp file + rename).
- Defaults: `TIKTOK_PRIVACY=SELF_ONLY`, TikTok `FILE_UPLOAD` unless `TIKTOK_PULL_FROM_URL=true`, `YOUTUBE_PRIVACY=private`, `VIMEO_PRIVACY=unlisted`.
- Timeouts: TikTok publish status poll ≤ 3 min; Reels container poll ≤ 5 min.
- CLI callback: `http://localhost:8765/callback` (port overridable with `--port`).
- New tests must be added to the `test` script in `package.json` (it lists files/globs explicitly); `npm test` must stay green.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Two posts at once on TikTok both find an expired access token → only one refresh call; the second waits and reuses it (rotated refresh token not burned). Test in Task 1.
2. `.env` refresh token changed after the store was seeded (user re-ran sign-in) → store reseeds from env instead of using the stale stored token. Test in Task 1.
3. Token store file not writable → token still served from memory, `tokenHealth` shows `error: "token store not writable"`. Test in Task 1.
4. Video network listed live but no rendered video → existing `NO_VIDEO` error, connector never called. Test in Task 8.
5. A connector error carrying the token in the URL or body → error message returned to the panel must not contain the token. Test in Task 3 (LinkedIn) and Task 6 (TikTok).

---

### Task 1: Token store

**Files:**
- Create: `src/helpers/social/token-store.js`
- Test: `test/social/token-store.test.js`
- Modify: `package.json` (test glob `test/social/*.test.js` already covers it — verify)

**Interfaces:**
- Produces:
  - `createTokenStore({ filePath, seeds, renewers, now = Date.now, log = console.log }) -> store`
    - `seeds: { [network]: () => SeedRecord | null }` — `SeedRecord = { accessToken?, refreshToken?, expiresAt?: number(ms), refreshExpiresAt?: number(ms), extra?: object }`
    - `renewers: { [network]: { renew: async (record) => Record, dueAtUse: (record, nowMs) => bool, dueDaily: (record, nowMs) => bool, health?: (record, nowMs) => { needsSignInBy?: number, warning?: string } } }`
  - `store.getToken(network) -> Promise<string>` — loads (seeding if needed), renews when `dueAtUse`, returns access token; throws `Error('<network>: not signed in — run npm run social:auth -- <network>')` when no token.
  - `store.getRecord(network) -> Promise<Record|null>`; `store.saveRecord(network, record) -> Promise<void>` (used by connectors to cache e.g. LinkedIn author URN in `extra`).
  - `store.renewAll(networks: string[]) -> Promise<{ [network]: 'renewed' | 'ok' | 'failed: <msg>' }>` — uses `dueDaily`.
  - `store.tokenHealth(networks: string[]) -> Promise<{ [network]: { ok, expiresAt?, needsSignInBy?, error?, source } }>`
  - `Record = SeedRecord & { updatedAt, source: 'env' | 'refresh' | 'cli', seedHash, lastError? }`
- Seeding rule: `seedHash = sha256(refreshToken || accessToken)` of the env seed; if stored `seedHash` differs from current env seed hash, reseed from env.
- Concurrency: per-network in-flight promise; concurrent `getToken` calls share one `renew`.
- Renew failure: keep old record, set `lastError`, rethrow from `getToken`, report in `tokenHealth`/`renewAll`.

- [ ] **Step 1: Write failing tests** in `test/social/token-store.test.js` (use `fs.mkdtempSync` dirs):
  - `seeds from env on first read and persists with mode 0600`
  - `reseeds when env seed hash changes`
  - `renews when dueAtUse and persists rotated refresh token` (renewer returns new refreshToken; file contains it; second getToken does not renew)
  - `concurrent getToken calls share one renew` (`Promise.all` of 2 → renew called once)
  - `renew failure keeps old record and reports lastError in tokenHealth`
  - `unwritable store serves token from memory and reports error` (filePath inside a read-only dir via `fs.chmodSync(dir, 0o500)`; health error === `'token store not writable'`)
  - `tokenHealth never contains token values` (assert `JSON.stringify(health)` excludes access/refresh strings)
  - `renewAll uses dueDaily and returns per-network status`
- [ ] **Step 2:** `node --test test/social/token-store.test.js` → FAIL (module missing).
- [ ] **Step 3:** Implement `src/helpers/social/token-store.js` per Interfaces.
- [ ] **Step 4:** Re-run → PASS; `npm test` → all green.
- [ ] **Step 5:** Commit `feat(social): file-backed token store with renewal and env seeding`.

### Task 2: Per-network auth modules, service config, default store

**Files:**
- Create: `src/connectors/social-auth/tiktok.js`, `youtube.js`, `instagram.js`, `linkedin.js`, `index.js`
- Create: `src/helpers/social/tokens.js` (default singleton)
- Modify: `src/helpers/neon-env/services.js` (`GLOBAL_SERVICES`)
- Test: `test/connectors/social-auth.test.js` (add to `package.json` test script)

**Interfaces:**
- Consumes: `createTokenStore` (Task 1).
- `GLOBAL_SERVICES` additions/changes (field → env):
  - `tiktok: { clientKey: 'TIKTOK_CLIENT_KEY', clientSecret: 'TIKTOK_CLIENT_SECRET', refreshToken: 'TIKTOK_REFRESH_TOKEN', privacy: 'TIKTOK_PRIVACY', pullFromUrl: 'TIKTOK_PULL_FROM_URL' }`
  - `youtubeshorts: { clientId: 'YOUTUBE_CLIENT_ID', clientSecret: 'YOUTUBE_CLIENT_SECRET', refreshToken: 'YOUTUBE_REFRESH_TOKEN', privacy: 'YOUTUBE_PRIVACY' }`
  - `vimeo: { accessToken: 'VIMEO_ACCESS_TOKEN', privacy: 'VIMEO_PRIVACY' }`
  - `instagram`: add `appId: 'INSTAGRAM_APP_ID', appSecret: 'INSTAGRAM_APP_SECRET'`
  - `linkedin: { accessToken: 'LINKEDIN_ACCESS_TOKEN', orgId: 'LINKEDIN_ORG_ID', author: 'LINKEDIN_AUTHOR', tokenExpiresAt: 'LINKEDIN_TOKEN_EXPIRES_AT', clientId: 'LINKEDIN_CLIENT_ID', clientSecret: 'LINKEDIN_CLIENT_SECRET' }`
- Each `social-auth/<n>.js` exports `{ network, seedFromEnv(deps) -> SeedRecord|null, renew(record, deps) -> Promise<Record>, dueAtUse(record, now), dueDaily(record, now), health?(record, now), authorizeUrl({ redirectUri, state, codeChallenge? }, deps) -> string, exchangeCode({ code, redirectUri, codeVerifier? }, deps) -> Promise<{ envLines: string[], record: SeedRecord }> }`.
  - `tiktok`: token endpoint `https://open.tiktokapis.com/v2/oauth/token/` (form-encoded, `grant_type=refresh_token`); seed has only refreshToken (access fetched on first use); `dueAtUse`: no access token or expires within 10 min; `dueDaily`: refresh expires within 30 days OR `updatedAt` older than 7 days; authorize `https://www.tiktok.com/v2/auth/authorize/` scope `user.info.basic,video.publish` with PKCE S256. `envLines`: `TIKTOK_REFRESH_TOKEN=…`.
  - `youtube` (network `youtubeshorts`): `https://oauth2.googleapis.com/token`; `dueAtUse` as TikTok; `dueDaily` always false (refresh tokens don't rotate); authorize `https://accounts.google.com/o/oauth2/v2/auth` scope `https://www.googleapis.com/auth/youtube.upload`, `access_type=offline`, `prompt=consent`. `envLines`: `YOUTUBE_REFRESH_TOKEN=…`.
  - `instagram` (also used by `reels`): seed `{ accessToken, expiresAt? }`; on first renew-check without known expiry call `GET https://graph.facebook.com/v21.0/debug_token?input_token=<t>&access_token=<appId>|<appSecret>`; `expires_at === 0` → `extra.neverExpires = true`. Renew: `GET https://graph.facebook.com/v21.0/oauth/access_token?grant_type=fb_exchange_token&client_id&client_secret&fb_exchange_token`. `dueAtUse` false; `dueDaily`: not neverExpires and expires within 10 days. Missing app id/secret when expiry exists → health `warning: 'INSTAGRAM_APP_ID/SECRET needed to renew'`. `exchangeCode` = exchange of a short-lived token given as `code` (CLI flow `--token`).
  - `linkedin`: `renew` throws `Error('linkedin: cannot renew — run npm run social:auth -- linkedin')`; `dueAtUse`/`dueDaily` false; seed `expiresAt` from `LINKEDIN_TOKEN_EXPIRES_AT` (ISO) or undefined; `health`: `needsSignInBy = expiresAt - 7 days`, or `warning: 'expiry unknown — re-run npm run social:auth -- linkedin'`. Authorize `https://www.linkedin.com/oauth/v2/authorization` scope `openid profile w_member_social`; token `https://www.linkedin.com/oauth/v2/accessToken`. `envLines`: `LINKEDIN_ACCESS_TOKEN=…`, `LINKEDIN_TOKEN_EXPIRES_AT=<ISO>`.
- `src/connectors/social-auth/index.js` exports `{ tiktok, youtubeshorts, reels: instagram, instagram, linkedin }` (reels and instagram share one store key `instagram`; export `storeKey(platform)` → `'instagram'` for `reels`).
- `src/helpers/social/tokens.js` exports `getStore()` (lazy singleton of `createTokenStore` with seeds/renewers from social-auth) and `resetStoreForTests(store)`.

- [ ] **Step 1: Failing tests** (`fetchImpl` stub recording calls):
  - `tiktok renew posts refresh_token grant and returns rotated refresh token`
  - `tiktok dueDaily true when updatedAt older than 7 days`
  - `youtube renew keeps existing refresh token when response omits it`
  - `instagram debug_token expires_at 0 marks neverExpires and dueDaily false`
  - `instagram renew uses fb_exchange_token with app id and secret`
  - `linkedin renew throws sign-in message; health needsSignInBy is expiry minus 7 days`
  - `linkedin health warns when expiry unknown`
  - `tiktok authorizeUrl includes code_challenge and S256`
  - `services: linkedin configured with access token only` (via `missingServiceFields('linkedin', ['accessToken'])` → `[]`)
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Implement modules, services entries, `tokens.js`.
- [ ] **Step 4:** run → PASS; `npm test` green.
- [ ] **Step 5:** Commit `feat(social): OAuth renew modules for TikTok, YouTube, Instagram, LinkedIn`.

### Task 3: LinkedIn connector

**Files:**
- Modify: `src/connectors/linkedin-connector.js` (replace stub)
- Test: `test/connectors/linkedin-connector.test.js` (add to `package.json`)

**Interfaces:**
- Consumes: `getStore()` from `src/helpers/social/tokens.js`; `opts.image = { buffer, contentType, alt }` (already supplied by `publishVia` via `loadImage`).
- `getStatus()`: configured iff `LINKEDIN_ACCESS_TOKEN` set.
- Author resolution: `LINKEDIN_AUTHOR` → else `LINKEDIN_ORG_ID` → `urn:li:organization:<id>` → else `GET https://api.linkedin.com/v2/userinfo` `sub` → `urn:li:person:<sub>`, cached in store record `extra.authorUrn`.
- Post: `POST https://api.linkedin.com/rest/posts`, headers `Authorization: Bearer`, `LinkedIn-Version: 202411`, `X-Restli-Protocol-Version: 2.0.0`; body `{ author, commentary, visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED' }, lifecycleState: 'PUBLISHED' }` plus `content: { media: { id: imageUrn, altText } }` when image. Image: `POST /rest/images?action=initializeUpload` `{ initializeUploadRequest: { owner: author } }` → PUT bytes to `uploadUrl`. Post id from `x-restli-id` header. `postUrl = https://www.linkedin.com/feed/update/<urn>/`.
- `getMetrics` returns `{ metrics: {} }` (zeros).

- [ ] **Step 1: Failing tests:** `posts text as person resolved from userinfo and caches author`, `uses LINKEDIN_AUTHOR when set`, `uploads image then references image urn`, `error message never contains the access token` (stub returns 401 body echoing token), `getStatus configured with access token only`.
- [ ] **Step 2–4:** fail → implement → pass; `npm test` green.
- [ ] **Step 5:** Commit `feat(social): live LinkedIn posting with image`.

### Task 4: Vimeo connector

**Files:** Create `src/connectors/vimeo-connector.js`; Test `test/connectors/vimeo-connector.test.js` (add to `package.json`).

**Interfaces:**
- `publish(text, { video: { url, posterUrl, title } })` → `POST https://api.vimeo.com/me/videos`, headers `Authorization: bearer <VIMEO_ACCESS_TOKEN>`, `Accept: application/vnd.vimeo.*+json;version=3.4`; body `{ upload: { approach: 'pull', link: url }, name: title || first 60 chars of text, description: text, privacy: { view: privacy } }`. Returns `postId` = uri tail, `postUrl` = response `link`, `visibility` = privacy.
- Throws `Error('Vimeo: no rendered video')` when `opts.video?.url` missing.

- [ ] Steps: tests `pull upload body and returned link`, `defaults privacy to unlisted`, `fails without video` → fail → implement → pass → commit `feat(social): live Vimeo posting via pull upload`.

### Task 5: Instagram Reels connector

**Files:** Create `src/connectors/reels-connector.js`; Test `test/connectors/reels-connector.test.js` (add to `package.json`).

**Interfaces:**
- Consumes: `serviceConfig('instagram')` for `accountId`; access token via `getStore().getToken('instagram')`.
- `getStatus`: same required fields as Instagram (`accountId`, `accessToken`).
- Container `POST https://graph.facebook.com/v21.0/<accountId>/media` params `media_type=REELS`, `video_url`, `caption=text`, `cover_url=posterUrl` (if any), `share_to_feed=true`; poll `GET /<container>?fields=status_code` every 5 s up to 5 min (`deps.sleep` injectable); `FINISHED` → `POST /<accountId>/media_publish creation_id`; then `GET /<mediaId>?fields=permalink` for `postUrl`.
- Also: make `instagram-connector.js` read its token through `getStore().getToken('instagram')` so renewal applies to both.

- [ ] Steps: tests `creates REELS container, polls, publishes, returns permalink`, `ERROR status throws readable message`, `times out after 5 minutes` (fake sleep/now) → fail → implement → pass → `npm test` (existing instagram tests stay green) → commit `feat(social): live Instagram Reels posting`.

### Task 6: TikTok connector

**Files:** Create `src/connectors/tiktok-connector.js`; Test `test/connectors/tiktok-connector.test.js` (add to `package.json`).

**Interfaces:**
- Token via `getStore().getToken('tiktok')`; `getStatus` configured iff client key, secret, refresh token set.
- `POST https://open.tiktokapis.com/v2/post/publish/video/init/` body `{ post_info: { title: text (≤2200), privacy_level }, source_info }`:
  - pull: `{ source: 'PULL_FROM_URL', video_url }`
  - default: download MP4 (`fetchImpl(url)`), `{ source: 'FILE_UPLOAD', video_size, chunk_size, total_chunk_count }` with one chunk when size ≤ 64 MB (else 10 MB chunks, last chunk takes remainder); PUT to `upload_url` with `Content-Range: bytes a-b/total`, `Content-Type: video/mp4`.
- Poll `POST /v2/post/publish/status/fetch/` `{ publish_id }` every 5 s until `PUBLISH_COMPLETE` (success) or `FAILED` (throw `TikTok: <fail_reason>`), max 3 min.
- Username via `GET /v2/user/info/?fields=username`, cached in store `extra.username`; `postUrl = https://www.tiktok.com/@<username>`; `postId = publish_id`; `visibility = privacy_level`.
- Error mapping: error codes containing `unaudited` or `privacy_level_option_mismatch` → `TikTok: unaudited app — set the account to private and use TIKTOK_PRIVACY=SELF_ONLY`; `access_token_invalid` → `TikTok: token expired — run npm run social:auth -- tiktok`.

- [ ] Steps: tests `file upload single chunk then completes`, `pull from url when enabled`, `chunking for 70 MB uses 10 MB chunks` (size math only, stubbed bytes), `maps unaudited error`, `FAILED status throws reason`, `error message never contains the access token` → fail → implement → pass → commit `feat(social): live TikTok posting`.

### Task 7: YouTube Shorts connector

**Files:** Create `src/connectors/youtubeshorts-connector.js`; Test `test/connectors/youtubeshorts-connector.test.js` (add to `package.json`). (Do not touch the existing search-only `youtube-connector.js`.)

**Interfaces:**
- Token via `getStore().getToken('youtubeshorts')`; `getStatus` configured iff client id, secret, refresh token set.
- `POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status` with JSON `{ snippet: { title: (title || text).slice(0, 100), description, categoryId: '25' }, status: { privacyStatus, selfDeclaredMadeForKids: false } }`, header `X-Upload-Content-Type: video/mp4`; `Location` header → PUT buffered MP4 bytes.
- `description = text + '\n\n' + articleUrl` (articleUrl from `opts.video.articleUrl`, skip if absent) and append `#Shorts` if not present.
- `postUrl = https://youtube.com/shorts/<id>`, `visibility = privacyStatus`.

- [ ] Steps: tests `resumable init then upload, returns shorts url`, `appends #Shorts once`, `defaults to private` → fail → implement → pass → commit `feat(social): live YouTube Shorts upload`.

### Task 8: Registry, publish flow, token health API, daily renewal

**Files:**
- Modify: `src/connectors/connector-registry.js`, `src/helpers/social/publish.js`, `src/requestHandlers/social-suite.js` (`getNetworks`), `server.js`
- Create: `src/helpers/social/token-renewal.js`
- Test: `test/connectors/connector-registry.test.js` (extend), `test/social/video-publish.test.js` (extend), `test/social/token-renewal.test.js`

**Interfaces:**
- Registry: register `tiktok`, `youtubeshorts`, `reels`, `vimeo`; remove the always-simulated video rule (`networkStatus` and `publishVia`); video networks follow `isLive`. `networkStatus()` entries gain `tokenHealth` (from `getStore().tokenHealth([...live platforms])`, mapping `reels` → `instagram` key) — make `networkStatus` `async` and update its caller in `getNetworks`.
- `publishVia(platform, text, opts)`: passes `opts.video` through to connector.
- `publish.js`: for video networks pass `{ video: { url: render.secureUrl, posterUrl: render.posterUrl, title: draft[net].title, articleUrl: state.url } }`; keep `NO_VIDEO` behaviour; add `visibility` from result to `patch[net]` when present.
- `getNetworks` response per network adds `tokenHealth` (omitted in demo mode).
- `token-renewal.js`: `startTokenRenewal({ store, networks: () => string[], log, setTimeoutImpl, setIntervalImpl }) -> stop()` — first run after 60 000 ms, then every 86 400 000 ms; logs `[social-tokens] <network>: <status>`. `server.js` calls it after listen with live networks that have a renewer.

- [ ] Steps: tests
  - registry: `video network with keys but not in SOCIAL_LIVE_NETWORKS stays simulated`, `video network live when listed and configured calls connector with video opts`, `networkStatus exposes tokenHealth without secrets`
  - publish: `video network without render stays NO_VIDEO and connector not called`, `passes video url/poster/title/articleUrl`, `stores visibility on patch`
  - renewal: `first run after 60s then daily; logs status only`
  → fail → implement → pass → `npm test` green → commit `feat(social): video networks go live via registry, token health and daily renewal`.

### Task 9: Sign-in CLI, env files, setup guide

**Files:**
- Create: `scripts/social-auth.mjs`; Modify `package.json` (`"social:auth": "node --env-file-if-exists=.env scripts/social-auth.mjs"`)
- Modify: `.env.example`, `.env` (append empty keys only; never print values), `docs/social-suite.md` ("Going live" section + manual checks L1–L5)
- Test: `test/social/social-auth-cli.test.js` (pure helpers only: arg parsing, PKCE pair, env line formatting)

**Interfaces:**
- `node scripts/social-auth.mjs <tiktok|youtube|linkedin|instagram> [--port 8765] [--token <short-lived>]`; `youtube` maps to `youtubeshorts` module. Starts `http.createServer` on `/callback`, prints authorize URL and runs `open <url>` on macOS, validates `state`, calls `exchangeCode`, prints `envLines`, writes the record to the token store when `data/` exists. `instagram` uses `--token` (no browser).
- Export testable helpers from `scripts/social-auth-lib.mjs`: `parseArgs(argv)`, `pkcePair()` → `{ verifier, challenge }` (S256 base64url), `formatEnvLines(lines)`.
- `.env.example` block exactly as in spec §7, with comments on: redirect URI to register, TikTok account must be private before audit, Google app must be "In production" (Testing = 7-day tokens).
- Docs: per network — developer app, product/scopes, redirect URI, `npm run social:auth -- <n>`, what stays private, add to `SOCIAL_LIVE_NETWORKS`, redeploy with `npm run sandbox:up -- --neon demorc`.

- [ ] Steps: tests `parseArgs`, `pkcePair challenge is base64url sha256 of verifier`, `formatEnvLines` → fail → implement → pass → manually run `node scripts/social-auth.mjs tiktok --dry-run` prints an authorize URL containing `code_challenge` (add `--dry-run`: print URL, no server) → commit `feat(social): social:auth sign-in CLI and live setup guide`.

### Task 10: Social panel warnings and visibility note (CONF, outside NIEx git)

**Files:** `~/.neon/data/demorc-neon/conf/application/ui-custom/components/panels/SocialSuite/{SocialApi.ts,SocialCard.tsx}`

**Interfaces:**
- Consumes: `/networks` `tokenHealth` (Task 8), posted `visibility`.
- `SocialApi.ts`: network type gains `tokenHealth?: { ok: boolean; expiresAt?: number; needsSignInBy?: number; error?: string; warning?: string }`.
- `SocialCard.tsx`: when `tokenHealth.error` → warning line `"<Name> token renewal failed: <error>"`; when `needsSignInBy` within 14 days → `"<Name> sign-in expires on <d MMM> — run npm run social:auth -- <network>"`; when `warning` → show it. Posted box: `visibility` in `SELF_ONLY|private` → "Visible only to the account owner"; `unlisted` → "Unlisted".

- [ ] Steps: edit → syntax check with `~/Repos/neon-import-server/node_modules/esbuild/bin/esbuild <file> --loader:.tsx=tsx --format=esm >/dev/null` → restart uicomponents (`kubectl --context rancher-desktop -n demorc rollout restart deploy/demorc-uicomponents`) → commit in CONF repo (`poc/demorc`) `feat(social panel): token warnings and private-post note`.
