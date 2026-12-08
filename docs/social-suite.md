# Social Media Suite

## Article state (src/helpers/social/article.js)

- Neon's `GET /contents/nodes/{id}` answers 405 on the demorc sandbox, so `getArticleState` reads the node with a `/contents/search` on `nodeRef` (`<familyRef>*`, `showLoadPublishInfo`). Story text comes from `getStoryXml`.
- `live` = `isLivePublishInfos(publishInfos)`: any entry with `livePublicationDate`, `liveFirstPublicationDate`, `liveUserRef` or `liveTsVersion > 0` (staged-only, `liveTsVersion -10`, is not live). The search index lags, so the panel also reads publish infos from the editor (`getActiveObjectInfo().publishInfos`) and sends `editorLive: true` in POST publish (POC trust; the endpoint sits behind the gateway session), which makes the backend skip its own live check. The webhook decides from the model's `publishInfos` when present, else falls back to the 3x15 s search check.
- `url` = `url` / `liveUrl` / `publicUrl` on a live publish-info entry, else `null`. Neon publish info carries `siteName` and `sitePrimaryParentPath` but no article URL, so on the sandbox `url` is `null` until a URL source (front-office site catalog) is wired in.
- `article.imageUrl` = `<imageBase>/neon/api/contents/nodes/<imageRef>/files/lowres` for the first `web-image` of the story (`imageRef` is the `?uuid=` of its `fileref`), else `null`. The `files/lowres` rendition exists on the BO (verified); the `/neon/api` prefix is the assumed gateway form and is not yet verified from a browser.

## Overview

Social Suite phase 1: per-article, per-network social drafts generated with AI, edited and approved in the native NeonApp panel "Social (native)" (`panels/SocialSuite` in CONF `application/ui-custom/components/panels/`), stored in the article metadata, and posted when the article is published.

Networks, in order: bluesky, twitter, threads, instagram, facebook, linkedin (display: Bluesky, X, Threads, Instagram, Facebook, LinkedIn). Max lengths: 300, 280, 500, 2200, 63206, 3000. Instagram requires an image.

## Endpoints

All require the `apikey` header; non-demo calls also need a Neon environment bound to the key (401 `{"error":"No Neon environment"}` otherwise). Source: `src/requestHandlers/social-suite.js`, routes in `server.js`. `?demo=true` (or `familyRef=demo`) uses an in-memory demo article and simulated publish/metrics.

| Method and path | Purpose |
|---|---|
| GET `/panels/social-suite/api/voices` | Voice presets (newsroom default, wire, tabloid, explainer, genz) |
| GET `/panels/social-suite/api/networks` | The six networks with rules and live/simulated status |
| GET `/panels/social-suite/api/state?familyRef=` | Article state (live, url, image), drafts, hooks (posts) |
| POST `/panels/social-suite/api/generate` | AI drafts for all (non-posted) networks with a voice |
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

`/ObjectMetadata/DistributionChannels/Social/<Network>/{Draft,Hook}`, each a JSON text. Elements: Bluesky, Twitter, Threads, Instagram, Facebook, Linkedin. `Draft` holds text, approval and image; `Hook` holds the post result (id, link, `simulated`, metrics). The DTD is in CONF `system/contents/common/rules/classify.dtd` (Social is `Invisible`, so the object panel does not show it); `<Social/>` is also added to `default.mt` in `system/contents/common/metadataTemplates` and `application/editorial-config/contents/metadata`. The write helper inserts `<Social>` when a new story lacks it. The DTD is enforced by Neon (an unknown child gives 400). Backups of edited CONF files: `<file>.bak-social`.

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
| A1 | Open any story, tab "Social (native)" | Six cards (Bluesky, X, Threads, Instagram, Facebook, LinkedIn), simulated badges, empty previews | |
| A2 | Click "Generate all" | Six drafts; Instagram shows the demo image; "Unsaved changes (6 networks)" | |
| A3 | Switch voice (e.g. Tabloid) | Drafts regenerate with a different tone | |
| A4 | In X, type beyond 280 characters | Counter turns red, Approve unchecked and disabled | |
| A5 | Fix the X text, approve a few networks, click "Save drafts" | "All changes saved"; footer shows k/6 approved ("Article is live") | |
| A6 | Click "Post now" on an approved card | Shows Posted, simulated tag, link and metrics (0 views) | |
| A7 | Click Refresh | Metrics update | |
| A8 | Per-card Regenerate with an instruction | That card's text changes | |
| A9 | Switch to another tab and back | State re-read, drafts and posts preserved | |
| A10 | Object panel of a story (Social block check, Task 3) | No Social block shown; saving the story works | |
| A11 | Instagram card with an article image: open the preview image | Image loads in the browser (`/neon/api/contents/nodes/.../files/lowres`) | |

### B. Live sandbox (needs NIEx deployed with this code and `BLUESKY_HANDLE`/`BLUESKY_APP_PASSWORD`; `demoMode: false`; webhook registered)

| # | Step | Expected | Result |
|---|---|---|---|
| B1 | Open an unpublished story, tab "Social (native)", Generate (voice Newsroom) | Six cards with drafts | |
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
