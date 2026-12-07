# Embed iframe auto-height protocols (researched 2026-12-07)

Method: curl of the official scripts (instagram embed.js, threads embed.js, reddit widgets.js, twitter widgets.js and the Tweet.html bundles), read the parent-side and iframe-side code. Bluesky is the reference (done elsewhere).

Common rule for a React component: add a single `window.addEventListener("message", ...)`; correlate by `event.source === iframeRef.current.contentWindow` (works for all five, no id param needed except X, see below); always `JSON.parse` in try/catch where noted.

## X (Tweet.html)
1. Origin: iframe posts to `window.parent.postMessage(..., "*")`. Accept `https://platform.twitter.com` (the iframe origin; widgets.js itself does not check origin, it matches the frame by id).
2. Format: OBJECT (not string) with one key `"twttr.embed"`:
   `{"twttr.embed": {jsonrpc:"2.0", method:"twttr.private.resize", id:<embedId>, params:[{width, height, data:{tweet_id}}]}}`
   Height: `event.data["twttr.embed"].params[0].height` (width: `.width`). Match `method === "twttr.private.resize"`. Other methods seen: `twttr.private.initialized`, `.rendered`, `.results`, `.trigger`.
3. Correlation: the iframe echoes the `embedId` URL param as the JSON-RPC `id`. Also `event.source === iframe.contentWindow` works and is simpler.
4. Param to add: `&embedId=<unique>` (validated by a regex in the page bundle, fallback `embed-0`; use something like `twitter-embed-1`, alphanumerics and dashes). Optional if you only use event.source.
5. Confidence: HIGH, verified in embed.Tweet.*.js: `c="twttr.private."+n, a={jsonrpc:"2.0",method:c,id:this._embedId,params:[{...o,data:this._data}]}; u.postMessage({"twttr.embed":a},"*")` and in widgets.js `.bind("twttr.private.resize",l)` with `l(e){... i=asInt(e.width), o=asInt(e.height)}`. Resize details come from a ResizeObserver (so it fires after render and image load). Not observed live (page is JS-rendered); height value is the content height in px.
6. Fallback: min-height ~ 250px until first message.

## Instagram (/embed/captioned/)
1. Origin: regex `^https?://([\w-]+\.)*(instagram\.com|instagr\.am)$`. Use `event.origin === "https://www.instagram.com"` (also accept the regex).
2. Format: JSON STRING. `JSON.parse(event.data)` gives `{type:"MEASURE", details:{height:<number>}}`. Match `type === "MEASURE"`; height = `details.height`. Other types: `LOADING`, `MOUNTED` (ignore).
3. Correlation: official script finds the iframe by `iframe.contentWindow === event.source`. Do the same.
4. Param to add: none. (The official script appends `?cr=1&v=<ver>&wp=<width>&rd=<parent origin>&rp=<path>`; these are analytics/layout hints, not required for the MEASURE message. `wp` = width in device pixels, could be added for layout fidelity but unverified as required.)
5. Confidence: HIGH for parent side, verified in embed.js: `function z(e){if(R.test(e.origin)){var t=O(e)... o=JSON.parse(e.data); if(typeof o!="object"||typeof o.type!="string"||typeof o.details!="object")return; ... case MEASURE:{var g=i.height; ... t.height=g}`, enum `["LOADING","MEASURE","MOUNTED"]`. The iframe-side postMessage call was not seen in the fetched embed HTML (bundled elsewhere), so the sender is inferred from the parent code. The official script sets `iframe.height = details.height` (px).
6. Fallback: ~ 540-700px for captioned posts until the first MEASURE.

