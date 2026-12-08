'use strict';

// Words from an ElevenLabs character alignment. Split on whitespace; punctuation stays on the word.
function wordsFromAlignment(alignment) {
  const chars = (alignment && alignment.characters) || [];
  const starts = (alignment && alignment.character_start_times_seconds) || [];
  const ends = (alignment && alignment.character_end_times_seconds) || [];
  const words = [];
  let cur = null;
  for (let i = 0; i < chars.length; i++) {
    if (/\s/.test(chars[i])) {
      if (cur) { words.push(cur); cur = null; }
    } else if (cur) {
      cur.text += chars[i];
      cur.end = ends[i];
    } else {
      cur = { text: chars[i], start: starts[i], end: ends[i] };
    }
  }
  if (cur) words.push(cur);
  return words;
}

// Group words into min..max word caption chunks; break early after . ! ? , once min words are in.
// A short final remainder is kept as is.
function chunkCaptions(words, { min = 3, max = 5 } = {}) {
  const chunks = [];
  let cur = [];
  const flush = () => {
    if (!cur.length) return;
    const first = cur[0];
    const last = cur[cur.length - 1];
    chunks.push({ text: cur.map((w) => w.text).join(' '), start: first.start, length: last.end - first.start });
    cur = [];
  };
  for (const w of words || []) {
    cur.push(w);
    if (cur.length >= max || (cur.length >= min && /[.!?,]$/.test(w.text))) flush();
  }
  flush();
  return chunks;
}

function audioDuration(words) {
  return words && words.length ? words[words.length - 1].end : 0;
}

module.exports = { wordsFromAlignment, chunkCaptions, audioDuration };
