# Social Media Suite — Design

Date: 2026-12-07
Status: draft, pending approval

## Intent

A proof of concept for a full Neon **Social Module**: from one article, a newsroom gets all
of its social output without leaving Neon. It is not a throwaway demo. It must feel like
a product, and its architecture must carry over to a real module.

Only Bluesky credentials exist. Every other network must work end-to-end in a
"simulated" mode that switches to real posting when its keys appear in `.env`.

## Phases

1. **Social panel + backend** (this design, detailed below)
2. **Text-to-video** (outline only; approach to be confirmed when the phase starts)
3. **Social activity & metrics monitor widget** (outline only)

## Goals (phase 1)

- Native Neon panel inside the article editor that drafts posts for the open article on:
  Bluesky, X, Threads, Instagram, Facebook, LinkedIn.
- One post per network, respecting each network's rules (char limits, hashtags, link
  handling, Instagram image requirement).
- **Voice presets** inspired by outlet styles (e.g. wire-service, tabloid hook, explainer
  thread, Gen-Z). One click re-cuts every card in that voice.
- Each card: realistic network-style preview, character counter, edit, regenerate, approve.
- Clear per-network badge: `live` (real keys) or `simulated`.
- Publishing trigger **C (both)**:
  - Default: approved posts go out when the article is published (existing Neon webhook).
  - After the article is live, a **Post now** button appears for follow-ups.
- Results and metrics stored on the article, so phase 3 has history to show.

## Non-goals (phase 1)

- Scheduling at a set time (phase 3).
- Video (phase 2).
- Monitoring dashboard UI (phase 3).
- A database. Neon metadata stays the source of truth.
- Real posting to anything other than Bluesky.

## Anti-goals

- A panel that looks like a demo toy (lorem previews, fake-looking cards).
- Simulated posts presented as real. The `simulated` label must always be visible.
- Posting a link to an article that is not live yet.
- Network-specific code leaking into the panel. The panel talks to one NIEx contract;
  networks are backend connectors.

## Constraints

- Native panels live in the conf repo:
  `~/.neon/data/demorc-neon/conf/application/ui-custom/components/panels/`.
  They call NIEx JSON endpoints through the gateway `/neon/api/demo-integration/*`.
  Secrets, AI calls and connectors stay in NIEx. See `docs/native-panels.md`.
- Neon Design System components only. Mind the Select value/option mismatch gotcha.
- Node 22, Fastify, CommonJS, existing test style in `test/`.
- Must run on the k8s sandbox (`npm run sandbox:up -- --neon demorc`).
- The `socialMediaDraft` / `socialMediaHook` metadata exists only in
  `application/setup/example/` in the conf repo, not in the demorc DTD. It must be added
  (use the `neon-add-metadata` skill).

## Approaches considered (panel)

| Approach | Trade-off | Decision |
|---|---|---|
| Native Neon panel (conf repo, TSX, Design System) | Matches Wave 3 of the native panels migration; best product feel | **Chosen** |
| Extend the existing `social-publisher-panel.hbs` iframe | Fastest, but contradicts the migration and looks dated | Rejected |
| React-in-iframe bundle via Vite in NIEx | Familiar, but still an iframe; no reason now that native works | Rejected |

## Approaches considered (publish trigger)

| Option | Trade-off | Decision |
|---|---|---|
| A. On article publish only | Safe; no breaking-news follow-ups | Rejected |
| B. Button only | Can post links to unpublished articles | Rejected |
| C. Both: on publish by default, Post now once live | Safe default, flexible follow-ups | **Chosen** |

## Design (phase 1)

### Native panel `SocialSuite`

Location: `conf/application/ui-custom/components/panels/SocialSuite/`.
Pattern source: `Podcast` (metadata read, NIEx calls), `commons/` helpers.

```
┌ Social ─────────────────────────────┐
│ Voice: [Newsroom default ▾]  ↻ All  │
│ ┌ Bluesky ✓live ┐ ┌ X ◌simulated ┐  │
│ │ preview…      │ │ preview…      │  │
│ │ 212/300 ✎ ↻ ✓ │ │ 268/280 ✎ ↻ ✓ │  │
│ └───────────────┘ └───────────────┘  │
│ Status: will post on publish (4/6)  │
└─────────────────────────────────────┘
```

