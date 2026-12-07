'use strict';
const { NETWORKS } = require('./metadata.js');
const VOICES = require('../../../config/social-voices.json');

const SPEC = {
  bluesky: { displayName: 'Bluesky', maxLength: 300, requiresImage: false },
  twitter: { displayName: 'X', maxLength: 280, requiresImage: false },
  threads: { displayName: 'Threads', maxLength: 500, requiresImage: false },
  instagram: { displayName: 'Instagram', maxLength: 2200, requiresImage: true },
  facebook: { displayName: 'Facebook', maxLength: 63206, requiresImage: false },
  linkedin: { displayName: 'LinkedIn', maxLength: 3000, requiresImage: false }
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
  if (articleUrl && !text.includes(articleUrl)) out += (out ? '\n' : '') + articleUrl;
  return out;
}

function validateDraft(net, draft, articleUrl = null) {
  const rule = RULES[net];
  const errors = [];
  if (!String((draft && draft.text) || '').trim()) errors.push('EMPTY');
  if (rule && composeText(net, draft, articleUrl).length > rule.maxLength) errors.push('TOO_LONG');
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
