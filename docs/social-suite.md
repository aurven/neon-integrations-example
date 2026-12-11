# Social Media Suite

## Article state (src/helpers/social/article.js)

- Neon's `GET /contents/nodes/{id}` answers 405 on the demorc sandbox, so `getArticleState` reads the node with a `/contents/search` on `nodeRef` (`<familyRef>*`, `showLoadPublishInfo`). Story text comes from `getStoryXml`.
- `live` = `isLivePublishInfos(publishInfos)`: any entry with `livePublicationDate`, `liveFirstPublicationDate`, `liveUserRef` or `liveTsVersion > 0` (staged-only, `liveTsVersion -10`, is not live). The search index lags, so the panel also reads publish infos from the editor (`getActiveObjectInfo().publishInfos`) and sends `editorLive: true` in POST publish (POC trust; the endpoint sits behind the gateway session), which makes the backend skip its own live check. The webhook decides from the model's `publishInfos` when present, else falls back to the 3x15 s search check.
- `url` = `url` / `liveUrl` / `publicUrl` on a live publish-info entry, else `null`. Neon publish info carries `siteName` and `sitePrimaryParentPath` but no article URL, so on the sandbox `url` is `null` until a URL source (front-office site catalog) is wired in.
- `article.imageUrl` = `<imageBase>/neon/api/contents/nodes/<imageRef>/files/lowres` for the first `web-image` of the story (`imageRef` is the `?uuid=` of its `fileref`), else `null`. The `files/lowres` rendition exists on the BO (verified); the `/neon/api` prefix is the assumed gateway form and is not yet verified from a browser.

## Overview

Social Suite phase 1 (text) and phase 2 (video, see "Phase 2: video"): per-article, per-network social drafts generated with AI, edited and approved in the native NeonApp panel "Social" (`panels/SocialSuite` in CONF `application/ui-custom/components/panels/`), stored in the article metadata, and posted when the article is published.

Text networks, in order: bluesky, twitter, threads, instagram, facebook, linkedin (display: Bluesky, X, Threads, Instagram, Facebook, LinkedIn). Max lengths: 300, 280, 500, 2200, 63206, 3000. Instagram requires an image. Phase 2 adds four video networks (tiktok, youtubeshorts, reels, vimeo), all simulated: see "Phase 2: video".

## Endpoints

All require the `apikey` header; non-demo calls also need a Neon environment bound to the key (401 `{"error":"No Neon environment"}` otherwise). Source: `src/requestHandlers/social-suite.js`, routes in `server.js`. `?demo=true` (or `familyRef=demo`) uses an in-memory demo article and simulated publish/metrics.

| Method and path | Purpose |
|---|---|
| GET `/panels/social-suite/api/voices` | Voice presets (newsroom default, wire, tabloid, explainer, genz) |
| GET `/panels/social-suite/api/networks` | The ten networks (six text, four video) with rules, `kind` (`text`/`video`), `titleMaxLength` (null when none) and live/simulated status |
| GET `/panels/social-suite/api/state?familyRef=` | Article state (live, url, image), drafts, hooks (posts), `video` (Video/Draft or null) |
| POST `/panels/social-suite/api/generate` | AI drafts for the requested networks (default: the six text networks; the panel asks for all ten) with a voice |
| POST `/panels/social-suite/api/regenerate` | One network, optional instruction |
| POST `/panels/social-suite/api/validate` | Length/image validation (optional `url` counted) |
| PUT `/panels/social-suite/api/draft` | Save edited networks' drafts (text, approved, image) |
| POST `/panels/social-suite/api/publish` | "Post now" for an approved draft; 409 if the article is not published |
| POST `/panels/social-suite/api/metrics/refresh` | Refresh metrics of posted hooks |
| POST `/out/social` | Neon publish webhook (`src/requestHandlers/social-webhook.js`), fire-and-forget, answers 200 `{action:"writeback"}` |
| POST `/out/social/legacy?env=` | Keyless variant, only for `insecureWebhook` envs |
| GET `/out/social` | Probe |

A background job refreshes metrics of tracked posts every 15 minutes.

## Metadata

