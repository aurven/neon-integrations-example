# Cloudinary provider (images and videos)

Cloudinary is a Neon URL-proxy provider for both images and videos. Editors browse and insert Cloudinary media from the External Sources panel, or drop a Cloudinary delivery URL into a story. Social Suite phase 2 uses the same mechanism: NIEx renders a video, uploads it to Cloudinary and creates a `url/cloudinaryvideo` proxy object in Neon for it.

Scope: local sandbox `demorc` only (`https://neon-bo-demorc.neon.test`). Conf lives in `~/.neon/data/demorc-neon/conf/application` (git branch `poc/demorc`).

## How it is wired

| Piece | Where | Notes |
|---|---|---|
| Gateway route | built into Neon (`directory.providers: cloudinary,pexels`) | No `providers:` entry in `values-minimal.yaml` is needed or allowed (the name is taken). `/cloudinary/*` (BO host) and `/neon/api/cloudinary/*` (NeonApp host) rewrite to `https://api.cloudinary.com/v1_1/em-neon/*`. The gateway injects the Basic auth header; the key is not in any file we own. |
| Access role | functional area `PROVIDER_CLOUDINARY`, role `UPLOAD` | Already granted to chief editors and editors in `ApplicationRolesSetup.groovy`. The gateway answers 403 to a user without it. |
| CSP | `values-minimal.yaml` | Already allows `https://api.cloudinary.com` (connect-src), `https:` images and media, and `https://*.cloudinary.com` frames. No change. |
| Types | `setup/example/Types.groovy` | `cloudinaryimage` (parent `image`) and `cloudinaryvideo` (parent `url`). |
| Metadata templates | `editorial-config/contents/metadata/cloudinaryimage.mt`, `cloudinaryvideo.mt` | Copies of the Pexels ones, only fields that always exist in the Cloudinary response. |
| Folders | `BaseFolderSetup.groovy` | `url/cloudinaryvideo` added to the Video Components base and Library folders. Images need nothing: `Type.IMAGE` already covers subtypes. |
| Insert rules | `editorial-config/contents/templates/rules/insertinfo.cfg` | `image/cloudinaryimage` (copy of the Pexels image block) and `url/cloudinaryvideo` (`AUTOID00000014`, class `cloudinaryvideo`). |
| Editor renderer | `ui-custom/components/editor/CloudinaryVideo/` | HTML5 `<video>` with a poster frame and controls, plus a settings panel (layout, controls, autoplay, loop, muted, caption). |
| Panel | `ui-custom/components/panels/ExternalSources/` | Two provider entries, "Cloudinary Images" and "Cloudinary Videos" (not one source with a switch), like Pexels Photos / Pexels Videos. Search and a Load more button (cursor pagination). |

The cloud name is `em-neon`, fixed in the type patterns because the built-in route targets that cloud only. A different cloud needs a different route, which the built-in provider does not offer.

## Type names

`cloudinaryimage` and `cloudinaryvideo`, following the existing `pexelsimage` and `pexelsvideo`.

`cloudinaryimage` is a real image (`DOWNLOAD_UPDATE_EXTERNAL_REF`, like `pexelsimage`): Neon downloads the file, so crops and renditions work and the standard image component renders it. That is why there is no CloudinaryImage editor renderer. `cloudinaryvideo` is a proxy component (`COMPONENT_PROXY_EXTERNAL_REF`, `ContentTypes.VIDEO`): Neon stores only the URL, the video stays on Cloudinary.

## URL patterns

Both match `https://res.cloudinary.com/em-neon/<image|video>/upload/[transformations/][v<version>/]<public_id>[.<ext>]` and ignore a query string or fragment.

- Image: extension required, one of `jpg jpeg png webp gif` (lowercase). External reference `cloudinary-image-<publicId>`. URLs with a transformation segment (`c_fill,w_300/...`) do not match, so a pasted crop never becomes the canonical node; use the original or a `v<version>/` URL. (Changed 2026-12-08 after review: it applies to the sandbox on the next setup run, `neon applysetup`; it has not been applied yet.)
- Video: extension optional (`mp4 webm mov m4v ogv ogg mkv`). A URL that ends in an image extension is not a video, so the `.jpg` poster frame URL never matches. External reference `cloudinary-video-<publicId>`.
- `publicId` can contain folders (`samples/cld-sample-video`). The version and the transformations are not part of the external reference, so every URL for the same asset reuses one Neon object.
- A transformation segment is `<1-3 lowercase letters>_<value>` joined by commas (`c_fill,w_300`). A folder whose name looks like that, for example `my_folder`, would be read as a transformation. Add a `v<version>/` segment to avoid the ambiguity.
- Not matched: other clouds, `http://`, `raw` resources, signed or `authenticated` URLs.

