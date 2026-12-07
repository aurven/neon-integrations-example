# Social Suite Phase 1 (Panel + Backend) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Native Neon `SocialSuite` panel that drafts, previews, approves and posts social copy for the open article on six networks (Bluesky live, others simulated), backed by NIEx endpoints that store drafts, results and metrics on the article.

**Architecture:** NIEx owns AI generation, connectors (real or simulated), Neon metadata writes and the publish webhook, exposed as `/panels/social-suite/api/*`. The native panel in the demorc conf repo calls those endpoints through the Neon gateway. State lives in article metadata `DistributionChannels/Social`; no database.

**Tech Stack:** Node 22, Fastify, CommonJS, `node:test`, `@xmldom/xmldom` + `xpath`, `@anthropic-ai/sdk` (OpenAI fallback), Neon ui-components (TSX, Neon Design System).

**Spec:** `docs/superpowers/specs/2026-12-07-social-media-suite-design.md`

## Global Constraints

- Branch `social-suite` (off `k8s-sandbox`). Never push to GitHub `origin`; do not push at all unless the user asks.
- NIEx dir: `/Users/aureliano.ventrella/Repos/neon-integrations-example`. CONF dir: `~/.neon/data/demorc-neon/conf` (**not a git repo**: before editing any CONF file copy it to `<file>.bak-social` once; list every CONF file touched in the task report). UIC = `CONF/application/ui-custom/components`.
- Networks, in this order everywhere: `bluesky, twitter, threads, instagram, facebook, linkedin`. Display names: `Bluesky, X, Threads, Instagram, Facebook, LinkedIn`. XML element names: `Bluesky, Twitter, Threads, Instagram, Facebook, Linkedin`.
- Max lengths: bluesky 300, twitter 280, threads 500, instagram 2200, facebook 63206, linkedin 3000. Instagram `requiresImage: true`.
- Only Bluesky posts for real. A network is `live` only when its connector `getStatus().configured === true`; otherwise `simulated`. Every simulated result carries `simulated: true`, and the UI always shows the mode badge.
- Never post a link to an article that is not live (Post now path). Republish never reposts a network whose hook `status === "posted"`.
- Do not touch the existing `social-publisher` / `social-media` panels, their routes, or `socialMediaDraft` handling in `src/requestHandlers/panels.js` (ground rule in `docs/native-panels.md`).
- Endpoints under `/panels/social-suite/api/*` are a contract with the native panel. Handlers use `request.neonEnv` (401 `{error:"No Neon environment"}` if absent) and `require('../helpers/neon-bo-api-v3.js').clientFor(env)`. Gateway injects the API key; the panel sends none.
- `?demo=true` (or `familyRef === "demo"`) on any endpoint returns canned data and never calls Neon or networks.
- Claude default model for generation: `claude-sonnet-5-5`; OpenAI fallback stays `gpt-4o-mini`.
- New tests go in `test/social/*.test.js`; add `test/social/*.test.js` to the `test` script in `package.json`. Style: `const { test } = require('node:test'); const assert = require('node:assert/strict');`.
- Run full suite before each commit: `npm test` → all pass.

## Review Focus

- Post now on an article that is not live → 409 `{error:"ARTICLE_NOT_LIVE"}`, nothing posted, panel explains why. (Task 6 test `publish refuses when not live`.)
- AI fails for one network during Generate → other cards still arrive; failed card shows its error and a retry. (Task 4 test `one network failure does not sink the batch`.)
- Draft edited over the limit, or Instagram with no image → card cannot be approved; backend `publishNetworks` records `status:"error"` instead of posting. (Task 5 test `invalid draft is not posted`.)
- Article republished → no network posted twice; failures from the first run are retried. (Task 5 test `already posted network is skipped`.)
- Article open in the editor (lock held) when NIEx writes → write succeeds inside the lock owner's update context. (Task 2 test `retries in lock owner context on 6522`.)

---

