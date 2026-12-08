# Social Suite phase 2 — Article to vertical video — Design

Date: 2026-12-08
Status: draft, builder-checked, pending user approval
Parent spec: `docs/superpowers/specs/2026-12-07-social-media-suite-design.md` (phase 2 outline)

## Intent

From one Neon article, a newsroom gets a short vertical video for TikTok, YouTube Shorts, Instagram Reels and Vimeo, without leaving Neon. The video becomes a real Neon object (a Cloudinary proxy video) linked to the article, so it is reusable like any other asset. Same bar as phase 1: a POC of a real Social Module, not a demo toy.

## Decided (by the user)

- Render approach **A**: Claude writes the script → ElevenLabs voices it → Shotstack renders the 9:16 video. (2026-12-08)
- The finished video lives **in Neon as a proxy video, via Cloudinary**: upload to Cloudinary, then a `cloudinaryvideo` object in Neon. Cloudinary is a full Neon provider for images and videos. (2026-12-08)
- Video is the last step of the suite; the monitor widget (phase 3) comes after.

## Already built (prep, 2026-12-08)

- NIEx connectors, see `docs/video-connectors.md`, commits d0db6d8 and fba89d5:
  - `src/connectors/shotstack-connector.js`: `submitRender`, `getRender`, `waitForRender`, `buildVerticalEdit`.
  - `src/connectors/cloudinary-connector.js`: `uploadFromUrl`, `uploadBuffer`, `search`, `getResource`, `deleteResource`, `deliveryUrl`, `thumbnailUrl`.
  - Keys are on the sandbox deploy list.
- Neon provider (demorc CONF), see `docs/cloudinary-provider.md`:
  - types `image/cloudinaryimage` and `url/cloudinaryvideo`;
  - a `<video-component>` renderer;
  - External Sources panel entries "Cloudinary Images" and "Cloudinary Videos";
  - Cloudinary video URLs (`https://res.cloudinary.com/em-neon/video/upload/...`) become `cloudinaryvideo` nodes.
- **Constraint found:** NIEx cannot create a provider object through the BO API with its service key (gateway 403 "auth denied to user null"; the same for Dailymotion and YouTube). Objects must be created from the editor session. The panel's `uploadExternalAsset(url)` in `panels/commons/NeonPanelEditor.ts` does exactly that and returns a familyRef.

## Goals

- **A "Video" section in the Social panel.** Three steps, each visible, each editable:
  1. **Script:** Claude drafts a script of about 30–45 s (about 80–110 words) in the selected voice preset, with a hook line, 3–4 beats and a closing line. It names the outlet but carries no URL. The editor can edit it.
  2. **Render:** NIEx runs the job:
     - ElevenLabs reads the script, with word timestamps (`/v1/text-to-speech/{voice}/with-timestamps`);
     - the audio is uploaded to Cloudinary so Shotstack can fetch it;
     - visuals are the article main image plus 3–4 Pexels clips matched to beat keywords;
     - burned-in captions come in 3–5 word chunks timed from the alignment;
     - a title card opens the video and an outlet end card closes it;
     - Shotstack renders 1080×1920 mp4;
     - the result is uploaded to Cloudinary (folder `niex/social-video/<familyRef>`).

     The panel shows progress: scripting, voicing, rendering, uploading.
  3. **Attach:** the panel calls `uploadExternalAsset(<cloudinary secure_url>)` to create the `cloudinaryvideo` node, then tells NIEx to store its familyRef on the article.
- **Video networks:** TikTok, YouTube Shorts, Instagram Reels, Vimeo. Each gets a caption draft, generated like the phase 1 text drafts with its own length rules, plus approve, Post now and post-on-publish, exactly as phase 1. All are **simulated** (no keys). The phase 1 simulated preview page gains a video variant: a phone-frame `<video>` player with the network's overlay, the caption and the simulated banner.
- **Storage:** the video state is stored on the article, next to the phase 1 data, under `DistributionChannels/Social/Video/{Draft,Hook}`. It holds the script, voice, render job status, Cloudinary publicId and URL, the Neon video familyRef, and per-network caption drafts and hooks.
- **Re-render** is allowed. Each render keeps its own Cloudinary asset; the newest one is attached, and the earlier Neon node stays in Neon.

## Non-goals

- Real posting to any video network (all need app review).
- Removing the Shotstack watermark. The stage key is used; production rendering is a config switch later.
- Video editing beyond the script text (no timeline UI, no clip picking in v1).
- Monitor widget and scheduling (phase 3).

## Anti-goals

- A video that looks like a slideshow toy: no static single image for 40 s, and no captions out of sync with the voice.
- Simulated video posts presented as real.
- Long silent waits: the panel must show which step the job is in.
- Creating Neon objects from NIEx server-side, which bypasses the editor permissions. It doesn't work anyway.

## Approaches considered

| Option | Trade-off | Decision |
|---|---|---|
| A. ElevenLabs + Shotstack render | Real mp4, cheap to build, stage watermark | **Chosen** (user) |
| B. ffmpeg in the NIEx pod | No new service, but heavy pod and rough look | Rejected |
| C. Browser-only preview | Cheapest, but no file to post or store | Rejected |

