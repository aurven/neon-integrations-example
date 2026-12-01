'use strict';
const { chunkText } = require('../podcast/spoken-text.js');
const { serviceConfig } = require('../neon-env/services.js');
const { QuotaExceededError } = require('./errors.js');
const { createElevenLabsProvider } = require('./elevenlabs.js');
const { createOpenAiProvider } = require('./openai.js');

function buildProviders() {
  const el = serviceConfig('elevenlabs');
  const oa = serviceConfig('openai');
  return {
    elevenlabs: createElevenLabsProvider({ apiKey: el.apiKey, voiceId: el.voiceId, model: el.model }),
    openai: createOpenAiProvider({ apiKey: oa.apiKey, model: oa.ttsModel, voice: oa.ttsVoice }),
  };
}

const kb = (n) => `${Math.round(n / 1024)}KB`;
const defaultLog = (m) => console.log(`[tts] ${m}`);

async function runProvider(provider, text, onProgress, log) {
  const chunks = chunkText(text, provider.maxChars);
  log(`${provider.name}: ${text.length} chars in ${chunks.length} chunk(s) (max ${provider.maxChars})`);
  const started = Date.now();
  const buffers = [];
  for (const chunk of chunks) {
    const t0 = Date.now();
    buffers.push(await provider.synthesizeChunk(chunk));
    log(`${provider.name}: chunk ${buffers.length}/${chunks.length} ${chunk.length} chars -> ${kb(buffers[buffers.length - 1].length)} in ${Date.now() - t0}ms`);
    if (onProgress) onProgress({ done: buffers.length, total: chunks.length });
  }
  const audio = Buffer.concat(buffers);
  log(`${provider.name}: audio ready ${kb(audio.length)} in ${Date.now() - started}ms`);
  return audio;
}

async function synthesize(text, { provider, providers, onProgress, log = defaultLog } = {}) {
  if (!text || !String(text).trim()) throw new Error('empty spoken text');
  const chosen = provider || process.env.TTS_PROVIDER || 'elevenlabs';
  const source = provider ? 'request' : (process.env.TTS_PROVIDER ? 'TTS_PROVIDER' : 'default');
  const set = providers || buildProviders();
  const primary = set[chosen];
  if (!primary) throw new Error(`Unknown TTS provider '${chosen}'`);
  log(`provider '${chosen}' selected (${source})`);

  let reason;
  const usable = primary.configured !== false && primary.apiKey;
  if (usable) {
    try {
      return { audio: await runProvider(primary, text, onProgress, log), provider: primary.name, fellBack: false };
    } catch (err) {
      if (!(err instanceof QuotaExceededError) || chosen !== 'elevenlabs') {
        log(`${chosen} failed: ${err.message}`);
        throw err;
      }
      reason = err.message;
    }
  } else if (chosen !== 'elevenlabs') {
    throw new Error(`TTS provider '${chosen}' is not configured`);
  } else {
    reason = 'elevenlabs not configured (ELEVENLABS_API_KEY missing)';
  }
  const fallback = set.openai;
  if (!fallback) throw new Error('No fallback TTS provider available');
  log(`falling back to openai: ${reason}`);
  return { audio: await runProvider(fallback, text, onProgress, log), provider: fallback.name, fellBack: true, fallbackReason: reason };
}

module.exports = { synthesize, QuotaExceededError };