### Task 1: Spike — editor save vs NIEx metadata write

Answers the spec's open question before the panel's save path is built. No product code.

**Files:**
- Read: `UIC/AGENTS.md`, `UIC/panels/commons/NeonPanelEditor.ts`, `UIC/panels/commons/NeonPanelApi.ts`, `src/helpers/podcast/jobs.js:89-107`
- Modify: spec section "Write paths" with the outcome

- [ ] **Step 1:** Search UIC docs/commons and the ui-components type defs synced by `npm run sync:types` (path printed in `UIC/package.json` `dev` script) for an editor API that sets object metadata from a binder panel (e.g. `setMetadata`, `updateMetadata`, `metadata` on the editor/document context). Record the exact API or "none".
- [ ] **Step 2:** On the sandbox (`npm run sandbox:up -- --neon demorc`), open an article in NeonApp, then via a throwaway script using `clientFor(env)` and the `writeMetadata` lock-retry pattern from `src/helpers/podcast/jobs.js:98`, write any harmless value to `/ObjectMetadata/DistributionChannels/Podcast/Status`. Then edit body text in the editor and save. Re-read metadata. Record: did the NIEx-written value survive the editor save? (yes/no)
- [ ] **Step 3:** Write the outcome into the spec "Write paths" section: `Save path = editor API <name>` if Step 1 found one, else `Save path = NIEx PUT draft` and, if Step 2 was "no", add: "Panel warns 'Save the article first' when the editor has unsaved changes, and re-reads drafts after editor save." Restore the Podcast/Status value.
- [ ] **Step 4: Commit**
```bash
git add docs/superpowers/specs/2026-12-07-social-media-suite-design.md
git commit -m "docs(social): record editor save spike outcome"
```

### Task 2: Social metadata XML helper + lock-safe write

**Files:**
- Create: `src/helpers/social/metadata.js`, `src/helpers/social/neon-write.js`
- Test: `test/social/metadata.test.js`, `test/social/neon-write.test.js`
- Modify: `package.json` (test script adds `test/social/*.test.js`)

**Interfaces:**
- Produces:
  - `SOCIAL_PATH = '/ObjectMetadata/DistributionChannels/Social'`
  - `NETWORKS = ['bluesky','twitter','threads','instagram','facebook','linkedin']`, `ELEMENT = {bluesky:'Bluesky', twitter:'Twitter', threads:'Threads', instagram:'Instagram', facebook:'Facebook', linkedin:'Linkedin'}`
  - `readSocialMetadata(xml: string) → { draft: {[net]: object}, hook: {[net]: object} }` (missing/invalid JSON → network absent)
  - `writeSocialMetadata(xml: string, patch: { draft?: {[net]: object|null}, hook?: {[net]: object|null} }) → string` — per-network replace; `null` removes that `Draft`/`Hook`; untouched networks preserved; creates `DistributionChannels` (before `Diffusion`, as podcast does) and `Social` as **last** child of `DistributionChannels`; child order inside a network: `Draft, Hook`.
  - `updateSocial(neon, familyRef, mutate: (current) => patch) → Promise<{draft, hook}>` in `neon-write.js`: read via `neon.getNodeMetadata`, apply `writeSocialMetadata(xml, mutate(readSocialMetadata(xml)))`, `neon.updateNodeMetadata`; on error with `lockOwnerUpdateContextId(err)` retry once with `{ updateContextId }` (same as `src/helpers/podcast/jobs.js:98`). Returns the post-write state.

