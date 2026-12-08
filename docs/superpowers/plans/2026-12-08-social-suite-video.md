# Social Suite Phase 2 (Article to Vertical Video) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From the Social panel, an editor turns the open article into a 30–45 s vertical video, attaches it to the article as a Neon `cloudinaryvideo` object, and posts it (simulated) to TikTok, YouTube Shorts, Instagram Reels and Vimeo.

**Architecture:**
- NIEx adds a video script generator, an ElevenLabs-with-timestamps voice step, a caption chunker, a visuals picker and an async render job. The job chains ElevenLabs → Cloudinary (audio) → Shotstack → Cloudinary (video) and writes the render result into the article's `Social/Video/Draft`.
- Video networks become first-class entries in the existing social registry (`kind: 'video'`), so drafts, approve, publish, webhook and the simulated preview reuse the phase 1 paths.
- The native panel (CONF) adds a Video section and creates the Neon object from the editor session with `uploadExternalAsset`.

**Tech Stack:** Node 22, Fastify, CommonJS, node:test, xmldom/xpath (existing), native Neon panels (TSX, Neon Design System).

**Spec:** `docs/superpowers/specs/2026-12-08-social-suite-video-design.md`. Parent: `docs/superpowers/specs/2026-12-07-social-media-suite-design.md`.

## Global Constraints

- No new npm dependencies. CommonJS. Tests use node:test and run with `npm test`. Currently 598 tests, all passing. A new test file must be added to the `npm test` glob if it lives outside an already-globbed directory.
- **Neon safety:** only the local sandbox `https://neon-bo-demorc.neon.test`. Never neap-demorc or any remote env. Tests never call real Neon or real external APIs.
- Never print secrets or `.env` values.
- CONF (`~/.neon/data/demorc-neon/conf`) is outside git. Back up every existing CONF file before editing it, as `<file>.bak-video`.
- Video network keys and elements: `tiktok`→`Tiktok`, `youtubeshorts`→`Youtubeshorts`, `reels`→`Reels`, `vimeo`→`Vimeo`. Shared state lives in `Social/Video/Draft`, JSON text.
- **Caption limits:** tiktok 2200; youtubeshorts title 100 + description 5000; reels 2200; vimeo title 128 + description 5000. All video networks are simulated and none goes into `SOCIAL_LIVE_NETWORKS`.
- **Script:** 30–45 s, at most 110 words and 900 characters. The script carries no URL. Shape: `{ script, beats: [{ text, keywords[] }], title }`. One retry on bad JSON. Claude first, OpenAI as the fallback.
- **Render:**
  - 1080×1920 mp4 through the existing `buildVerticalEdit`.
  - Captions are 3–5 word chunks timed from the ElevenLabs alignment, bold white with a dark outline, in the lower third.
  - Visuals are the article main image (zoom) plus up to 4 Pexels portrait clips. With no main image: Pexels clips plus cards. With neither, fail with `No visuals found: add a main image`.
  - A title card opens the video; an end card shows the outlet name and `Read more on <outlet>`.
- **Cloudinary folders:**
  - `niex/social-video/<familyRef>/audio` and `niex/social-video/<familyRef>/video`;
  - demo mode uses `niex/social-video/demo` and never calls Neon.
- **Job:** asynchronous, in-memory, modelled on `src/helpers/podcast/jobs.js`. Steps: `scripting|voicing|uploading-audio|rendering|uploading-video|done|failed`. When the job is done, NIEx writes the render result into `Video/Draft` itself. A job lost on restart is reported as lost.
- **Posting video:**
  - A video post needs a rendered video (`Video/Draft.render.secureUrl`); it does not need the video to be attached.
  - On first publish, the webhook posts approved video networks only if a render exists. Otherwise those networks wait for Post now.
- Commits use Conventional Commits on branch `social-suite`, ending with a `Co-Authored-By:` trailer naming the implementer's model. Stage explicit paths only. Never push.

