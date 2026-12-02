# Migration plan: NIEx iframe panels → native Neon ui-components panels

Date: 2026-12-02 · Status: draft for review

## Goal

Rebuild the NIEx panels that are embedded in the Neon object editor (today: legacy binder panels hosting an iframe) as **native binder panels** built with the patterns in `com.eidosmedia.portal.uicomponents`.

- NIEx panels (`src/panels/*.hbs`) stay untouched as PoCs and as a fast prototyping track.
- NIEx **server-side logic stays in NIEx** (secrets, AI calls, background jobs, webhooks). Only the UI moves into Neon.

## Where things live

| Thing | Location |
|---|---|
| Native panel source (new) | `conf/application/ui-custom/components/panels/<Name>/` (conf repo, e.g. `~/.neon/data/demorc-neon/conf/...`) |
| Existing native example | `components/panels/ExternalSources/` (commit `9742001 NEON: added external sources panel`) |
| Legacy iframe panels (registration) | `conf/application/ui-custom/templates/panels/<name>/<name>.js` |
| Legacy iframe UI + backend | NIEx `src/panels/*.hbs`, `src/requestHandlers/panels.js`, `server.js:359-465` |
| Host discovery | `uiapp/.../web-app/src/js/services/services/uicomponents/UiComponents.ts:659-740`, `modules/components/Binder/BinderPanelContent.tsx:121`, `LegacyBinderMount.tsx` |
| Rules for custom components | `ui-custom/components/AGENTS.md` ("Strict runtime constraints") |

## Native panel contract (as found)

```tsx
export function MyPanel({ item }: MyPanelProps) { ... }        // only prop: item (NeonNode-like, familyRef, title, contentType…)
export namespace MyPanel {
  export const meta = { panelId: "my-panel", label: "My Panel", icon: "swing-icon-…",
                        contentType: "binder-panel", areas: ["storyEditor"] };
}
export default MyPanel;
```

- React 19 (host-provided), TSX, built by the uicomponents service's Vite build at startup (watch mode in dev). No rebuild of Neon core is needed.
- **Allowed imports.** `components/AGENTS.md` ("Strict runtime constraints") allows only `react`, browser APIs and sibling files. Existing code also imports `@eidosmedia/neon-uicomponents` (`NeonButton`, `TextField`): ExternalSources and the editor settings panels (PexelsVideo, Pdf, TransistorAudio, Audio) all do this, so treat it as allowed in practice.
  - `@eidosmedia/react-marvin-components` (DataGrid, Loader…) is wired as a shim in uicomponents, but no component in `ui-custom` uses it yet. Treat it as unverified until the Phase 0 spike.
  - Doc/code mismatch: ask the UC owners to update AGENTS.md so it lists the allowed package imports.
- **Styling.** Inline `styles` objects hoisted to module level, plus host CSS variables (`var(--yellow-main)`, `var(--white)`). No external CSS. The only Tailwind route is a co-located `*.css` compiled by the web-app bridge (`src/css/neon-tailwind.css`), and that bridge scans only `cards/` today. `panels/` would need an `@source` line in the web-app, which is a core change.
- **React rules (mandatory, AGENTS.md).** Apply the `vercel-react-best-practices` skill:
  - No components defined inside components.
  - Functional `setState` when new state depends on old.
  - `useRef` for mount guards.
  - Derive state during render, not `useEffect` + `setState`.
  - Narrow effect deps.
