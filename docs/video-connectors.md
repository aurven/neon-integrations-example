# Video connectors (Social Suite phase 2 prep)

Backend-only connectors for the article-to-vertical-video flow: Shotstack renders, Cloudinary hosts. How they are used (flow, endpoints, folders, limits): see "Phase 2: video" in `docs/social-suite.md`.
Both read config via `serviceConfig()` (per-environment block, else global env vars) and are copied into the sandbox Secret by `sandbox:up` (registered in `src/helpers/neon-env/services.js`).

## Env
| Variable | Purpose |
|---|---|
| `SHOTSTACK_API_KEY` | Shotstack key (stage key for stage) |
| `SHOTSTACK_API_URL` | Base (`https://api.shotstack.io/edit/stage`) or a full `.../render` URL; normalised. Default is the stage base |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Cloudinary account |

Phase 2 also needs `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL` and `PEXELS_APIKEY` (already registered).

## `src/connectors/shotstack-connector.js`
`isConfigured()`, `submitRender(edit) -> {id}`, `getRender(id) -> {id,status,url,error}`, `waitForRender(id,{intervalMs,timeoutMs,deps})`, `buildVerticalEdit({audioUrl,durationSec,clips,captions,title})` (pure, 1080x1920 mp4, 25 fps), `normaliseBaseUrl(raw)`.
Statuses: queued, fetching, rendering, saving, done, failed.

## `src/connectors/cloudinary-connector.js`
`isConfigured()`, `signParams(params, secret)`, `uploadFromUrl(url, opts)`, `uploadBuffer(buf, filename, opts)`, `search({expression,resourceType,maxResults,nextCursor})`, `getResource(publicId, resourceType)`, `deleteResource(publicId, resourceType)`, `deliveryUrl(publicId, opts)`, `thumbnailUrl(publicId, resourceType)`.
Audio uploads use `resourceType: 'video'`. Uploads are signed; the secret is never sent.

## Limits and notes
- Shotstack stage is free but renders carry a watermark and are low-priority; output URLs expire (copy to Cloudinary promptly).
- Shotstack must be able to fetch every asset URL publicly. Some hosts return 403 to it (for example the `shotstack-assets` sample bucket); the render then fails with "access denied".
- Cloudinary Search is eventually consistent: a just-uploaded asset may not appear in `search` for a short time; `getResource` is immediate.

- `buildVerticalEdit` does not trim to `durationSec` (only the title length uses it): the soundtrack length sets the real video duration.
- Searching right after an upload can return 0 hits; callers should use the upload response instead.
- Timeouts: 30 s for Shotstack calls and Cloudinary search/get/delete, 120 s for uploads (override with `deps.timeoutMs` / `deps.uploadTimeoutMs`). `waitForRender` retries up to 3 consecutive poll failures (network, timeout, 5xx, and 429 rate limit); any other 4xx fails immediately. Between failed polls it backs off, waiting the poll interval times 2, then 4 (the counter resets after a good poll); `Retry-After` is not read.
- `deleteResource(id, type, { invalidate: true })` also invalidates CDN copies.

## Live smoke
`node --env-file=.env scripts/video-smoke.mjs` renders a 3 s clip, uploads it to `niex/tests` (tag `niex-smoke`), reads, searches and deletes it. Prints only ids and public URLs. Override the image with `SMOKE_IMAGE_URL`.