`/ObjectMetadata/DistributionChannels/Social/<Network>/{Draft,Hook}`, each a JSON text. Elements: Bluesky, Twitter, Threads, Instagram, Facebook, Linkedin, plus Tiktok, Youtubeshorts, Reels, Vimeo (phase 2) and `Video` (shared video state, `Draft` only). `Draft` holds text, approval and image; `Hook` holds the post result (id, link, `simulated`, metrics). The DTD is in CONF `system/contents/common/rules/classify.dtd` (phase 2 added the four video elements and `Video`, backup `classify.dtd.bak-video`; Social is `Invisible`, so the object panel does not show it); `<Social/>` is also added to `default.mt` in `system/contents/common/metadataTemplates` and `application/editorial-config/contents/metadata`. The write helper inserts `<Social>` when a new story lacks it. The DTD is enforced by Neon (an unknown child gives 400). Backups of edited CONF files: `<file>.bak-social`.

## Live vs simulated

A network is live only when it is listed in `SOCIAL_LIVE_NETWORKS` (comma list, default `bluesky`) AND its connector reports `getStatus().configured === true`; otherwise it is simulated and results carry `simulated:true` (shown with a "simulated" tag in the panel). So even an environment that has X/Facebook keys never posts there unless that network is added to the list. Only Bluesky posts for real by default: it needs `BLUESKY_HANDLE` and `BLUESKY_APP_PASSWORD` in the NIEx environment. Demo mode (`?demo=true`) reports every network as simulated. X, Threads, Instagram, Facebook are simulated connectors. LinkedIn is a stub, simulated only. Publishing is idempotent: only enabled (approved) drafts are posted and already posted networks are skipped, so republishing never duplicates a post. Publish runs are serialised per article in-process, and posts are also remembered in memory for 24 h so a Hook that was not written (Neon error) or was overwritten by an editor save is restored instead of posting again (lost on restart).

Metrics: the panel only reads state on load and refocus; the Refresh button posts `{familyRef, force:true}` to `metrics/refresh`. Without `force` (and in the 15-min background job) a network whose last snapshot is under 10 minutes old is skipped.

## Simulated post preview

Simulated posts (every network without API keys) used to link to a dead `example.invalid` URL. They now open a NIEx page: `GET /panels/social-suite/sim/:network/:postId?familyRef=<ref>` (`src/helpers/social/sim-preview.js`, handler `getSimPreview`). It sits under `/panels/social-suite/`, so it uses the same gateway path and `apikey` auth as the panel API; it is not public. It reads Draft and Hook like `state` and returns a self-contained HTML page (inline CSS, no JS): a "Simulated post" banner, the post styled like the network, the latest metrics snapshot, and a footer with postId, publishedAt, publishedBy and familyRef. All values are HTML-escaped. It answers 404 "Post not found" when the postId differs, the hook is not `simulated`, or there is no hook.

`simulatedPublish` returns the relative path `/panels/social-suite/sim/<platform>/<postId>`; the publish path (Post now and webhook) appends `?familyRef=`. The panel opens the preview through the gateway (`/neon/api/demo-integration/panels/social-suite/sim/...`) and builds the link from network, postId and familyRef, ignoring `hook.url` for simulated hooks, so old hooks that still store an `example.invalid` URL keep working.

## Deployment (local k8s sandbox)

Deployed 2026-12-07 with `npm run sandbox:up -- --neon demorc --rebuild`. The first rollout crash-looped (`Cannot find module '../../../config/social-voices.json'`): `/app/config` is an emptyDir in the sandbox pod and hid the file, so the voice presets moved to `src/helpers/social/voices.json`. After the fix the pod is Running and a direct smoke through the sandbox gateway host (`GET /panels/social-suite/api/networks?demo=true` with the env-bound key `.sandbox-values/ext-apikey`) returns six networks: bluesky (mode live, Bluesky credentials present), twitter, threads, instagram, facebook, linkedin (simulated).

Which NIEx the Neon gateway route `/neon/api/demo-integration` targets is NOT defined in the CONF files (no match under the demorc conf; the route lives in Neon's own gateway/directory configuration) and could not be proven from the command line. The 2026-12-06 sandbox verification showed native panels working against the env-bound k8s key, which indicates the k8s NIEx. To confirm: with the panel open in NeonApp (demoMode true), run `kubectl --context rancher-desktop -n neon-integrations-example logs deploy/neon-integrations-example --tail=50` and look for `/panels/social-suite/api/` requests. If none appear, the route targets Render, which must be redeployed with this branch before the checks (not done: no Render deploy without the user's request).

## How the webhook is registered on the sandbox

Registered 2026-12-07 via the demorc env-setup job, not through `Webhooks.groovy`: that script also registers the methode, mailjet and transistor hooks, and points them all at Render.

