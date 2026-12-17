'use strict';
const cheerio = require('cheerio');

const collapse = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const paragraphs = ($, el) => $(el).find('p').map((i, p) => collapse($(p).text())).get().filter(Boolean);

const uuidOf = (fileref) => {
  const m = /[?&]uuid=([^&]+)/.exec(fileref || '');
  return m ? decodeURIComponent(m[1]) : null;
};

/**
 * Every picture in the content, story first then the rest of the doc (teaser), in document order:
 * [{ ref, caption }]. One web-image-group holds several crops of the same uuid; a uuid is listed once.
 */
function contentImages($) {
  const seen = new Set();
  const images = [];
  const scopes = [$('story').first(), $.root()];
  for (const scope of scopes) {
    scope.find('web-image[fileref]').each((i, el) => {
      const ref = uuidOf($(el).attr('fileref'));
      if (!ref || seen.has(ref)) return;
      seen.add(ref);
      const group = $(el).closest('web-image-group');
      const caption = group.length ? collapse(group.find('web-image-caption caption').first().text()) : '';
      images.push({ ref, caption });
    });
  }
  return images;
}

/**
 * Crop box of a Neon soft crop, as fractions (0..1) of the full image, or null.
 * tmx = "<thumbW> <thumbH> <cropW> <cropH>": the editor shows the image at thumbW x thumbH, scales it by
 * xtransform's scale and shifts it by its translate; the crop frame is cropW x cropH at the origin.
 */
function cropBox(tmx, xtransform) {
  const t = String(tmx || '').trim().split(/\s+/).map(Number);
  if (t.length < 4 || t.some((n) => !(n > 0))) return null;
  const [tw, th, cw, ch] = t;
  const sm = /scale\(\s*([-\d.]+)/.exec(xtransform || '');
  const tr = /translate\(\s*([-\d.]+)[\s,]+([-\d.]+)/.exec(xtransform || '');
  const s = sm ? Number(sm[1]) : 1;
  if (!(s > 0)) return null;
  const tx = tr ? Number(tr[1]) : 0;
  const ty = tr ? Number(tr[2]) : 0;
  const clamp = (n) => Math.min(1, Math.max(0, n));
  const x = clamp(-tx / s / tw);
  const y = clamp(-ty / s / th);
  const w = Math.min(1 - x, cw / s / tw);
  const h = Math.min(1 - y, ch / s / th);
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** Story XML -> { title, summary, body, imageRef, imageCrop, images }. imageCrop = the main image's Portrait crop box, or null. imageRef = family ref of the first image (fileref ?uuid=). */
function articleFromStoryXml(xml) {
  const $ = cheerio.load(String(xml || ''), { xmlMode: true });
  const story = $('story').first();
  const title = collapse(story.find('headline').first().text());
  const summary = collapse(story.find('summary').first().text());
  const body = story.children('text').map((i, t) => paragraphs($, t).join('\n\n')).get().join('\n\n');
  const images = contentImages($);
  let imageRef = null;
  let first = null;
  story.find('web-image[fileref]').each((i, el) => {
    const ref = uuidOf($(el).attr('fileref'));
    if (ref) { imageRef = ref; first = el; return false; }
  });
  let imageCrop = null;
  if (first) {
    const group = $(first).closest('web-image-group');
    const portrait = (group.length ? group : $(first).parent()).find('web-image[fileref]')
      .filter((i, el) => /^portrait$/i.test($(el).attr('softCrop') || '') && uuidOf($(el).attr('fileref')) === imageRef).first();
    if (portrait.length) imageCrop = cropBox(portrait.attr('tmx'), portrait.attr('xtransform'));
  }
  return { title, summary, body, imageRef, imageCrop, images };
}

// Browser-loadable rendition through the Neon core API (same /neon/api prefix as the gateway). `base` prefixes it when absolute is needed.
function imageUrlFor(imageRef, base = '') {
  return imageRef ? `${String(base).replace(/\/+$/, '')}/neon/api/contents/nodes/${imageRef}/files/lowres` : null;
}

/**
 * Live from Neon publish infos (search-index independent): any entry with a live publication date,
 * live user or a positive liveTsVersion. A staged-only entry (stageTs set, liveTsVersion -10) is not live.
 */
function isLivePublishInfos(publishInfos) {
  return Object.values(publishInfos || {}).some((i) => i && (
    i.livePublicationDate || i.liveFirstPublicationDate || i.liveUserRef || Number(i.liveTsVersion) > 0));
}

// GET /contents/nodes/{id} answers 405 on Neon, so the node comes from a search on its ref.
async function fetchNode(neon, familyRef) {
  const body = {
    queryStatement: { bool: { and: [{ type: 'match', path: 'nodeRef', match: `${familyRef}*` }] } },
    variables: { domain: ['editorial'] },
    options: { showLoadPublishInfo: true }
  };
  const res = await neon.searchContents(body, 1, 1);
  return (res && res.nodes && res.nodes[0]) || null;
}

/**
 * live = at least one site has a live publication. url = a URL found in that site's publish info
 * (url/liveUrl/publicUrl), else null: Neon's publish info carries siteName + path but no article URL.
 */
async function getArticleState(neon, familyRef, { imageBase = '' } = {}) {
  const [node, xml] = await Promise.all([fetchNode(neon, familyRef), neon.getStoryXml(familyRef)]);
  const liveInfos = Object.values((node && node.publishInfos) || {})
    .filter((i) => isLivePublishInfos({ i }));
  const url = liveInfos.map((i) => i.url || i.liveUrl || i.publicUrl).find(Boolean) || null;
  const { imageRef, ...article } = articleFromStoryXml(xml);
  article.imageRef = imageRef;
  article.imageUrl = imageUrlFor(imageRef, imageBase);
  article.images = (article.images || []).map((img) => ({ ...img, url: imageUrlFor(img.ref, imageBase) }));
  return { live: isLivePublishInfos((node && node.publishInfos) || {}), url, article };
}

module.exports = { articleFromStoryXml, cropBox, getArticleState, isLivePublishInfos, imageUrlFor };