## Review Focus

1. **Editor makes the script longer than 900 characters or 110 words, then renders:** the render is refused up front with a clear message, and ElevenLabs is never called. Test in Task 5.
2. **Render clicked twice, or from two tabs, for the same article:** the second call returns the running job, with no second render. Test in Task 5.
3. **The pod restarts mid-render, then the panel polls:** status reports `lost: true`, and the panel offers "render again". Test in Task 6.
4. **ElevenLabs quota exhausted or Shotstack rejects the edit:** the job ends `failed`, with a one-line readable error stored for the panel. No unhandled rejection. Test in Task 5.
5. **Post now on a video network before any render exists:** that network returns the `NO_VIDEO` error, and text networks in the same call still post. Test in Task 7.

---

### Task 1: Video networks in the registry and the DTD

**Files:**
- Modify: `src/helpers/social/metadata.js` (NETWORKS, ELEMENT; add the video state read/write)
- Modify: `src/helpers/social/networks.js` (SPEC with `kind`, title limits)
- Modify: `src/helpers/social-media-helper.js` (`PLATFORM_CONFIGS` entries for the 4 video networks: caption copy for vertical video, hashtags, no URL)
- Modify: `src/connectors/connector-registry.js` (video networks always simulated)
- Modify: `src/requestHandlers/social-suite.js` (`GET networks` includes `kind`, `titleMaxLength`)
- CONF: `system/contents/common/rules/classify.dtd`, both `default.mt` that hold `<Social/>`
- Test: `test/social/video-registry.test.js`

**Interfaces:**
- Produces:
  - `NETWORKS` now = `['bluesky','twitter','threads','instagram','facebook','linkedin','tiktok','youtubeshorts','reels','vimeo']`;
  - `TEXT_NETWORKS` and `VIDEO_NETWORKS` arrays exported from `metadata.js`;
  - `RULES[net].kind` is `'text'|'video'`, and `RULES[net].titleMaxLength` is set for youtubeshorts (100) and vimeo (128);
  - `readVideoState(xml) -> object|null`;
  - `writeVideoState(xml, state) -> xml`, which writes `Social/Video/Draft` and keeps Video after all network elements;
  - `readSocialMetadata` and `writeSocialMetadata` handle the 4 new elements unchanged.
- **Draft shape for video networks:** `{ enabled, text, title, hashtags[], voice }`. There is no imageUrl.

- [ ] **Step 1: Write failing tests**
  - `test('NETWORKS lists 10 networks; VIDEO_NETWORKS = [tiktok, youtubeshorts, reels, vimeo]')`.
  - `test('RULES kind and limits')`. Assert: `RULES.tiktok` is `{kind:'video', maxLength:2200}`, `RULES.youtubeshorts.titleMaxLength === 100`, `RULES.youtubeshorts.maxLength === 5000`, `RULES.vimeo.titleMaxLength === 128`, `RULES.reels.maxLength === 2200`, and `RULES.bluesky.kind === 'text'`.
  - `test('video state round-trip')`. `writeVideoState` on phase 1 XML that already holds Bluesky and Tiktok drafts, then `readVideoState`, returns the same object. The Bluesky and Tiktok drafts are untouched, and the element order is network elements first, then `Video`.
  - `test('validateDraft flags a youtubeshorts title over 100 chars')`.
  - `test('networkStatus reports simulated for all video networks even if listed in SOCIAL_LIVE_NETWORKS')`.
- [ ] **Step 2:** `npm test`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - **NIEx:** make the code changes listed under Files.
  - **CONF:**
    - In `classify.dtd`, extend `<!ELEMENT Social (...)>` with `Tiktok?, Youtubeshorts?, Reels?, Vimeo?, Video?`.
    - Declare the 4 network elements as `(Draft?, Hook?)`, like Bluesky.
    - Declare `<!ELEMENT Video (Draft?)>`.
    - Back up both CONF files first.
  - **Apply:** apply the DTD the same way phase 1 did (see `docs/social-suite.md` and the CONF `.bak-social` history). If that needs a sandbox step, list it as a manual step in the report instead of running anything that bounces the sandbox.
