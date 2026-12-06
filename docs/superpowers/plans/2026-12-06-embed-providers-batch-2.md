# Embed providers batch 2 (data viz & documents) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Flourish (fixed in place), Datawrapper, Infogram, ThingLink, DocumentCloud, Scribd and Issuu URLs dropped into a Neon article become `url/<name>` proxy objects rendered by their own editor component, in the demorc sandbox.

**Architecture:** Same recipe as batch 1 (`docs/superpowers/plans/2026-12-06-embed-providers-batch-1.md`): gateway provider route to the network's public info endpoint, `urlSourceBehavior` type in `Types.groovy`, metadata template, folder registration in the Interactive Components family, and an editor component trio that builds an iframe from IDs stored in attributes. Batch 1 scripts (`scripts/provider-checks/*`) are reused with a new fixture file.

**Tech Stack:** Neon setup Groovy, Neon editorial config (XML `.mt`), React/TypeScript runtime components (`ui-custom/components/editor`), APISIX provider routes in sandbox Helm values, Node 20 scripts (no deps).

**Spec:** `docs/superpowers/specs/2026-12-06-embed-providers-batch-design.md`

## Global Constraints

- Repos: conf work in `~/.neon/data/demorc-neon/conf/application` on branch `poc/demorc` (**APP**); scripts and docs in `~/Repos/neon-integrations-example` on branch `k8s-sandbox` (**NIEx**). Commit locally, never push. `system` repo untouched.
- Live sandbox values file is `~/.neon/sandboxes/demorc/values-minimal.yaml` (contains secrets): never `cat`, print or log it; edit only through `scripts/provider-checks/add-sandbox-providers.mjs`. The executor never reads, writes or prints a secret value; the PM pastes any token.
- Import mode `COMPONENT_PROXY_EXTERNAL_REF`, `contentCreationMode: ContentCreationMode.RETURN_EXISTING`, type name == `providerName` == route prefix — **except** the existing `flourishchart` type, which keeps provider `flourish` (spec settlement).
- `attributeTemplate` holds only regex groups, `${link}` and ID/URL fields — never titles, descriptions or HTML.
- Every `${group}` used in a type's templates must exist in **every** pattern of that type (no optional named groups).
- Renderer rule: iframe `src` built from attributes; no third-party scripts, no stored HTML.
- Content type `ContentTypes.COMPONENT` for every type in this batch; folder family `createInteractiveComponentsFolders` (single folder; add `new Type("url", "<name>")` next to `flourishchart`).
- No `insertinfo.cfg` rule in this batch (`flourishchart` has none; components are inserted by drop/paste).
- Failure policy: a provider failing the Task 1 spike is removed from this batch (skip its task) and listed in the handoff "Later" section with the reason. No degraded renderer.
- Component files follow `ui-custom/components/AGENTS.md` and copy the structure of `editor/VimeoVideo/`.
- Groovy blocks are placed after the last batch 1 block (`url/applepodcasts`), except Flourish, which is edited in place.
- PM direction (2026-12-06): batches 2 and 3 run back to back; PM checks for batch 2 may happen after batch 3 is built.

## Review Focus

1. **Flourish nodes created before this batch** (attribute `sourceUrl` from `${source.url}`, `default.mt`) must still render with the new component — the renderer builds its src from `flourishKind` + `flourishId` only; pinned in Task 2's renderer step.
2. **Version and tracking variants** (`datawrapper.dwcdn.net/{id}/3/`, `…?utm_source=x`, Scribd URL with and without slug) must yield the same external reference as the clean URL — fixtures in Task 1.
3. **Reserved paths on bare-slug hosts** (`infogram.com/app`, `infogram.com/pricing`, `issuu.com/explore`) must match no type — negative fixtures in Task 1.
4. **Data-viz height**: charts cut off at a fixed height are the most likely complaint — every component in this batch has a `height` setting (px) with a per-provider default; pinned in each provider task.
5. **Missing attribute** shows the component placeholder, not a blank iframe — pinned in each provider task's renderer step.

---

### Task 1: Fixtures, script update and spike

**Files:**
- Create: NIEx `scripts/provider-checks/fixtures/embed-batch-2.json`
- Modify: NIEx `scripts/provider-checks/add-sandbox-providers.mjs`
- Create: NIEx `docs/providers/embed-batch-2-mso-handoff.md` (spike section only)

