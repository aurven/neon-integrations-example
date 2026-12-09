'use strict';
const { QuotaExceededError } = require('./errors.js');

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_TRIES = 3;
// Premade voice (George), usable via the API on the free plan with eleven_multilingual_v2
// (Rachel 21m00Tcm4TlvDq8ikWAM is now refused as a library voice); override with ELEVENLABS_VOICE_ID.
const DEFAULT_VOICE_ID = 'JBFqnCBsd6RMkjVDRZzb';

// eleven_multilingual_v2 accepts up to 10,000 chars per request (ElevenLabs models docs)
function createElevenLabsProvider({ apiKey, voiceId: voiceIdOption, model, fetchImpl = fetch, sleep = defaultSleep }) {
  const voiceId = voiceIdOption || DEFAULT_VOICE_ID;
  const modelId = model || 'eleven_multilingual_v2';
  // POST to a text-to-speech endpoint with shared retry (429) and quota handling; returns the ok response.
  async function request(pathSuffix, text, accept) {
    for (let attempt = 1; ; attempt++) {
      const res = await fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}${pathSuffix}`, {
        method: 'POST',
        headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: accept },
        body: JSON.stringify({ text, model_id: modelId }),
      });
      if (res.ok) return res;
      const body = await res.text().catch(() => '');
      if ((res.status === 401 || res.status === 402 || res.status === 429) && body.includes('quota_exceeded')) {
        throw new QuotaExceededError(`ElevenLabs quota exceeded (HTTP ${res.status})`);
      }
      if (res.status === 402) {
        // Not a quota problem (e.g. paid_plan_required: library voices need a paid plan): no OpenAI fallback, say why.
        const detail = detailOf(body);
        const err = new Error(`ElevenLabs voice ${voiceId} needs a paid plan (HTTP 402 ${detail.code || 'payment_required'}): ${detail.message || body.slice(0, 200)}`);
        err.code = detail.code || 'payment_required';
        err.status = 402;
        throw err;
      }
      if (res.status === 429 && attempt < MAX_TRIES) {
        await sleep(1000 * 2 ** (attempt - 1));
        continue;
      }
      throw new Error(`ElevenLabs TTS failed: HTTP ${res.status} ${body.slice(0, 200)}`);
    }
  }
  async function synthesizeChunk(text) {
    const res = await request('', text, 'audio/mpeg');
    return Buffer.from(await res.arrayBuffer());
  }
  // Voice + per-character timings (used to time burned-in video captions).
  async function synthesizeWithTimestamps(text) {
    const res = await request('/with-timestamps', text, 'application/json');
    const data = JSON.parse(await res.text());
    return { audio: Buffer.from(data.audio_base64 || '', 'base64'), alignment: data.alignment };
  }
  return { name: 'elevenlabs', maxChars: 10000, apiKey, configured: Boolean(apiKey), synthesizeChunk, synthesizeWithTimestamps };
}

function detailOf(body) {
  try {
    const d = JSON.parse(body).detail;
    return d && typeof d === 'object' ? d : { message: typeof d === 'string' ? d : undefined };
  } catch { return {}; }
}

module.exports = { createElevenLabsProvider };