- [ ] **Step 4:** `npm test`. Expected: all pass, with the count grown.
- [ ] **Step 5: Commit** with the message `feat(social): video networks in the social registry`.

### Task 2: Video script generator

**Files:**
- Create: `src/helpers/social/video-script.js`
- Modify: `src/helpers/social-media-helper.js` (export `generateJson(prompt, { system, maxTokens }) -> object`, reusing the existing Claude→OpenAI fallback and the model defaults)
- Test: `test/social/video-script.test.js`

**Interfaces:**
- Consumes: `getVoice(voiceId)` from `networks.js`.
- Produces: `generateVideoScript({ article, voiceId, outletName }, deps = { generateJson }) -> { script, beats:[{text, keywords[]}], title }` and `validateVideoScript(obj) -> string[]` (list of problems; empty means valid). Limits are exported as constants: `MAX_WORDS = 110`, `MAX_CHARS = 900`, `MIN_BEATS = 3`, `MAX_BEATS = 5`.

- [ ] **Step 1: Write failing tests**
  - `'valid model output passes through'`
  - `'bad JSON then good JSON: retried once'`: assert `generateJson` is called twice.
  - `'bad twice: throws "Script generation failed"'`
  - `'URLs stripped from script and beats'`
  - `'validateVideoScript flags 111 words, 901 chars, 2 beats, beat without keywords'`
  - `'voice instructions passed to the prompt'`
- [ ] **Step 2:** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.** The prompt asks for strict JSON in the shape above. The hook line comes first and a closing line last. The outlet name may be named; no URL. Use the article title, abstract and body text (trimmed to about 6000 chars). Validate the output. If it is still invalid after the retry, throw.
- [ ] **Step 4:** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat(social): video script generator`.

### Task 3: Voice with timestamps and caption chunks

**Files:**
- Modify: `src/helpers/tts/elevenlabs.js` (add `synthesizeWithTimestamps`)
- Create: `src/helpers/social/captions.js`
- Test: `test/social/captions.test.js`, plus a case in the existing ElevenLabs test file if there is one; otherwise in `captions.test.js`.

**Interfaces:**
- Produces:
  - `provider.synthesizeWithTimestamps(text) -> { audio: Buffer, alignment: { characters[], character_start_times_seconds[], character_end_times_seconds[] } }`. It calls POST `https://api.elevenlabs.io/v1/text-to-speech/{voiceId}/with-timestamps` with JSON. The response is `{ audio_base64, alignment }`. It keeps the same retry and quota behaviour as `synthesizeChunk`.
  - `wordsFromAlignment(alignment) -> [{ text, start, end }]`.
  - `chunkCaptions(words, { min = 3, max = 5 }) -> [{ text, start, length }]`. A chunk breaks early after `.`, `!`, `?` or `,` once it has at least `min` words. `length = lastWord.end - firstWord.start`.
  - `audioDuration(words) -> number`, which is the last `end`.

- [ ] **Step 1: Write failing tests**
  - **Alignment:** for "Hello world. This is news", `wordsFromAlignment` gives 5 words with the right start and end.
  - **Chunking:** 12 words with a `.` after word 4 give chunks of `[4, ≤5, rest]`. No chunk is over 5 words or under 3, except the last one.
  - **Quota:** a 402 response throws `QuotaExceededError`.
  - **Request shape:** POST to the `/with-timestamps` URL with `model_id`, and the audio is decoded from base64.