**Interfaces:**
- Consumes: batch 1 `check-url-patterns.mjs`, `probe-endpoints.mjs` and fixture format (read `fixtures/embed-batch-1.json` for the shape).
- Produces: `fixtures/embed-batch-2.json` with a `providers` entry per type (`flourishchart` entry uses `"providerName": "flourish"` if the checker needs it — extend the checker minimally if so) and the cases below; `add-sandbox-providers.mjs` gains domain update for an existing provider (see Step 3).

- [ ] **Step 1: Find real public sample URLs** — one published, public item per provider, found by web search or the vendor's public gallery (no login). Use Flourish `https://public.flourish.studio/visualisation/1810417/` (oEmbed verified 2026-12-06) plus one public `story`. Record each in the fixture `note` as unchecked.

- [ ] **Step 2: Write fixtures** — providers entries (domain, iframeHosts, infoUrl, titlePath, iframeSrc) from Tasks 2–8 and cases:
  - flourishchart: `public.flourish.studio/visualisation/{id}/`, `flo.uri.sh/visualisation/{id}/embed`, `flourish.studio/visualisation/{id}/` → all `flourish-visualisation-{id}`; one story case.
  - datawrapper: `https://datawrapper.dwcdn.net/{id}/`, `…/{id}/3/`, `https://www.datawrapper.de/_/{id}/` → `datawrapper-{id}`; null: `https://www.datawrapper.de/charts`.
  - infogram: `https://infogram.com/{slug}`, same `?live` → `infogram-{slug}`; null: `https://infogram.com/app`, `https://infogram.com/pricing`.
  - thinglink: `https://www.thinglink.com/scene/{id}` → `thinglink-{id}`; null: `https://www.thinglink.com/edu`.
  - documentcloud: `https://www.documentcloud.org/documents/{id}-{slug}` and with trailing `/` → `documentcloud-{id}`; null: `https://www.documentcloud.org/app`.
  - scribd: `https://www.scribd.com/document/{id}/{slug}`, `https://www.scribd.com/doc/{id}`, `https://www.scribd.com/document/{id}` → `scribd-{id}`; null: `https://www.scribd.com/search?query=x`.
  - issuu: `https://issuu.com/{user}/docs/{doc}` and `?fr=x` → `issuu-{user}-{doc}`; null: `https://issuu.com/explore`, `https://issuu.com/{user}`.
  - cross-provider null: `https://vimeo.com/76979871` (must stay `vimeo`, i.e. not match a batch-2 type — use `--only` per batch-2 type).

- [ ] **Step 3: Extend `add-sandbox-providers.mjs`** — when a provider block already exists and its `domain:` differs from the fixture's, replace only that `domain:` line inside that block and print `updated <name> domain <old> -> <new>`. Optional fixture field `"headerPlaceholder": "Authorization"` is **not** supported: secrets are added by the PM by hand. Keep idempotence, `.bak`, `--dry-run`, names/hosts-only output. Add these to the script's existing self-checks if it has any; otherwise verify with a scratch copy of a minimal YAML in `$TMPDIR`.

- [ ] **Step 4: Run the checker — expect failure** (`missing type datawrapper` etc.; flourishchart may fail on the new info template until Task 2).

- [ ] **Step 5: Run the spike** — `node scripts/provider-checks/probe-endpoints.mjs scripts/provider-checks/fixtures/embed-batch-2.json`. Known before the spike: Flourish oEmbed (`app.flourish.studio/api/v1/oembed`) returns no `title` (use titlePath `provider_name`, title becomes generic); DocumentCloud API answered 403 "Access blocked" to scripted clients from this machine — retry with the probe's browser UA; if still 403 it goes to Later. Datawrapper: probe oEmbed without a token; if it needs one, Datawrapper stays in the batch with `info: needs PM token` and the PM adds the header (spec settlement); if it fails with a token, Later.

- [ ] **Step 6: Write the spike section of `docs/providers/embed-batch-2-mso-handoff.md`** (table `Provider | info | iframe | decision`, Later list). If any provider fails, report to the controller; its task is skipped.

- [ ] **Step 7: Commit (NIEx)** `feat(providers): batch 2 fixtures, domain update in sandbox script, spike`

---

