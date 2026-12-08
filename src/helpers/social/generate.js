'use strict';
const { generatePostContent } = require('../social-media-helper');
const { getVoice, RULES } = require('./networks.js');

// The article link is appended by composeText; any URL the model wrote itself may be invented.
const stripUrls = (t) => String(t || '').replace(/https?:\/\/\S+/gi, '').replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/gm, '').trim();

// Title for networks with a title limit (YouTube Shorts, Vimeo): the article title cut at a word boundary. Others: ''.
function videoTitle(net, article) {
  const max = RULES[net] && RULES[net].titleMaxLength;
  const title = String((article && article.title) || '').trim();
  if (!max || title.length <= max) return max ? title : '';
  const cut = title.slice(0, max);
  const at = cut.lastIndexOf(' ');
  return (at > max / 2 ? cut.slice(0, at) : cut).trim();
}

/**
 * One AI draft per network, run in parallel. A failing network lands in `errors` and does not affect the others.
 * Drafts start disabled; the editor opts networks in.
 */
async function generateDrafts({ article, articleUrl, voiceId, networks, instruction }, deps = { generate: generatePostContent }) {
  const voice = getVoice(voiceId);
  const options = { voiceInstructions: voice.instructions };
  if (instruction) options.instruction = instruction;
  const promptArticle = article ? { ...article, abstract: article.abstract || article.summary } : article;
  const settled = await Promise.allSettled(networks.map((net) => deps.generate(net, promptArticle, articleUrl, options)));
  const drafts = {};
  const errors = {};
  settled.forEach((r, i) => {
    const net = networks[i];
    if (r.status === 'fulfilled') {
      const c = r.value || {};
      const base = { enabled: false, text: stripUrls(c.text) };
      const hashtags = Array.isArray(c.hashtags) ? c.hashtags : [];
      if (RULES[net] && RULES[net].kind === 'video') {
        // Video drafts: no image (the video is the media); title only where the network has one, else ''.
        drafts[net] = { ...base, title: videoTitle(net, article), hashtags, voice: voice.id };
      } else {
        drafts[net] = { ...base, hashtags, imageUrl: (article && article.imageUrl) || null, voice: voice.id };
      }
    } else {
      errors[net] = String((r.reason && r.reason.message) || r.reason).split('\n')[0];
    }
  });
  return { drafts, errors };
}

module.exports = { generateDrafts };
