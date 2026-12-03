# Native panels — Wave 2 implementation plan (External Sources, QuickChart, Article PDF)

Spec: [2026-12-02-native-panels-migration.md](2026-12-02-native-panels-migration.md) and `ui-custom/components/AGENTS.md`. Wave 1: [2026-12-02-native-panels-wave1.md](2026-12-02-native-panels-wave1.md) (FamilyAudit, Podcast — use them as reference implementations).

User decisions for this wave (2026-12-02):
- **External Sources: rework the existing native `panels/ExternalSources/` in place** (authored by Valerio Cassani) rather than a new panel. Keep its folder, `panelId: "external-sources"`, label "External Sources", icon and `areas`.
- **Prefer calling Neon directly over NIEx** wherever no secret is needed (panels should work without NIEx when possible). NIEx stays only where it holds secrets or server-side logic.

## Global Constraints

- **Repo / branch:** `/Users/aureliano.ventrella/.neon/data/demorc-neon/conf/application` (git root), branch `feature/native-panels-wave2` (created from `feature/native-panels-wave1`). Commit ONLY files under the panel folder your task names. Never stage `setup/example/webhooks/Webhooks.groovy` (contains a secret; unrelated user change). Never push.
- **Panels dir:** `P = /Users/aureliano.ventrella/.neon/data/demorc-neon/conf/application/ui-custom/components/panels`. **NIEx source (read-only):** `N = /Users/aureliano.ventrella/Repos/neon-integrations-example`. Do not modify NIEx, `P/commons/`, `P/FamilyAudit/`, `P/Podcast/`, `P/NiexSpike/`.
- **Imports allowed:** `react`; `@eidosmedia/neon-uicomponents` — `NeonButton` (variant `primary|secondary|tertiary|ghost|nobackground`, size `small|medium|large`, plus button HTML attributes), `TextField` (`value`, `onChange(value)`, `placeholder`, `size`, `disabled`, …), `Dropdown` (`value`, `options: {value,label}[]`, `onChange(value)`) — **Dropdown silently renders blank when `value` is not one of `options[].value`; always keep value ∈ options**; sibling files; `../commons/*`. `@eidosmedia/react-marvin-components` only via dynamic `import()`. No other packages, no CSS files, no Tailwind classes, no FontAwesome: inline styles hoisted to module level + host CSS vars with fallbacks + inline SVG icons.
- **Commons (read every file before starting):** `PanelTypes.ts` (`BinderPanelMeta`, `BinderPanelItem`), `NeonPanelApi.ts` (`neonFetch`, `neonJson`, `niexJson`, `niexPostJson`, `niexUrl`, `PanelHttpError`, `describeError`, `NIEX_GATEWAY_PREFIX`), `NeonPanelEditor.ts` (`resolveFamilyRef`, `getActiveObjectInfo`, `uploadExternalAsset`, `insertObject`, `uploadAndInsert`, `setDragPayload`, `TemplateTypeKey = "IMAGE"|"VIDEO"|"AUDIO"|"GRAPHIC"`), `usePanelQuery.ts`, `PanelMessage.tsx`, `PanelShell.tsx`. Every panel root is `PanelShell`.
- **familyRef:** `resolveFamilyRef(item)`; `{ editorFallback: true }` only when `areas` is exactly `["storyEditor"]`.
- **Item switch & async safety (from Wave 1 review):** data keyed on familyRef via `usePanelQuery`; per-item UI state resets on familyRef change; timers cleared on unmount; after any awaited upload, call `insertObject` only if the component is still mounted AND `getActiveObjectInfo()?.id` still equals the familyRef captured when the action started (see `P/Podcast/PodcastEpisodeCard.tsx`); no setState after unmount.
- **External calls:** never call third-party hosts from the browser for data (CSP `connect-src` allows only self + a few hosts, and keys must stay server-side). Data from third parties goes through NIEx gateway routes via `niexJson`. Displaying third-party images/media via `<img>`/`<video>`/`<audio>` src is fine (CSP `img-src`/`media-src https:`). Iframes only same-origin (`frame-src 'self'`).
- **AGENTS.md rules:** copyright header `// © 2016-2026 Eidosmedia S.p.a. IT, All rights reserved.`; no components defined inside components; functional `setState`; derive state during render; narrow effect deps; hoisted `styles` (`satisfies Record<string, React.CSSProperties>`); component name = filename; props type `<Component>Props`; `ATTRS`/`DEFAULTS` in `<Panel>Settings.ts`; entry exports `default` + `namespace <Component> { export const meta: BinderPanelMeta }`.
- **Barrel prefix rule:** every exported non-component name gets the panel prefix (`es`/`ES_` External Sources, `qc`/`QC_` QuickChart, `pdf`/`PDF_` Article PDF). `ATTRS`/`DEFAULTS` keep conventional names.
- **Verification (mandatory):** `bash /private/tmp/claude-503/-Users-aureliano-ventrella-Repos-neon-integrations-example/3e522797-7144-46f5-b84e-c19a6226f22c/scratchpad/tscheck/check.sh` exits 0 (strict tsc over all panels incl. ExternalSources/QuickChart/ArticlePdf + `node --test` on `<harness>/tests/*.test.ts`). Pure helpers: tests in `<harness>/tests/<panel>.test.ts` (never under `components/`), imported by absolute path with `.ts`; tested modules have NO runtime imports. RED first.
- Commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Task 1: External Sources — provider data layer