Tasks 2–8 share the batch 1 provider-task shape (APP: Types.groovy block, `.mt` copied from `youtube.mt`, `BaseFolderSetup.groovy` registration, component trio copied from `VimeoVideo/`), with these batch-wide rules:

- Settings: `layout` (Hero/Inline/Compact/Minimal, default Inline), `caption`, and `height` (number, px, default given per task, min 150, max 2000).
- Placeholder text `No <Provider> <ID label>` when the main ID attribute is empty.
- `.mt`: credit `<Provider>®`, by-line `${source.author_name}` when the info JSON has it, else empty; `<source>` `${link}`.
- Verify: checker `--only <name>` exit 0; `npx --yes esbuild@0.24.0 <files> --outdir=$(mktemp -d) --loader:.tsx=tsx --jsx=automatic` no errors; commit `feat(providers): url/<name> type, metadata and editor component`.

### Task 2: Flourish (fix in place)

**Interfaces:** Modifies type `url/flourishchart`; produces component `FlourishChartRenderer` (`meta.type = "url/flourishchart"`).

- Patterns, externalReference/Source, nameTemplate, providerName `flourish`: unchanged.
- Info: `/neon/api/flourish/api/v1/oembed?url=https%3A%2F%2Fpublic.flourish.studio%2F${kind}%2F${id}%2F` (BO `/flourish/api/v1/oembed?url=…`); gateway domain changes from `flo.uri.sh` to `app.flourish.studio` (fixture `domain`; Task 9 script updates it).
- attributeTemplate: `{"flourishKind": "${kind}", "flourishId": "${id}", "sourceUrl": "${link}"}`; title `Flourish ${kind} ${id}`; add `label: "Flourish Chart"`, `metadataTemplate: "/flourishchart.mt"`.
- .mt `flourishchart.mt`: credit `Flourish®`, by-line empty.
- Folders: already registered — no change.
- Component `FlourishChart/`: iframe `https://flo.uri.sh/{kind}/{id}/embed`; height default 575; iframe hosts `flo.uri.sh`.

### Task 3: Datawrapper

**Interfaces:** Produces type `url/datawrapper`, component `DatawrapperChartRenderer`.

- Patterns: `https://datawrapper\.dwcdn\.net/(?<chartId>[A-Za-z0-9]{5})(?:/\d+)?/?(?:[?#].*)?$`, `https://(?:www\.)?datawrapper\.de/_/(?<chartId>[A-Za-z0-9]{5})/?(?:[?#].*)?$`
- externalReference/Source/name: `datawrapper-${chartId}`
- Info: `/neon/api/datawrapper/v3/oembed?url=https%3A%2F%2Fdatawrapper.dwcdn.net%2F${chartId}%2F` (BO `/datawrapper/v3/oembed?…`), domain `api.datawrapper.de`; title `${source.title}`; label `Datawrapper Chart`
- Component `DatawrapperChart/`: iframe `https://datawrapper.dwcdn.net/{id}/`, height default 400; iframe host `datawrapper.dwcdn.net`.

### Task 4: Infogram

**Interfaces:** Produces type `url/infogram`, component `InfogramChartRenderer`.

- Pattern: `https://infogram\.com/(?!(?:app|login|signup|pricing|templates|examples|features|blog|enterprise|about|contact|privacy|terms|integrations|education|careers|api|oembed)(?:[/?#]|$))(?<slug>[A-Za-z0-9][A-Za-z0-9_-]*)/?(?:[?#].*)?$`
- externalReference/Source/name: `infogram-${slug}`
- Info: `/neon/api/infogram/oembed?url=https%3A%2F%2Finfogram.com%2F${slug}` (BO `/infogram/oembed?…`), domain `infogram.com`; title `${source.title}`; label `Infogram Chart`
- Component `InfogramChart/`: iframe `https://e.infogram.com/{slug}?src=embed`, height default 600; iframe host `e.infogram.com`.

### Task 5: ThingLink

**Interfaces:** Produces type `url/thinglink`, component `ThinglinkSceneRenderer`.