- Script: `application/setup/example/webhooks/SocialWebhook.groovy` in the demorc CONF (not in git). It registers only `neonToSocialHook`: endpoint `demoSocial`, event `created`, content type `article`, site `TheGlobe`, writeback off, `includeModel` on.
- Wiring: `Example.groovy` runs it with `runScript("/webhooks/SocialWebhook.groovy")`, right after the commented-out `Webhooks.groovy` line. Backup of the original: `Example.groovy.bak-socialhook`.
- URL: `http://neon-integrations-example.neon-integrations-example.svc.cluster.local:3000/out/social`. This is the NIEx Service inside the cluster: no gateway, no TLS.
- API key: the env-setup job has neither `integrationEnvApikey` nor `NIEX_API_KEY`. The script therefore also reads a temporary `webhooks/.niex-apikey` file placed next to it, copied from the `neon-integrations-example-secrets` secret (`NEON_EXT_APIKEY`). The file was deleted after the run. Webhooks-cfg keeps the hook, so later env-setup runs without the file print "Social webhook skipped" and leave the hook in place.
- Neon timeouts are short (connect 500 ms, read 1000 ms, `allowFailure=false`). `/out/social` replies 200 immediately and does the posting in the background.
- To re-register (for example after a sandbox purge): put the key file back, rerun env-setup, then delete the file.
- To check: the env-setup log shows `Updated webhook neonToSocialHook -> ... (active=true, syncState=ALIGNED)`. After a TheGlobe article's first publish, `kubectl --context rancher-desktop -n neon-integrations-example logs deploy/neon-integrations-example` shows `POST /out/social`.

## Search index frozen (sandbox)

OpenSearch measures the host Mac disk. Past 95% used it makes every index read-only (`cluster_block_exception ... flood-stage watermark` in the `demorc-repository-rest` log), so Neon search stops updating. Restarting pods does not help. Fix used on 2026-12-07: set absolute watermarks (low 15gb, high 10gb, flood stage 5gb, persistent), then clear `index.blocks.read_only_allow_delete`. Live status in the Social Suite no longer depends on search (commit 5c520bf).

## Known limits

- Article URL may be `null` on the sandbox (Neon publish info has no URL), so posts have no article link.
- Video networks are never posted by the webhook without a render (see "Phase 2: video").
- The webhook first confirms the article is live (3 checks, 15 s apart) and skips it otherwise; the `/out/social/legacy` route behaves the same.
- Webhook event "created" fires on the first publish only. For later changes use "Post now" in the panel.
- Webhook registration is manual: re-run CONF `application/setup/example/webhooks/Webhooks.groovy` (hook `neonToSocialHook`, endpoint `/out/social`, site TheGlobe, writeback off) with `niexBaseUrl` set to a NIEx the sandbox can reach (the file default is the Render URL). Not applied by the build.
- The uicomponents pod builds CONF panels only at startup: after any CONF edit run `kubectl --context rancher-desktop rollout restart -n demorc deployment/demorc-uicomponents`.
- Demo flag: `demoMode` in `panels/SocialSuite/SocialSettings.ts` (default `false`); set `true` for the demo flow, then restart uicomponents and hard-reload NeonApp.
- The image URL is `/neon/api/contents/nodes/<ref>/files/lowres`, relative to the gateway; Instagram posting with a relative URL is a backend matter (simulated anyway).
- Voice presets live in `src/helpers/social/voices.json` (not `config/`: `/app/config` is an emptyDir in the k8s image and hides it).

## Manual test steps

Fill the Result column (PASS / FAIL + note).

### A. Demo mode (no Neon content needed)

Prep: set `demoMode: true` in `SocialSettings.ts`, restart uicomponents (command above), hard-reload NeonApp.

| # | Step | Expected | Result |
|---|---|---|---|
| A1 | Open any story, tab "Social" | Six cards (Bluesky, X, Threads, Instagram, Facebook, LinkedIn), each with its network logo, simulated badge and empty, directly editable Post text and Hashtags fields | |
| A2 | Click "Generate all" | Six drafts; Instagram shows the demo image; "Unsaved changes (6 networks)" | |
| A3 | Switch voice (e.g. Tabloid) | Drafts regenerate with a different tone | |
| A4 | In X, type beyond 280 characters | Counter turns red, Approve unchecked and disabled | |
| A5 | Fix the X text, approve a few networks, click "Save drafts" | "All changes saved"; footer shows k/6 approved ("Article is live") | |
| A6 | Click "Post now" on an approved card | Shows Posted, simulated tag, link and metrics (0 views) | |
| A7 | Click Refresh | Metrics update | |
| A8 | Per-card Regenerate with an instruction | That card's text changes | |
| A9 | Switch to another tab and back | State re-read, drafts and posts preserved | |
| A10 | Object panel of a story (Social block check, Task 3) | No Social block shown; saving the story works | |
| A11 | Instagram card with an article image: open the image thumbnail URL | Image loads in the browser (`/neon/api/contents/nodes/.../files/lowres`) | |
| A12 | Look at the six text cards after "Generate all" | Each shows a thumbnail and an "Image" dropdown; the seedlings picture ("… (main image)") is selected on all six | |
| A13 | Open the "Image" dropdown on X, pick "Tree-lined road next to the rail yards", then pick "No image" | Thumbnail changes to the road, then to a "No image" box. Instagram's dropdown has no "No image" option | |
| A14 | Pick the skyline on Threads, approve, "Save drafts", "Post now", open the simulated preview | The preview shows the skyline picture under the text | |

