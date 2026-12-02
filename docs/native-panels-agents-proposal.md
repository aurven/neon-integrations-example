# Proposal: binder panel guidance for `ui-custom/components/AGENTS.md`

Status: draft for the ui-components owners · 2026-12-02

`components/AGENTS.md` explains how to add cards, editor components, previews and Grid List renderers, but not **binder panels**. Its `panels/` row only names `resolveBinderPanelsByArea()`. Nothing documents the panel contract, and `uicomponents/src/types/meta.ts` has no `BinderPanelMeta` type, so the existing `ExternalSources` panel declares its own.

Below are (1) the section we propose to add, (2) two rule clarifications, and (3) one type to add upstream. Everything in the proposed section was verified on a demorc sandbox on 2026-12-02 with a test panel.

---

## 1. Proposed section: "Adding a new binder panel"

### File layout

```text
panels/
└── MyPanel/
    ├── MyPanelPanel.tsx      – entry: component + meta
    ├── MyPanelSettings.ts    – ATTRS / DEFAULTS, API paths, types
    └── …                     – sibling sub-components
```

### Registration (meta)

```tsx
export function MyPanelPanel({ item }: MyPanelPanelProps) { … }

export namespace MyPanelPanel {
  export const meta: BinderPanelMeta = {
    panelId: "my-panel",          // tab id = panelId.toUpperCase()
    label: "My Panel",
    icon: "swing-icon-…",
    contentType: "binder-panel",
    areas: ["storyEditor"],       // "faceted" | "dashboard" | "storyEditor" | "webpageEditor"; empty = everywhere
  };
}
export default MyPanelPanel;
```

- The host renders the panel only with `<Panel item={item} />`.
- A native panel whose `panelId` equals a legacy panel's name **replaces** that legacy tab (`BinderPanelContent` tries native first).
- There is no `isActive(ctx)` and no role or content-type gating. Gate inside the panel if needed.

### The `item` prop

- `item` is the selected object's info: the same keys as `ctx.activeObject.getInfo()` (`id`, `type`, `name`, `path`, `workspaceName`, `originalNode`, …).
- `item.familyRef` is **not** set in the story editor. Use `item.originalNode.familyRef`; `item.id` is also the familyRef there.
- When the user selects another item (for example in a dashboard), the host passes a new `item`. Key all loaded data on the familyRef, so the panel never shows the previous item's data.

### Talking to Neon and external services

- **Neon REST:** same-origin `fetch('/neon/api/…')` with the session cookie. Mutating calls need the `neonapp-csrf-token` cookie value sent as a header of the same name.
- **External services:** never from the browser. CSP `connect-src` blocks most hosts, and API keys would ship in the client bundle. Call a gateway route (`/neon/api/<provider>/…`) whose upstream holds the secrets.

### Editor interaction

- **Read the open document, or click-insert an object:** `window.eidosmedia.webclient.app.getCurrentDocumentContext()` returns the binder `ctx`.
  - `ctx.activeDocument.getTextContent()` / `getXmlContent()` read the document.
  - `ctx.activeDocument.insertObject({ full: false, referenceListIds: [familyRef], withPath: false }, { insertiontype: "insert", templateInfo: { type: eomeditor.publicapi.TEMPLATE_TYPE.IMAGE } })` inserts an object at the caret.
  - This is the same mechanism the AI Companion host bridge uses. It is not a documented public API.
- **Create a Neon object from an external URL:** `PUT /neon/api/contents/nodes`, multipart with an `objectModel` part `{ contentURL, creationMode: "RETURN_EXISTING", workFolder }`. The response contains `node.familyRef`.
- **Drag into the story body:** set `dataTransfer` `"text"` to `{ itemData: { type, url, contentType: "text/uri-list", methodeType, importInfo } }` and `"text/uri-list"` to the URL (see `panels/ExternalSources`).
  - The URL becomes a component only if a proxy type matches it (Configuration Pattern A) and its provider gateway route is configured.
  - Otherwise the editor inserts a plain link.

### Layout and styling

- Root element: `display: flex; flex-direction: column; height: 100%; overflow: hidden`.
- Scrolling body: `flex: 1 1 auto; min-height: 0; overflow-y: auto`, with bottom padding. Without `min-height: 0`, the bottom of the panel cannot be scrolled into view.

### Imports

- `@eidosmedia/neon-uicomponents` (NeonButton, TextField, …) is imported by existing components.
- `@eidosmedia/react-marvin-components` resolves at runtime (17 exports, including DataGrid, Loader, Tooltip, Typography).
  - It is a Rollup external, so an import that fails to resolve breaks the whole `panels.js` bundle.

---

## 2. Rule clarifications requested

1. **Allowed imports.** "Strict runtime constraints" lists only `react`, browser APIs and sibling files. In practice, `@eidosmedia/neon-uicomponents` is used by ExternalSources and by the PexelsVideo, Pdf, TransistorAudio and Audio settings panels, and `@eidosmedia/react-marvin-components` works. Please list both as allowed.
2. **Shared code across panels.** We'd like a `panels/commons/` folder (shared HTTP helpers, editor bridge, layout shell, state views) imported as `../commons/…`.
   - It builds fine: `inferCategory()` maps it to `panels`, so each file is re-exported once.
   - Copying the helpers into every panel folder is the alternative. It creates `export *` name conflicts in the barrel, which silently drop the duplicated names, and the copies drift apart.
   - Is `panels/commons/` acceptable?

## 3. Upstream type

Add to `uicomponents/src/types/meta.ts`:

```ts
export type BinderPanelArea = "faceted" | "dashboard" | "storyEditor" | "webpageEditor";

export type BinderPanelMeta = {
  panelId: string;
  label: string;
  icon: string;
  contentType: "binder-panel";
  areas?: readonly BinderPanelArea[];
};
```
