---
name: neon-create-provider
description: "Add a new external content provider (URL proxy type) to a local Neon sandbox configuration, so that dropping or importing a provider URL (e.g. a Pexels video, Dailymotion video, Transistor.fm episode) creates a proxy object in Neon whose info is fetched through the Neon API gateway with the provider API key injected in headers. Use when the user asks to 'add a provider', 'new provider', 'create a url type for X', 'import X URLs into Neon', 'proxy type', 'like pexelsvideo/dailymotion', or wants an external asset to be draggable/insertable into the Neon editor."
---

# Create a Neon Provider (URL proxy type)

A "provider" is an external service whose assets Neon imports **by URL** as proxy objects (`url/<name>` type). Neon matches the URL against a regex, calls the provider API through the APISIX gateway to read the asset info (title, media URL, …), and creates/reuses one node per external asset. Canonical examples: `url/pexelsvideo`, `url/dailymotion`, `url/transistor`.

## Where things live (local sandbox)

Sandboxes are managed by the `neon` CLI (Rancher Desktop + Helm). Current sandbox: `neon current`. Default for this repo: **demorc**.

| What | Path |
|---|---|
| Application conf repo (git, branch `poc/demorc`) | `~/.neon/data/<sandbox>-neon/conf/application` (demorc: `~/.neon/data/demorc-neon/conf/application`) |
| System conf repo (git, DTDs) | `~/.neon/data/<sandbox>-neon/conf/system` |
| Sandbox Helm values (gateway provider routes) | `~/.neon/sandboxes/<sandbox>/values-minimal.yaml` (the file `neon reload` uses; `values.yaml` beside it is not the live one) — **not versioned, contains secrets** |
| Last rendered manifest (read-only reference) | `~/.neon/data/<sandbox>-neon/manifest_*.yaml` |
| Component authoring guide | `<application>/ui-custom/components/AGENTS.md` |

**Secrets:** `values.yaml`, `credentials.yaml` and the manifest contain API keys. Never print, log, commit or paste them; redact when grepping (`sed -E 's/(key|token|authorization)[^:]*:.*/<redacted>/I'`). Ask the user to fill in the key value themselves.

## Step 1 — Gather requirements

- Provider **name** (lowercase, used as type name `url/<name>`, route prefix, providerName): e.g. `transistor`
- **Asset URL patterns** editors will drop/paste, and which named group carries the **id** the API needs
- **Info API**: upstream host + path that returns the asset JSON from that id (e.g. `GET https://api.transistor.fm/v1/episodes/{id}`), and the JSON paths for title, media URL, thumbnail, author, duration
- **Auth**: header name the API expects (`x-api-key`, `Authorization`, …)
- **Content type**: `ContentTypes.VIDEO` → `<video-component>`, `ContentTypes.AUDIO` → `<audio-component>`, etc. The tag is `<value>-component` and must exist in the system DTD (`EidosMedia.dtd` block list). For embeds that are neither video nor audio (charts, documents, social posts) use `ContentTypes.WIDGET` → `<widget-component>`. **Never `ContentTypes.COMPONENT`**: it yields `<component-component>`, which the DTD does not define.

Verify the API against its docs before writing templates (see the Transistor note in `src/helpers/transistor/client.js`).

## Step 2 — Gateway route (sandbox values)

In `~/.neon/sandboxes/<sandbox>/values-minimal.yaml`, under the existing `providers:` map (next to `flourish`, `youtube`, `dailymotion`, `demo-integration`), add:

```yaml
      <name>:
        enabled: true
        domain: api.<provider>.com        # upstream host
        port: 443
        scheme: "https"
        neonapp:
          route_path:
            - "/neon/api/<name>/*"
          regex_uri:
            - "^/neon/api/<name>/(.*)"
            - "/$1"
        backoffice:
          route_path:
            - "/<name>/*"
          regex_uri:
            - "^/<name>/(.*)"
            - "/$1"
        headers:
          set:
            X-Neon-Provider: "<name>"
            x-api-key: "<ask the user to paste the key here>"   # header name per provider API
```

**OAuth2 client credentials** (expiring tokens, e.g. Dailymotion Data API as provider `api-dailymotion`): instead of a static auth header, add under the provider:

```yaml
        auth:
          oauth2ClientCredentials:
            tokenUrl: "https://api.<provider>.com/oauth/token"
            scope: ""                 # optional, sent only when set
            # secretName: provider-<name>   (default)
            refreshSkewSeconds: 60
            timeoutMs: 3000
```