Info URL (called by Neon through the gateway): `GET /cloudinary/resources/image/upload/<publicId>` for images and `GET /cloudinary/resources/video/upload/<publicId>?image_metadata=true` for videos. Without `image_metadata=true` the single-resource endpoint omits the video duration.

Attributes stored on a video object: `{"cloudinaryPublicId": "<publicId>", "sourceUrl": "<secure_url>"}`. The renderer plays `sourceUrl` and builds the poster from it by inserting `so_0,w_960,c_limit/` after `/upload/` and swapping the extension for `.jpg`.

## Phase 2 hook: create a `cloudinaryvideo` object from NIEx

NIEx already holds a Cloudinary upload result (`public_id`, `secure_url`, `version`, `format`). Creating the Neon object is the same call the editor panels make to import any provider URL: `PUT /contents/nodes`, multipart, with an `objectModel` part.

```http
PUT {NEON_BO_URL}/contents/nodes
neon-bo-access-key: <BO api key>
Authorization: Bearer api:<user api key>
Content-Type: multipart/form-data; boundary=...

--boundary
Content-Disposition: form-data; name="objectModel"; filename="blob"
Content-Type: application/json

{ "contentURL": "https://res.cloudinary.com/em-neon/video/upload/v1727105083/small_pnwasg.mp4",
  "creationMode": "RETURN_EXISTING",
  "workFolder": "/Convergent/News" }
--boundary--
```

- `contentURL` is the delivery URL. It must match the video pattern above. Use the `secure_url` that Cloudinary returns from the upload.
- `creationMode: "RETURN_EXISTING"` makes a repeated call for the same `public_id` return the first object instead of creating a second one (the type dedupes on the external reference).
- `workFolder` is the workfolder path. The type must be allowed in it, which is why `url/cloudinaryvideo` is in the Video Components folders. The Convergent default is `/Convergent/News`.
- The response contains `node.familyRef`. Link it into the article with the usual insert step.
- Neon fetches the info URL itself, through the gateway route (`neonBoInforUrlTemplate`), and the gateway checks the `UPLOAD` role on `PROVIDER_CLOUDINARY` for the caller.
- **Verified on demorc (2026-12-08), and it does not work with the NIEx API-key identity today.** The call above, sent with the sandbox BO key and user API key, matched the video pattern and Neon asked for `GET https://neon-bo-demorc.neon.test/cloudinary/resources/video/upload/small_pnwasg?image_metadata=true`, which is the expected info URL. The gateway then answered 403 (Directory log: `auth denied to user null to access PROVIDER_CLOUDINARY.UPLOAD`), so Neon returned `400` with `Error acquiring info from provider ... statuscode:403` (code 16326) and no object was created. The same call for a Dailymotion and a YouTube URL fails identically, so this is how provider imports behave for API-token callers in this sandbox, not a Cloudinary problem. The role itself is fine: `GET /directory/users/auth/PROVIDER_CLOUDINARY/UPLOAD` with the same keys returns 204.
- Ways forward for phase 2 (decide before building it): (a) create the object from the editor, in the user's session, with the panel helper `uploadExternalAsset(url)` in `panels/commons/NeonPanelEditor.ts` (`PUT /neon/api/contents/nodes`, same body) after NIEx returns the Cloudinary URL; this path is the one the External Sources panel already uses; (b) find out with the Neon team how a service identity should reach provider routes; (c) create the proxy object without the info fetch (not possible with the current URL types).
- The existing helper is `neonBoApi.putNode({ boundary, requestBody })` in `src/helpers/neon-bo-api-v3.js` (used by `src/images-importer.js` for image uploads, with a file part). For a proxy object there is no file part, only `objectModel`.

## Checks

```bash
node scripts/provider-checks/check-url-patterns.mjs ~/.neon/data/demorc-neon/conf/application/setup/example/Types.groovy scripts/provider-checks/fixtures/cloudinary.json
node scripts/provider-checks/check-cloudinary.mjs          # needs CLOUDINARY_* in the NIEx .env and network
node scripts/panel-checks/check-es-normalize.mjs           # existing normalisers still pass
```

`check-url-patterns.mjs` runs the Java regex in a JavaScript engine, which is why the patterns avoid `(?i)` (Java only). The Java semantics were also checked once with `java` on the same patterns (the lookahead on the video pattern and the named groups).

## Known limits

- Search uses the Cloudinary Search API free-text expression (`resource_type:image AND (word AND word)`). Words are stripped to letters, digits, `_` and `-`, and the bare words `and`, `or`, `not` are dropped.
- The panel lists audio-only uploads under Videos (Cloudinary stores them as `video` resources). They insert fine but show no poster.
- Image titles come from the public_id (or the `alt` context field in the panel), not from the asset's caption.
