'use strict';
const cheerio = require('cheerio');

const collapse = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const paragraphs = ($, el) => $(el).find('p').map((i, p) => collapse($(p).text())).get().filter(Boolean);

/** Story XML -> { title, summary, body, imageRef }. imageRef = family ref of the first web-image in the story (fileref ?uuid=). */
function articleFromStoryXml(xml) {
  const $ = cheerio.load(String(xml || ''), { xmlMode: true });
  const story = $('story').first();
  const title = collapse(story.find('headline').first().text());
  const summary = collapse(story.find('summary').first().text());
  const body = story.children('text').map((i, t) => paragraphs($, t).join('\n\n')).get().join('\n\n');
  let imageRef = null;
  story.find('web-image[fileref]').each((i, el) => {
    const m = /[?&]uuid=([^&]+)/.exec($(el).attr('fileref') || '');
    if (m) { imageRef = decodeURIComponent(m[1]); return false; }
  });
  return { title, summary, body, imageRef };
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
  return { live: isLivePublishInfos((node && node.publishInfos) || {}), url, article };
}

module.exports = { articleFromStoryXml, getArticleState, isLivePublishInfos, imageUrlFor };