### B. Live sandbox (needs NIEx deployed with this code and `BLUESKY_HANDLE`/`BLUESKY_APP_PASSWORD`; `demoMode: false`; webhook registered)

| # | Step | Expected | Result |
|---|---|---|---|
| B1 | Open an unpublished story, tab "Social", Generate (voice Newsroom) | Six cards with drafts | |
| B2 | Switch voice to Tabloid | Texts change | |
| B3 | Make the X text 300 characters | Counter red, Approve disabled; fix it afterwards | |
| B4 | Approve Bluesky and X, click "Save drafts", reload the panel | Approvals persist | |
| B5 | Check cards | "Post now" not shown (article not live) | |
| B5b | Editor-overwrite check, before the first live post: open the story in the editor, click "Post now" on a simulated network, then edit and save the story in the editor and reopen the panel | The Hook (Posted) is still shown. If it vanished, the in-memory record restores it on the next publish run, but note the result | |
| B6 | Publish the story in Neon | | |
| B7 | Within a minute, look at the panel | Bluesky card shows a real bsky.app link; X shows a simulated link | |
| B8 | Republish the story | No duplicate Bluesky post (check the Bluesky profile) | |
| B9 | Reopen the panel later | Metrics appear and grow | |
| B10 | Approve Threads, click "Post now" | Simulated link appears | |
| B11 | On a story with two or more pictures (main image plus one in the body), open the Bluesky card's "Image" dropdown | Every picture of the story is listed, captions as labels, the first marked "(main image)" | |
| B12 | Pick the body picture on Bluesky, approve, save, publish (or "Post now") | The real Bluesky post shows that picture, with its caption as alt text. If the NIEx log says "post image dropped" or "image skipped", note it | |

## Phase 2: video

An article becomes a 30-45 s vertical (1080x1920) mp4 for TikTok, YouTube Shorts, Instagram Reels and Vimeo. All four are simulated; none is in `SOCIAL_LIVE_NETWORKS`. Panel: the "Video" section above the four video cards in "Social". Checks to run: "Phase 2 manual checks" below. Connectors: `docs/video-connectors.md`, `docs/cloudinary-provider.md`.

### Flow

1. Script: the panel's "Write script" calls `video/script`. Claude writes it, OpenAI is the fallback, one retry on bad JSON. Shape `{script, beats: [{text, keywords[]}], title}`, no URL in the script. The editor may change title and script (`video/draft`).
2. Render: "Render video" calls `video/render`, which starts a background job (`src/helpers/social/video-jobs.js`). Job steps, in order: `voicing` (ElevenLabs speech with word timings), `uploading-audio` (audio to Cloudinary, plus the main image, see below), `rendering` (Shotstack), `uploading-video` (mp4 and poster to Cloudinary), `saving` (result written to Video/Draft). Then `done` or `failed`. The panel polls `video/status` every 3 s and resumes after a reload.
3. Attach (optional): the panel uploads the mp4 to Neon as a video object in the story's work folder, then calls `video/attach` with its familyRef. Attaching is not needed for posting.

The video: a title card, the main image (zoom) plus up to four Pexels portrait clips (a lone image is cut into four sub-clips with alternating zoom/slide effects; Pexels errors are logged once per render and each search times out after 15 s), captions in 3-5 word chunks timed from the ElevenLabs alignment (bold white, dark outline, lower third), and an end card with the outlet name. With no main image it uses Pexels clips and cards; with no visuals at all the job fails with `No visuals found: add a main image`.

### Video endpoints

Same auth and `?demo=true` rules as the phase 1 endpoints (401 without auth or Neon environment, 400 without `familyRef`).

