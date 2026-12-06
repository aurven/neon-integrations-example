# Embed providers batch 4 (LottieFiles) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** LottieFiles asset and embed links dropped into a Neon article become `url/lottiefiles` proxy objects rendered by their own editor component, in the demorc sandbox.

**Architecture:** Same recipe as batches 2-3 (see `docs/superpowers/plans/2026-12-06-embed-providers-batch-3.md` and `.agents/skills/neon-create-provider/SKILL.md`). LottieFiles has no oEmbed, so the info source is the animation file itself on `lottie.host` (Lottie JSON carries its name in `nm`), and the iframe is the official `lottie.host/embed/...` player.

**Tech Stack:** Neon setup Groovy, `.mt` XML, React/TypeScript runtime components, APISIX provider route in sandbox Helm values, Node 20 scripts.

**Spec:** `docs/superpowers/specs/2026-12-06-embed-providers-batch-design.md` (same rules; PM approved LottieFiles as an addition on 2026-12-06: asset/embed links only).

## Global Constraints

- All Global Constraints of the batch 3 plan apply, with these corrections learned live: `componentContentType: ContentTypes.WIDGET` (never COMPONENT — tag must exist in the DTD); register the type in **both** the base folder and the standing `Interactive Components Library` folder of `createInteractiveComponentsFolders`.
- Type/provider/route name `lottiefiles`; upstream domain `lottie.host`; no auth.
- Matched URLs: `https://lottie.host/{uuid}/{file}.(json|lottie)` and `https://lottie.host/embed/{uuid}/{file}.(json|lottie)`. LottieFiles page URLs (`lottiefiles.com/free-animation/...`, `lottiefiles.com/animations/...`, `app.lottiefiles.com/...`) are out of scope and must match no type.
- Never store or render the animation JSON in Neon; the iframe is the only renderer.

## Review Focus

1. Asset link and embed link of the same animation, `.json` and `.lottie` variants → same external reference (`lottiefiles-{uuid}`).
2. LottieFiles page URLs and `lottie.host` thumbnails (`.png`, `.gif`) match no type.
3. Title when the info file is a `.lottie` (zip, not JSON) or has no `nm` → generic title, never a broken one.
4. Missing/invalid uuid or file → placeholder, not a blank iframe.

---

### Task 1: Fixtures and spike

**Files:** Create NIEx `scripts/provider-checks/fixtures/embed-batch-4.json`; create `docs/providers/embed-batch-4-mso-handoff.md` (spike section).

- [ ] Find 1-2 real public LottieFiles animations and their asset links on `lottie.host` (web search; LottieFiles "Share → Asset link / Embed"). Record whether both a `.json` and a `.lottie` asset exist for the same uuid.
- [ ] Probe: `https://lottie.host/{uuid}/{file}.json` → 200 JSON with `nm`? `.lottie` → binary? `https://lottie.host/embed/{uuid}/{file}.lottie` → frameable 200? Record which info file to use and the titlePath. Also whether the embed player supports `?loop`/`?autoplay` query params (read the embed page HTML).
- [ ] Fixtures: provider entry (domain `lottie.host`, iframeHosts `["lottie.host"]`, infoUrl, titlePath, iframeSrc) and cases: asset json, asset lottie, embed lottie (same `lottiefiles-{uuid}`); null: a lottiefiles.com page URL, an `app.lottiefiles.com` URL, a `lottie.host/{uuid}/{file}.png`.
- [ ] Run checker (expect `missing type lottiefiles`) and probe. Commit `feat(providers): batch 4 lottiefiles fixtures and spike`.

### Task 2: LottieFiles type, metadata, folders and component

**Files (APP):** `setup/example/Types.groovy` (block after `url/reddit`), `editorial-config/contents/metadata/lottiefiles.mt`, `setup/example/workspace/commonBaseFolder/BaseFolderSetup.groovy` (both interactive folders), `ui-custom/components/editor/LottieAnimation/{LottieAnimationSettings.ts,LottieAnimationSettingsPanel.tsx,LottieAnimationRenderer.tsx}`.

- Pattern (single, groups in every form): `https://lottie\.host/(?:embed/)?(?<uuid>[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/(?<file>[\w-]+)\.(?<ext>json|lottie)(?:[?#].*)?$`
- externalReference/Source/name: `lottiefiles-${uuid}`
- Info: per Task 1 (expected `/neon/api/lottiefiles/${uuid}/${file}.json`, BO `/lottiefiles/${uuid}/${file}.json`); title `${source.nm}` only if Task 1 shows `.json` exists for `.lottie` uploads too, else `Lottie animation ${file}`.
- attributeTemplate: `{"lottieUuid": "${uuid}", "lottieFile": "${file}", "lottieExt": "${ext}", "sourceUrl": "${link}"}`; `ContentTypes.WIDGET`; label `LottieFiles Animation`.
- `.mt`: credit `LottieFiles®`, by-line empty, copyright empty, source `${link}`.
- Component `LottieAnimation/` (componentName `LottieAnimationRenderer`, meta.type `url/lottiefiles`): iframe `https://lottie.host/embed/{uuid}/{file}.{ext}` (+ loop/autoplay params only if Task 1 confirmed them), height default 400; settings layout, caption, height (draft, clamp in renderer, no onBlur) plus `loop`/`autoplay` Checkboxes only if supported; validate uuid/file/ext; placeholder `No LottieFiles animation`. Copy structure from `editor/IssuuDocument/`.
- Verify: checker `--only lottiefiles` exit 0 (check `$?` directly); esbuild clean. Commit `feat(providers): url/lottiefiles type, metadata and editor component`.

### Task 3: Sandbox route, apply, check page and handoff

- [ ] (controller) Apply `add-sandbox-providers.mjs` to `~/.neon/sandboxes/demorc/values-minimal.yaml` with the batch 4 fixture; reload; restart discovery, contents, directory, neonapp; PM assigns UPLOAD + CONFIGURE on `PROVIDER_LOTTIEFILES`; applysetup.
- [ ] `docs/providers/embed-batch-4-checks.html` (batch 3 page shape, one provider) and complete the handoff (domain, routes, no auth, iframe host `lottie.host`, roles, restart order, Later: LottieFiles page URLs need a resolver service). Commit `feat(providers): batch 4 checks page and MSO handoff`.