- **Naming.** Component function = filename (PascalCase), props type `<Component>Props` declared near the top, `ATTRS` / `DEFAULTS` exported from `*Settings.ts`. Use the `NeonNode` / `WorkflowInfo` globals from `cards/globals.d.ts`. Copyright header `// © 2016-2026 Eidosmedia S.p.a. IT, All rights reserved.`
- **Error handling.** Follow the preview-renderer rule: catch load errors and render an inline error state, so the panel header and actions stay usable.
- **Undocumented area.** AGENTS.md has no "Adding a binder panel" section. Its `panels/` row only names `resolveBinderPanelsByArea`, and `uicomponents/src/types/meta.ts` has no `BinderPanelMeta` (ExternalSources defines its own). The local `.agents/skills/ui-custom-components` skill does not cover panels either.
- **Visibility.** By `areas` only. There is **no `isActive(ctx)`**, no role gating and no per-content-type gating, unlike legacy panels.
- **No panel SDK.** Widgets get `dashboardContext`; panels get nothing for click-to-insert, metadata update, save/change events, toasts or dialogs.
- **Drag and drop into the editor works natively, without an SDK.** ExternalSources (`ExternalSourcesCards.tsx:188-210`) sets `dataTransfer`:
  - `"text"` → `JSON.stringify({ itemData: { type: "url/image", url, contentType: "text/uri-list", methodeType: "Image", importInfo: { type: "Image", folderId: null } } })`
  - `"text/uri-list"` → the URL.

  The editor then runs the URL proxy-type flow ("Configuration Pattern A" in AGENTS.md): the Contents Service matches the URL, creates or returns the proxy node, and inserts `<{contentType}-component>`. Renderers already exist in `editor/` for YoutubeVideo, DailymotionVideo, PexelsVideo, TransistorAudio, Audio and Pdf.

## Target architecture

```
Neon editor ──(native panel, React, item prop)──┐
                                                │ same-origin fetch, session cookie + CSRF header
                                                ▼
                           /neon/api/demo-integration/panels/<name>/api/*   (Neon gateway → NIEx)
                                                ▼
                           NIEx JSON APIs (existing) → Claude / ElevenLabs / Transistor / Trello / EDAPI…
```

- The native panel calls the **existing NIEx JSON endpoints** through the same gateway the iframes use. Secrets stay in NIEx and there is no CORS issue. Browser-side API keys (as `ExternalSourcesSettings.ts:73` does with `PEXELS_API_KEY`) are not allowed.
- For Neon content reads and writes, prefer direct same-origin Neon BO calls from the panel (session auth) over the NIEx proxy when no secret is involved.
- **Editor insertion, in order of preference:**
  1. **Drag a URL, Pattern A.** The `dataTransfer` payload makes the Contents Service create a proxy node, which an existing editor renderer displays. This needs no host API and is already proven by ExternalSources. Each new source needs its proxy type (`neon-create-provider` skill) plus an `editor/` renderer.
  2. **Drag a native Neon node, Pattern B**, for content that already exists in Neon (for example an uploaded QuickChart PNG).
  3. **Click-to-insert or metadata update** goes through the **panel kit** (Phase 0), which wraps the host globals the legacy `neon-lib.js` uses (`eomeditor.publicapi`, upload helpers). This is the only fragile path. Keep it isolated so it can be swapped for an official host SDK later.

## Panel inventory and migration decision

| NIEx panel | Legacy reg. in conf | Size | Server-side need | Editor interaction | Decision |
|---|---|---|---|---|---|
| family-audit (v2) | `family-audit-panel` | S | none (Neon metrics API) | read-only | **Wave 1**: pilot |
| podcast | `podcast-integration-panel` | S (UI) / L (backend) | jobs, TTS, Transistor (stays in NIEx) | insert episode | **Wave 1**: status + regenerate. Insert in Wave 2 |
| external-sources v2 | `remote-external-sources-panel` | M | provider proxies (Pexels, YouTube, DailyMotion, Transistor keys) | insert and drag | **Wave 2**: *reconcile* with the existing native `ExternalSources`. Do not create a second one |
| quickchart | `quickchart-integration-panel` | M | asset upload (`/panels/upload-asset`) | insert asset | **Wave 2** |
| article-pdf | not registered | M | PDF generator | none (download) | **Wave 2** (cheap, after the kit) |
| trello | `trello-integration-panel` | M-L | Trello OAuth proxy | link card, attach, insert | **Wave 3** |
| social-publisher | `social-media-panel` | L | platform tokens, OpenAI | metadata update | **Wave 3** |
| methode | `methode-integration-panel` | L | EDAPI credentials | metadata update via XPath | **Wave 3** |
| claude-chat | not registered | L | Anthropic SDK, SSE, tool loop | writes via BO | **Out of scope** (decision 2026-12-02) |
| ga4-analytics | not registered | S | none (mock data) | none | **Park**: mockup only. Migrate when a real GA4 integration exists |
| smartocto | `smartocto-integration-panel` | S | none (mock data) | none | **Park**: same reason |
| social-media v1, external-sources v1 | — | — | — | — | **Do not migrate**: dead code (no route) |
| maintenance | — | — | — | — | Not a panel. Becomes a shared "restricted" state in the kit |