The gateway fetches, caches (per worker) and renews the token and sets `Authorization: Bearer <token>` (a client-sent `Authorization` is replaced). Client ID/secret live in the Kubernetes Secret `provider-<name>` (keys `client_id`, `client_secret`) — sandbox: ask the user to run `kubectl create secret -n <namespace> generic provider-<name> --from-literal=client_id=… --from-literal=client_secret=…` themselves. Missing Secret → routes `InvalidSpec`, provider answers 404; token failure → 502 `provider_token_unavailable`. Only `client_credentials` with credentials in the request **body** is supported: not password grant, JWT assertion, Basic-auth token requests, non-Bearer headers or per-user tokens — those need a NIEx shim. Source of truth: `~/Repos/neon/neon/com.eidosmedia.portal.neon-docs/src/documentation/developer/modules/cookbook/docs/features/configuration/external-content-providers.md`.

Provider rules: name = letters, digits, `-` (it is also a k8s resource and role-area name); **one provider = one domain** (oEmbed host and Data API host are two providers); gateway checks role `UPLOAD` on functional area `PROVIDER_<NAME>`; a new provider needs Directory + NeonApp restart (catalog read at startup) before assigning that role. Outside sandboxes the catalog is managed by the MSO team.

Apply with `neon reload` (re-runs helm upgrade with stored config). Check the rendered routes with `neon chart` or by grepping the new manifest for `<name>` (redacting secrets). `https://<neonbo-host>/<name>/...` must now proxy to the provider with the key injected. Pexels is the exception: it is a built-in provider (`directory.providers: cloudinary,pexels`) with forward-auth `PROVIDER_PEXELS`; custom providers use the `providers:` map.

If the editor/preview must load the provider's media or iframes directly in the browser, also extend the CSP in the same file: `appDomainsFrame` (frame-src) and `connect-src`/`media-src` as needed.

## Step 3 — Register the type (`setup/example/Types.groovy`)

Add next to the other URL proxy types (copy the `url/dailymotion` / `url/transistor` blocks):

```groovy
urlSourceBehavior = [
        patterns: [
                "https://api\\.<provider>\\.com/v1/items/(?<itemId>\\d+)(?:[?#].*)?\$"
        ],
        mimeTypes: [],
        importBehavior: UrlSourceBehavior.ImportBehavior.COMPONENT_PROXY_EXTERNAL_REF,
        externalReferenceTemplate: "<name>-\${itemId}",
        externalSourceTemplate: "<name>-\${itemId}",
        neonAppInforUrlTemplate  : neonAppPublicHost+"/neon/api/<name>/v1/items/\${itemId}",
        neonBoInforUrlTemplate   : neonBoPublicHost+"/<name>/v1/items/\${itemId}",
        attributeTemplate: "{\"<name>Id\": \"\${itemId}\", \"sourceUrl\": \"\${source.url}\"}",
        nameTemplate: "<name>-\${itemId}",
        titleTemplate: "\${source.title}",
        providerName: "<name>",
        contentCreationMode: ContentCreationMode.RETURN_EXISTING,
        componentContentType: ContentTypes.VIDEO
]

TypeInfo <name>Type = tu.syncType("<name>", "url",
        [
                label            : "<Provider> <Asset>",
                description      : "<Provider>® <Asset>",
                metadataTemplate : "/<name>.mt",
                urlSourceBehavior: urlSourceBehavior
        ])
println "Type created: ${<name>Type.getTypeName()}"
```

