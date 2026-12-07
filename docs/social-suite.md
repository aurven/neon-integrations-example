# Social Media Suite

## Article state (src/helpers/social/article.js)

- Neon's `GET /contents/nodes/{id}` answers 405 on the demorc sandbox, so `getArticleState` reads the node with a `/contents/search` on `nodeRef` (`<familyRef>*`, `showLoadPublishInfo`). Story text comes from `getStoryXml`.
- `live` = at least one `publishInfos[site]` entry with `liveFirstPublicationDate`.
- `url` = `url` / `liveUrl` / `publicUrl` on a live publish-info entry, else `null`. Neon publish info carries `siteName` and `sitePrimaryParentPath` but no article URL, so on the sandbox `url` is `null` until a URL source (front-office site catalog) is wired in.
- `article.imageUrl` = `<imageBase>/neon/api/contents/nodes/<imageRef>/files/lowres` for the first `web-image` of the story (`imageRef` is the `?uuid=` of its `fileref`), else `null`. The `files/lowres` rendition exists on the BO (verified); the `/neon/api` prefix is the assumed gateway form and is not yet verified from a browser.
