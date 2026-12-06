# Editor custom components: UI fixes (diagnosis + fix recipe)

Date: 2026-12-06. Scope: the 18 demorc runtime editor components (batch 1-4) in
`~/.neon/data/demorc-neon/conf/application/ui-custom/components/editor/<Name>/`.
Read-only diagnosis; nothing has been changed yet.

Abbreviations used below:
- **CC**: `~/Repos/neon/neon/uiapp/packages/swing/com.eidosmedia.webclient.web-app/src/js/modules/CustomComponents/CustomComponent.tsx`
- **SW**: `.../CustomComponents/CustomComponentSettingsWrapper.tsx` (same folder)
- **SCC**: `.../modules/StoryEditor/components/StoryCustomComponent/StoryCustomComponent.tsx`
- **SEL**: `~/Repos/neon/neon/com.eidosmedia.portal.uicomponents/src/components/ui/select.tsx`
- **DD**: `.../portal.uicomponents/src/components/primitives/Dropdown/Dropdown.tsx`
- **TF**: `.../portal.uicomponents/src/components/primitives/TextField/TextField.tsx`
- **CSS**: `~/.neon/data/demorc-neon/conf/application/editorial-config/contents/common/styles/css/shared/shared-elements.css`
- Neon repo read at `developNeon` 483519a463 (2026-12-04).

Upstream reference components (`~/Repos/neon/neon/conf/.../editor/YoutubeVideo`, `PexelsVideo`)
are byte-identical to the demorc copies: no upstream fix exists to pull in. Upstream
`Article`/`Liveblog`/`Pdf` renderers do draw their own opaque bordered card
(`background: var(--white,#fff)` + `border: 1px solid ...`), which is the pattern used below.

## How the host renders one of these components (legacy story editor)

The screenshots show the fallback label `Widget Component "LottieAnimationRenderer" (Ref: neon://...)`.
That label comes from `attr(componentname)` on the `<widget-component>` element, so this is the
**legacy editor path (CC)**, not the new ProseMirror StoryEditor. The StoryEditor (SCC, via
`StoryEditor/editor/storyCustomComponents.ts:50`) mounts into a plain `<div>` that has no
`componentname`, so it never shows the label.

Legacy path, from the outside in:

1. `<widget-component componentname=".." href="..">` in the editor document, styled by CSS:470-493
   (`padding: 20px; background-color: var(--gray-200); border-radius: var(--border-radius-large); position: relative`)
   and CSS:495-517 + 552-554 (`::before` = the label, `position:absolute; top/left 50%; z-index:0; color: rgba(211,211,211,.3)`).
2. CC:620-677 attaches a shadow root to it, copies in only some stylesheets (CC:636-659), adds
   `:host { display:block; width:100%; min-height:320px; ... }` (CC:671) and a mount `div` (CC:674-676).
3. Inside it, SW renders:
   - SW:228 root `position: relative` (no background);
   - SW:229-276 header: 40px, `border: 1px solid var(--border-color,#e0e0e0)`, **`borderBottom: 'none'`** (SW:239),
     top-only radius (SW:240), grey background, type label, Settings button;
   - SW:277-284 body (`styles.body`, SW:36-40): bottom radius, `overflow: hidden`, `paddingBottom: 8px`,
     **no border and no background**. The renderer is rendered inside it;
   - SW:286-323 the popover with the SettingsPanel.
4. Every `renderReact()` creates a new React key for the renderer (CC:753-756, CC:801-806, CC:855),
   so **the renderer is remounted on every attribute change**.

---

## Issue 1: the rounded frame does not wrap the component

**Root cause.** The host draws only the top half of the frame. The header has a border on 3 sides
and no bottom border (SW:238-240), and the body has no border at all (SW:36-40). The bottom half
of the frame has to come from the renderer, and our renderers do not draw one: the root is a bare
`div` with only `width`/`maxWidth` (`LottieAnimationRenderer.tsx:49-54,107-109,124`,
`TiktokVideoRenderer.tsx:38-43,103-105,118`). On top of that, `LAYOUT_STYLES` puts `maxWidth`
(320/340/480 px) **on the root**, so in Compact/Minimal (and TikTok, which always uses 340 or 480)
the body is narrower than the 100%-wide header. Around all of this, the host element's own grey
padded rounded box (CSS:470-493) looks like a second, outer frame.

**Fixable in component: yes** (main fix). The CSS tidy-up in Issue 2 is optional but recommended.