| Method and path | Request | Response and errors |
|---|---|---|
| POST `/panels/social-suite/api/video/script` | `{familyRef, voiceId}` | `{video}`; saves script, beats, title, `status: "scripted"` (keeps an earlier render). 502 `Upstream error` if generation fails |
| PUT `/panels/social-suite/api/video/draft` | `{familyRef, video: {script?, beats?, title?}}` | `{video, problems[]}`. Only the keys sent are changed; wrong types give 400. Saved even with problems. Status goes to `scripted` unless a render is running |
| POST `/panels/social-suite/api/video/render` | `{familyRef}` | `{jobId, existing}`. 409 `NO_SCRIPT` (nothing saved); 409 `INVALID_SCRIPT` with `{error, problems[]}`; 503 `BUSY`; 502 otherwise. `existing: true` when a job for the article already runs |
| GET `/panels/social-suite/api/video/status?familyRef=` | | `{job, video, lost}`. `job` = id, familyRef, status (`running`/`done`/`failed`), step, error, startedAt, finishedAt, result (`publicId`, `secureUrl`, `posterUrl`, `durationSec`, `renderedAt`). `lost: true` when Video/Draft says `rendering` but NIEx has no job for it. If the job finished but its Video/Draft write was lost or failed, status returns the merged state and retries the write once |
| POST `/panels/social-suite/api/video/attach` | `{familyRef, videoFamilyRef}` | `{video}` with `attachedFamilyRef` and `attachedAt`. 400 without `videoFamilyRef`; 409 `NOT_RENDERED` when there is no render |

Posting a video network without a render gives the error `NO_VIDEO` (see Posting rules). Error texts shown by the panel include `Voice timing missing (ElevenLabs)`, `Voice quota exceeded (ElevenLabs)` and `Render failed: <Shotstack message>`.

`state.video` (and Video/Draft) is JSON: `{script, beats, title, voiceId, status, jobId?, error?, render?: {publicId, secureUrl, posterUrl, durationSec, renderedAt}, attachedFamilyRef?, attachedAt?}`, with status `scripted`, `rendering`, `rendered` or `failed`.

### Storage

- `Social/<Network>/{Draft,Hook}` for Tiktok, Youtubeshorts, Reels, Vimeo: same as the text networks. Video drafts have no image and carry a `title` (YouTube Shorts and Vimeo: the article title cut to the limit; TikTok and Reels: empty). Captions have no article link.
- `Social/Video/Draft`: the video state above, always the last child of `Social`.
- Caption limits: TikTok 2200; YouTube Shorts title 100 and description 5000; Reels 2200; Vimeo title 128 and description 5000 (`TITLE_TOO_LONG` on the title).
- Cloudinary: `niex/social-video/<familyRef>/audio`, `/video` and `/image`. Demo mode uses `niex/social-video/demo` for audio and video and never calls Neon. Each render keeps its assets (public id = job id).
- Main image: the job fetches the story's Neon rendition (`lowres`) with the job's Neon client and uploads it to the Cloudinary `/image` folder, because Shotstack needs a public URL. If that fails the job logs "main image dropped" and renders without it.

### Limits

- Script: at most 110 words and 900 characters (the panel counters turn red and "Render video" is disabled; the server answers `INVALID_SCRIPT`). Length 30-45 s; the soundtrack sets the real duration.
- At most 2 renders run at once (`MAX_RUNNING`); a third gets 503 `BUSY`, there is no queue. One job per article: a second render request returns `existing: true`.
- Finished jobs stay in memory for 1 h (`RETENTION_MS`).
- Jobs live in NIEx memory. If the pod restarts mid-render the job is gone: `video/status` returns `lost: true` and the panel shows "The render job was lost (the server restarted). Render again." Click "Render again".
- Shotstack runs on the stage environment: every render has a Shotstack watermark and is low priority. A production key and `SHOTSTACK_API_URL` remove it.

### Posting rules

- A video network needs a render (`render.secureUrl`), not an attached video. Without one the card shows "Post now" disabled ("Render a video first"); the API writes `{status: "error", error: "NO_VIDEO", at}` to the hook (the card shows "No video rendered yet"). Before the article is live, an approved video network shows "Posts on publish (video rendered)" or "Render a video before publishing, or post it later with Post now".
- The publish webhook skips video networks without a render (one log line, no error written), so an approved TikTok caption on an unrendered story simply is not posted. Text networks post as before.
- A posted video hook has the phase 1 shape plus `videoUrl`, `posterUrl` and `title` (YouTube Shorts, Vimeo), `simulated: true`. The simulated preview page shows a 9:16 phone with the video (only `https://res.cloudinary.com/` URLs are played).

### Demo mode