- [ ] **Step 2:** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4:** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat(social): ElevenLabs timestamps and caption chunks`.

### Task 4: Visuals picker, edit cards and Shotstack 429

**Files:**
- Create: `src/helpers/social/video-visuals.js`
- Modify: `src/connectors/shotstack-connector.js`:
  - `buildVerticalEdit` gains `titleCard: { text }` and `endCard: { text, subtext }`, each 2.5 s;
  - caption styling is bold white with a dark outline, in the lower third;
  - `waitForRender` treats 429 as retryable, with backoff that doubles the poll interval after each failure.
- Test: `test/social/video-visuals.test.js`, plus additions to the existing Shotstack test file.

**Interfaces:**
- Consumes: `getVideos(query, ...)` from `src/connectors/pexels-connector.js`. Read its signature and return shape; it must be injectable.
- Produces: `pickVisuals({ imageUrl, beats, durationSec }, deps = { searchVideos }) -> [{ type:'image'|'video', src, start, length }]`.
  - The clips cover `[titleCardEnd, durationSec - endCardLength]` back to back.
  - The main image is first, if present.
  - Then one Pexels portrait clip per beat, using the beat's keywords, for at most 4 clips. Prefer portrait files (height > width) and the file closest to 1080 wide.
  - Throws `Error('No visuals found: add a main image')` when nothing is found.

- [ ] **Step 1: Write failing tests**
  - `'image + 3 clips cover the timeline with no gaps'`
  - `'no image: clips only'`
  - `'no image and no clips: throws exact message'`
  - `'Pexels error on one beat: that beat skipped, others used'`
  - `'buildVerticalEdit with titleCard/endCard adds both at 0 and at the end'`
  - `'waitForRender retries on 429 with increasing delay'`
- [ ] **Step 2:** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4:** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat(social): video visuals, cards and Shotstack 429 retry`.

### Task 5: Render job pipeline

**Files:**
- Create: `src/helpers/social/video-jobs.js`
- Test: `test/social/video-jobs.test.js`

**Interfaces:**
- Consumes:
  - Task 2 `validateVideoScript`;
  - Task 3 `synthesizeWithTimestamps`, `wordsFromAlignment`, `chunkCaptions`, `audioDuration`;
  - Task 4 `pickVisuals`, `buildVerticalEdit`;
  - `cloudinary.uploadBuffer`, `cloudinary.uploadFromUrl`;
  - `shotstack.submitRender`, `shotstack.waitForRender`;
  - Task 1 `readVideoState` and `writeVideoState`, through `updateSocial(neon, familyRef, mutate)` from `neon-write.js`.
- Produces:
  - `startVideoJob({ neon, envId, familyRef, demo, video: { script, beats, title }, imageUrl, outletName }, deps) -> { jobId, existing: boolean }`;
  - `getVideoJob(jobId) -> job|null`;
  - `getVideoJobForArticle(envId, familyRef) -> job|null`.
  - The job is `{ id, familyRef, status, step, error, startedAt, finishedAt, result }`, where `result = { publicId, secureUrl, posterUrl, durationSec, renderedAt }`.
  - When the job is done (non-demo), `Video/Draft` gets `render: result` and `status: 'rendered'`. When it fails, it gets `status: 'failed'` and `error`.
  - `MAX_RUNNING = 2`. Retention is 1 h after the job finishes.
  - All external calls go through `deps`, with the defaults set to the real modules.

- [ ] **Step 1: Write failing tests** (all deps mocked)
  - **Happy path:** the steps run in order voicing → uploading-audio → rendering → uploading-video → done. The audio is uploaded to the folder `niex/social-video/F1/audio` and the video to `.../video`. `updateSocial` is called with a state containing `render.secureUrl`.
  - **Review Focus 1:** a script of 901 chars is rejected before ElevenLabs is called, and `startVideoJob` throws `Error` with code `INVALID_SCRIPT`.
  - **Review Focus 2:** a second `startVideoJob` for the same article while the first is running returns `{ jobId: <first>, existing: true }`.
  - **Review Focus 4:** an ElevenLabs `QuotaExceededError` gives status `failed`, with error `Voice quota exceeded (ElevenLabs)`. A Shotstack render that ends `failed` gives `Render failed: <message>`. There is no unhandled rejection: assert with a `process.on('unhandledRejection')` spy.
  - **Demo:** folder `niex/social-video/demo`, and `updateSocial` is never called.
  - **Capacity:** a third concurrent article gets `Error` with code `BUSY`.