Behaviour:
- On open: read `socialMediaDraft` and `socialMediaHook` from the article metadata; fetch
  connector status from NIEx.
- No draft yet: one "Generate" action calls NIEx with article content + voice preset.
- Edits are local until Save; Save writes `socialMediaDraft` to the article metadata.
- Approve toggles `enabled` per network.
- After the article is live (publish info present): cards with a hook show "Posted" with
  link; others show **Post now**.
- Instagram card requires an image; default is the article's main image, if any.

### NIEx backend

New route group `/panels/social-suite/api/*` (gateway-reachable), replacing
`/panels/social-publisher/api/*` when the old panel is removed:

| Endpoint | Purpose |
|---|---|
| `GET voices` | List voice presets |
| `GET networks` | Network rules + status (`live`/`simulated`/`error`) |
| `POST generate` | Article content + voice → drafts for all (or listed) networks |
| `POST regenerate` | One network, optional instruction |
| `POST validate` | Rule check for a draft |
| `PUT draft` | Save drafts to the article (unless the spike shows editor-side save) |
| `POST publish` | Post now for listed networks; refuses if article not live |
| `POST metrics/refresh` | Refresh + store metrics snapshot for one article |
| `GET metrics/:network/:postId` | Fetch metrics for one post |

- AI: extend `src/helpers/social-media-helper.js` (Claude primary, OpenAI fallback).
  Voice presets live in a JSON config (e.g. `config/social-voices.json`).
- Connectors: `src/connectors/connector-registry.js` gains LinkedIn and a
  **simulated mode**: when a connector's env keys are missing, `publish` returns a
  believable post id/URL with `simulated: true`; `getMetrics` returns synthetic numbers
  that grow over time. Bluesky stays real.
- Webhook: `handleSocialMediaPublish` (`src/requestHandlers/neon-webhooks.js`) keeps
  the on-publish path; it writes back status per network including failures and the
  `simulated` flag, and skips networks already posted.
- Metrics collection: an in-process collector refreshes metrics for posts in
  `socialMediaHook` and writes them back to the article. Interval and storage shape are
  the builder's call, but history must be kept for phase 3.

### Metadata shape

Logical shape:
`socialMediaDraft` — per network: `{ enabled, text, hashtags[], imageUrl, voice }`.
`socialMediaHook` — per network: `{ postId, url, publishedAt, publishedBy, simulated,
status, error?, metrics: { at, likes, reposts, replies, views }[] }`.

Storage (decided at review, mirrors Podcast): XML under
`/ObjectMetadata/DistributionChannels/Social/<Network>/{Draft,Hook}`, one child per
network (`Bluesky, Twitter, Threads, Instagram, Facebook, Linkedin`); `Draft` and `Hook`
hold the logical shape as JSON text.
Added with the `neon-add-metadata` skill (DTD/.mt, objectpanel, queryPreferences if
needed). NIEx gets `src/helpers/social/metadata.js` modelled on
`src/helpers/podcast/metadata.js` (xmldom + xpath read/write).

### Write paths (decided at review)

All writes to the article go through NIEx using the BO API as a service user, like the
Podcast flow (read node → patch metadata XML → `updateNodeMetadata` with lock/unlock).
- Panel Save → new `PUT draft` endpoint in the NIEx contract.
- Post now and metrics refresh → NIEx writes `Hook` directly.
- On-publish webhook → keeps the `writeback` return path.

**Spike outcome (2026-12-07):**
- Search scope: `panels/commons/*` (NeonPanelEditor.ts, NeonPanelApi.ts, PanelTypes.ts), the
  conf `AGENTS.md`, the synced `types/neon-uicomponents.d.ts` (lesechos-neon copy; demorc has
  none yet), and all conf usages of the host context.