- Pattern: `https://(?:www\.)?thinglink\.com/scene/(?<sceneId>\d+)/?(?:[?#].*)?$`
- externalReference/Source/name: `thinglink-${sceneId}`
- Info: `/neon/api/thinglink/api/oembed?url=https%3A%2F%2Fwww.thinglink.com%2Fscene%2F${sceneId}` (BO `/thinglink/api/oembed?…`), domain `www.thinglink.com` (Task 1 may correct the path); title `${source.title}`; label `ThingLink Scene`
- Component `ThinglinkScene/`: iframe `https://www.thinglink.com/view/scene/{id}`, height default 500; iframe host `www.thinglink.com`.

### Task 6: DocumentCloud

**Interfaces:** Produces type `url/documentcloud`, component `DocumentcloudDocumentRenderer`.

- Pattern: `https://(?:www\.|beta\.)?documentcloud\.org/documents/(?<docId>\d+)-(?<slug>[\w-]+?)(?:\.html)?/?(?:[?#].*)?$`
- externalReference/Source/name: `documentcloud-${docId}`
- Info: `/neon/api/documentcloud/api/documents/${docId}/` (BO `/documentcloud/api/documents/${docId}/`), domain `api.www.documentcloud.org`; title `${source.title}`; by-line empty; label `DocumentCloud Document`
- Component `DocumentcloudDocument/`: iframe `https://embed.documentcloud.org/documents/{id}-{slug}/?embed=1&responsive=1`, height default 700; iframe host `embed.documentcloud.org`.

### Task 7: Scribd

**Interfaces:** Produces type `url/scribd`, component `ScribdDocumentRenderer`.

- Pattern: `https://(?:www\.)?scribd\.com/(?:document|doc)/(?<docId>\d+)(?:/[^/?#]*)?/?(?:[?#].*)?$`
- externalReference/Source/name: `scribd-${docId}`
- Info: `/neon/api/scribd/services/oembed?format=json&url=https%3A%2F%2Fwww.scribd.com%2Fdocument%2F${docId}` (BO `/scribd/services/oembed?…`), domain `www.scribd.com`; title `${source.title}`; label `Scribd Document`
- Component `ScribdDocument/`: iframe `https://www.scribd.com/embeds/{id}/content?start_page=1&view_mode=scroll`, height default 600; iframe host `www.scribd.com`.

### Task 8: Issuu

**Interfaces:** Produces type `url/issuu`, component `IssuuDocumentRenderer`.

- Pattern: `https://(?:www\.)?issuu\.com/(?<user>[\w.-]+)/docs/(?<doc>[\w.-]+)/?(?:[?#].*)?$`
- externalReference/Source/name: `issuu-${user}-${doc}`
- Info: `/neon/api/issuu/oembed?url=https%3A%2F%2Fissuu.com%2F${user}%2Fdocs%2F${doc}` (BO `/issuu/oembed?…`), domain `issuu.com`; title `${source.title}`; label `Issuu Publication`
- Component `IssuuDocument/`: iframe `https://e.issuu.com/embed.html?u={user}&d={doc}`, height default 500; iframe host `e.issuu.com`.

---

### Task 9: Sandbox routes, apply, check page and MSO handoff

**Files:**
- Modify: `~/.neon/sandboxes/demorc/values-minimal.yaml` (via script only)
- Create: NIEx `docs/providers/embed-batch-2-checks.html` (copy of `embed-batch-1-checks.html` with batch 2 providers; folder "Interactive Components"; check 3 also changes height)
- Modify: NIEx `docs/providers/embed-batch-2-mso-handoff.md`

- [ ] **Step 1:** Dry run, then apply `add-sandbox-providers.mjs ~/.neon/sandboxes/demorc/values-minimal.yaml scripts/provider-checks/fixtures/embed-batch-2.json`. Expected: new providers added, `flourish` domain updated to `app.flourish.studio`, iframe hosts appended. Second run reports nothing.
- [ ] **Step 2 (controller):** `neon reload`, restart `discovery`, `contents`, `directory`, `neonapp` deployments; PM assigns UPLOAD + CONFIGURE on the new `PROVIDER_*` areas; then `neon applysetup`; confirm env-setup Complete and `Type created: <name>` per type.
- [ ] **Step 3:** Check page and handoff (per provider: name, upstream domain, route paths, auth/secret — Datawrapper token if the spike needed it, iframe hosts, roles UPLOAD + CONFIGURE, restart order Discovery/Contents/Directory/NeonApp, Providers facet note, Later list).
- [ ] **Step 4: Commit (NIEx)** `feat(providers): batch 2 checks page and MSO handoff`
