# Native panels — Wave 1 implementation plan (family-audit, podcast)

Spec: [2026-12-02-native-panels-migration.md](2026-12-02-native-panels-migration.md) (sections "Native panel contract", "Item-switch rule", "Spike run 3") and `ui-custom/components/AGENTS.md`.

## Global Constraints

- **Repo / branch:** `/Users/aureliano.ventrella/.neon/data/demorc-neon/conf/application` (git root), branch `feature/native-panels-wave1`. Commit ONLY files under `ui-custom/components/panels/<YourPanel>/`. Never stage `setup/example/webhooks/Webhooks.groovy` (unrelated user change). Never push.
- **Panels dir:** `P = /Users/aureliano.ventrella/.neon/data/demorc-neon/conf/application/ui-custom/components/panels`.
- **NIEx source (read-only reference):** `N = /Users/aureliano.ventrella/Repos/neon-integrations-example`. Do not modify NIEx.
- **Imports allowed:** `react`, `@eidosmedia/neon-uicomponents` (`NeonButton`, `TextField` only — other exports unverified), sibling files, and `../commons/*`. `@eidosmedia/react-marvin-components` ONLY via dynamic `import()` (static import of an external that fails breaks every panel). No other packages. No external CSS, no CSS files, no Tailwind classes, no FontAwesome: inline styles + host CSS vars (`var(--muted, #f3f4f6)` style with fallbacks) + inline SVG icons.
- **Commons to use (already in `P/commons/`, do not modify):**
  - `PanelTypes.ts`: `BinderPanelMeta`, `BinderPanelItem`.
  - `NeonPanelApi.ts`: `niexJson<T>(path, init?)`, `niexPostJson<T>(path, body)`, `neonJson`, `neonFetch`, `PanelHttpError` (`status`, `url`, `body`), `describeError(err)`, `toError`.
  - `NeonPanelEditor.ts`: `resolveFamilyRef(item, { editorFallback? })` → `{ familyRef, source }`, `uploadAndInsert(url, typeKey, workFolder?)`, `insertObject`, `setDragPayload`.
  - `usePanelQuery.ts`: `usePanelQuery<T>(key: string | null, load: () => Promise<T>)` → `{ data, error, loading, reload }`; drops data on key change.
  - `PanelMessage.tsx`: `<PanelMessage kind="loading|error|empty|restricted" title? detail? onRetry? />`.
  - `PanelShell.tsx`: `<PanelShell title? toolbar?>{body}</PanelShell>` — fixed header, scrolling body. Every panel's root MUST be `PanelShell`.
- **familyRef:** `resolveFamilyRef(item)` — verified on demorc that `item.originalNode.familyRef` is present in the story editor. Pass `{ editorFallback: true }` only if the panel's `areas` is exactly `["storyEditor"]`.
- **Item switch:** all fetched data keyed on familyRef via `usePanelQuery`; any per-item UI state (timers, pending actions, button states) resets when familyRef changes. Polling timers cleared on unmount and on familyRef change.
- **AGENTS.md rules:** copyright header `// © 2016-2026 Eidosmedia S.p.a. IT, All rights reserved.` on every file; no components defined inside components; functional `setState`; derive state during render; narrow effect deps; `styles` objects hoisted to module level (`satisfies Record<string, React.CSSProperties>`); component function name = filename; props type `<Component>Props`; `ATTRS` and `DEFAULTS` exported from `<Panel>Settings.ts`; entry file exports `default` plus `namespace <Component> { export const meta: BinderPanelMeta }`.
- **Barrel collisions:** every `.ts/.tsx` is `export *`'d into one bundle. Prefix every exported non-component name with the panel's prefix (`FA`/`fa` for FamilyAudit, `Pod`/`pod` for Podcast) — e.g. `faParseEvents`, `FA_EVENT_META`, `PodStatusPill`. `ATTRS`/`DEFAULTS` keep their conventional names (existing practice).
- **Verification (mandatory before reporting):** `bash /private/tmp/claude-503/-Users-aureliano-ventrella-Repos-neon-integrations-example/3e522797-7144-46f5-b84e-c19a6226f22c/scratchpad/tscheck/check.sh` must exit 0. It runs strict `tsc` over all panels and `node --test` over `<harness>/tests/*.test.ts`.
  - Tests for pure helpers go in `<harness>/tests/<panel>.test.ts` (outside the repo — test files must never be placed under `components/`, the bundler would ship them). Import the module under test by absolute path WITH `.ts` extension.
  - Therefore pure helper modules must have NO runtime imports (type-only `import type` is fine) so Node can load them.
