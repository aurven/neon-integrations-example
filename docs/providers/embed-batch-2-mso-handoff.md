# Embed providers batch 2 - MSO handoff

## Spike: endpoint probe (2026-12-06)

Run: `node scripts/provider-checks/probe-endpoints.mjs scripts/provider-checks/fixtures/embed-batch-2.json`
(first positive fixture case per provider; sample URLs are real public items, unchecked against live Neon).

| Provider | info | iframe | decision |
|---|---|---|---|
| flourishchart | PASS (`provider_name`; oEmbed has no `title`, generic title) | PASS | go |
| datawrapper | PASS (`title`, no token needed) | PASS | go |
| infogram | PASS (`title`) | PASS | go |
| thinglink | PASS (`provider_name` only; oEmbed has no `title`, generic title) | PASS | go |
| documentcloud | FAIL (HTTP 403 "Access blocked", also with browser UA) | FAIL (HTTP 403 on `embed.documentcloud.org`) | Later |
| scribd | PASS (`title`; needs a non-browser User-Agent, browser UAs get an HTML shell) | PASS | go |
| issuu | PASS (`title`) | PASS | go |

Notes:
- ThingLink oEmbed (`/api/oembed`) returns an iframe at `/card/{id}`; the planned `/view/scene/{id}` also loads (200).
- Scribd: the probe sets `probeUserAgent` for scribd. The gateway sends its own non-browser User-Agent, so no change is expected; verify in the sandbox.
- Issuu: oEmbed answers 404 for some documents (a removed one); use a live doc.

## Later

- **DocumentCloud**: `api.www.documentcloud.org` and `embed.documentcloud.org` return 403 "Access blocked" to scripted clients from this machine, including with a browser User-Agent. Re-test from the cluster or with an API token before building; its plan task (Task 6) is skipped for now.
- DocumentCloud's fixture entry and cases were removed from `embed-batch-2.json`; re-add them from git history (commit 3b28ebd) when it returns.
