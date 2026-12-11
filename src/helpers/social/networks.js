'use strict';
const { NETWORKS } = require('./metadata.js');
const VOICES = require('./voices.json');

const SPEC = {
  bluesky: { displayName: 'Bluesky', maxLength: 300, kind: 'text', requiresImage: false, supportsImage: true },
  twitter: { displayName: 'X', maxLength: 280, kind: 'text', requiresImage: false, supportsImage: true },
  threads: { displayName: 'Threads', maxLength: 500, kind: 'text', requiresImage: false, supportsImage: true },
  instagram: { displayName: 'Instagram', maxLength: 2200, kind: 'text', requiresImage: true, supportsImage: true },
  facebook: { displayName: 'Facebook', maxLength: 63206, kind: 'text', requiresImage: false, supportsImage: true },
  linkedin: { displayName: 'LinkedIn', maxLength: 3000, kind: 'text', requiresImage: false, supportsImage: true },
  tiktok: { displayName: 'TikTok', maxLength: 2200, kind: 'video', requiresImage: false, supportsImage: false },
  youtubeshorts: { displayName: 'YouTube Shorts', maxLength: 5000, titleMaxLength: 100, kind: 'video', requiresImage: false, supportsImage: false },
  reels: { displayName: 'Instagram Reels', maxLength: 2200, kind: 'video', requiresImage: false, supportsImage: false },
  vimeo: { displayName: 'Vimeo', maxLength: 5000, titleMaxLength: 128, kind: 'video', requiresImage: false, supportsImage: false }
};

// Same order as metadata NETWORKS.
const RULES = Object.fromEntries(NETWORKS.map((n) => [n, SPEC[n]]));

/** text, blank line, "#tag ..." line, then the article URL on its own line unless already in the text. */
function composeText(net, draft, articleUrl) {
  const text = String((draft && draft.text) || '').trim();
  const tags = ((draft && draft.hashtags) || [])
    .map((t) => String(t).trim().replace(/^#+/, ''))
    .filter(Boolean)
    .map((t) => `#${t}`);
  let out = text;
  if (tags.length) out += (out ? '\n\n' : '') + tags.join(' ');
  if (articleUrl && !(RULES[net] && RULES[net].kind === 'video') && !text.includes(articleUrl)) out += (out ? '\n' : '') + articleUrl;
  return out;
}

function validateDraft(net, draft, articleUrl = null) {
  const rule = RULES[net];
  const errors = [];
  if (!String((draft && draft.text) || '').trim()) errors.push('EMPTY');
  if (rule && composeText(net, draft, articleUrl).length > rule.maxLength) errors.push('TOO_LONG');
  if (rule && rule.titleMaxLength && String((draft && draft.title) || '').length > rule.titleMaxLength) errors.push('TITLE_TOO_LONG');
  if (rule && rule.requiresImage && !(draft && draft.imageUrl)) errors.push('IMAGE_REQUIRED');
  return { ok: errors.length === 0, errors };
}

function listVoices() {
  return VOICES.map(({ id, label, description }) => ({ id, label, description }));
}

function getVoice(id) {
  return VOICES.find((v) => v.id === id) || VOICES.find((v) => v.id === 'newsroom');
}

module.exports = { RULES, composeText, validateDraft, listVoices, getVoice };
