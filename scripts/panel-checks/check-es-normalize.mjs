// Checks the pure External Sources normalisers (Apple Podcasts, Bluesky) from the Neon APP repo.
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
    { trackId: 456, trackName: "Ep", collectionName: "Show", releaseDate: "2026-01-02T00:00:00Z", trackTimeMillis: 125000, artworkUrl160: "a160", artworkUrl60: "a60", trackViewUrl: good },
    { trackId: 1, trackName: "bad", trackViewUrl: "https://podcasts.apple.com/us/podcast/some-show/id123" },
    { trackId: 2, trackName: "evil", trackViewUrl: "http://podcasts.apple.com/us/podcast/x/id1?i=2" },
    { trackId: 3, trackName: "none" },
  ],
});
assert.equal(apple.length, 1);
assert.equal(apple[0].id, "456");
assert.equal(apple[0].kind, "audio");
assert.equal(apple[0].thumb, "a160");
assert.equal(apple[0].insertUrl, good);
assert.equal(apple[0].meta, "Show · 2026-01-02 · 2:05");
assert.deepEqual(m.esNormalizeApplePodcasts({}), []);

// Bluesky
const author = { handle: "alice.bsky.social", avatar: "av" };
const bsky = m.esNormalizeBluesky({
  posts: [
    { uri: "at://did:plc:x/app.bsky.feed.post/3kabc", author, record: { text: "hello\n world", createdAt: "2026-02-03T10:00:00Z" }, likeCount: 1500, embed: { images: [{ thumb: "img1" }] } },
    { uri: "at://did:plc:x/app.bsky.feed.post/3kdef", author, record: { text: "" } },
    { uri: "at://did:plc:x/app.bsky.feed.post/3kghi", author, record: { text: "x".repeat(300) }, embed: { media: { images: [{ thumb: "m1" }] } } },
    { uri: "", author, record: {} },
  ],
});
assert.equal(bsky.length, 3);
assert.equal(bsky[0].thumb, "img1");
assert.equal(bsky[0].title, "hello world");
assert.equal(bsky[0].kind, "post");
assert.equal(bsky[0].insertUrl, "https://bsky.app/profile/alice.bsky.social/post/3kabc");
assert.equal(bsky[0].meta, "@alice.bsky.social · 2026-02-03 · 1.5K likes");
assert.equal(bsky[1].thumb, "av");
assert.equal(bsky[1].title, "Bluesky post");
assert.equal(bsky[2].thumb, "m1");
assert.equal(bsky[2].title.length, 120);
assert.deepEqual(m.esNormalizeBluesky(undefined), []);

console.log("check-es-normalize: all assertions passed");