Rules:
- `${source.a.b}` reads nested JSON from the info response (JSON:API → `source.data.attributes.title`).
- `attributeTemplate` must stay valid JSON after substitution: **never** put fields that may contain quotes or HTML (e.g. `embed_html`, descriptions) in it.
- Escape `$` as `\$` in Groovy strings and `\\` in regexes. Only match URLs whose id the info API accepts (share/slug URLs usually aren't).
- `RETURN_EXISTING` makes re-imports reuse the same node (externalReference is the dedupe key).

## Step 4 — Metadata template

Create `editorial-config/contents/metadata/<name>.mt` by copying `dailymotion.mt` / `transistor.mt`, mapping `source.*` fields to by-line, credit (`"<Provider>®"`), source URL, media info (duration, etc.). If you add new metadata elements, follow the `neon-add-metadata` skill (system `classify.dtd` + templates).

## Step 5 — Folders where the type may live

`setup/example/workspace/commonBaseFolder/BaseFolderSetup.groovy`: add `new Type("url", "<name>")` to the `types` list of **both** the base folder and standing (Library) folder of the matching family:
- video → `createVideoFolders` (next to `pexelsvideo`, `youtube`, `dailymotion`)
- audio → `createAudioFolders` (next to `audio/audio`, `url/transistor`)
- interactive (charts, documents, social) → `createInteractiveComponentsFolders` (base + `Interactive Components Library` standing folder)

If a family has only a base folder, dropping a URL fails with `CONTENTS_WORKFOLDER_STANDING_KIND_MISMATCH` ("Cannot find standing object on workfolder /<Workspace>/") in the contents log.

## Step 6 — Insert rule

`editorial-config/contents/templates/rules/insertinfo.cfg`: add an `<insertInfo type="url/<name>" container="article,liveblog">` block copied from `url/pexelsvideo` (video) or `url/transistor` (audio). Use a **unique** `AUTOID000000NN` (grep the file first) and a `class="<name>"` on the `inline-media-group`. Validate XML: `xmllint --noout` on the file wrapped in a root element.

Optional: a badge label in `editorial-config/contents/common/styles/css/shared/shared-elements.css` (`inline-media-group[class~="<name>"] video::before { content: '…'; }`) — only where a base `::before` style exists for that element (video has one, audio does not).

## Step 7 — Editor renderer (optional but expected)

`ui-custom/components/editor/<Pascal>/` with `<Pascal>Settings.ts` (`ATTRS`, `DEFAULTS`, options), `<Pascal>SettingsPanel.tsx` (`@eidosmedia/neon-uicomponents` controls) and `<Pascal>Renderer.tsx` exporting `meta = { type: "url/<name>", componentName: "<Pascal>Renderer", settingsPanel }`. Renderers are discovered through `meta.type` (there is no `registerEditorComponents.ts`, despite AGENTS.md). Examples: `editor/PexelsVideo/`, `editor/TransistorAudio/`. Optional object panel in `templates/objectpanel/`.

## Step 7b — Preview renderer (expected)

The Preview Panel (Faceted Search, dashboard lists) shows the selected object through a preview renderer. Every provider gets one, built on the shared kit `ui-custom/components/previews/ProviderPreviewKit.tsx`: a card with thumbnail, provider logo, label, kind, title and source link, plus an action button (▶ Play / Show post / Open chart…) that loads the real embed only on click, so list browsing stays fast and no third-party script loads until asked.

Create `ui-custom/components/previews/<Pascal>PreviewRenderer.tsx` as a thin file:

```tsx
import React from "react";
import { ProviderPreview, type ProviderPreviewData, type ProviderSpec } from "./ProviderPreviewKit";

const SPEC: ProviderSpec = {
  logo: "<simple-icons key>",           // key in PROVIDER_LOGOS; omit → letter badge
  label: "<Provider>",
  kind: "Video",                        // Video | Audio | Chart | Post | Document | Animation…
  action: "Play video",
  // m(key) reads node attributes (same names as editor/<Pascal>/<Pascal>Settings.ts ATTRS);
  // second arg is the source URL. Return null when the embed can't be built.
  embed: (m, sourceUrl) => {
    const id = m("<name>VideoId");
    return id ? { src: `https://…/embed/${encodeURIComponent(id)}`, aspect: "16 / 9" } : null;
  },
};

export function <Pascal>PreviewRenderer({ data }: { data: ProviderPreviewData }): React.ReactElement {
  return <ProviderPreview data={data} spec={SPEC} />;
}

export namespace <Pascal>PreviewRenderer {
  export const meta: PreviewPanelMeta = { targetType: "url/<name>" };
}