- [ ] **Step 1: Write failing tests** in `test/social/metadata.test.js`:
  - `round-trips draft and hook per network`: write `{draft:{bluesky:{enabled:true,text:'hi',hashtags:['a'],imageUrl:null,voice:'wire'}}}` into `<ObjectMetadata><DistributionChannels><Podcast/></DistributionChannels><Diffusion/></ObjectMetadata>` → read gives same object; `Social` appears after `Podcast`.
  - `creates DistributionChannels before Diffusion` when absent.
  - `preserves other networks on patch`: write bluesky then twitter → both readable.
  - `null removes`: `{hook:{bluesky:null}}` → `hook.bluesky` undefined, draft kept.
  - `ignores invalid JSON`: hand-written `<Draft>{oops</Draft>` → network absent, no throw.

  In `test/social/neon-write.test.js` with a fake `neon` `{getNodeMetadata, updateNodeMetadata}`:
  - `writes mutated metadata`
  - `retries in lock owner context on 6522`: first `updateNodeMetadata` throws an error shaped so `lockOwnerUpdateContextId` returns `'ctx-1'` (copy the error shape from `test/podcast/jobs.test.js`); second call receives `{updateContextId:'ctx-1'}` on both read and write.
- [ ] **Step 2:** `node --test test/social/` → FAIL (module not found).
- [ ] **Step 3:** Implement both modules (xmldom + xpath like `src/helpers/podcast/metadata.js`; JSON stored as element text).
- [ ] **Step 4:** `node --test test/social/` → PASS; add glob to `package.json`; `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(social): Social metadata helper with lock-safe write`

### Task 3: CONF — `Social` metadata in demorc

Use the `neon-add-metadata` skill. Back up each CONF file first (`.bak-social`).

**Files (CONF):**
- Modify: `system/contents/common/rules/classify.dtd:474` (add `Social?` as last item of `DistributionChannels`) and add near the `Podcast` element (`:848`):
```
<!ELEMENT Social (Bluesky?, Twitter?, Threads?, Instagram?, Facebook?, Linkedin?)>
<!ELEMENT Bluesky (Draft?, Hook?)>  … same for Twitter, Threads, Instagram, Facebook, Linkedin
<!ELEMENT Draft (#PCDATA)>
<!ELEMENT Hook (#PCDATA)>
```
  (If `Draft`/`Hook` names already exist in the DTD with another content model, use `SocialDraft`/`SocialHook` instead and update `ELEMENT` constants + Task 2 tests accordingly.)
- Modify: `system/contents/common/metadataTemplates/default.mt` and `application/editorial-config/contents/metadata/default.mt`: empty `<Social/>` after `</Podcast>`.
- Modify: `application/editorial-config/contents/templates/{story,gallery}.xml.files_/attributes.xml` only if the skill says templates must list it.
- No objectpanel inputs (data is panel-managed).

- [ ] **Step 1:** Apply the changes via the skill's procedure (including any restart/reload it prescribes).
- [ ] **Step 2: Verify:** create a new story in demorc; `GET /neon/api/contents/nodes/<id>/metadata` (or `clientFor(env).getNodeMetadata`) contains `<Social`. Then `updateSocial(neon, id, () => ({draft:{bluesky:{enabled:false,text:'x',hashtags:[],imageUrl:null,voice:'newsroom'}}}))` succeeds without DTD validation error.
- [ ] **Step 3:** Report touched CONF files. No git commit (CONF not versioned).

### Task 4: Networks, voices and draft generation

**Files:**
- Create: `src/helpers/social/networks.js`, `src/helpers/social/generate.js`, `src/helpers/social/article.js`, `config/social-voices.json`
- Modify: `src/helpers/social-media-helper.js` (add `linkedin` to `PLATFORM_CONFIGS`: maxLength 3000, professional tone, low emoji, 3–5 hashtags, URL at end; default Claude model → `claude-sonnet-5-5`; `buildPrompt` appends `options.voiceInstructions` and `options.instruction` when present)
- Test: `test/social/networks.test.js`, `test/social/generate.test.js`, `test/social/article.test.js`

