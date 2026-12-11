# Social Suite: live publishing for video networks and LinkedIn

Date: 2026-12-11
Status: draft, awaiting approval
Builds on: `2026-12-07-social-media-suite-design.md` (phase 1, text posts) and `2026-12-08-social-suite-video-design.md` (phase 2, video)

## Intent

Social Suite turns a Neon article into approved per-network drafts and posts them. Today only Bluesky publishes for real; X, Threads, Facebook and Instagram can if their keys are set; LinkedIn and the four video networks (TikTok, YouTube Shorts, Instagram Reels, Vimeo) are always simulated.

The goal is **client demos with our own test accounts**: during a demo the presenter clicks "Post now" in the Social panel and the post really appears on a channel we own, opened live in another tab. It does not have to be public: a post visible only to the signed-in account owner is good enough, because the presenter is signed in during the demo.

## Goals

1. Real publishing for **LinkedIn** (text + image), **TikTok**, **YouTube Shorts**, **Instagram Reels** and **Vimeo** (the rendered video), through the existing `publishVia` path, opt-in per network via `SOCIAL_LIVE_NETWORKS`.
2. **Automatic token renewal**, so a demo environment does not break between demos because a token expired:
   - tokens are renewed before use when close to expiry;
   - a daily background job renews them even when nothing is posted;
   - rotated tokens (TikTok issues a new refresh token on every refresh) are persisted so the next renewal works;
   - where a network does not allow automatic renewal, the Social panel shows a dated warning.
3. **One-time sign-in helper**: `npm run social:auth -- <network>` runs the OAuth sign-in in a browser and prints the long-lived values to put in `.env`.
4. **All needed keys** documented in `.env.example` and added (empty) to `.env`, plus a setup guide per network in `docs/social-suite.md`.

## Non-goals

- Passing TikTok / YouTube / LinkedIn app reviews. That is account-admin work outside code; the code must simply work before and after review.
- "Connect account" buttons in the Social panel (approach B below).
- Metrics for the new networks beyond what each API returns cheaply; `getMetrics` may return zeros where the API needs extra scopes.
- Multiple accounts per network, or per-Neon-environment accounts. One account per network per NIEx deployment.
- Changing how drafts, videos or images are generated.

## Anti-goals (would make this a failure even if it works)

- A demo that fails because a token silently expired. Expiry must be renewed or announced ahead.
- Secrets leaking: tokens never in logs, API responses, the panel, Neon metadata or git.
- A network becoming live by accident: having keys alone must not publish for real.
- Breaking the current simulated flow for anyone without keys.

## Constraints

- Node 22, Fastify, CommonJS, axios, `node:test` (`npm test`). Follow existing connector shape: `{ platform, displayName, getStatus(), publish(text, opts), getMetrics(postId) }`.
- Service config goes through `src/helpers/neon-env/services.js` (`GLOBAL_SERVICES` maps fields to env names; `missingServiceFields` treats empty strings as missing).
- NIEx runs on the local k8s sandbox; `/app/data` is a persistent volume (`helmchart/values.yaml`, `niex-data`), so files written there survive pod restarts. Locally, `data/` in the repo (git-ignored).
- Rendered videos are public MP4s on Cloudinary (`render.secureUrl`, plus `posterUrl`), 9:16, about 30–60 s.

### What each network allows (as of 2026-12)

| Network | Auth | Token lifetime | Upload | Visibility before review |
|---|---|---|---|---|
| TikTok (Content Posting API, Direct Post) | OAuth 2 + PKCE, scope `video.publish` | access 24 h; refresh 365 d, **rotated on every refresh** | `PULL_FROM_URL` needs a verified URL prefix/domain; otherwise `FILE_UPLOAD` (chunked) | `SELF_ONLY` until the app passes audit |
| YouTube (Data API v3) | Google OAuth 2, scope `youtube.upload`, `access_type=offline` | access 1 h; refresh long-lived **only if the Google app is "In production"** (Testing = 7 d) | resumable upload of the bytes; no pull from URL | unverified apps' uploads are locked private |
| Instagram Reels (Graph API) | existing Instagram long-lived token | 60 d, refreshable (`ig_refresh_token` / FB long-lived exchange) | container with `media_type=REELS`, `video_url` (pull) | public; needs Business/Creator account linked to a FB Page |
| Vimeo | personal access token, scopes `upload public` | never expires | `upload.approach=pull`, `link=<url>` | per privacy setting |
| LinkedIn | OAuth 2 (3-legged), scopes `w_member_social` (+ `openid profile` to read the member id) | 60 d, **no refresh token** without Marketing/Community Management partner approval | Posts API; image via Images API upload | public |

