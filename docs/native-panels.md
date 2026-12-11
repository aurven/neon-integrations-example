# Native Neon panels: status and decisions

NIEx panels (`src/panels/*.hbs`, served under `/panels/*` and embedded in Neon as iframes) are being rebuilt as **native ui-components binder panels**. Full plan: [superpowers/plans/2026-12-02-native-panels-migration.md](superpowers/plans/2026-12-02-native-panels-migration.md).

## Ground rules

- **The NIEx panels stay.** They are the proof-of-concept and prototyping track and are not removed.
- **Only the UI moves to Neon.** Native panels call the existing NIEx JSON endpoints through the Neon gateway route `/neon/api/demo-integration/*`. Secrets, AI calls, background jobs and webhooks stay in NIEx.
- **These endpoints are a contract.** Native panels depend on the `/panels/<name>/api/*` routes and `/panels/upload-asset`. Don't change their shape without updating the native panels, and that includes the Fastify → Next.js migration.
- The gateway in the demorc sandbox points to the **Render deployment** (`neon-integrations-example.onrender.com`), not to a local NIEx. A new or changed endpoint has to be deployed before a native panel can use it.

## Where native panels live

- Environment: **demorc** (`~/.neon/data/demorc-neon/conf/application/ui-custom/components/panels/`). This may change later.
- Shared helpers: `panels/commons/`. This is an exception to the "sibling imports only" rule in `components/AGENTS.md`, and team approval is pending. If it is refused, copy `commons/` into each panel folder.

## Panel status

| NIEx panel | Decision | Native status |
|---|---|---|
| family-audit | Wave 1 (pilot) | built (`panels/FamilyAudit`, tab "Object Audit"). Local demorc check 2026-12-04: events and view switch OK. Dashboard item switch not yet checked |
| podcast | Wave 1 (status, regenerate, insert, drag) | built (`panels/Podcast`, tab "Podcast"). Runtime check pending |
| external-sources (v2) | Wave 2: rework Valerio's native `ExternalSources` in place | built: all providers through the NIEx proxies, Insert and drag for every provider. Local demorc check 2026-12-04: all providers list, search, insert (incl. Pexels and YouTube), drag and preview OK. To re-check: two different YouTube inserts must create two objects (upload name comes from the URL path) |
| quickchart | Wave 2 | built (`panels/QuickChart`, "QuickChart"). Standalone: uploads straight to Neon. 2026-12-04 fixes: URLs use `/chart.png` (Neon needs a file extension to type the upload) and each chart uploads as `qc-<id>.png` (a shared name returned the first chart every time). Re-check pending |
| article-pdf | Wave 2 | built (`panels/ArticlePdf`, "Article PDF"). NIEx generates the PDF. 2026-12-04: 503 because NIEx on Render reads from NEAP demorc, which was down; NIEx can never read local-sandbox articles. Use Demo mode locally; real check on a deployed environment |
| trello | Wave 3 | not started |
| social-publisher | Wave 3 | not started |
| social-suite | Phase 1 | built (`panels/SocialSuite`, "Social"). Backend: `/panels/social-suite/api/*` + `/out/social` webhook. See docs/social-suite.md; runtime checks pending |
| methode | Wave 3 | not started |
| ga4-analytics | **Parked** | — |
| smartocto | **Parked** | — |
| claude-chat | **Out of scope** | — |
| social-media (v1), external-sources (v1) | **Not migrated** (no route, dead code) | — |

## Decisions log

- **2026-12-04: Local sandbox memory.** Intermittent 502s on uploads came from `demorc-contents` being OOMKilled (limit 1000 Mi); `demorc-core` was OOMKilled too. Raise the limits in the sandbox `values.yaml` before judging upload failures.
- **2026-12-02: ga4-analytics and smartocto are parked.** Both panels only render mock data (generated from the objectId) and have no real GA4 or Smartocto integration. Migrating them would mean rebuilding a mockup, and Chart.js would add weight to the shared `panels.js` bundle that every editor loads. Revisit once a real integration exists.
- **2026-12-02: claude-chat is out of scope.** It stays as a NIEx iframe panel. Because of that, the SSE-through-gateway check was dropped from Phase 0.
- **2026-12-02: shared code goes in `panels/commons/`** instead of being duplicated per panel. This is pending team confirmation (see above).
- **2026-12-02: no Pexels gateway provider in demorc for now.** Pexels URLs (upload or drop) fail there with `ContentUrlException` 16326. Test Pexels insertion on a deployed environment.
- **2026-12-02: Phase 0 spike passed.** Gateway GET/POST, Neon REST, editor read, upload, click-insert and drag payload all work, and Marvin is available. Dropping a provider URL (YouTube) fails in the local sandbox only, a known environment issue.
- **2026-12-02: Wave 1 built** on conf branch `feature/native-panels-wave1` (commits 2d308be..4313635, local only, not pushed). Tests for pure helpers live outside the repo, because any `.ts` under `components/` is bundled.
- **2026-12-11: NIEx Spike, Article PDF and Trello Card Explorer disabled.** Moved to `ui-custom/_disabled/` in the demorc conf (commit c388d34 on poc/demorc); NeonApp no longer loads them. Move a folder back under `ui-custom/` to re-enable.
- **2026-12-11: native panels are the defaults.** The NIEx iframe panels (Podcast, External Sources, QuickChart Manager, Object Audit, Social Media) were removed from the demorc conf (`ui-custom/templates/panels`, commit 0f61827 on poc/demorc). Native panels dropped "(native)" from their tab names and reuse the original icons (Podcast `swing-icon-audio`, QuickChart `swing-icon-chart`, Social `swing-icon-social`). Methode and Smartocto stay as iframe panels (no native version). NIEx still serves the old iframe pages under `/panels/*`.
- **2026-12-02: Object Audit no longer uses NIEx.** It calls the Neon metrics API directly with the user's session (`/neon/api/core/metrics/metrics/family_audit?familyRef=…&date=now`), the same report NIEx proxied. The user's decision is to assume session access works. The NIEx `/panels/family-audit/api/events` route stays for the PoC panel.
- **2026-12-02: Podcast reads episode data from Neon and uses NIEx only for generation.** Episode URLs, status and the enabled flag come from the article metadata (`/ObjectMetadata/DistributionChannels/Podcast`). Job progress and Force regenerate still call NIEx, which holds the TTS and Transistor secrets and the job state. When NIEx is down, the panel still shows the episode, audio, share link, insert and drag, but generation is unavailable.
- **2026-12-02: Wave 2 built** on conf branch `feature/native-panels-wave2` (commits e19a30b..7fea8ed, local only, not pushed).
  - External Sources: the teammate's panel was reworked in place, keeping its panelId, label, icon and areas. Valerio needs to be informed.
  - QuickChart: uploads chart URLs straight to Neon, with Insert and Import-only actions.
  - Article PDF: uses the same-origin gateway URL for the preview, download and new-tab links.
- **2026-12-03: shared `commons/useGuardedUpload` hook done.** Podcast, ExternalSources and QuickChart all use it. It replaces the three diverging copies and fixes the Podcast stuck-"Inserting…" bug. It also ignores stale runs after an item switch and blocks double clicks.
- **2026-12-03: External Sources supports Insert and drag for every provider.** The old per-provider limits were an iframe-era limitation (user decision). Videos insert with the VIDEO template and Transistor episodes with AUDIO. Provider inserts (Pexels, YouTube, DailyMotion) still need checking on a deployed environment.
- **2026-12-02: we don't wait for a host-side panel SDK.** The request has been raised with the Neon team. Until it exists, editor access goes through `panels/commons/NeonPanelEditor.ts` only.