**Interfaces:**
- Consumes: `generatePostContent(platform, articleData, articleUrl, options)` from `social-media-helper.js`.
- Produces:
  - `RULES: {[net]: {displayName, maxLength, requiresImage}}` (values from Global Constraints)
  - `validateDraft(net, draft) → { ok: boolean, errors: string[] }` — errors: `"TOO_LONG"` when `composeText(net, draft, url).length > maxLength`, `"IMAGE_REQUIRED"` when `requiresImage && !draft.imageUrl`, `"EMPTY"` when text blank.
  - `composeText(net, draft, articleUrl|null) → string` — `text`, blank line, `#tag …` (hashtags with `#` normalised), then URL on its own line if `articleUrl` and not already in text.
  - `listVoices() → [{id,label,description}]`, `getVoice(id) → {id,label,description,instructions}`; unknown id → `newsroom`.
  - `config/social-voices.json`: ids `newsroom` (default, neutral house style), `wire` (terse, factual, no emoji), `tabloid` (punchy hook, curiosity, emoji ok), `explainer` (what/why/what next, thread-friendly), `genz` (casual, lowercase-ok, emoji). Each with 2–4 sentence `instructions` written by the implementer.
  - `generateDrafts({ article, articleUrl, voiceId, networks, instruction? }, deps = { generate: generatePostContent }) → Promise<{ drafts: {[net]: {enabled:false, text, hashtags, imageUrl, voice}}, errors: {[net]: string} }>` — runs networks with `Promise.allSettled`; `imageUrl = article.imageUrl || null`.
  - `articleFromStoryXml(xml) → { title, summary, body, imageRef: string|null }` in `article.js` (follow the element names `src/helpers/podcast/spoken-text.js` already reads; `imageRef` = familyRef of the first image referenced in the story, or null).
  - `getArticleState` sets `article.imageUrl` = gateway-loadable Neon URL for `imageRef` (use the same rendition/binary URL form other native panels use for previews; record it in `docs/social-suite.md`) or null. When null, the Instagram card offers an image-URL field.
  - `getArticleState(neon, familyRef) → { live: boolean, url: string|null, article }` — `getNode(familyRef)` publish info decides `live` (at least one published site) and `url`; `getStoryXml` → `articleFromStoryXml`. Capture a real `getNode` response from the sandbox (published and unpublished article) into `test/social/fixtures/node-published.json` / `node-draft.json` first and derive the field names from it.