- [ ] **Step 2:** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement**, mirroring the structure of `podcast/jobs.js` (`__setDepsForTest`, `__resetForTest`).
- [ ] **Step 4:** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat(social): video render job`.

### Task 6: Video API endpoints and demo mode

**Files:**
- Modify: `src/requestHandlers/social-suite.js`, `server.js` (routes and the dashboard entry), `src/helpers/social/demo.js` (video state in memory)
- Test: `test/social/video-api.test.js`

**Interfaces:**
- Consumes: Tasks 1, 2 and 5, and the existing `guard()`/auth, env and demo handling used by `state`.
- Produces routes (same auth and `?demo=true` handling as the existing panel API):
  - `POST /panels/social-suite/api/video/script` `{ familyRef, voiceId }` → `{ video }`. Generates the script and saves it to `Video/Draft` (`status: 'scripted'`).
  - `PUT /panels/social-suite/api/video/draft` `{ familyRef, video: { script, beats, title } }` → `{ video, problems[] }`. Saves even when there are problems, and returns them.
  - `POST /panels/social-suite/api/video/render` `{ familyRef }` → `{ jobId, existing }`. Uses the saved Video/Draft, the article image and `outletName` (`'TheGlobe'` unless the site name is available). Errors: 409 `INVALID_SCRIPT` with `problems`, 409 `NO_SCRIPT`, 503 `BUSY`.
  - `GET /panels/social-suite/api/video/status?familyRef=` → `{ job, video, lost }`. `lost = true` when Video/Draft says `status: 'rendering'` but no in-memory job exists for that article.
  - `POST /panels/social-suite/api/video/attach` `{ familyRef, videoFamilyRef }` → `{ video }`. Stores `attachedFamilyRef`. Rejects with 409 `NOT_RENDERED` if there is no `render`.
  - `GET state` also returns `video` (Video/Draft or null).
  - The existing `generate` and `regenerate` endpoints accept video networks, producing caption drafts with a `title`.
  - When a render starts, NIEx sets Video/Draft `status: 'rendering'` and `jobId`.

- [ ] **Step 1: Write failing tests** (Fastify inject, Neon mocked like the existing social API tests)
  - script → draft → render → status → attach happy path;
  - 409 `INVALID_SCRIPT` carries `problems`;
  - attach before render gives 409 `NOT_RENDERED`;
  - **Review Focus 3:** status with Video/Draft `rendering` and an empty job store gives `{ lost: true }`;
  - demo mode runs the full flow with no Neon calls;
  - 401 without an apikey.
- [ ] **Step 2:** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat(social): video API endpoints`.

### Task 7: Publishing video networks and the video preview page

**Files:**
- Modify: `src/helpers/social/publish.js`, `src/requestHandlers/social-webhook.js`, `src/connectors/simulated.js` (only if needed for `videoUrl`), `src/helpers/social/sim-preview.js`
- Test: `test/social/video-publish.test.js`, plus additions to `test/social/sim-preview.test.js`

**Interfaces:**
- Consumes: Task 1 `RULES[net].kind` and `readVideoState`.
- Produces:
  - Video networks need `Video/Draft.render.secureUrl` to post. Without it, the per-network result is `{ status: 'error', error: 'NO_VIDEO' }` and nothing is written as posted.
  - The hook for a video network adds `videoUrl` and `posterUrl`.
  - The webhook applies the same rule on first publish: approved video networks with a render are posted, the others are skipped with a log line.
  - The sim preview page detects `RULES[net].kind === 'video'` and renders a phone-frame (9:16, max-height 80vh) `<video controls playsinline poster>` from `hook.videoUrl`, with the caption overlaid at the bottom, the title (youtubeshorts and vimeo), the simulated banner and the metrics. The values are HTML-escaped, and the `videoUrl` must be `https://res.cloudinary.com/`.