`?demo=true` runs the real script and render pipeline (needs LLM, ElevenLabs, Pexels, Cloudinary and Shotstack keys) but keeps state in memory and uploads to `niex/social-video/demo`. Attach in demo stores the text `demo-video` and does not upload to Neon.

### CONF changes (outside git, backups `<file>.bak-video`)

- Panel `application/ui-custom/components/panels/SocialSuite/`: new `VideoSection.tsx`; changed `SocialSuitePanel.tsx`, `SocialApi.ts`, `SocialCard.tsx`, `SocialPreview.tsx`, `SocialSettings.ts`.
- DTD `system/contents/common/rules/classify.dtd`: Social is now `(..., Linkedin?, Tiktok?, Youtubeshorts?, Reels?, Vimeo?, Video?)`; the four elements are `(Draft?, Hook?)`, `Video` is `(Draft?)`. The `default.mt` files only hold an empty `<Social/>` and need no change.

### Applying on the sandbox

1. DTD: run `neon applysetup` for the demorc CONF (it bounces OpenSearch and core for a few minutes). Until then Neon answers 400 to the new Social children.
2. Panel: restart uicomponents, `kubectl --context rancher-desktop rollout restart deploy/demorc-uicomponents -n demorc`, then hard-reload NeonApp.
3. NIEx: `npm run sandbox:up -- --neon demorc --rebuild`. The sandbox secret needs the `SHOTSTACK_*`, `CLOUDINARY_*`, `ELEVENLABS_*` and `PEXELS_APIKEY` names (names only; `sandbox:up` copies them from the environment).

## Phase 2 manual checks

Phase 2 adds the Video section (article to 30-45 s vertical video) and four video networks (TikTok, YouTube Shorts, Instagram Reels, Vimeo; all simulated) to the "Social" panel. Run these after the new NIEx build is deployed, the Social DTD (Video/Draft, Tiktok, Youtubeshorts, Reels, Vimeo elements) is applied, and the uicomponents pod has been restarted (done at the time of writing). Hard-reload NeonApp first (Cmd+Shift+R).

Panel layout to expect: a "Posts" group (six text cards), then a "Video posts" group that starts with the "Video" section followed by four video cards. "Generate all" now generates all ten networks in one call (video captions need no script).

Fill the Result column (PASS / FAIL + note), then paste the filled block of the "Results" template at the end of this section back to the chat.

### C. Demo mode (`demoMode: true` in `SocialSettings.ts`, restart uicomponents with `kubectl --context rancher-desktop rollout restart deploy/demorc-uicomponents -n demorc`, hard-reload)

Needs LLM, ElevenLabs, Cloudinary and Shotstack keys in NIEx; demo renders upload to `niex/social-video/demo` and never touch Neon.

| # | Step | Expected | Result |
|---|---|---|---|
| C1 | Open any story, tab "Social", scroll to "Video posts" | Heading "Video posts", the Video section with text and a "Write script" button, then four cards (TikTok, YouTube Shorts, Instagram Reels, Vimeo) with simulated badges and a grey 9:16 box "No video rendered yet" | |
| C2 | Click "Write script" | Button shows "Writing…", then an editable Title, a Script textarea, counters such as "78/110 words" and "520/900 characters", a read-only "Beats" list, and buttons "Save script" and "Render video" | |
| C3 | In the Script box paste text so it goes past 110 words | The words counter turns red and bold, "Render video" is disabled. Delete text until under the limits: counter normal, button enabled | |
| C4 | Edit one word in the script, click "Save script" | Button shows "Saving…" then "Save script" is disabled again (nothing unsaved); no error | |
| C5 | Click "Render video" | Progress bar with "Starting…", then step labels in order: "Voicing…", "Uploading audio…", "Rendering…", "Uploading video…", "Saving…" (one render takes a couple of minutes) | |
| C6 | While rendering, switch to another tab and come back (or hard-reload and reopen the tab) | The progress bar and a step label are back without clicking anything (polling resumed) | |
| C7 | Wait for the end | Video player (9:16, poster) with duration in seconds, buttons "Attach to article", "Render again", "Edit script". Press play: video and sound work | |
| C8 | Look at the four video cards | The grey box is now the render poster (9:16). YouTube Shorts and Vimeo show a bold title above the caption | |
| C9 | Click "Attach to article" | No upload is attempted in demo. "Attached to article" with the text `demo-video` | |
| C10 | Click "Render again" then wait | Back to the progress bar and then the player again | |
| C11 | Click "Generate all", then look at the TikTok card | Caption, Hashtags fields are directly editable (no Edit button, no post mockup) and the caption has no article link; YouTube Shorts title field shows "n/100"; typing past 100 turns it into an error and unchecks Approve | |
| C12 | Approve TikTok and click "Save drafts", then "Post now" on TikTok | TikTok shows Posted with the simulated tag and "Open simulated preview" | |
| C13 | Click "Open simulated preview" | New tab with the "Simulated post" banner and a 9:16 phone with the video playing (controls) and the caption | |
| C14 | Phase 1 regression: the six text cards | Generate, edit, approve, Post now on X or Threads still work as in checklist A, including the text preview with link | |