- [ ] **Step 1: Failing tests:**
  - networks: `rules match spec values` (all six maxLengths, instagram requiresImage); `composeText appends hashtags and url once`; `validateDraft flags TOO_LONG at 281 chars for twitter`; `validateDraft flags IMAGE_REQUIRED for instagram`.
  - generate: `returns a draft per requested network` (fake `generate` returning `{text:'t',hashtags:['h']}`); `one network failure does not sink the batch` (fake throws for `twitter` → `errors.twitter` set, other five drafts present); `unknown voice falls back to newsroom` (fake asserts `options.voiceInstructions` equals newsroom's).
  - article: `parses title/body from story fixture`; `live true for published fixture with url`; `live false for draft fixture`.
- [ ] **Step 2:** `node --test test/social/` → new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(social): network rules, voice presets, draft generation`

### Task 5: Simulated connectors, LinkedIn, publish + metrics core

**Files:**
- Create: `src/connectors/linkedin-connector.js`, `src/connectors/simulated.js`, `src/helpers/social/publish.js`, `src/helpers/social/hook.js`
- Modify: `src/connectors/connector-registry.js`, `test/connectors/connector-registry.test.js` (count 5 → 6), `.env.example` (`LINKEDIN_ORG_ID`, `LINKEDIN_ACCESS_TOKEN`)
- Test: `test/social/simulated.test.js`, `test/social/publish.test.js`, `test/social/hook.test.js`

**Interfaces:**
- Produces:
  - `linkedin-connector.js`: same module shape as `twitter-connector.js` (`platform:'linkedin', displayName:'LinkedIn', maxLength:3000, requiresImage:false`); `getStatus()` → `{configured:false, error:'Missing: orgId, accessToken'}` unless both env values present via `missingServiceFields('linkedin', …)`; `publish`/`getMetrics` throw `Error('LinkedIn live posting not implemented')`.
  - `simulated.js`: `simulatedPublish(platform, text, now = new Date()) → {success:true, postId:'sim-'+platform+'-'+fnv1a(text+now.toISOString()).toString(36), postUrl:'https://example.invalid/'+platform+'/'+postId, publishedAt: now.toISOString(), simulated:true}`; `simulatedMetrics(postId, publishedAt, now = new Date()) → {likes, reposts, replies, views}`:
    ```
    seed = fnv1a(postId) >>> 0
    hours = max(0, (now - Date.parse(publishedAt)) / 3.6e6)
    growth = 1 - exp(-hours / 6)
    views = round((500 + seed % 4500) * growth)
    likes = round(views * (0.02 + (seed % 7) / 100))
    reposts = round(likes * 0.15); replies = round(likes * 0.05)
    ```
  - registry adds: `networkStatus() → [{platform, displayName, mode:'live'|'simulated'}]` in Global Constraints order; `publishVia(platform, text, opts) → result` (real `publish` when configured, else `simulatedPublish`; real results get `simulated:false`); `metricsVia(platform, postId, publishedAt) → {likes,reposts,replies,views}` (simulated when `postId` starts with `sim-`; real connector otherwise; normalise Bluesky `getMetrics` output to these four keys, missing → 0).
  - `hook.js`: `isPosted(entry) → entry?.status === 'posted'`; `appendMetrics(entry, snapshot, at, cap = 48) → entry` (pushes `{at, ...snapshot}`, keeps last `cap`).
  - `publish.js`: `publishNetworks({ neon, familyRef, networks, publishedBy, requireLive = true, deps }) → Promise<{hook}>`:
    1. `state = getArticleState(neon, familyRef)`; if `requireLive && !state.live` throw `Object.assign(new Error('ARTICLE_NOT_LIVE'), {statusCode:409})`.
    2. Read drafts (`readSocialMetadata` via `neon.getNodeMetadata`); candidates = `networks` (or all six) where `draft.enabled` and `!isPosted(hook[net])`.
    3. Per candidate: `validateDraft`; invalid → `{status:'error', error: errors.join(','), at}`; else `publishVia(net, composeText(net, draft, state.url))` → `{status:'posted', postId, url: postUrl, publishedAt, publishedBy, simulated, metrics: []}`; thrown → `{status:'error', error: err.message, at}`. Failures never stop other networks.
    4. `updateSocial` writes only the touched networks' `hook`. Returns merged hook.
  - `refreshMetrics({ neon, familyRef, now, deps }) → Promise<{hook}>`: for each posted network `metricsVia` → `appendMetrics`; errors per network are logged and skipped; single `updateSocial` write.

- [ ] **Step 1: Failing tests:**
  - simulated: `same postId and time gives same metrics`; `metrics never decrease over time` (t+1h ≥ t); `zero at publish time`.
  - registry: count 6; `networkStatus marks unconfigured as simulated` (no env → all except configured ones `simulated`); `publishVia falls back to simulated`.
  - publish (fake neon + fake registry deps): `publish refuses when not live` (409, no `publishVia` calls); `already posted network is skipped`; `invalid draft is not posted` (twitter 300 chars → hook.twitter.status `'error'`, `'TOO_LONG'`); `one connector throwing does not stop others`; `requireLive false posts on unpublished state` (webhook path).
  - hook: `appendMetrics caps history at 48`.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(social): simulated connectors, LinkedIn stub, publish and metrics core`

### Task 6: `/panels/social-suite/api/*` endpoints

**Files:**
- Create: `src/requestHandlers/social-suite.js`, `src/helpers/social/demo.js`
- Modify: `server.js` (routes next to podcast routes ~:480; services dashboard/doc-index entry next to ~:187-193)
- Test: `test/social/handlers.test.js`

**Interfaces:**
- Consumes: Tasks 2, 4, 5.
- Produces (all JSON; panel contract):

| Method & path | Body / query | 200 response |
|---|---|---|
| `GET voices` | — | `{voices:[{id,label,description}]}` |
| `GET networks` | — | `{networks:[{platform,displayName,mode,maxLength,requiresImage}]}` |
| `GET state` | `?familyRef=` | `{live, url, article:{title,imageUrl}, draft, hook}` |
| `POST generate` | `{familyRef, voice, networks?}` | `{drafts, errors}` (not saved) |
| `POST regenerate` | `{familyRef, network, voice, instruction?}` | `{draft}` or 502 `{error}` |
| `POST validate` | `{network, draft}` | `{ok, errors, composed}` |
| `PUT draft` | `{familyRef, draft:{[net]:draft}}` | `{draft, hook}` (via `updateSocial`) |
| `POST publish` | `{familyRef, networks?}` | `{hook}`; 409 `{error:"ARTICLE_NOT_LIVE"}` |
| `POST metrics/refresh` | `{familyRef}` | `{hook}` |

  - Errors: 400 `{error:"familyRef required"}` / unknown network `{error:"Unknown network"}`; 401 no env; 502 `{error}` on Neon/AI failure.
  - `module.exports._setDeps(partial)` to inject `clientFor`, `generateDrafts`, `publishNetworks`, `refreshMetrics`, `now` in tests.
  - Background refresh: `state` and `publish` remember `{envId, familyRef}` in an in-memory Set; a `setInterval` (15 min, `unref()`ed, started on first use) calls `refreshMetrics` for each inside `context.run(env, …)`. Losing it on restart only loses frequency (spec).
  - Demo mode (`?demo=true` or `familyRef==='demo'`): `demo.js` exports a canned article (`live:true`, `url:'https://example.invalid/demo-article'`), `state`, and makes `publish` use `simulatedPublish` for every network and keep state in an in-memory map keyed by env id.

- [ ] **Step 1: Failing tests** (Fastify `inject` against a minimal app registering the routes, or call handlers with fake `request/reply` the way `test/podcast/handlers.test.js` does): `voices lists five`; `networks returns six in order`; `state 400 without familyRef`; `401 without neonEnv`; `publish refuses when not live` (409 body); `generate demo works without neon`; `validate composes text`.
- [ ] **Step 2:** FAIL. **Step 3:** implement + register routes. **Step 4:** `npm test` → PASS; `npm run dev` then `curl -s -H "apikey: $NEON_EXT_APIKEY" "localhost:3000/panels/social-suite/api/networks?demo=true"` returns six networks.
- [ ] **Step 5: Commit** `feat(social): social-suite panel API`

### Task 7: Publish webhook integration

**Files:**
- Modify: the handler that dispatches Neon publish events to the podcast flow (find with `grep -rn "startPodcastJob" src/requestHandlers`); add social dispatch beside it.
- Test: `test/social/webhook.test.js`

**Interfaces:**
- Consumes: `publishNetworks({..., requireLive:false})`.
- Produces: on a **publish** event for an article (same event/familyRef/env extraction the podcast trigger uses), fire-and-forget `publishNetworks` inside `context.run(env, …)` (as `src/helpers/podcast/jobs.js:212`); unpublish/other events → no social call. Response to Neon unchanged (no `writeback`; NIEx writes `Hook` itself). Existing `handleSocialMediaPublish` untouched.

- [ ] **Step 1: Failing tests:** `publish event triggers social publish with familyRef`; `unpublish event does not`; `social failure does not fail the webhook response`.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(social): post approved drafts on article publish`

### Task 8: Native `SocialSuite` panel (CONF)

**Files (CONF, `UIC/panels/SocialSuite/`):**
- Create: `SocialSuitePanel.tsx` (meta: `panelId:"social-suite"`, label `"Social (native)"`, `areas:["storyEditor"]`, export pattern copied from `Podcast/PodcastPanel.tsx` bottom), `SocialApi.ts` (typed wrappers over `niexJson`/`niexPostJson` for every Task 6 endpoint; `PUT` via `niexJson(path,{method:'PUT',body})`), `SocialCard.tsx`, `SocialPreview.tsx`, `SocialSettings.ts` (`demoMode` default like `PodcastSettings.ts`).

**Behaviour (from spec + Task 1 outcome):**
- `familyRef` via `resolveFamilyRef(item, { editorFallback: true })`; demo → `"demo"`.
- Load: `GET networks`, `GET voices`, `GET state` (via `usePanelQuery`). If any hook entry exists, call `POST metrics/refresh` once and use its hook.
- Header: voice Select (option values = voice ids exactly; selected value must be one of them — Design System Select blanks on mismatch), "Generate all" button.
- Card per network (Global order): name + badge `live`/`simulated`; `SocialPreview` styled like that network (avatar placeholder, display name, text with hashtags highlighted, link chip, image for Instagram); counter `n/maxLength` (red when over, using `POST validate` debounced 400 ms or a local mirror of `composeText`); actions Edit (textarea), Regenerate (optional instruction field), Approve toggle (disabled while `validate.ok === false`).
- Per-card error from `generate.errors[net]` with Retry (→ `regenerate`).
- Save: Task 1 decided path; dirty indicator until saved.
- Footer status: not live → "Posts go out when the article is published (k/6 approved)"; live → posted cards show link, `simulated` tag, latest metrics (views/likes/reposts/replies); approved-not-posted cards show **Post now** (→ `POST publish {networks:[net]}`); 409 → message "Publish the article first".
- Use only Neon Design System components available to other panels (check `ExternalSources`/`Podcast` imports).

- [ ] **Step 1:** Implement files; watch the uicomponents dev watcher output (see `UIC/package.json` `dev`) → no TypeScript errors.
- [ ] **Step 2: Demo check:** enable demo mode, open any story in demorc NeonApp, tab "Social (native)": six cards render after Generate; voice switch re-generates; over-limit edit disables Approve; Post now shows simulated link and metrics.
- [ ] **Step 3:** Report touched CONF files (no git).

### Task 9: Deploy, docs, live verification

**Files:**
- Modify: `docs/native-panels.md` (new row `social-suite | Phase 1 | built (panels/SocialSuite, "Social (native)")`; social-publisher row unchanged), `CLAUDE.md` (one line under Outbound Integrations for the Social Suite)
- Create: `docs/social-suite.md` (endpoints table from Task 6, metadata shape, live vs simulated rule, manual test steps below)

- [ ] **Step 1:** `npm run sandbox:up -- --neon demorc --rebuild`; confirm which NIEx the demorc gateway hits (`curl` the gateway path `/neon/api/demo-integration/panels/social-suite/api/networks` from the browser session or check Neon gateway config). If it targets Render, record that Render must be redeployed and run the live check against Render only after the user asks for a deploy.
- [ ] **Step 2: Live manual test** (write these steps into `docs/social-suite.md` with a results checklist the user can copy):
  1. Open an unpublished story → Social (native) → Generate (voice Newsroom) → six cards.
  2. Switch voice to Tabloid → texts change.
  3. Make X text 300 chars → counter red, Approve disabled. Fix it.
  4. Approve Bluesky + X → Save → reload panel → approvals persist.
  5. Post now not shown (not live). Publish the story in Neon.
  6. Within a minute: Bluesky card shows real bsky.app link; X shows simulated link.
  7. Republish → no duplicate Bluesky post (check the Bluesky profile).
  8. Reopen panel later → metrics appear and grow.
  9. Approve Threads → Post now → simulated link appears.
- [ ] **Step 3: Commit** `docs(social): Social Suite phase 1 docs and test steps`

---

## Later phases (separate plans)

- **Phase 2 — text-to-video:** decide A/B/C from spec, then plan.
- **Phase 3 — social monitor widget:** `/widgets/social-monitor`, cross-article discovery, scheduling.