export default <Pascal>PreviewRenderer;
```

- `EmbedFrame` = `{ src, aspect?, height?, maxWidth?, native?: "video" }`. Use `height` for fixed-height players (audio, posts), `aspect` + `maxWidth` for vertical video (9:16, ~300px), `native: "video"` for a direct media URL.
- Copy a sibling (e.g. `YoutubeVideoPreviewRenderer.tsx`). Build the embed from the **same attributes** the editor renderer reads (copy names from `<Pascal>Settings.ts`); fall back to parsing `sourceUrl`. Always `encodeURIComponent` ids.
- Logo: if simple-icons has the brand, add its 24×24 path to `PROVIDER_LOGOS` in the kit (CC0). If not, add the brand's official site icon (favicon.svg / apple-touch-icon, shrunk to 64px PNG) as a base64 data URI to `IMAGE_LOGOS`. Both are inlined, no runtime fetch. Never leave a provider on the letter badge.
- `kind: "Video"` is the only kind that gets the ▶ icon on the action button; audio, posts, charts, documents use a text-only action ("Play", "Show post", "Open chart").
- `link?: (m, sourceUrl) => string` overrides the source link when the node's `sourceUrl` is missing or not public (e.g. Transistor: `share_url` is often null, so the share slug comes from `mediaUrl`).
- Attributes the provider response lacked stay as the literal `${…}` template in `nodeMeta`; the kit reads them as empty, so every `embed` needs a fallback source (another attribute or `sourceUrl`).
- `meta.targetType` resolves along the type hierarchy; the kit itself is registered for `url` and is the fallback for any `url/*` type without its own preview.
- The embed host must be allowed in the CSP `frame-src` (same as the editor renderer, Step 2).
- Syntax check: `<esbuild> file.tsx --loader:.tsx=tsx --log-level=error` (any local esbuild, e.g. in another repo's `node_modules`). Apply: `kubectl -n <ns> rollout restart deploy/<ns>-uicomponents`; check `dist/previews.js` exports the new renderer.
- Verify: Faceted Search → filter the type → select an item → Preview Panel shows the card; click the action → embed loads; Close returns to the card.

## Step 8 — Insert from a NIEx panel (optional)

A NIEx panel can insert a provider asset by URL, as the External Sources panel does (`src/panels/external-sources-panel-v2.hbs`, podcast panel `src/panels/podcast-panel.hbs`):
- **Drag:** `draggable` card; on `dragstart` set `text/uri-list` and `text/plain` to the provider URL. The editor resolves it via the type pattern.
- **Button / drag fallback:** `window.parent.postMessage({ type: 'insert-object', info: { op: 'uploadAndInsertAsset', url, templateType: 'VIDEO' | 'AUDIO' } }, window.parent.origin)`. Handled by `ui-custom/app/plugins/libs/neonLib.js` (PUT `/neon/api/contents/nodes` with `contentURL`, then `insertObject`; `templateType` defaults to `IMAGE`). Listen for the reply `{ key: 'uploadAndInsertAsset', success }`.

## Step 9 — Apply and verify

1. Commit conf changes in the `application` (and `system`, if DTD changed) repos on the sandbox branch. Do not push unless asked.
2. `neon reload` after `values-minimal.yaml` changes (it also starts an env-setup job). Then restart Discovery, Contents, Directory and NeonApp (`kubectl -n <ns> rollout restart deploy/<ns>-discovery deploy/<ns>-contents deploy/<ns>-directory deploy/<ns>-neonapp`) so the provider catalog (held in the `discovery-env` configmap) is reloaded. Without the Discovery restart, env-setup fails with `InvalidTypeException: Cannot set in UrlSourceBehavior a providerName not deployed`, and give the admin user the role on `PROVIDER_<NAME>` (UPLOAD, plus CONFIGURE so setup may create the type). Until that role exists, env-setup fails in `Types.groovy` with `SDKMissingPrivilegesException … Provider <name> … CONFIGURE`. Then `neon applysetup`.
3. Verify:
   - `curl` (authenticated session) `https://<neonbo-host>/<name>/<api path>` returns the provider JSON → route + key OK.
   - Paste/drop a matching URL into an article → node of type `url/<name>` created in the workfolder, title/attributes filled, re-drop reuses it.
   - Editor renders the component; Audio/Video Components folders list the node.

## Checklist

- [ ] values-minimal.yaml `providers.<name>` route (neonapp + backoffice) with auth header; `neon reload`
- [ ] CSP updated if the browser loads provider media/iframes
- [ ] Types.groovy `urlSourceBehavior` + `syncType("<name>", "url", …)` with label
- [ ] `<name>.mt` metadata template
- [ ] BaseFolderSetup: base + Library folders
- [ ] insertinfo.cfg rule with unique AUTOID
- [ ] Editor renderer (`meta.type = "url/<name>"`), optional objectpanel/CSS
- [ ] Preview renderer `previews/<Pascal>PreviewRenderer.tsx` on `ProviderPreviewKit` (`targetType "url/<name>"`), logo in `PROVIDER_LOGOS`, click-to-embed checked in Preview Panel
- [ ] Optional NIEx panel drag/insert
- [ ] `neon applysetup`, live check
