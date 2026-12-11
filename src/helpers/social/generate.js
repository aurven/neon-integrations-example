'use strict';
const { generatePostContent } = require('../social-media-helper');
const { getVoice, RULES, composeText } = require('./networks.js');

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

const TARGET_RATIO = 0.85;
const ELLIPSIS = '…';

/**
 * Characters left for text + hashtags once composeText adds its fixed parts: the link line ("\n" + URL, text networks
 * only) and the blank line between text and hashtags. The model is held to this, not to the raw network limit.
 */
function textBudget(net, articleUrl) {
  const rule = RULES[net];
  const link = articleUrl && rule.kind !== 'video' ? articleUrl.length + 1 : 0;
  return Math.max(0, rule.maxLength - link - 2);
}

const fits = (net, draft, articleUrl) => composeText(net, draft, articleUrl).length <= RULES[net].maxLength;

/** Last resort so a draft never comes back over the limit: drop hashtags from the end, then cut the text at a word. */
function fitToLimit(net, draft, articleUrl) {
  const out = { ...draft, hashtags: [...(draft.hashtags || [])] };
  while (!fits(net, out, articleUrl) && out.hashtags.length) out.hashtags.pop();
  if (fits(net, out, articleUrl)) return out;
  const overflow = composeText(net, out, articleUrl).length - RULES[net].maxLength;
  const keep = Math.max(0, out.text.length - overflow - ELLIPSIS.length);
  let cut = out.text.slice(0, keep);
  const space = cut.lastIndexOf(' ');
  if (space > keep / 2) cut = cut.slice(0, space);
  out.text = cut.replace(/[\s,;:.\-–—]+$/, '') + ELLIPSIS;
  return out;
}

/** One draft for one network: budgeted prompt, one shorter retry when over the limit, then a hard fit. */
async function draftFor(net, article, articleUrl, options, generate) {
  const maxChars = textBudget(net, articleUrl);
  const opts = { ...options, maxChars, targetChars: Math.floor(maxChars * TARGET_RATIO) };
  const shape = (c) => ({ text: stripUrls(c && c.text), hashtags: Array.isArray(c && c.hashtags) ? c.hashtags : [] });
  let draft = shape(await generate(net, article, articleUrl, opts));
  if (fits(net, draft, articleUrl)) return draft;
  const used = composeText(net, draft, articleUrl).length - (RULES[net].maxLength - maxChars);
  const retry = `Your previous draft used about ${used} characters for text and hashtags; the hard limit is ${maxChars}. `
    + `Write a clearly shorter one, about ${opts.targetChars} characters in total, with fewer hashtags if needed.`;
  try {
    const second = shape(await generate(net, article, articleUrl, { ...opts, instruction: [options.instruction, retry].filter(Boolean).join('\n') }));
    if (fits(net, second, articleUrl)) return second;
    draft = composeText(net, second, articleUrl).length < composeText(net, draft, articleUrl).length ? second : draft;
  } catch (err) {
    console.log(`[social] ${net}: shorter retry failed (${(err && err.message) || err}), trimming the first draft`);
  }
  return fitToLimit(net, draft, articleUrl);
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
  const settled = await Promise.allSettled(networks.map((net) => draftFor(net, promptArticle, articleUrl, options, deps.generate)));
  const drafts = {};
  const errors = {};
  settled.forEach((r, i) => {
    const net = networks[i];
    if (r.status === 'fulfilled') {
      const c = r.value;
      const base = { enabled: false, text: c.text };
      const hashtags = c.hashtags;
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

module.exports = { generateDrafts, textBudget, fitToLimit };