- [ ] **Step 1: Write failing tests**
  - **Review Focus 5:** in one Post now call with `[bluesky, tiktok]` and no render, bluesky posts and tiktok gets `NO_VIDEO`.
  - With a render present, tiktok's hook gets `videoUrl` and `simulated: true`.
  - The webhook with a render posts the approved reels; with no render it skips reels and still posts bluesky.
  - The preview page for a tiktok hook contains `<video` with the escaped src and poster. A non-Cloudinary `videoUrl` gives no `<video>`, with the text "Video unavailable".
- [ ] **Step 2:** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat(social): post video networks and the video preview page`.

### Task 8: Panel Video section (CONF)

**Files:** in `~/.neon/data/demorc-neon/conf/application/ui-custom/components/panels/SocialSuite/`:
- `SocialSuitePanel.tsx`, `SocialApi.ts`, `SocialCard.tsx` (back each up as `.bak-video`)
- new `VideoSection.tsx`

**Interfaces:**
- Consumes: the Task 6 routes, through the existing `SocialApi.ts` path helper (gateway `/neon/api/demo-integration`, `demo=true` handling), and `uploadExternalAsset(url, workFolder?, name?) -> Promise<familyRef>` from `panels/commons/NeonPanelEditor.ts`.
- Produces the UI:
  - **Card groups:** the network cards are split into "Posts" (text) and "Video posts" (video) by `kind` from `GET networks`. Video cards show a title field when `titleMaxLength` is set, and a 9:16 thumbnail (the render poster) in the preview.
  - **Video section,** placed above the "Video posts" cards. Its states:
    1. No script: **Write script** button.
    2. Script: an editable textarea, a beats list (read-only), live word and character counters against 110/900, then **Save script** and **Render video**.
    3. Rendering: a Design System progress indicator with the step label (Voicing…, Uploading audio…, Rendering…, Uploading video…), polling status every 3 s. Polling stops when the panel unmounts.
    4. Rendered: a `<video controls>` preview (9:16, poster), duration, **Attach to article** (calls `uploadExternalAsset(render.secureUrl, undefined, title)`, then `video/attach`) and **Render again**.
    5. Attached: shows "Attached to article" and the Neon object's familyRef.
    6. Failed or lost: the error text, plus **Render again**.
  - Video cards' **Post now** is disabled, with the hint "Render a video first", until `video.render` exists.
- [ ] **Step 1:** Implement following the existing panel patterns: hooks, Design System components, and the Select gotcha (values must match the options exactly).
- [ ] **Step 2:** Run the esbuild syntax check the CONF uses (see T2's report, `.superpowers/sdd/video-phase2-prep/t2-report.md`, for the command), then restart `deploy/demorc-uicomponents` in namespace `demorc` so the bundles rebuild.
- [ ] **Step 3:** Write the manual check list (states 1–6, Attach, Post now on TikTok, the preview page) into `docs/social-suite.md` under "Phase 2 manual checks", in the copyable-results format used by checklists A and B. Commit only that doc in NIEx, with the message `docs(social): phase 2 manual checks`.

### Task 9: Docs and deploy

**Files:** `docs/social-suite.md` (phase 2 section: endpoints, flow, folders, limits, watermark, job loss), `docs/video-connectors.md` (cross-link).

- [ ] **Step 1:** Write the docs.
- [ ] **Step 2:** `npm test`. Expected: all pass.
- [ ] **Step 3:** Controller only: `npm run sandbox:up -- --neon demorc --rebuild`, then confirm the sandbox secret has the `SHOTSTACK_*` and `CLOUDINARY_*` names (names only).
- [ ] **Step 4: Commit** with the message `docs(social): phase 2 video runbook`.