- No runtime test is possible here; the controller asks the user to verify in Neon afterwards.

## Task 1: FamilyAudit native panel

**Goal:** native port of the NIEx family-audit panel (`N/src/panels/family-audit-panel-v2.hbs`, `N/public/js/family-audit-panel.js`, styles in `N/public/css/family-audit-panel-v2.css`). Read all three before writing.

**Files** (in `P/FamilyAudit/`):
- `FamilyAuditSettings.ts` — `ATTRS`, `DEFAULTS`, filter definitions.
- `FamilyAuditData.ts` — PURE (no runtime imports): event typing, response parsing, category/meta mapping, formatters, demo events, mock user/workflow config. All exports prefixed `fa`/`FA_`.
- `FamilyAuditIcons.tsx` — inline SVG icons (one per filter category + standard/advanced view toggle).
- `FamilyAuditEvent.tsx` — one timeline event card (standard + advanced view).
- `FamilyAuditPanel.tsx` — entry: shell, toolbar (filters + view toggle), timeline grouped by date, states.

**Registration (exact):**
- `ATTRS = { panelId: "niex-family-audit", label: "Object Audit (native)", icon: "swing-icon-insert" }`
- `meta.areas = ["storyEditor", "dashboard", "faceted"]` → so `resolveFamilyRef(item)` with NO editor fallback.
- `DEFAULTS = { demoMode: false }` — when `true`, render the demo events instead of fetching (port `DEMO_EVENTS`).

**Behaviour to port (faithfully, from the JS):**
- `EVENT_LABELS`, `getEventMeta`, `RESOURCE_CALL_CATEGORY`, `getEventCategory`, `extractViewStatus`, `hashColor`, `getInitials`, `formatRelTime`, `formatAbsTime`, `formatDateLabel` → pure functions in `FamilyAuditData.ts`. Icons: replace FontAwesome class strings with an icon key mapped to an SVG in `FamilyAuditIcons.tsx`.
- `NeonConfig` mock (users/groups + workflow colors) → pure constants + `faGetUser(userId, userName)`, `faGetWorkflowColor(name)`. Keep it mock (the real config API is not reachable; same TODO as source).
- Filters: 8 toggle buttons, all active by default, keys exactly `lock, save, create, publish, unpublish, workflow, notification, collaboration` with source titles. Toggling filters the timeline client-side. View toggle `standard` (default) / `advanced`; advanced shows the extra block from `renderEventHtml`.
- Timeline: grouped by date label (port `renderTimeline` grouping/sorting), event card per `renderEventHtml`: colored dot + icon, label, error badge when `responseStatusCode` not 2xx, relative+absolute time, workflow badges with color dot, avatar (initials on hashed color, or profile pic), actor name, advanced block.
- Fetch: `niexJson(`/panels/family-audit/api/events?familyRef=${encodeURIComponent(familyRef)}`)` through `usePanelQuery` keyed on familyRef.
- **Parsing — `faParseEvents(data: unknown)` returns `{ events: FAEvent[] } | { unknownShape: string[] }`:** accept top-level array, `{ results: [...] }` (map `r.item || r`), `{ items: [...] }`. **Real demorc response is `{ aggregations, metadata }` (shape not yet known)** — return `{ unknownShape: <top-level keys> }` for anything else. Do not guess the aggregations structure.
- Unknown shape UI: `PanelMessage kind="error"` titled "Unrecognised audit response" with the keys as detail, plus a `NeonButton` "Copy raw response" that copies `JSON.stringify(data, null, 2)` to clipboard (navigator.clipboard, with hidden-textarea `execCommand("copy")` fallback) so the user can paste it back.
- States via `PanelMessage`: loading; error (`describeError`, with `onRetry={reload}`); no familyRef → `empty` "No object selected"; zero events after filtering → `empty` "No events found for this object."