## Threads (/embed)
1. Origins: `https://www.threads.com` and `https://www.threads.net` (official script `setSupportedOrigins(["www.threads.com","www.threads.net"])`, https required).
2. Format: bare NUMBER (or numeric string) in `event.data`, no JSON, no object, no type. Height = `Number(event.data)`. Width not sent.
3. Correlation: official handler finds the iframe via `iframe.contentWindow === event.source`. Do the same.
4. Param to add: none.
5. Confidence: HIGH (parent side), verified in embed.js: `function C(e){var t=y(e); ... t.style.height=String(e.data)+"px"}` where `y` loops iframes matching `contentWindow===e.source`. Sender not inspected. Guard: ignore non-finite numbers and non-number objects (other message kinds may exist).
6. Fallback: ~ 500-600px until first message.

## Reddit (embed.reddit.com)
1. Origin: official widgets.js does NOT check origin; accept `https://embed.reddit.com` (src host; also `https://sh.reddit.com` appears in the script for a variant).
2. Format: JSON STRING. `JSON.parse(event.data)` gives `{type:"resize.embed", data:<height number>}`. Match `type === "resize.embed"`; height = `data` (px, number). No width.
3. Correlation: `iframe.contentWindow === event.source`.
4. Param to add: none (`embed=true&theme=...` already present).
5. Confidence: HIGH (parent side), verified in widgets.js: `if(e.contentWindow===t.source){... r=JSON.parse(t.data); if(r&&"type"in r&&"resize.embed"===r.type){var n=r.data; e.setAttribute("height",""+n); e.setAttribute("scrolling","no")}}`. The official iframe is created with width 640px, `scrolling=no`, and sandbox `allow-scripts allow-same-origin allow-popups`; keep `allow-scripts allow-same-origin` or the iframe cannot message/render. The sender code was not found in the embed page HTML or its main bundles (searched 11 redditstatic scripts), so only the parent side is verified.
6. Fallback: ~ 500px.

## Facebook (plugins/post.php, video.php)
1. Origin: not determinable from public code. The plugin talks via the XD arbiter (SDK config `XXdUrl: /x/connect/xd_arbiter/?version=46`) using SDK-internal string RPC, not a documented height message. sdk.js is a ~12 KB loader; the real XD code is lazily loaded and was not inspected.
2-3. Format and correlation: UNKNOWN / not reliably usable by a plain parent (the XD protocol needs the `channel`/`app_id` handshake params the SDK injects). Do not rely on it.
4. Param: `post.php` and `video.php` accept `width` (documented range roughly 350-750 for posts) and `height` (documented as optional; not auto-fit). The official iframe snippet from Facebook uses fixed `width`/`height` attributes on the iframe plus `&width=<w>` in the src. Add `&width=<container px>` (and `&height=<h>` if you want to pin it).
5. Confidence: LOW / inferred; the HTML returned to a non-browser UA contained no inline postMessage or resize code.
6. Fallback (recommended): fixed default heights by kind and no resize listener. Suggested: post with show_text=true about 500-600px (with `width=500`); video about 16:9 of the width (e.g. width 500 -> height ~ 280 with show_text=false, ~ 400 with text). Let the user override via a stored/configurable height, keep `scrolling="no"` off (use `scrolling="yes"` or an inner overflow) so clipped posts remain reachable.

## Suggested React hook shape
```js
useEffect(() => {
  const onMsg = (e) => {
    const f = ref.current; if (!f || e.source !== f.contentWindow) return;
    const h = parseHeight(provider, e); // per-provider extractor below
    if (h > 0) setHeight(Math.ceil(h));
  };
  window.addEventListener("message", onMsg);
  return () => window.removeEventListener("message", onMsg);
}, []);
// x:         e.data?.["twttr.embed"]?.method==="twttr.private.resize" ? e.data["twttr.embed"].params?.[0]?.height
// instagram: JSON.parse(e.data) -> type==="MEASURE" ? details.height
// threads:   Number(e.data)   (finite only)
// reddit:    JSON.parse(e.data) -> type==="resize.embed" ? data
// bluesky:   e.data?.height (origin https://embed.bsky.app)
```
Note: with `sandbox` on the iframe, include `allow-scripts allow-same-origin` (and `allow-popups` for links) or the embeds will not render or post messages.