**Fix (Renderer).** Make the renderer root a full-width "frame bottom": opaque, bordered, with
bottom-only radius matching the header tokens. Move the layout `maxWidth` onto an inner,
centred content box. See the Renderer recipe below.

## Issue 2: the content block is transparent, so the fallback label shows through

**Root cause.** The label is the host element's `::before` (CSS:495-517, 552-554). It is absolutely
positioned at the centre of `<widget-component>` with `z-index: 0`. Shadow content is painted after
it in tree order, so the label is hidden only where the shadow content paints something.
SW's body (SW:36-40) and our renderer roots have no background, and the embed iframes
(`LottieAnimationRenderer.tsx:70-74`) have no background either. LottieFiles embeds have a
transparent page, so the label shows through the empty body area **and through the animation itself**.

**Fixable in component: yes.** An opaque `background` on the renderer root **and** on the `<iframe>`
element covers it (an iframe element's background paints behind a transparent embedded page).

**Recommended config change as well (demorc application, CSS file):** stop showing the placeholder
label and the grey padded box for components that have a runtime renderer. Every runtime renderer's
`componentName` ends in `Renderer` (`COMPONENT_NAME = "LottieAnimationRenderer"`,
`LottieAnimationRenderer.tsx:154`; the same holds for the other 17 and the upstream ones). Append this
to the end of `shared-elements.css`, after line 560:

```css
/* Components drawn by a runtime renderer (ui-custom/components/editor/*Renderer)
   draw their own frame: no placeholder label, no grey padded box. */
audio-component[componentname$="Renderer"],
video-component[componentname$="Renderer"],
widget-component[componentname$="Renderer"] {
	padding: 0;
	background-color: transparent;
}
audio-component[componentname$="Renderer"]::before,
video-component[componentname$="Renderer"]::before,
widget-component[componentname$="Renderer"]::before {
	content: none;
}
```

The specificity (element + attribute) beats the existing element-only rules, so the order in the
file does not matter. `min-height` is left as it is. Note: the outer `min-height: 50px` already
overrides `:host { min-height: 320px }` (CC:671), because outer-document rules win over `:host`.
Dropping `padding`/background is a **design choice**: confirm with the PM. The `::before` hiding is
the important part. Do **not** hide `[componentname]::before` without the `$="Renderer"` filter,
because that would also hide the label for legacy components that are not rendered.

## Issue 3: TikTok (and other narrow media) sit on the left, with the label visible on the right

**Root cause.** Same as Issues 1 and 2. `TiktokVideoRenderer.tsx:38-43` caps the root at 340px
(480px for Hero) with no centring, and the root is transparent, so the rest of the body width is
empty and shows the label (CSS:495-517) and the host's grey background.

**Fixable in component: yes.** Use the same recipe: a full-width opaque frame, with the 9:16 player
in an inner box using `maxWidth` + `margin: 0 auto`. Optional: replace the `paddingBottom: 177.78%`
trick with `aspectRatio: "9 / 16"`. Both work.

## Issue 4: the Settings icon renders as an empty rounded square

**Root cause (host).** The button is a 24x24 bordered box (SW:71-85) containing
`<i className="swing-icon-setting" />` (SW:273). The glyph depends on the fontello stylesheet
`@eidosmedia/resources/.../swing-icons/fontello/css/swing-icons.css`, which is imported by the app's
`src/less/index.less:40` and `react-marvin-components/commons/NeonTheme/NeonTheme.tsx:4`. Two reasons
it fails inside the component:

- (a) CC:636-659 copies into the shadow root only `<link>`s whose href matches
  `/neon/uicomponents/`, `variables.css` or `appComponentsBundle*.css`, plus `<style>` tags
  that carry the `neon-uicomponents-primitives` marker. The swing-icons class rules
  (`[class^="swing-icon-"]:before{font-family:...}` / `.swing-icon-setting:before{content:...}`)
  are most likely not among them, so the `<i>` has no `::before` content.
- (b) Even if the class rules were copied, the editor is a separate document (iframe, CC:178, CC:680),
  and Chromium ignores `@font-face` declared inside a shadow root. The `swing-icons` font is
  therefore not available in that document.

Either way the result is an empty bordered button, which matches the screenshot.

**Fixable in component: not cleanly.** The button belongs to the host wrapper, outside the
renderer's subtree.

- **Proper fix (Neon host, file a ticket):** in SW:273, replace the icon-font `<i>` with an inline SVG
  gear (no font dependency), or make CC:636-659 also copy the swing-icons stylesheet and declare the
  font in the editor document. The SW test only asserts that `.swing-icon-setting` exists
  (`CustomComponentSettingsWrapper.test.tsx:74-76`). Update it accordingly.
- **Optional demorc shim (needs sign-off: bends AGENTS.md "no external CSS / inline styles").**
  In the CC shadow path, the renderer shares the shadow root with SW, so a `<style>` element rendered
  by the renderer can style the button:
  ```tsx
  // module level
  const SETTINGS_ICON_SHIM =
    'i.swing-icon-setting::before{content:"";display:block;width:14px;height:14px;' +
    'background-color:currentColor;' +
    "-webkit-mask:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.03 7.03 0 0 0-1.63-.94l-.36-2.54A.5.5 0 0 0 13.9 2h-3.84a.5.5 0 0 0-.49.42l-.36 2.54c-.59.24-1.13.56-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.67 8.48a.5.5 0 0 0 .12.64l2.03 1.58a7.07 7.07 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.22.39.3.6.22l2.39-.96c.5.38 1.04.7 1.63.94l.36 2.54c.04.24.25.42.49.42h3.84c.24 0 .45-.18.49-.42l.36-2.54c.59-.24 1.13-.56 1.63-.94l2.39.96c.22.08.47 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58ZM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7Z'/%3E%3C/svg%3E\") center/contain no-repeat;" +
    "mask:url(\"data:image/svg+xml,...same...\") center/contain no-repeat;}";
  // in the JSX of the renderer root:
  <style>{SETTINGS_ICON_SHIM}</style>
  ```
  This has side effects. In the `<span>` fallback path (no shadow root, CC:678-698) and in the
  StoryEditor (whose shadow root is shared by the whole story), the rule applies to every Settings
  icon in that editor document, and it would replace the real glyph wherever the font does work.
  The renderer is also loaded by the front end (SKILL.md section 7), where the rule is harmless but
  ships dead CSS. **Recommendation: do the host fix, and skip the shim unless the demo needs it before
  the host fix lands.**

## Issue 5: selects in Settings only work if you keep the mouse pressed

**Root cause (primitive vs host environment).** `Dropdown` (DD:50-64) is a wrapper around
`Select` (SEL:70-152), which is a **Radix Select** whose menu is portaled with
`<SelectPrimitive.Portal>` and no container (SEL:104). The menu therefore goes to
`globalThis.document.body`, the **app** document. In the legacy editor the trigger lives in the
**editor iframe** document (inside the shadow root), so the trigger and the menu end up in two
different windows. Radix Select (dist `index.mjs`, read from a local `@radix-ui/react-select` 2.x copy):

- trigger `onPointerDown` opens the menu on mouse-down (lines ~227-236);
- trigger `onClick` calls `event.currentTarget.focus()` (lines ~221-226). On a normal click
  (down + up on the trigger) this moves focus into the iframe;
- content `useEffect`: `window.addEventListener("blur", close)` (lines ~414-421). `window` is the
  **app** window, so moving focus into the iframe blurs it and the menu closes immediately.

If you keep the button pressed and release over an item (item `onPointerUp` selects, lines ~909-916),
no `click` fires on the trigger, so nothing steals focus and the selection works. That is exactly the
"hold to use" behaviour. The SW pointer-outside handler already knows about Radix overlays
(SW:171-184), but it cannot help with the `window` blur.

**Fixable in component: yes.** Do not use `Dropdown`/`Select` from `@eidosmedia/neon-uicomponents`
in these panels. Use a **native `<select>`**: no portal, no window listeners, and the OS popup
works the same in an iframe, in a shadow root and in the StoryEditor. The primitives package exports
no other select (`primitives/index.ts`: NeonButton, TextField, Dropdown, Checkbox, chips). A local,
module-level `NativeSelect` component is therefore the right tool (recipe below).
Host/primitive ticket (optional): `Select` should accept a portal `container` (or portal into the
trigger's `getRootNode()`) so it works inside editor iframes.

## Issue 6: text fields reload the iframe on every keystroke

**Root cause.**
- Component side: the panels call `onChange` on every keystroke
  (`LottieAnimationSettingsPanel.tsx:97-103` for height, `:114` for caption;
  `TiktokVideoSettingsPanel.tsx:92`).
- Host side: each `onChange` goes through SW:299-313, then `CustomComponent.onControlsChange`, then
  `baseOnControlsChange`, which writes the EOM DOM and calls `renderReact()` (CC:535-568).
  `renderReact()` takes a **new** key on every call (CC:855, then CC:801-806 `key={renderKey}` on the
  error boundary that wraps the renderer), so **the renderer, and with it the `<iframe>`, is unmounted
  and mounted again**. That is why even a caption change, which does not touch the iframe `src`,
  reloads the embed.

**Fixable in component: partly.** The component cannot stop the remount: the key is set by the
host, and the `meta.mount` escape hatch would need `react-dom`, which AGENTS.md does not allow.
It can, however, **debounce**: hold the typed text locally and commit after a 600 ms pause (also
on blur, on Enter and when the panel unmounts). Typing stays smooth because the `TextField` stays
controlled by local state. The iframe reloads once per pause instead of once per keystroke.
**Host ticket:** keep the renderer key stable in CC (only change it to recover from an error).
With that change, caption/height edits would no longer reload the iframe at all. The StoryEditor
path (SCC:150-165) already has no per-render key.

`TextField` (TF) has no `onBlur` / `onCommit` prop. It keeps an internal copy and re-syncs it from
`value` in an effect. The debounce therefore wraps it: blur and Enter are caught on a wrapper `div`
(React `onBlur`/`onKeyDown` bubble).

---

## Fix recipe (apply to all 18 components)

### Constraints that shape it
- AGENTS.md: only `react` + siblings; module-level styles; no components defined inside components;
  no `useEffect` + `setState` for derived values (use the React "adjust state while rendering" pattern).
- **Helpers must stay inside each `<Name>SettingsPanel.tsx` and must not be exported.** The `editor/`
  bundle does `export *` of every file (SKILL.md section 7, "every exported name must be unique"),
  and only `*SettingsPanel.tsx` files are excluded from the barrel. A shared sibling like
  `Controls.tsx` in 18 folders would export colliding names. Copy the two helpers into every panel.

### A. SettingsPanel: add the two module-level helpers

Change the import lines:

```tsx
import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { TextField } from "@eidosmedia/neon-uicomponents";      // drop Dropdown; keep Checkbox if used
```

Paste after the `panelStyles` block (module level, **not exported**):

```tsx
// ── local controls (module level, not exported: editor/ is barrel-exported) ───

const DEBOUNCE_MS = 600;

const controlStyles = {
  field: { display: "flex" as const, flexDirection: "column" as const, gap: "4px" },
  label: { fontSize: "13px", fontWeight: 500, color: "var(--text-color, #3f3c4e)" },
  select: {
    height: "32px",
    padding: "0 8px",
    border: "1px solid var(--border-color, #d0d5dd)",
    borderRadius: "var(--border-radius-base, 4px)",
    background: "var(--white, #fff)",
    color: "var(--text-color, #3f3c4e)",
    fontSize: "14px",
    fontFamily: "inherit",
    cursor: "pointer",
  },
};

type NativeSelectProps = {
  label: string;
  value: string;
  options: ReadonlyArray<string>;
  onChange: (value: string) => void;
};

/** Native <select>: no portal, so it works inside the editor iframe / shadow root. */
function NativeSelect({ label, value, options, onChange }: NativeSelectProps): React.ReactElement {
  const id = useId();
  return (
    <div style={controlStyles.field}>
      <label htmlFor={id} style={controlStyles.label}>{label}</label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={controlStyles.select}
      >
        {options.map((opt) => (
          <option key={opt} value={opt}>{opt}</option>
        ))}
      </select>
    </div>
  );
}

type DebouncedTextFieldProps = {
  label: string;
  /** Committed value, read from attributes. */
  value: string;
  /** Called after a typing pause, on blur, on Enter and on unmount. */
  onCommit: (value: string) => void;
  placeholder?: string;
  type?: string;
};

/**
 * TextField that keeps the typed text locally and commits it after a pause,
 * so the host does not re-render (and reload the embed) on every keystroke.
 */
function DebouncedTextField({
  label,
  value,
  onCommit,
  placeholder,
  type,
}: DebouncedTextFieldProps): React.ReactElement {
  const [draft, setDraft] = useState<string | null>(null);
  const [seenValue, setSeenValue] = useState(value);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<string | null>(null);
  const onCommitRef = useRef(onCommit);

  useEffect(() => {
    onCommitRef.current = onCommit;
  });

  // Adjust state while rendering (no effect + setState): once the committed
  // value catches up with the draft, drop the draft so later external
  // changes (undo/redo) show through.
  if (value !== seenValue) {
    setSeenValue(value);
    if (draft !== null && draft === value) setDraft(null);
  }

  const flush = useCallback((): void => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (pendingRef.current !== null) {
      const next = pendingRef.current;
      pendingRef.current = null;
      onCommitRef.current(next);
    }
  }, []);

  // Commit pending text when the popover closes (Done / click outside).
  useEffect(() => flush, [flush]);

  const handleChange = (next: string): void => {
    setDraft(next);
    pendingRef.current = next;
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flush, DEBOUNCE_MS);
  };

  const handleKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === "Enter") flush();
  };

  return (
    <div onBlur={flush} onKeyDown={handleKeyDown}>
      <TextField
        label={label}
        value={draft ?? value}
        onChange={handleChange}
        placeholder={placeholder}
        type={type}
      />
    </div>
  );
}
```

### B. SettingsPanel: replace the controls

Layout (every panel) and Theme (Spotify, ApplePodcasts, XPost, RedditPost):

```tsx
// before
<Dropdown label="Layout" value={layout}
  onChange={(value: string) => onChange(ATTRS.LAYOUT, value)}
  options={layoutDropdownOptions} />
// after
<NativeSelect label="Layout" value={layout} options={LAYOUT_OPTIONS}
  onChange={(value) => onChange(ATTRS.LAYOUT, value)} />
```

Delete the `layoutDropdownOptions` / `themeDropdownOptions` mapping. Keep each panel's existing
`label` text ("Layout", "Size", "Theme"). Guard the value so the native select never gets a value
that is not in the list:
`const layout = (LAYOUT_OPTIONS as readonly string[]).includes(raw) ? raw : DEFAULTS.LAYOUT;`

Caption (all 18):

```tsx
<DebouncedTextField
  label="Caption"
  value={caption}
  onCommit={(value) => onChange(ATTRS.CAPTION, value)}
  placeholder="Optional caption…"
/>
```

Height (the 13 batch 2-4 panels, the ones with the `heightDraft` `useState`. Batch 1 panels only have caption). Remove the
`heightDraft` `useState` and its `useState` import if nothing else uses it:

```tsx
const height = readStr(attributes[ATTRS.HEIGHT], String(DEFAULTS.HEIGHT));
...
<DebouncedTextField
  label={`Height (px, ${HEIGHT_MIN}-${HEIGHT_MAX})`}
  value={height}
  type="number"
  onCommit={(value) => {
    const n = Number(value);
    if (value.trim() !== "" && Number.isFinite(n)) onChange(ATTRS.HEIGHT, Math.round(n));
  }}
/>
```

The renderer already clamps the value with `readHeight`. Invalid input is not committed, so the
draft stays visible. `Checkbox` stays as it is (no portal, not reported). Leave any other
`TextField` that is not caption/height on `DebouncedTextField` too.

### C. Renderer: an opaque frame that completes the host border

Add these module-level styles and adjust `LAYOUT_STYLES`:

```tsx
const LAYOUT_STYLES: Record<LayoutOption, React.CSSProperties> = {
  Hero:    { width: "100%", maxWidth: "none",  margin: "0 auto" },
  Inline:  { width: "100%",                    margin: "0 auto" },
  Compact: { width: "100%", maxWidth: "480px", margin: "0 auto" },
  Minimal: { width: "100%", maxWidth: "320px", margin: "0 auto" },
};  // keep each component's own maxWidth values (e.g. TikTok 480/340/340/320); just add margin

const styles = {
  /** Bottom half of the SettingsWrapper frame: the header has border on 3 sides and none at the bottom (SW:238-240). */
  frame: {
    position: "relative" as const,
    isolation: "isolate" as const,
    boxSizing: "border-box" as const,
    width: "100%",
    padding: "12px",
    background: "var(--white, #fff)",
    border: "1px solid var(--border-color, #e0e0e0)",
    borderRadius: "0 0 var(--border-radius-base, 4px) var(--border-radius-base, 4px)",
    overflow: "hidden" as const,
  },
  placeholder: { /* as today, but */ background: "var(--gray-100, #f9f9fb)", border: "1px dashed var(--border-color, #d0d5dd)", /* ... */ },
  iframe: {
    display: "block" as const,      // fixed-height variants
    width: "100%",
    border: "none" as const,
    background: "var(--white, #fff)", // covers transparent embed pages (Lottie)
  },
  // aspect-ratio variants (Vimeo, TikTok): keep aspectWrapper, and add background to the absolute iframe style
  ...
};
```

The `border` (all 4 sides) matches the header token (SW:238). Its top edge acts as the
header/body divider. The radius is bottom-only, like SW:37.

Render tree. The same shape goes in both the placeholder branch and the embed branch:

```tsx
const contentStyle = LAYOUT_STYLES[layout] ?? LAYOUT_STYLES.Inline;   // no spread needed

if (!valid) {
  return (
    <div style={styles.frame}>
      <div style={contentStyle}>
        <div style={styles.placeholder}>No LottieFiles animation</div>
      </div>
    </div>
  );
}

return (
  <div style={styles.frame}>
    <div style={contentStyle}>
      <iframe src={embedUrl} title={...} style={{ ...styles.iframe, height: `${height}px` }} allowFullScreen />
      {caption && <div style={styles.caption}>{caption}</div>}
    </div>
  </div>
);
```

TikTok / Vimeo (aspect-ratio variant): put the existing `aspectWrapper` + absolute iframe inside
`contentStyle`, and add `background: "var(--white, #fff)"` (or `#000` for video) to `styles.iframe`.
For TikTok the 9:16 player is now centred inside a full-width white frame.

Sizing: the frame is `width:100%` + `border-box`, so it lines up with the 100%-wide header
(SW:231-232). Height comes from the content (the fixed `height` attribute or the aspect ratio). Do not
use `height:100%`: the host body has no definite height.

### D. Config (demorc application, optional but recommended)
Apply the `shared-elements.css` snippet from Issue 2.

### E. Host tickets (Neon repo, read-only for us)
1. SW:273: replace the icon-font `<i className="swing-icon-setting">` with an inline SVG, or make CC:636-659
   copy swing-icons and declare the font in the editor document (Issue 4).
2. CC:801-806 / 855: use a stable renderer key so attribute changes do not remount (and reload) embeds (Issue 6).
3. SEL:104: let Radix `Select` portal into the trigger's root/document, or accept a `container`
   (Issue 5, for any component that wants the design-system select).
4. SW:36-40: optionally give the body the side/bottom border, so renderers do not each have to close the frame (Issue 1).

## Verification checklist (manual, in the demorc sandbox legacy editor)
- Lottie + TikTok in the Compact and Hero layouts: one continuous rounded frame, white body, no
  "Widget Component ..." text anywhere (with and without the CSS change).
- Settings > Layout/Theme: a single click opens, a second click picks. Works on the first try,
  and the value is written (check the `<customcomponent-params>` entry).
- Caption: type quickly. No characters lost, cursor stays put, the iframe reloads once about
  600 ms after you stop. Tab out or press Enter: it commits immediately. Click Done mid-typing:
  the last text is kept.
- Height: typing `3` then `00` does not commit `3` (the 600 ms pause covers it). `abc` is never committed.
- Undo after a caption change: the renderer updates. With the panel open and not typing, the
  field shows the undone value.
- Repeat one component in the new StoryEditor if it is enabled for demorc.

## Not determined / to confirm at runtime
- **Iframe vs same document (Issue 5):** CC comments (CC:178, CC:680) say the legacy editor is an
  iframe, but I did not confirm it in a running browser. If `<widget-component>` turns out to be
  in the app document, the `window` blur explanation does not hold, and something else is closing
  the Radix menu (for example an editor focus/selection handler). The native `<select>` fix is
  still the right fix in both cases.
- **Issue 4 sub-cause (a) vs (b):** not verified which one applies (missing class rules vs missing
  font in the iframe document). Check in DevTools: inspect `i.swing-icon-setting::before` inside
  the shadow root, then look at its `content` and `font-family`. The fontello CSS is not present
  in the local Neon checkout's node_modules, so I could not confirm that the `swing-icon-setting`
  glyph exists (other app screens use it, e.g. `SettingsDrawer.tsx`).
- The Radix line numbers come from a local `@radix-ui/react-select` copy in another repo
  (`neon-import-server/.claude/worktrees/feeds-list/node_modules`), not from the version Neon bundles.
  The blur/focus behaviour has been stable across Radix Select 1.x and 2.x.
- Whether the PM wants the grey padded "component box" kept around rendered components
  (the CSS snippet removes it). That is a design call.
- The exact LottieFiles embed background (transparent was inferred from the screenshot description).