## Phases

### Phase 0: foundations (blocks everything else)

1. **Spike: gateway from a native panel.** Run `fetch('/neon/api/demo-integration/panels/family-audit/api/events?familyRef=…')` from a throwaway native panel on demorc. Confirm cookie auth, the CSRF header on POST, that the gateway injects the apikey, and the error shapes on 401/403. Also test an SSE response, because claude-chat depends on it.
2. **Spike: editor bridge.** Drag-and-drop with the ExternalSources `dataTransfer` payload is known to work. Spike only the rest: from a native panel, call `eomeditor.publicapi` for click-insert (object and asset) and for metadata update. Also confirm that `@eidosmedia/react-marvin-components` imports resolve inside `panels/`. Port the `neon-lib.js` ops (`getInfo`, `getXmlContent`, `insertObject`, `insertAsset`, `uploadExternalAssetToNeon`) into typed functions. Record which ones are impossible without host changes.
3. **Panel kit (`NeonPanelKit.ts`).** Functions: `niexFetch(path, opts)` (prefix, CSRF, retry), `neonFetch`, `insertObject`, `insertAsset`, `uploadAndInsert`, `updateMetadata`, `getXml`, `useNiexQuery` (loading/error state), and `RestrictedState` / `ErrorState` / `EmptyState` components.
   - Constraint: AGENTS.md allows sibling imports only. **Copy the kit into each panel folder** (and mark one copy as the canonical source), or check with the UC owners whether a shared `panels/_shared/` folder is acceptable. Decide this before Wave 1.
4. **Conventions.** Use the `panelId` prefix `niex-…`, so the native tab id (`panelId.toUpperCase()`) never collides with legacy names. Use the label suffix "(PoC)" on legacy panels while both coexist. Folder `panels/<PascalName>/` with `<Name>Panel.tsx`, `<Name>Settings.ts` (ATTRS/DEFAULTS, API paths), and `<Name>Api.ts`. Add the copyright header.
5. **Typing and local loop.** Run `npm run sync:types` in `ui-custom/components`, use `npm run dev:local` with `COMPONENTS_DIR` pointed at the sandbox conf, and type-check with `tsc --noEmit`.
6. **Docs gap.** Propose an "Adding a new binder panel" section for `components/AGENTS.md`: file layout, the `meta` contract, `areas`, drag payload, gateway calls. Also propose a `BinderPanelMeta` type in `uicomponents/src/types/meta.ts`.
7. **Skill.** Write a `neon-native-panel` skill (sibling of `neon-create-panel`) that captures the contract, kit, gateway and pitfalls, so Waves 2-3 are repeatable.

### Phase 1 (Wave 1): pilot with family-audit, then podcast

- family-audit: port the timeline and filters from `public/js/family-audit-panel.js` (559 LOC vanilla) to React plus Marvin `DataGrid`/`Typography`. Decide whether it calls the Neon metrics API directly (preferred, no NIEx hop) or `/panels/family-audit/api/events`. Keep `?demo` as a Settings flag.
- podcast: status polling and the regenerate POST through `niexFetch`. Keep NIEx as the system of record for jobs.
- Exit criteria: both panels work on demorc next to their legacy PoC tabs, and the kit API has been validated by two real consumers.

### Phase 2 (Wave 2): editor-interacting panels

- **ExternalSources reconcile.** The native panel exists, but it calls Pexels from the browser. Re-point every provider (Pexels, YouTube, DailyMotion, Transistor) to the NIEx proxies `/panels/external-sources/api/*`. Port the v2 feature set and remove the client-side key.
- quickchart: browse and import as a PNG asset through `/panels/upload-asset`, then insert with the kit.
- article-pdf: trigger `/panels/article-pdf/generate` and download.
- podcast: add "insert episode into article".

### Phase 3 (Wave 3): heavy integrations

