// Checks the pure External Sources normalisers (Apple Podcasts, Bluesky) from the Neon APP repo.
// Needs network access: it builds the TS source with `npx esbuild` (downloads esbuild on first run).
// Usage: node check-es-normalize.mjs [path/to/ExternalSourcesNormalize.ts]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const src = process.argv[2] ||
  join(homedir(), ".neon/data/demorc-neon/conf/application/ui-custom/components/panels/ExternalSources/ExternalSourcesNormalize.ts");
const out = join(mkdtempSync(join(tmpdir(), "es-norm-")), "normalize.mjs");
execFileSync("npx", ["--yes", "esbuild@0.24.0", src, "--bundle", "--format=esm", "--platform=node", `--outfile=${out}`, "--log-level=error"], { stdio: "inherit" });
const m = await import(pathToFileURL(out).href);

// Apple
const good = "https://podcasts.apple.com/us/podcast/some-show/id123?i=456";
const apple = m.esNormalizeApplePodcasts({
  results: [
    { trackId: 456, trackName: "Ep", collectionName: "Show", releaseDate: "2026-01-02T00:00:00Z", trackTimeMillis: 125000, artworkUrl160: "https://x/a160", artworkUrl60: "https://x/a60", trackViewUrl: good },
    { trackId: 1, trackName: "bad", trackViewUrl: "https://podcasts.apple.com/us/podcast/some-show/id123" },
    { trackId: 2, trackName: "evil", trackViewUrl: "http://podcasts.apple.com/us/podcast/x/id1?i=2" },
    { trackId: 3, trackName: "none" },
  ],
});
assert.equal(apple.length, 1);
assert.equal(apple[0].id, "456");
assert.equal(apple[0].kind, "audio");
assert.equal(apple[0].thumb, "https://x/a160");
assert.equal(apple[0].insertUrl, good);
assert.equal(apple[0].meta, "Show · 2026-01-02 · 2:05");
assert.deepEqual(m.esNormalizeApplePodcasts({}), []);

// Bluesky
const author = { handle: "alice.bsky.social", avatar: "https://x/av" };
const bsky = m.esNormalizeBluesky({
  posts: [
    { uri: "at://did:plc:x/app.bsky.feed.post/3kabc", author, record: { text: "hello\n world", createdAt: "2026-02-03T10:00:00Z" }, likeCount: 1500, embed: { images: [{ thumb: "https://x/img1" }] } },
    { uri: "at://did:plc:x/app.bsky.feed.post/3kdef", author, record: { text: "" } },
    { uri: "at://did:plc:x/app.bsky.feed.post/3kghi", author, record: { text: "x".repeat(300) }, embed: { media: { images: [{ thumb: "https://x/m1" }] } } },
    { uri: "", author, record: {} },
  ],
});
assert.equal(bsky.length, 3);
assert.equal(bsky[0].thumb, "https://x/img1");
assert.equal(bsky[0].title, "hello world");
assert.equal(bsky[0].kind, "post");
assert.equal(bsky[0].insertUrl, "https://bsky.app/profile/alice.bsky.social/post/3kabc");
assert.equal(bsky[0].meta, "@alice.bsky.social · 2026-02-03 · 1.5K likes");
assert.equal(bsky[1].thumb, "https://x/av");
assert.equal(bsky[1].title, "Bluesky post");
assert.equal(bsky[2].thumb, "https://x/m1");
assert.equal(bsky[2].title.length, 120);
assert.deepEqual(m.esNormalizeBluesky(undefined), []);

// Hardening cases
const APPLE_RE = /^https:\/\/podcasts\.apple\.com\/[a-z]{2}\/podcast\/[^/?#]+\/id\d+\?(?:[^#]*&)?i=\d+(?:[&#].*)?$/;
const BSKY_RE = /^https:\/\/bsky\.app\/profile\/[\w.:-]+\/post\/[a-z0-9]+\/?(?:[?#].*)?$/;
const mk = (rkey, handle = "alice.bsky.social", text = "t") => ({ uri: `at://did:plc:x/app.bsky.feed.post/${rkey}`, author: { handle }, record: { text } });
const b2 = m.esNormalizeBluesky({ posts: [mk("3kUPPER"), mk("3k.dot"), mk("3kok"), mk("3kok", "bad handle"), mk("3kok", "a/b"), mk("3kxss", "alice.bsky.social", "<img onerror=x>")] });
assert.deepEqual(b2.map((a) => a.id), ["3kok", "3kxss"]);
for (const a of [...bsky, ...b2]) assert.match(a.insertUrl, BSKY_RE);
assert.equal(b2[1].title, "<img onerror=x>");
const a2 = m.esNormalizeApplePodcasts({ results: [
  { trackId: 9, trackName: "x", trackViewUrl: "https://podcasts.apple.com/us/podcast/s/id1?i=456x" },
  { trackId: 10, trackName: "ok", trackViewUrl: good, previewUrl: "http://evil/x", artworkUrl600: "javascript:alert(1)" },
] });
assert.equal(a2.length, 1);
assert.equal(a2[0].previewUrl, undefined);
assert.equal(a2[0].thumb, "");
for (const a of [...apple, ...a2]) assert.match(a.insertUrl, APPLE_RE);

console.log("check-es-normalize: all assertions passed");
