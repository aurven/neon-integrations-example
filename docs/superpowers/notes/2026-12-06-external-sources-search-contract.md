# External Sources panel: Apple Podcasts + Bluesky search (contract)

PM request 2026-12-06: add search panels for every provider with an easy implementation, like Pexels/Dailymotion.
Probe results (controller, 2026-12-06): keyless iTunes Search works; Bluesky public searchPosts 403 unauthenticated but works with NIEx's existing BLUESKY_HANDLE/APP_PASSWORD session (bsky.social); Reddit/Vimeo/SoundCloud need keys (401/403); LottieFiles GraphQL search returns assets-v2.lottiefiles.com assets that lottie.host (our type + player) does not serve (403) -> out.

## NIEx endpoints (read-only, behind the existing panel auth like transistorApiProxyHandler)
- `GET /panels/external-sources/api/applepodcasts/search?term=<q>&limit=<n>&country=<cc>`
  -> upstream `https://itunes.apple.com/search?media=podcast&entity=podcastEpisode&term=..&limit=..&country=..`
  Allowlist: term (required; empty -> "news"), limit (1-50, default 20), country (2 letters, default us). Returns the iTunes JSON as-is.
- `GET /panels/external-sources/api/bluesky/search?q=<q>&limit=<n>&sort=<latest|top>&cursor=<c>`
  -> upstream `https://bsky.social/xrpc/app.bsky.feed.searchPosts` with `Authorization: Bearer <session.accessJwt>` from `getSession()` in src/connectors/bluesky-connector.js.
  Allowlist: q (empty -> "news"), limit (1-50, default 20), sort (latest|top, default top), cursor. Returns `{ posts, cursor }` as-is. 503 if Bluesky not configured.

## Panel normalisation (APP ui-custom/components/panels/ExternalSources)
- applepodcasts result -> ESAsset: id trackId, kind audio, title trackName, thumb artworkUrl600|artworkUrl160|artworkUrl60, meta `collectionName · date · duration`, insertUrl = trackViewUrl (must match url/applepodcasts pattern: podcasts.apple.com/{cc}/podcast/{slug}/id{showId}?i={episodeId}; drop entries whose trackViewUrl does not match), previewUrl optional.
- bluesky post -> ESAsset: id from uri rkey, kind post (new ESKind), title first 120 chars of record.text (fallback "Bluesky post"), thumb = first image thumb from embed (app.bsky.embed.images#view images[0].thumb, or recordWithMedia media images, or external thumb) else author.avatar, meta `@handle · date · likes`, insertUrl `https://bsky.app/profile/{author.handle}/post/{rkey}` (rkey = last path segment of at:// uri).