### D. Live sandbox (`demoMode: false`, a real story in the demorc Neon)

| # | Step | Expected | Result |
|---|---|---|---|
| D1 | Open an unpublished story, tab "Social", scroll to the Video section | "Write script" button; "Post now" is not shown on any video card (article not live) | |
| D2 | Click "Write script", read the script, edit the title, click "Save script" | Script appears; save works without an error line | |
| D3 | Click "Render video" and watch the label | The five step labels appear in order, ending with the player. Duration is roughly 30-45 s | |
| D4 | Hard-reload NeonApp in the middle of a render (do this in a second run if needed) | After reopening the tab the progress bar resumes and the render completes | |
| D5 | When rendered, click "Attach to article" | Button shows "Attaching…", then "Attached to article" with a familyRef like `<id>.<version>`. In the Neon content browser, a new video object with the title of the script appears in the work folder of the story | |
| D6 | Click "Attach to article" error path: stop here unless you can make the upload fail (for example log out in another tab); if it fails | A red error line with the Neon message and the "Attach to article" button still there | |
| D7 | Click "Generate all", approve TikTok and Reels, click "Save drafts" | Cards saved, "All changes saved" | |
| D8 | Publish the story in Neon, wait a minute, reopen the panel | TikTok and Reels (rendered video exists) show Posted with the simulated tag; the preview page shows the video | |
| D9 | Check a story with NO render: approve TikTok, save, publish the story | TikTok is not posted automatically. The card shows "Post now" disabled with the hint "Render a video first" | |
| D10 | In that story click "Write script", "Render video", wait, then click "Post now" on TikTok | Posted (simulated), preview page shows the video | |
| D11 | Error path: in the Video section blank the script and click "Render video" | Button stays disabled (empty script). Then paste more than 900 characters: counter red, button disabled | |
| D12 | Failed state: with NIEx env keys for ElevenLabs temporarily wrong, or by stopping the NIEx pod mid-render and restarting it | A red box with the error text (or "The render job was lost (the server restarted). Render again.") and a "Render again" button | |
| D13 | Click "Render again" after D12 | Back to the progress bar, then the player | |
| D14 | Phase 1 regression: text cards | Generate, approve, publish and Post now still work on the six text networks (see checklist B) | |

### Results (copy, fill, paste back)

```
Phase 2 manual checks - date: ____  build/commit: ____
C1 _  C2 _  C3 _  C4 _  C5 _  C6 _  C7 _  C8 _  C9 _  C10 _  C11 _  C12 _  C13 _  C14 _
D1 _  D2 _  D3 _  D4 _  D5 _  D6 _  D7 _  D8 _  D9 _  D10 _  D11 _  D12 _  D13 _  D14 _
Notes / failures (step id, what you saw, any red error text):
```

## Going live (video networks and LinkedIn)

Nothing posts for real until a network is (1) signed in, (2) listed in `SOCIAL_LIVE_NETWORKS` and (3) the sandbox is redeployed. Common steps for every network:

- Redirect URI to register in each developer app: `http://localhost:8765/callback` (the CLI listens there; use `--port` to change it and register the same port).
- Put the app keys in `.env` (see `.env.example`), then run `npm run social:auth -- <network>`. The browser opens, you sign in, and the CLI prints the `.env` lines to paste (never the client secret). If a `data/` directory exists in the working directory it also writes `data/social/tokens.json`, so a pasted value is not re-seeded.
- `npm run social:auth -- <network> --dry-run` only prints the authorize URL and exits.
- Add the network id to `SOCIAL_LIVE_NETWORKS` (comma list, e.g. `bluesky,linkedin,tiktok,youtubeshorts,reels,vimeo`).
- Redeploy: `npm run sandbox:up -- --neon demorc`.

### TikTok