**Tests** (`<harness>/tests/family-audit.test.ts`): `faParseEvents` for the 3 accepted shapes + `{aggregations, metadata}` → unknownShape with those keys; `getEventCategory`/meta mapping for at least one event per filter category using `DEMO_EVENTS`; `faGetInitials`, `faFormatDateLabel` basic cases.

**Commit:** `feat(panels): add native FamilyAudit panel` (+ the Co-Authored-By trailer from the brief).

## Task 2: Podcast native panel

**Goal:** native port of `N/src/panels/podcast-panel.hbs` (all logic is inline in that file; read it fully). Backend: `N/src/requestHandlers/transistor.js` (`getPodcastStatus`, `postPodcastRegenerate`), metadata fields in `N/src/helpers/podcast/metadata.js` (`FIELD_MAP`).

**Files** (in `P/Podcast/`):
- `PodcastSettings.ts` — `ATTRS`, `DEFAULTS`, provider options.
- `PodcastStatus.ts` — PURE: response types (`PodStatusResponse = { job: PodJob | null; metadata: PodMetadata }`), `podDeriveView(data, { demoMode, loadFailed })` → pill kind+text, hint visibility, enabled/running/disabled flags, voice label, updated label, safe share/media/import URLs. Port the exact logic of `render()`, `formatStep`, `importUrl()` (Transistor regex `^https:\/\/api\.transistor\.fm\/`), `http(s)` checks for share/media URLs.
- `PodcastEpisodeCard.tsx` — episode card: title `Podcast episode #<episodeId>`, Insert button, draggable.
- `PodcastPanel.tsx` — entry.

**Registration (exact):**
- `ATTRS = { panelId: "niex-podcast", label: "Podcast (native)", icon: "swing-icon-insert" }`
- `meta.areas = ["storyEditor"]` → `resolveFamilyRef(item, { editorFallback: true })`.
- `DEFAULTS = { demoMode: false, pollMs: 3000 }`. Demo mode appends `demo=true` to both API calls and uses ref `"demo"` when no familyRef (as `apiPath()`/`ref()` in source).
- Providers: `[{ value: "elevenlabs", label: "ElevenLabs" }, { value: "openai", label: "OpenAI" }]`, default `elevenlabs`. Use a native `<select>` with inline styles (do not use the uicomponents `Dropdown`, API unverified).

**Behaviour:**
- Status: `niexJson("/panels/podcast/api/status?familyRef=...")` via `usePanelQuery` keyed on familyRef (+ a poll tick). While `job.state` is `waiting|running`, re-fetch every `pollMs` (timer cleared on unmount / familyRef change / when no longer running). Load failure → inline error text "Could not load podcast status: <describeError>" while keeping the last rendered data (source keeps rendering with `loadFailed`).
- UI (port of the hbs body): status pill (none/processing/failed/disabled/ready with the same texts), hint text when disabled ("Disabled — enable 'Generate Podcast' in the article metadata (Diffusion → Podcast)"), share link (opens new tab) or "-", `<audio controls>` for mediaUrl or "-", import URL, voice, updated, provider select + "Force regenerate" button (disabled while running, when not enabled, or no ref; select disabled while running).
- Regenerate: `niexPostJson("/panels/podcast/api/regenerate", { familyRef, provider })` (expects 202) then reload status; failure → inline error "Could not start regeneration: <describeError>".
- Episode card (only when `importUrl` is a Transistor API URL):
  - Insert button → `uploadAndInsert(importUrl, "AUDIO")`; button states idle → "Inserting…" → "Inserted" (1500 ms) / "Failed" (2500 ms) → idle. Show `describeError` text on failure.
  - Draggable: on dragstart set `text/plain` and `text/uri-list` to the import URL (exactly like the source — NOT `setDragPayload`), `effectAllowed = "copy"`. Drop `dragend` postMessage fallback from the source (native panel is not in an iframe).
- States: no familyRef and not demo → `PanelMessage kind="empty"` "No object selected".

**Tests** (`<harness>/tests/podcast.test.ts`): `podDeriveView` for: no job + no metadata → "No podcast"; running with step+chunk → "Processing — generating audio (chunk 2/4)"; failed job with error; disabled (loaded, `enabled:false`); metadata status ready; done job; voice fallback label "(fallback)"; importUrl accepted only for `https://api.transistor.fm/...`; non-http share/media URLs rejected.

**Commit:** `feat(panels): add native Podcast panel` (+ trailer).
