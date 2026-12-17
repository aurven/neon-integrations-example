'use strict';
/**
 * Timed narration for social videos: audio plus per-word timings (for captions).
 * Primary: ElevenLabs with-timestamps. On any ElevenLabs failure (or no key), falls back to
 * OpenAI TTS + Whisper word timestamps, with the timings laid back onto the script's own words.
 */
const { serviceConfig } = require('../neon-env/services.js');
const { createElevenLabsProvider } = require('./elevenlabs.js');
const { createOpenAiProvider } = require('./openai.js');
const { wordsFromAlignment } = require('../social/captions.js');

function buildProviders() {
  const el = serviceConfig('elevenlabs');
  const oa = serviceConfig('openai');
  return {
    elevenlabs: createElevenLabsProvider({ apiKey: el.apiKey, voiceId: el.voiceId, model: el.model }),
    openai: createOpenAiProvider({ apiKey: oa.apiKey, model: oa.ttsModel, voice: oa.ttsVoice }),
  };
}

const defaultLog = (m) => console.log(`[narration] ${m}`);

// Put timings onto the script's words (keeps punctuation for caption breaks).
// Same word count: 1:1. Otherwise spread over the spoken span by character length.
function alignScriptWords(script, timed, duration) {
  const words = String(script).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  if (timed.length === words.length) {
    return words.map((text, i) => ({ text, start: timed[i].start, end: timed[i].end }));
  }
  const start = timed.length ? timed[0].start : 0;
  const end = timed.length ? timed[timed.length - 1].end : duration;
  const span = Math.max(0, (end || duration || 0) - start);
  const total = words.reduce((n, w) => n + w.length, 0);
  let t = start;
  return words.map((text) => {
    const len = (text.length / total) * span;
    const w = { text, start: t, end: t + len };
    t += len;
    return w;
  });
}

async function viaOpenAi(provider, text, log) {
  const audio = await provider.synthesizeChunk(text);
  const { words: timed, duration } = await provider.transcribeWords(audio);
  log(`openai: ${text.length} chars, ${timed.length} timed words, ${duration}s`);
  return { audio, words: alignScriptWords(text, timed, duration) };
}

async function synthesizeNarration(text, { providers, log = defaultLog } = {}) {
  if (!text || !String(text).trim()) throw new Error('empty narration text');
  const set = providers || buildProviders();
  const el = set.elevenlabs;
  const oa = set.openai;

  let primaryErr;
  if (el && el.apiKey && el.configured !== false) {
    try {
      const voice = await el.synthesizeWithTimestamps(text);
      return { audio: voice.audio, words: wordsFromAlignment(voice.alignment), provider: 'elevenlabs', fellBack: false };
    } catch (err) {
      primaryErr = err;
      log(`elevenlabs failed: ${err.message}`);
    }
  } else {
    primaryErr = new Error('ElevenLabs not configured (ELEVENLABS_API_KEY missing)');
  }

  if (!oa || !oa.apiKey || oa.configured === false) throw primaryErr;
  log(`falling back to openai: ${primaryErr.message}`);
  try {
    const voice = await viaOpenAi(oa, text, log);
    return { ...voice, provider: 'openai', fellBack: true, fallbackReason: primaryErr.message };
  } catch (err) {
    log(`openai fallback failed: ${err.message}`);
    throw new Error(`Voice failed: ElevenLabs: ${primaryErr.message}; OpenAI: ${err.message}`);
  }
}

module.exports = { synthesizeNarration, alignScriptWords };