- Developer app: developers.tiktok.com, create an app, add the "Content Posting API" product and the scopes `user.info.basic` and `video.publish`. Add the redirect URI above.
- Keys: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`. Sign in: `npm run social:auth -- tiktok`, paste `TIKTOK_REFRESH_TOKEN`.
- Enable `tiktok` live in ONE deployment only: local dev and the sandbox share the same refresh token, and the first refresh invalidates the other.
- Private until audit: an unaudited app can only post with `TIKTOK_PRIVACY=SELF_ONLY` (default) and the posting TikTok account must itself be set to private until the audit passes. Default upload is `FILE_UPLOAD`; `TIKTOK_PULL_FROM_URL=true` needs a verified domain.
- Add `tiktok` to `SOCIAL_LIVE_NETWORKS`.

### YouTube Shorts

- Developer app: Google Cloud console, enable "YouTube Data API v3", create an OAuth client (type Web application) with the redirect URI above, scope `youtube.upload`.
- Keys: `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`. Sign in: `npm run social:auth -- youtube`, paste `YOUTUBE_REFRESH_TOKEN`.
- Private until review: uploads are `private` by default (`YOUTUBE_PRIVACY`). The OAuth consent screen must be "In production"; in "Testing" refresh tokens expire after 7 days.
- Add `youtubeshorts` to `SOCIAL_LIVE_NETWORKS`.

### Instagram Reels

- Uses the existing Facebook-login Instagram connector: a Business/Creator account linked to a Facebook Page, `INSTAGRAM_ACCOUNT_ID` and `INSTAGRAM_ACCESS_TOKEN`. Needs `instagram_content_publish`.
- Optional renewal: `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET` from the Meta app (needed only if the token expires).
- No redirect flow: get a short-lived token from the Graph API Explorer, then `npm run social:auth -- instagram --token <short-lived>` exchanges it for a long-lived one and prints `INSTAGRAM_ACCESS_TOKEN`.
- Private until app review: an app in development mode only posts for accounts with a role on the app.
- Add `reels` to `SOCIAL_LIVE_NETWORKS`.

### Vimeo

- No sign-in: in the Vimeo developer site create an app and a personal access token with scopes `upload public`; set `VIMEO_ACCESS_TOKEN` (`npm run social:auth -- vimeo` prints this reminder).
- Videos are `unlisted` by default (`VIMEO_PRIVACY`): only people with the link see them.
- Add `vimeo` to `SOCIAL_LIVE_NETWORKS`.

### LinkedIn

- Developer app: linkedin.com/developers, create an app linked to a Company Page, add the products "Share on LinkedIn" and "Sign In with LinkedIn using OpenID Connect" (scopes `openid profile w_member_social`). Add the redirect URI above.
- Keys: `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`. Sign in: `npm run social:auth -- linkedin`, paste `LINKEDIN_ACCESS_TOKEN` and `LINKEDIN_TOKEN_EXPIRES_AT`. The token lasts about 60 days and is not renewable: the panel warns 14 days before, re-run the sign-in.
- Posts go to the signed-in person by default; an organization needs an approved app and `LINKEDIN_AUTHOR=urn:li:organization:<id>`.
- Add `linkedin` to `SOCIAL_LIVE_NETWORKS`.

### Live manual checks (L1-L5)

Prerequisite: the network is signed in, listed in `SOCIAL_LIVE_NETWORKS`, the sandbox is redeployed, and the Social panel shows the network as live (no "simulated" tag). Use a story with an approved draft for the network (video networks: render the video first).

1. **L1 TikTok.** Social panel, "TikTok" card, enable it, click "Post now" on the card. Open the posted link signed in as the test TikTok account. Expected: the video is there, visible only to you (private), the caption matches the draft, and the panel notes "Visible only to the account owner".
2. **L2 YouTube Shorts.** "YouTube Shorts" card, "Post now". Open the link signed in as the channel owner. Expected: a private Short with the draft title, the caption plus the article link and `#Shorts`.
3. **L3 Instagram Reels.** "Reels" card, "Post now". Open the link signed in as the Instagram test account. Expected: the Reel is on the profile with the caption.
4. **L4 Vimeo.** "Vimeo" card, "Post now". Open the link signed in as the Vimeo account. Expected: an unlisted video named like the draft title, with the caption as description (it may show "transcoding" for a minute).
5. **L5 LinkedIn.** "LinkedIn" card, "Post now". Open the link signed in as the test LinkedIn account. Expected: a post on the member's feed with the draft text and the article link.

For each: after posting, the card shows the link and no red error; clicking "Post now" again does not create a second post. Results template:

```
Going live checks - date: ____  build/commit: ____
L1 _  L2 _  L3 _  L4 _  L5 _
Notes / failures (check id, what you saw, any red error text):
```
