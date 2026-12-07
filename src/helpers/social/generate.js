'use strict';
const { generatePostContent } = require('../social-media-helper');
const { getVoice } = require('./networks.js');

// The article link is appended by composeText; any URL the model wrote itself may be invented.
const stripUrls = (t) => String(t || '').replace(/https?:\/\/\S+/gi, '').replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/gm, '').trim();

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
      drafts[net] = {
        enabled: false,
        text: stripUrls(c.text),
        hashtags: Array.isArray(c.hashtags) ? c.hashtags : [],
        imageUrl: (article && article.imageUrl) || null,
        voice: voice.id
      };
    } else {
      errors[net] = String((r.reason && r.reason.message) || r.reason).split('\n')[0];
    }
  });
  return { drafts, errors };
}

module.exports = { generateDrafts };
