# Embed providers batch 1 - MSO handoff

## Spike: endpoint probe (2026-12-06)

Run: `node scripts/provider-checks/probe-endpoints.mjs scripts/provider-checks/fixtures/embed-batch-1.json`
(first positive fixture case per provider; fixtures are unchecked candidates).

| Provider | info | iframe | decision |
|---|---|---|---|
| vimeo | PASS (`title`) | PASS | go |
| tiktok | FAIL (oEmbed returns 200 JSON but no `title` field) | PASS | info needs a decision (see Later) |
| spotify | PASS (`title`) | PASS | go |
| soundcloud | PASS (`title`) | PASS | go |
| applepodcasts | FAIL (episode-id lookup returns 0 results) | PASS (`frame-ancestors 'self' https: http:`) | info needs a decision (see Later) |

## Later

- **tiktok info**: `https://www.tiktok.com/oembed?url=...` answers 200 with `version,type,width,height,html,provider_url,provider_name,embed_product_id,embed_type` and no `title`/`author_name`. It also answers 200 for non-existent video ids (e.g. `7000000000000000000`), so it neither provides a title nor validates the video. Plan unchanged; titleTemplate `${source.title}` will be empty for TikTok.
- **applepodcasts info**: `lookup?id={episodeId}&entity=podcastEpisode` (also with `country=us`, with `media=podcast`, or without `entity`) returns `resultCount 0` for episode id 1000805845884, so `results.0.trackName` is NOT reachable from the episode-id lookup. The show lookup `lookup?id={showId}&entity=podcastEpisode&limit=1` works, but `results.0` is the show (`trackName` = show name, e.g. "The Daily") and `results.1` is the latest episode, not the one in the URL. A specific episode only appears in `lookup?id={showId}&entity=podcastEpisode&limit=200` when it is among the recent ~47 returned, and then must be selected by `trackId == episodeId`, which a `${source.results.0.trackName}` title template cannot do.
