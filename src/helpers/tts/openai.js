'use strict';

function createOpenAiProvider({ apiKey, model, voice, fetchImpl = fetch }) {
  async function synthesizeChunk(text) {
    const res = await fetchImpl('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: model || 'gpt-4o-mini-tts', voice: voice || 'alloy', input: text, response_format: 'mp3' }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`OpenAI TTS failed: HTTP ${res.status} ${body.slice(0, 200)}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }
  // Word timings for an audio buffer (Whisper verbose_json, word granularity).
  async function transcribeWords(audio, { filename = 'narration.mp3' } = {}) {
    const form = new FormData();
    form.append('file', new Blob([audio], { type: 'audio/mpeg' }), filename);
    form.append('model', 'whisper-1');
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    const res = await fetchImpl('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`OpenAI transcription failed: HTTP ${res.status} ${body.slice(0, 200)}`);
    }
    const data = await res.json();
    return { words: (data.words || []).map((w) => ({ text: w.word, start: w.start, end: w.end })), duration: data.duration };
  }
  return { name: 'openai', maxChars: 4096, apiKey, configured: Boolean(apiKey), synthesizeChunk, transcribeWords };
}

module.exports = { createOpenAiProvider };
