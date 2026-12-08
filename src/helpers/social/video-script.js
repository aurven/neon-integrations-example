'use strict';
const { generateJson: defaultGenerateJson } = require('../social-media-helper');
const { getVoice } = require('./networks.js');

const MAX_WORDS = 110;
const MAX_CHARS = 900;
const MIN_BEATS = 3;
const MAX_BEATS = 5;
const BODY_LIMIT = 6000;

const stripUrls = (t) => String(t || '').replace(/https?:\/\/\S+/gi, '').replace(/[ \t]{2,}/g, ' ').trim();
const words = (t) => String(t).trim().split(/\s+/).filter(Boolean).length;

/** Returns a list of problems; empty means the script is usable. */
function validateVideoScript(obj) {
  if (!obj || typeof obj !== 'object') return ['Script is not an object'];
  const problems = [];
  if (typeof obj.script !== 'string' || !obj.script.trim()) {
    problems.push('Missing script text');
  } else {
    if (words(obj.script) > MAX_WORDS) problems.push(`Script has more than ${MAX_WORDS} words`);
    if (obj.script.length > MAX_CHARS) problems.push(`Script has more than ${MAX_CHARS} characters`);
  }
  if (typeof obj.title !== 'string' || !obj.title.trim()) problems.push('Missing title');
  const beats = obj.beats;
  if (!Array.isArray(beats) || beats.length < MIN_BEATS || beats.length > MAX_BEATS) {
    problems.push(`Need ${MIN_BEATS} to ${MAX_BEATS} beats`);
  } else {
    beats.forEach((b, i) => {
      if (!b || typeof b.text !== 'string' || !b.text.trim()) problems.push(`Beat ${i + 1} has no text`);
      if (!b || !Array.isArray(b.keywords) || !b.keywords.some((k) => typeof k === 'string' && k.trim())) problems.push(`Beat ${i + 1} has no keywords`);
    });
  }
  return problems;
}

function buildPrompt({ article, voice, outletName }) {
  const body = String(article.body || '').slice(0, BODY_LIMIT);
  return [
    `Write a voice-over script for a 30 to 45 second vertical news video${outletName ? ` for ${outletName}` : ''}.`,
    `Tone: ${voice.instructions}`,
    '',
    'Rules:',
    `- At most ${MAX_WORDS} words and ${MAX_CHARS} characters in total.`,
    '- Open with a hook line and finish with a short closing line.',
    '- Stay faithful to the article; invent nothing.',
    '- No URLs anywhere.',
    `- Split the script into ${MIN_BEATS} to ${MAX_BEATS} beats. Each beat has the text it covers and 1 to 3 short stock-footage search keywords in English.`,
    '',
    'Reply with strict JSON only, in this shape:',
    '{"script": "full voice-over text", "beats": [{"text": "...", "keywords": ["..."]}], "title": "short on-screen title"}',
    '',
    `Article title: ${article.title || ''}`,
    `Abstract: ${article.abstract || article.summary || ''}`,
    `Body: ${body}`
  ].join('\n');
}

function clean(obj) {
  return {
    script: stripUrls(obj.script),
    beats: obj.beats.map((b) => ({ text: stripUrls(b.text), keywords: b.keywords.map((k) => String(k).trim()).filter(Boolean) })),
    title: stripUrls(obj.title)
  };
}

/**
 * Ask the model for a video script. A parse failure, a provider failure or an invalid script
 * each earn one retry; a second failure throws 'Script generation failed'.
 * @returns {Promise<{script: string, beats: {text: string, keywords: string[]}[], title: string}>}
 */
async function generateVideoScript({ article, voiceId, outletName }, deps = { generateJson: defaultGenerateJson }) {
  const prompt = buildPrompt({ article: article || {}, voice: getVoice(voiceId), outletName });
  let lastError = 'unknown';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await deps.generateJson(prompt, { maxTokens: 1024 });
      const problems = validateVideoScript(raw);
      if (!problems.length) {
        const out = clean(raw);
        const after = validateVideoScript(out);
        if (!after.length) return out;
        problems.push(...after);
      }
      lastError = problems.join('; ');
    } catch (e) {
      lastError = e.message;
    }
  }
  throw new Error(`Script generation failed: ${lastError}`);
}

module.exports = { generateVideoScript, validateVideoScript, MAX_WORDS, MAX_CHARS, MIN_BEATS, MAX_BEATS };