| Where the video lives | Trade-off | Decision |
|---|---|---|
| Neon proxy via Cloudinary | Reusable Neon asset; matches the provider model | **Chosen** (user) |
| Shotstack link on the article | Quick, but the link expires | Rejected |

| Who creates the Neon object | Trade-off | Decision |
|---|---|---|
| Panel, via `uploadExternalAsset` | Uses the editor's permissions; proven helper | **Chosen** (forced by the 403) |
| NIEx server-side BO call | One less round trip | Blocked by the gateway (403) |

## Constraints

- Everything in the phase 1 spec's Constraints section applies: native panel in CONF, Design System only, NIEx JSON endpoints through `/neon/api/demo-integration/*`, CommonJS, node:test, k8s sandbox.
- The render job runs longer than any gateway request (1–3 minutes): it is asynchronous, with an in-memory job store modelled on `src/helpers/podcast/jobs.js`. The panel polls a status endpoint. Losing the job on a pod restart is acceptable: the panel shows "job lost, render again".
- Shotstack stage output URLs are temporary, so each render goes to Cloudinary immediately.
- Cloudinary search lags right after an upload: use the upload response, never search, for a just-made asset.
- ElevenLabs costs per character: cap the script at 900 characters.
- The Anthropic key on the sandbox is out of credit today; script generation falls back to OpenAI as in phase 1.
- Parked from prep review: `waitForRender` must treat Shotstack 429 as retryable, with backoff.

## Proposed (my calls, open to correction)

- **Length:** 30–45 s; the script is capped at 110 words and 900 characters.
- **Visuals:** the article main image (Ken Burns zoom) plus 3–4 Pexels portrait clips found from beat keywords Claude returns with the script. Fallback: article image only, with varied zoom and pan.
- **Captions:** 3–5 word chunks, bold white with a dark outline, lower third.
- **Voice:** the ElevenLabs voice from env (`ELEVENLABS_VOICE_ID`). Voice presets only change the script's tone, not the speaker.
- **Brand:** the end card shows the outlet name, taken from the Neon site (TheGlobe on the sandbox), and "Read more on <outlet>". There is no URL, because the sandbox article URL is null.
- **Caption rules:** TikTok 2200, YouTube Shorts title 100 plus description 5000, Reels 2200, Vimeo title 128 plus description 5000.

## Settled after the builder check (my calls, 2026-12-08)

1. **Survives a closed panel.**
   - When the upload finishes, NIEx writes the render result (Cloudinary `publicId` and `secureUrl`, duration, `renderedAt`) into the article's video state itself, using its own Neon key.
   - The panel, when reopened, finds a rendered video that is not yet attached and shows **Attach to article**.
   - Only a job that was still running when the pod restarted is lost ("render again").
2. **What a video post needs.**
   - Video posts use the Cloudinary URL, so they need a rendered video, not an attached one. The Neon familyRef is for linking only.
   - On first publish, the webhook posts approved video networks only if a rendered video exists at that moment. Otherwise those networks wait for **Post now**, which needs a rendered video too.
   - The panel says which of the two applies.
3. **Storage layout**, mirroring phase 1:
   - Video networks are ordinary per-network elements `Social/<Network>/{Draft,Hook}`, with the new elements `Tiktok`, `Youtubeshorts`, `Reels`, `Vimeo`.
   - One extra element `Social/Video/Draft` holds the shared video state as JSON: script, voice, beats and keywords, job id and status, render result, attached familyRef.
   - DTD and `default.mt` change: four network elements plus `Video` (Draft only), the same shape as the phase 1 change, with backups.
4. **Video networks are first-class registry entries.**
   - Keys `tiktok`, `youtubeshorts`, `reels` and `vimeo` are added to `networks.js` with `kind: 'video'`. Phase 1 networks get `kind: 'text'`.
   - Generate, approve, publish, webhook, the simulated connector and the preview page branch on `kind`.
   - `SOCIAL_LIVE_NETWORKS` is unchanged: none are live. Reels is distinct from the Instagram text network.
5. **Cloudinary folders.**
   - Audio goes to `niex/social-video/<familyRef>/audio` and the video to `niex/social-video/<familyRef>/video`.
   - There is no automatic cleanup in v1; earlier renders stay.
   - Demo mode uses the folder `niex/social-video/demo` and never calls Neon.
6. **Visual fallbacks.**
   - With no main image, use Pexels clips plus the title and end cards.
   - With no image and no clips, the job fails with a clear message: "No visuals found: add a main image".
7. **Script output** is one JSON shape whichever model writes it (Claude, or OpenAI as the fallback): `{ script, beats: [{ text, keywords[] }], title }`. It is validated, with a single retry on bad JSON.

## Left to the builder

- Exact prompt text, caption chunking algorithm and Shotstack styling values.
- Pexels query strategy and the clip selection order.
- Job store retention and poll interval.
- The split between NIEx unit tests and manual sandbox checks.