## Approaches considered

- **A. Sign in once with a CLI helper, tokens seeded from `.env`, NIEx renews them** — chosen. Same setup style as Bluesky today, free, small. Cost: each demo environment needs a one-time sign-in; TikTok/YouTube posts stay private until those apps pass review.
- **B. "Connect account" buttons in the Social panel** — rejected for now: needs a registered OAuth redirect per host and per network plus secure per-environment token storage; much bigger for the same demo outcome.
- **C. A paid multi-network posting service (e.g. Ayrshare)** — rejected: ~$50–150/month, and the demo would show a third party rather than Neon posting directly.

The user picked **A, with automatic token renewal** ("A but can we have an autokey rotation renewal?").

## Design

### 1. Token store (`src/helpers/social/token-store.js`)

- One JSON file: `data/social/tokens.json` (path from `process.cwd()`, like `neon-config-connector.js`), mode `0600`, written atomically (write temp file, rename).
- Shape per network: `{ accessToken, refreshToken?, expiresAt?, refreshExpiresAt?, updatedAt, source: "env" | "refresh" }`.
- **Seeding:** on first read for a network, values come from `.env`. If `.env` changes (user re-runs the sign-in and pastes a new refresh token), the env value wins: store a hash of the env-seeded refresh token and reseed when it differs. *(My call: lets re-sign-in work without deleting files.)*
- **API:** `getToken(network)` → valid access token (renewing first if it expires within 10 minutes); `renewAll()` → renews what is close to expiry (thresholds in "Settled after the builder check" #7), returns a per-network summary; `tokenHealth()` → `{ network: { ok, expiresAt, needsSignInBy?, error? } }` with no secret values.
- Per-network renew functions live with each connector (`renewToken(stored, cfg)` → new stored record). A per-network lock (in-process promise) prevents two concurrent refreshes from burning a rotated TikTok token.
- Renewal failure: keep the old record, record `lastError`, surface it in `tokenHealth`; never delete tokens.

### 2. Daily renewal

- A timer in `server.js` start-up (no new dependency): run `renewAll()` 60 s after boot, then every 24 h. Log one line per network: `renewed`, `ok until <date>`, or `failed: <reason>` — never the token.
- Only networks in `SOCIAL_LIVE_NETWORKS` with credentials are touched.

### 3. One-time sign-in CLI (`scripts/social-auth.mjs`, `npm run social:auth -- <network>`)

- Supports `tiktok`, `youtube`, `linkedin`, `instagram` (exchange a short-lived token for a long-lived one). Vimeo needs no flow: the guide says to create a personal token in the Vimeo developer page.
- Starts a local HTTP listener on `http://localhost:8765/callback` (port overridable), opens/prints the authorize URL, receives the code, exchanges it, and prints the `.env` lines to paste (e.g. `TIKTOK_REFRESH_TOKEN=...`). It also writes the token store directly when run where `data/` is the live store. *(My call: printing is the documented path; writing the store is a convenience for local runs.)*
- Each network's app must have `http://localhost:8765/callback` registered as a redirect URI; the setup guide says so.
- For the sandbox: the user runs the CLI on the Mac, pastes the values into `.env`, and redeploys with `npm run sandbox:up` (env already flows into the pod secret).

### 4. Connectors

All follow the existing connector shape and use `serviceConfig(name)` for static keys and `tokenStore.getToken(name)` for access tokens.

- **`linkedin-connector.js`** (replace the stub):
  - Author: `LINKEDIN_AUTHOR` if set (`urn:li:person:…` or `urn:li:organization:…`), else the signed-in member, resolved once via `/v2/userinfo` (`sub`) and cached in the token store. **Default is posting as a person** (instant "Share on LinkedIn" product); org pages work only with an approved app and an org URN.
  - Text post via `POST /rest/posts` (`LinkedIn-Version` header, `Content-Type: application/json`); with image: register upload via Images API, PUT bytes, reference the image URN. Uses the existing `loadImage` path (same as Bluesky).
  - Post URL: `https://www.linkedin.com/feed/update/<urn>/`.
  - Renewal: none possible; `tokenHealth` reports `needsSignInBy = expiresAt - 7 days`. `LINKEDIN_TOKEN_EXPIRES_AT` is printed by the CLI so the store knows the date; if unknown, assume 60 days from first seed.
  - The existing `LINKEDIN_ORG_ID` / `LINKEDIN_ACCESS_TOKEN` keys stay supported: `LINKEDIN_ORG_ID` set means author `urn:li:organization:<id>`.
- **`tiktok-connector.js`** (new): Direct Post `POST /v2/post/publish/video/init/`; `privacy_level` from `TIKTOK_PRIVACY` (default `SELF_ONLY`, the only value an unaudited app may use). Source: `PULL_FROM_URL` with the Cloudinary URL if `TIKTOK_PULL_FROM_URL=true` (requires the Cloudinary domain/URL prefix verified in the TikTok app), else `FILE_UPLOAD`: NIEx downloads the MP4 and uploads it in one or more chunks. Poll `/v2/post/publish/status/fetch/` until `PUBLISH_COMPLETE` or failure (timeout 3 min). TikTok returns no public URL for SELF_ONLY posts: return the profile URL `https://www.tiktok.com/@<username>` (from `/v2/user/info/`), and the publish id as `postId`.
- **`youtubeshorts-connector.js`** (new, platform `youtubeshorts`): resumable upload to `https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`; NIEx streams the MP4 from Cloudinary. Snippet: title from the draft `title` (YouTube Shorts drafts already have one), description = caption + hashtags + article link, `#Shorts` appended if absent. `privacyStatus` from `YOUTUBE_PRIVACY` (default `private`; unverified apps are forced private anyway). URL `https://youtube.com/shorts/<id>`.
- **Instagram Reels** (`reels` platform): new `reels-connector.js` reusing the Instagram config and token: container `media_type=REELS`, `video_url`, `caption`, optional `cover_url` = `posterUrl`; poll status (video processing is slower: up to 5 min); publish. Instagram token renewal (refresh every ~50 days) lives in the shared Instagram renew function, so the existing image connector benefits too.
- **`vimeo-connector.js`** (new): `POST /me/videos` with `upload.approach=pull`, `upload.link=<secureUrl>`, `name` = draft title, `description` = caption; `privacy.view` from `VIMEO_PRIVACY` (default `unlisted`). Return the `link` from the response. No polling needed for publish (Vimeo transcodes after; the link works immediately).

### 5. Registry and publish flow

- `connector-registry.js`: add `tiktok`, `youtubeshorts`, `reels`, `vimeo` (the ids in `VIDEO_NETWORKS`). Remove the "video networks always simulated" rule; they follow the same `isLive` rule as text networks.
- `publishVia(platform, text, opts)`: video connectors receive `opts.video = { url, posterUrl, title }`. `publish.js` passes it from `render` (already in scope there) for video networks.
- `networkStatus()` gains `tokenHealth` per network (`ok`, `expiresAt`, `needsSignInBy`, `error`) — no secrets.
- Errors keep today's shape (`patch[net] = { status: 'error', error: firstLine(err) }`), with readable messages: `TikTok: token expired — run npm run social:auth -- tiktok`.

### 6. Social panel (CONF `ui-custom/components/panels/SocialSuite`)

- The network status row already shows live/simulated. Add: when `needsSignInBy` is within 14 days or `error` is set, a warning line on that network's card: "LinkedIn sign-in expires on 3 Feb — run `npm run social:auth -- linkedin`" or "TikTok token renewal failed: <reason>".
- After posting a private post (TikTok SELF_ONLY, YouTube private, Vimeo unlisted), the posted box notes "Visible only to the account owner" / "Unlisted". *(My call: avoids a demo surprise when a client opens the link signed out.)*

### 7. Configuration

New env keys (in `.env.example` with comments, and empty in `.env`):

```
# TikTok (Content Posting API)
TIKTOK_CLIENT_KEY=
TIKTOK_CLIENT_SECRET=
TIKTOK_REFRESH_TOKEN=
#TIKTOK_PRIVACY=SELF_ONLY
#TIKTOK_PULL_FROM_URL=false

# YouTube Shorts (Data API v3 upload; YOUTUBE_APIKEY stays for search only)
YOUTUBE_CLIENT_ID=
YOUTUBE_CLIENT_SECRET=
YOUTUBE_REFRESH_TOKEN=
#YOUTUBE_PRIVACY=private

# Vimeo
VIMEO_ACCESS_TOKEN=
#VIMEO_PRIVACY=unlisted

# Instagram Reels: reuses INSTAGRAM_ACCOUNT_ID / INSTAGRAM_ACCESS_TOKEN
#INSTAGRAM_APP_ID=        (needed only for long-lived token exchange / refresh via FB)
#INSTAGRAM_APP_SECRET=

# LinkedIn (person by default; org needs an approved app)
LINKEDIN_CLIENT_ID=
LINKEDIN_CLIENT_SECRET=
LINKEDIN_ACCESS_TOKEN=
#LINKEDIN_TOKEN_EXPIRES_AT=
#LINKEDIN_AUTHOR=urn:li:person:xxxx | urn:li:organization:xxxx
#LINKEDIN_ORG_ID= (legacy, same as LINKEDIN_AUTHOR=urn:li:organization:<id>)
```

`docs/social-suite.md` gets a "Going live" section: per network, how to create the developer app, the redirect URI, which product/scopes to request, how to run `social:auth`, what stays private before review, and how to add the network to `SOCIAL_LIVE_NETWORKS`.

### 8. Testing

- Unit tests per connector with axios mocked (request shapes, polling, error mapping), per renew function (TikTok rotation persisted; YouTube 1-hour refresh; Instagram 60-day refresh; LinkedIn no-refresh health), token store (seeding, env-change reseed, atomic write, concurrent refresh lock, no secrets in `tokenHealth`), registry (keys alone do not make a network live; video networks now follow `isLive`), publish flow (video opts passed).
- No live calls in tests. Live checks are manual, added to `docs/social-suite.md` and the checks page, per network, once the user has test accounts.

## Settled after the builder check

Calls made after a builder read the draft (all mine unless noted; the user can override):

1. **Instagram token type.** The existing connector uses the Facebook-login flow (`graph.facebook.com`, Business account linked to a Page), so Reels uses the same. Renewal: `GET /oauth/access_token?grant_type=fb_exchange_token` with `INSTAGRAM_APP_ID` / `INSTAGRAM_APP_SECRET`. On first seed, call `debug_token`: if `expires_at` is 0 (a Page token derived from a long-lived user token never expires), store "never expires" and skip renewal. App id/secret are required only when the token does expire; `tokenHealth` says so if they are missing. The Instagram-Login (`graph.instagram.com`, `ig_refresh_token`) flow is out of scope.
2. **Token store persistence.** Checked 2026-12-11: `/app/data` in the sandbox pod is the PVC and writable; one replica. If a write fails, keep the token in memory, set `lastError: "token store not writable"` in `tokenHealth` (shown in the panel), and log it once. A wiped volume falls back to the `.env` seed; for TikTok that seed may already be rotated away, so the error says "run npm run social:auth -- tiktok".
3. **TikTok.** Default `FILE_UPLOAD` (no verified domain yet), `PULL_FROM_URL` opt-in. Default privacy `SELF_ONLY`. Unaudited apps also need the posting account set to private: the setup guide says so, and the connector maps TikTok's privacy/unaudited error codes to "TikTok: unaudited app — set the account to private and use TIKTOK_PRIVACY=SELF_ONLY".
4. **LinkedIn keys.** Required for status: `LINKEDIN_ACCESS_TOKEN` only. `LINKEDIN_ORG_ID` becomes optional (legacy alias for an org author). `LINKEDIN_CLIENT_ID` / `LINKEDIN_CLIENT_SECRET` are used by the CLI only and ignored by `getStatus`. No environment has LinkedIn keys today, so nothing breaks.
5. **Video title and description.** `composeText` for video networks already returns caption + hashtags without the article link. Video connectors use `text` as the description (YouTube appends the article link and `#Shorts` if absent) and `opts.video.title` from `draft[net].title`, which `publish.js` passes alongside `url` and `posterUrl`.
6. **LinkedIn expiry.** The CLI always prints `LINKEDIN_TOKEN_EXPIRES_AT`. If it is missing, `tokenHealth` reports expiry "unknown" with a warning to re-run the sign-in, instead of assuming a date.
7. **Daily job and restarts.** One global timer in `server.js` (tokens are per deployment, not per Neon environment). `renewAll()` renews only what is actually close to expiry: access tokens within 10 minutes (TikTok, YouTube) are renewed lazily on use, not by the timer; the timer renews TikTok when its refresh token is within 30 days of expiry or when no post has refreshed it in 7 days, Instagram within 10 days, and reports LinkedIn. Restarts under nodemon therefore do not burn refresh tokens, and because rotated tokens are persisted, an extra refresh is harmless anyway.

## What's left to the builder

- Exact API versions/headers (`LinkedIn-Version` month, Graph API version — reuse `v21.0`), chunk size for TikTok FILE_UPLOAD, polling intervals within the stated timeouts.
- Whether the YouTube upload streams or buffers (videos are small; either is fine).
- File layout inside `src/connectors/` and test file names, following existing patterns.
- How the CLI opens the browser (`open` on macOS, else print the URL).

## Rollout

1. Build and test on `social-suite`; nothing goes live until the user fills keys and lists the network in `SOCIAL_LIVE_NETWORKS`.
2. User creates developer apps and test accounts (guide in docs), runs `social:auth`, redeploys the sandbox.
3. Manual live checks per network.