**Goal:** replace the browser-side Pexels call in `P/ExternalSources/ExternalSourcesSettings.ts` with the NIEx v2 provider set, all through NIEx proxies. Source to port: `N/src/panels/external-sources-panel-v2.hbs` functions `searchAssets`, `fetchPexels`, `fetchYouTube`, `fetchDailyMotion`, `loadTransistorShows`, `fetchTransistor`, `getThumb`, `getTitle`, `getMeta`, `getInsertUrl`, `insertTemplateType`, `formatNum`, provider list from `buildProviderDropdown`. Proxy contracts: `N/src/requestHandlers/panels.js` (pexels ~L125, transistor ~L180, youtube ~L206, dailymotion ~L300) — each is a pass-through: `/panels/external-sources/api/<provider>/<upstream path>` with query params forwarded; NIEx adds credentials.

**Files:**
- `P/ExternalSources/ExternalSourcesNormalize.ts` (new, PURE, no runtime imports): `ESProviderKey` union, `ES_PROVIDERS` list (key, label, kind photo|video|audio, templateType), `ESAsset` normalised type `{ id, provider, kind, title, thumb, meta, insertUrl, previewUrl?, raw }`, and per-provider normalisers from the raw API JSON (`esNormalizePexelsPhotos`, `esNormalizePexelsVideos`, `esNormalizeYouTube`, `esNormalizeDailyMotion`, `esNormalizeTransistor`), `esFormatNum`, `esTemplateTypeFor(provider)`. Port the field choices exactly from the v2 helpers.
- `P/ExternalSources/ExternalSourcesSettings.ts` (rewrite): `ATTRS`, `DEFAULTS` (default provider = v2's default, per-page = v2 values), and `esSearch(provider, query): Promise<ESAsset[]>` + `esLoadTransistorShows()` calling `niexJson` with the v2 endpoints/params, then the normalisers. **Remove `PEXELS_API_KEY`, `PEXELS_BASE` and every direct `api.pexels.com` call.** Keep the old exported Pexels types only if still used by Task 2 UI; otherwise delete.
- Do NOT change UI files in this task, except the minimum to keep `check.sh` green (e.g. adapting `ExternalSourcesContext.tsx` call sites to `esSearch`), and note any such change.

**Tests** (`<harness>/tests/external-sources.test.ts`): each normaliser with a realistic fixture (copy shapes from the v2 code's field access) → id/title/thumb/insertUrl/kind; `esTemplateTypeFor` per provider; `esFormatNum` (e.g. 999, 1500 → "1.5K", 2_300_000 → "2.3M" — match v2 formatting).

**Commit:** `feat(panels): ExternalSources searches all providers through NIEx`.

## Task 2: External Sources — UI rework

**Goal:** the panel UI offers the v2 experience on top of Task 1's data layer, keeping Valerio's component structure (`ExternalSourcesPanel.tsx` entry + `Context`, `Cards`, `Dialogs`, `Icons`).

**Behaviour (port from v2 `selectProvider`, `performSearch`, `clearSearch`, `renderCard`, `doInsert`, `handleCardDragStart`, `openModal`, `cardCopyUrl`, `persistState`/`loadPersistedState`):**
- Provider selector (all `ES_PROVIDERS`; use `Dropdown` or button group — keep value ∈ options), search field + submit, clear. Changing provider re-runs the current query (as today's photos/videos toggle).
- Results grid of generic cards built from `ESAsset` (thumb, title, meta line, provider kind icon). Loading skeletons, empty state, error state (use `PanelMessage` or the existing `ErrorState`/`EmptyState`, with `describeError`).
- Card actions: **Insert** → `uploadAndInsert(asset.insertUrl, esTemplateTypeFor(provider))` with the Wave 1 async-safety guard (mounted + active editor id unchanged); button states Inserting… / Inserted (1500 ms) / Failed (2500 ms) with timers cleared on unmount. **Preview** → existing dialog adapted to `ESAsset` (image, `<video>` for Pexels video files, embed-free link-out for YouTube/DailyMotion, `<audio>` for Transistor when a media URL exists). **Copy URL** → clipboard (`navigator.clipboard` with execCommand fallback, wrapped in try/catch).
- Drag: on dragstart set `text/plain` and `text/uri-list` to `asset.insertUrl`, `effectAllowed = "copy"` — exactly as v2 (not `setDragPayload`). Drop the v2 `dragend` postMessage fallback.
- Persist last provider + query in `localStorage` (try/catch, per v2 keys or a `niex-es:` prefix).
- `meta` unchanged: `panelId: "external-sources"`, label "External Sources", same icon, `areas: ["storyEditor"]`.
- Remove now-dead Pexels-only code paths.

**Tests:** any new pure helper (e.g. persisted-state parsing) goes in `ExternalSourcesNormalize.ts` or another pure file with tests; UI verified by tsc.

**Commit:** `feat(panels): ExternalSources UI for Pexels, YouTube, DailyMotion and Transistor`.

## Task 3: QuickChart native panel

**Goal:** native port of `N/src/panels/quickchart-panel.hbs` (read fully: example catalogue ~L540-650, URL builder ~L543, import flows ~L780-930). **Standalone — no NIEx:** QuickChart URLs are public; create the Neon asset with commons `uploadExternalAsset(url)` (Neon `PUT /neon/api/contents/nodes`, verified working with a public image URL) instead of NIEx `/panels/upload-asset`.

**Files** (`P/QuickChart/`): `QuickChartSettings.ts` (`ATTRS`, `DEFAULTS`), `QuickChartCatalog.ts` (PURE: example list with name/category/url as in source, categories, `qcBuildChartUrl(config)` port, any filter helper), `QuickChartCard.tsx`, `QuickChartPanel.tsx`.
- `ATTRS = { panelId: "niex-quickchart", label: "QuickChart (native)", icon: "swing-icon-insert" }`, `areas: ["storyEditor"]` → `resolveFamilyRef(item, { editorFallback: true })` (only needed for the guard).
- Port the gallery (categories/filter/search if the source has them), preview `<img src={chartUrl}>`, and the source's actions: **Insert** (upload → insertObject IMAGE, with the Wave 1 guard and button states) and **Import only** if the source has an import-without-insert action (upload, then show the new familyRef / "Imported"). If the source has a custom-config editor, port it (pure URL building in `QuickChartCatalog.ts`).
- Ensure URLs passed to `uploadExternalAsset` are properly encoded (source URLs contain `{`, `'`, spaces).
- No drag (a QuickChart URL matches no proxy type; it would drop as a plain link).

**Tests** (`<harness>/tests/quickchart.test.ts`): catalogue integrity (unique ids/names, every url starts with `https://quickchart.io/chart?`), `qcBuildChartUrl` encoding round-trip, category filter.

**Commit:** `feat(panels): add native QuickChart panel`.

## Task 4: Article PDF native panel

**Goal:** native port of `N/src/panels/article-pdf-panel.hbs` (341 LOC). PDF generation stays in NIEx (`GET /panels/article-pdf/generate?objectId=<familyRef>` streams `application/pdf`; `demo=true` for demo) — server-side PDFKit, no client equivalent.

**Files** (`P/ArticlePdf/`): `ArticlePdfSettings.ts` (`ATTRS`, `DEFAULTS = { demoMode: false }`, PURE `pdfGenerateUrl(familyRef, demo)` returning `niexUrl("/panels/article-pdf/generate?…")`-equivalent string — implement the string building without importing commons so it stays testable, e.g. accept the prefix as a constant equal to `"/neon/api/demo-integration"`), `ArticlePdfPanel.tsx`.
- `ATTRS = { panelId: "niex-article-pdf", label: "Article PDF (native)", icon: "swing-icon-insert" }`, `areas: ["storyEditor", "dashboard", "faceted"]` → `resolveFamilyRef(item)` without fallback.
- UI per source: "Generate PDF" action → shows a same-origin `<iframe src={generateUrl}>` preview (allowed by `frame-src 'self'`; the gateway URL is same-origin and GET needs no CSRF), plus **Download** (`<a href download="article-<familyRef>-report.pdf">`) and **Open in new tab** links. Loading state while the iframe loads (`onLoad`), regenerate (cache-bust query param). Reset on familyRef change. No familyRef → `PanelMessage kind="empty"` "Please open an article to generate a PDF report."
- Port any options the source exposes (e.g. sections toggles) only if they map to query params the NIEx handler reads (`N/src/requestHandlers/panels.js` `generateArticlePdfHandler` ~L618); otherwise omit and note it.

**Tests** (`<harness>/tests/article-pdf.test.ts`): `pdfGenerateUrl` encodes familyRef, demo flag, cache-bust param.

**Commit:** `feat(panels): add native Article PDF panel`.