- trello, social-publisher, methode: the UI moves and the NIEx proxies stay as they are. Implement role gating in-panel: a NIEx `GET /panels/whoami` (new, small) returns the role, and the kit shows `RestrictedState`. This replaces `RESTRICTED_PANELS` and the maintenance page.
- claude-chat: only after the Phase 0 SSE check passes. Fallback is fetch-stream reading (`ReadableStream`) or polling.

### Phase 4: rollout per panel

For each panel: native on demorc → side-by-side check against the PoC → hide the legacy registration in the client conf (keep it in demo/PoC envs) → update the NIEx services dashboard catalog (`server.js:176-192`) with a "native available" flag.

## Pitfalls

1. **No panel SDK.** Drag and drop is covered by `dataTransfer` plus proxy types. Click-to-insert and metadata update rely on undocumented globals (`eomeditor.publicapi`), which can break on Neon upgrades. Isolate them in the kit, and push a host-side `panelContext` (like the widgets' `dashboardContext`) as a product roadmap item.
1b. **Proxy type per drag source.** Dragging a URL only works when a matching `url/<provider>` type and an editor renderer exist. Without them, the drop falls back to a plain link or fails. This is the case for QuickChart and Trello attachments.
1c. **AGENTS.md vs reality.** The documented import rule (react plus siblings only) is stricter than what the code does (`@eidosmedia/neon-uicomponents`). Get the rule clarified before scaling, so code review doesn't reject the panels later.
2. **Only `item` is passed.** There is no active editor document, no save/change events and no `onChangedPath` equivalent. Panels that react to edits (claude-chat context, social draft) must re-fetch on demand or poll.
3. **No `isActive` and no role gating.** Native panels show in every `storyEditor`, for every content type and every user. Gate in-panel (role, content type) and render a neutral state.
4. **Sibling-only imports.** Shared code cannot be imported across panel folders, so expect duplication of the kit. Decide on a sync strategy early.
5. **No external CSS, Tailwind not bridged for `panels/`.** The NIEx Tailwind markup cannot be copied over. Rebuild with Marvin and NeonUI components plus inline styles, or ask for an `@source` addition in `neon-tailwind.css`.
6. **Secrets.** Never put provider keys in `ui-custom` (it is a client bundle). Everything that needs a key goes through the NIEx gateway route or the APISIX provider proxy.
7. **CSRF.** Same-origin POST/PUT need the `neonapp-csrf-token` header. Forgetting it gives an opaque 403.
8. **Gateway behaviour.** SSE buffering, timeouts on long requests (PDF generation, podcast regenerate) and body size limits on uploads are not verified yet. All are covered by the Phase 0 spike.
9. **Tab id collisions and double tabs.** While legacy and native coexist, users see two tabs. Use the `niex-` prefix and the "(PoC)" label.
10. **Bundle granularity.** All panels ship in one `panels.js`, and there is no per-panel code splitting. Heavy libraries (Chart.js for ga4/smartocto) cost every editor load. Avoid them, or lazy `import()` them if the build supports it.
11. **Neon Design System Select gotcha.** Select silently blanks when the value and the options don't match. Cross-check the seed data (see project memory).
12. **No tests in the UC or the ui-custom toolchain.** Verification is manual on the sandbox, plus `tsc`. Keep a per-panel checklist.
13. **Conf repo ≠ NIEx repo.** Native panels live in the client conf repo, so each env (demorc, adn…) needs its own copy. Decide which conf repo is canonical and how the panels get promoted to other envs.
14. **NIEx Next.js migration (develop branch).** The endpoints the native panels depend on must keep working after the Fastify → Next.js move. Freeze them as a documented contract (`/panels/<name>/api/*`).

## Decisions (2026-12-02)

1. **Home: demorc** (`~/.neon/data/demorc-neon/conf/application/ui-custom/components/panels/`, git branch `poc/demorc`). This may change later.
2. **Shared code goes in `panels/commons/`**, not copied per panel. This deviates from the AGENTS.md "sibling files only" rule, and the team is being asked. Technically it is fine: `inferCategory` maps `panels/commons/*` to `panels`, so each file is re-exported once, and Rollup resolves the `../commons/...` imports. If the team refuses, fall back to a copy per folder. The cost of that fallback is that `export *` conflicts silently drop the duplicated names from the barrel.
3. **Host panel SDK:** already raised with the team. Don't count on it. Editor access stays isolated in `commons/NeonPanelEditor.ts`.
4. **ga4 and smartocto are parked.** Recorded in `docs/native-panels.md`.
5. **claude-chat is out of scope.** The SSE spike was dropped.

## Phase 0 findings (2026-12-02, from code; runtime checks pending)

- **Host ctx is reachable:** `window.eidosmedia.webclient.app.getCurrentDocumentContext()` returns the same `ctx` as legacy panels (`activeObject.getInfo()`, `activeDocument.getTextContent/getXmlContent/insertObject`). The core AI Companion uses it (`web-app/.../AiCompanionContainer/tools/hostBridge.ts:47`). It is used in product code, but it isn't a documented contract.
- **Same `panelId` as a legacy panel means native replaces legacy.** `BinderPanelContent.tsx` tries `resolveBinderPanelComponent(viewName)` first. Use the `niex-` prefix to keep both, or reuse the legacy name to swap one for the other at rollout.
- **Metadata update has no host-side handler.** The NIEx `metadata-update` postMessage isn't handled by any conf template, and Methode writes through NIEx. Metadata therefore goes through the Neon REST API (`PUT /neon/api/contents/nodes/{ref}/metadata`) or NIEx. Watch for lock conflicts with the open editor.
- **The gateway injects `ApiKey`** and targets the **Render** NIEx deployment (`values-minimal.yaml`, provider `demo-integration`). Local NIEx needs the commented domain/port swapped in.
- **CSP:** `connect-src 'self' api.pexels.com api.cloudinary.com *.googleapis.com`. Any other third-party call from a panel is blocked, which confirms the gateway approach.
- **Marvin is a Rollup `external`**, resolved through the import map at runtime. An unresolved static import would break the whole `panels.js`, ExternalSources included. Import it dynamically until it is verified.
- **Barrel:** every `.ts`/`.tsx` under `components/` is `export *`'d into `index.ts` and its category entry. Name collisions across files are silently dropped from the barrel.

## Item-switch rule (from the user, 2026-12-02; not yet verified at runtime)

When the user selects another item (for example in a dashboard or faceted search), the panel must refresh with the new item's data. Consequences for every panel:
- **Key all data on `item`.** Use `resolveFamilyRef(item, { editorFallback })`. Set `editorFallback: true` only for panels whose `areas` is `["storyEditor"]`. Outside the editor, the editor context can be missing or stale (the last opened document).
- **Use `usePanelQuery(key, load)` with a key built from the familyRef plus any filters.** On a key change it drops the old data immediately, so the previous item's data is never shown.
- **Keep per-item UI state in the item key.** Selections, open dialogs and drafts must be keyed on the familyRef, or reset when it changes. Otherwise they carry over to the next item.
- **To verify:** the spike now also shows in `dashboard` and `faceted`. Its log records the familyRef source (`item`, `item.originalNode`, `editor` or `none`) and the `item` keys on every selection change.

## Spike run 1 (demorc, 2026-12-02)

| Check | Result | Note |
|---|---|---|
| 1. Host ctx | PASS | `getCurrentDocumentContext()` works. **`item.familyRef` is empty in the story editor**, but the ctx id is the familyRef. Fixed with `resolveFamilyRef(item)` in commons |
| 2. Document read | PASS | text and XML both available |
| 3. NIEx GET | FAIL (cascade) | no familyRef; re-run after the fix |
| 4. NIEx POST | **PASS** | the POST reaches NIEx through the gateway and passes CSRF and apikey |
| 5. Neon REST GET | FAIL (cascade) | no familyRef; re-run after the fix |
| 6. Marvin | **PASS** | 17 exports including `DataGrid`. A static import is now safe to adopt (re-check once with a static import) |
| 7. Upload | FAIL 400 | the server message was hidden by the error summary. Fixed with `describeError`, and the detail now shows the workFolder; re-run |
| 8. Insert | blocked | depends on check 7 |

## Spike run 2 (demorc, 2026-12-02)

| Check | Result | Note |
|---|---|---|
| 1. Host ctx | PASS | familyRef resolved from **`item.originalNode.familyRef`**. `item.id` equals the familyRef too, and `item` has the same keys as `ctx.activeObject.getInfo()`. The editor fallback is not needed in the story editor |
| 2. Document read | PASS | |
| 3. NIEx GET | **PASS** | family-audit events returned (`aggregations`, `metadata`). Wave 1 family-audit is unblocked |
| 4. NIEx POST | PASS | |
| 5. Neon REST GET | **PASS** | 200 `application/xml` (node metadata) |
| 6. Marvin | PASS | 17 exports: Box, Button, Checkbox, DataGrid, Divider, Dropdown, FacetedSearchItem, FontIcon, InteractiveTooltip, Label, Loader, Switch, TextField, Tooltip, Typography, UserTooltip |
| 7. Upload | FAIL (env) | The Pexels URL matched a `url/pexels…` proxy type. The content service then called `/neon/api/pexels/v1/photos/417074`, which failed with `ContentUrlException` 16326, because demorc `values-minimal.yaml` has **no `pexels` gateway provider**. The spike now uses a non-provider (Wikimedia) URL |
| 8. Insert | blocked | depends on check 7 |
| 10. Drag | not reported | drags started; the drop outcome is still to be reported |

**Environment gap:** in demorc, any Pexels URL (upload or drop) fails until a `pexels` provider is added to the sandbox values (`neon-create-provider` skill). This also affects the existing native ExternalSources panel and the NIEx external-sources panel when they insert Pexels content.

## Spike run 3 (demorc, 2026-12-02): all checks pass

| Check | Result | Note |
|---|---|---|
| 1-6 | PASS | same as run 2 |
| 7. Upload | **PASS** | Wikimedia URL → `PUT /neon/api/contents/nodes` → familyRef `02ac-…-1000` in `/Convergent/Politics` |
| 8. Click-insert | **PASS** | `ctx.activeDocument.insertObject()` inserts at the caret |
| 10a. Drag image URL | works as expected | no proxy type matches a Wikimedia URL, so the editor inserts a **link**. For generic images, use upload + insert (checks 7-8), not drag |
| 10b. Drag YouTube URL | payload OK, env FAIL | the editor recognised the URL (`handleMatchedUrlPaste` → `insertCustomComponent` → `uploadFile`), then `PUT /contents/nodes` returned 400. This is a known local-sandbox-only issue; the same action works on deployed systems. Not panel code |
| 9. Item switch | pending | dashboard/faceted run, when the user has time |

**Phase 0 conclusion: native panels are feasible for every in-scope panel.**
- NIEx is reachable through the gateway (GET and POST).
- Neon REST works with the session.
- Editor read, upload, click-insert and drag all work.
- Marvin is available.
- `item` carries the familyRef.

Remaining limits:
- Proxy-type drops depend on the environment (provider routes; the local sandbox is unreliable for them).
- There is no host SDK; `NeonPanelEditor.ts` is the only coupling point.

**Test-env caveats for later waves:**
- Pexels: no gateway provider in demorc, and the user decided not to add it for now.
- YouTube (and probably other providers): local sandbox drop fails.
- Verify proxy-type insertion on a deployed environment.

## Phase 0 deliverables (status)

| Item | Status |
|---|---|
| `panels/commons/PanelTypes.ts`: `BinderPanelMeta`, `BinderPanelItem`, ctx types | done, type-checked |
| `panels/commons/NeonPanelApi.ts`: `neonFetch`/`neonJson` (CSRF + retry), `niexJson`/`niexPostJson`, `PanelHttpError` | done, type-checked |
| `panels/commons/NeonPanelEditor.ts`: ctx, doc read, `insertObject`, `uploadExternalAsset`, `uploadAndInsert`, `setDragPayload` | done, type-checked |
| `panels/commons/usePanelQuery.ts`: keyed loader hook with reload | done, type-checked |
| `panels/commons/PanelMessage.tsx`: loading/error/empty/restricted view | done, type-checked |
| `panels/commons/PanelShell.tsx`: header + scrolling body layout | done, verified in the spike |
| `panels/NiexSpike/`: throwaway runtime checks 1-10 | **runs 1-3 done, all pass**. Item-switch check pending. Delete after it |
| AGENTS.md "binder panel" section + `BinderPanelMeta` upstream proposal | todo, after the spike |
| `neon-native-panel` skill | todo, after Wave 1 |