- The only editor bridge is `window.eidosmedia.webclient.app.getCurrentDocumentContext()`
  (undocumented). Methods seen in use: `activeObject.getInfo()`, `activeObject.getMetadataXML()`
  (object panels), `activeDocument.getTextContent()`, `getXmlContent()`,
  `insertObject(reference, options)`, `getCurrentUserInfo()`, `getObject()`.
  There is no `setMetadata` / `updateMetadata` and no dirty-state or save-event API.
- **Save path = NIEx PUT draft; panel re-reads state after the editor saves and shows a hint
  when the editor has unsaved changes.** Manual check pending: does a NIEx write in the lock
  owner context survive a later editor save? (The Podcast flow already retries in the lock
  owner's update context; its comment warns the editor's stale copy may overwrite `<Podcast>`.)
- Dirty state / save events: not detectable through any API found. The panel cannot know the
  editor is dirty, so the hint is static ("Save the article first") plus a manual Refresh,
  and a re-read on panel focus/reopen.

### Live detection and webhook (decided at review)

- "Live" = the article's publish info reports at least one published site (read from
  the panel context / Neon API, same source as the old panel's `publishInfos`).
- `handleSocialMediaPublish` merges into the existing `Hook` instead of overwriting:
  skips networks already posted, records failures with `status: "error"`, and is a
  no-op on unpublish. Republish does not repost.

### Metrics collection (decided at review)

- Restart- and replica-safe without a database:
  - Refresh happens **on demand**: when the panel opens and after Post now, NIEx fetches
    metrics for that article's posts and appends a snapshot to `Hook` (capped history).
  - A lightweight in-process collector also refreshes articles touched in this pod's
    lifetime; losing it on restart only loses refresh frequency, not data.
  - Discovering all posted articles via Neon search is deferred to phase 3.
- Simulated metrics are deterministic: computed from a hash of `postId` and the time
  elapsed since `publishedAt`, so they "grow over time" identically across restarts.

### Images

Instagram/Threads need a public image URL only in live mode. In simulated mode the
article main image (resolved via the gateway) is used for the preview only. Live mode
for those networks is out of scope for phase 1.

### Auth and gateway

The panel uses the same gateway route (`/neon/api/demo-integration/*`) and API key
setup as the other native panels; no new k8s config. `social-suite` is added to the
auth model the same way existing native-panel APIs are. The old `social-publisher`
panel stays but writes a different field, so only one writer of `Social` exists.

### LinkedIn

Simulated-only connector in phase 1 (env var names reserved, e.g. `LINKEDIN_ORG_ID`,
`LINKEDIN_ACCESS_TOKEN`); no real API implementation.

### Coexistence with existing panels (revised at planning)

`docs/native-panels.md` ground rule: NIEx iframe panels stay as the prototyping track and
are not removed. So `social-publisher` and the dead `social-media` v1 stay untouched.
The suite uses its own routes (`/panels/social-suite/api/*`) and its own metadata
(`DistributionChannels/Social`), so it never shares a writer with the old panel.
Update the services dashboard list and `docs/native-panels.md`.

## Phase 2 — Text-to-video (outline)

Article → script (Claude) → ElevenLabs TTS with timestamps (voice + caption timing) →
9:16 video for TikTok / Shorts / Reels / Vimeo.
Options found (2026-12-07 research): ElevenLabs cannot render a full article video via API
(its video API makes 4–30s generative clips only, Pro plan).
- A. ElevenLabs + Shotstack sandbox render (recommended)
- B. ffmpeg in the pod
- C. Browser preview only
Choice deferred to the start of phase 2. Platform publishing for video stays
simulated/manual: TikTok, YouTube and Meta gate API posting behind app review.

## Phase 3 — Social monitor widget (outline)

A `/widgets` page showing outgoing social activity for articles created in Neon:
what went out, where, live vs simulated, metrics over time, failures. Natural home for
scheduling. Reads the history stored in phase 1.

## Left to the builder

- Exact voice preset list and prompts.
- Network rule table values.
- Metrics refresh interval and history cap.
- Preview card styling within the Design System.
- Test split between NIEx unit tests and manual sandbox checks.
