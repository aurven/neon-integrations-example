'use strict';
/**
 * Visuals picker for the social video: main image (zoom) + up to MAX_CLIPS Pexels portrait clips,
 * laid back to back over [CARD_SEC, durationSec - CARD_SEC] (the title and end cards own the rest).
 */
const pexels = require('../../connectors/pexels-connector');
const { CARD_SEC } = require('../../connectors/shotstack-connector');

const MAX_CLIPS = 4;
const TARGET_WIDTH = 1080;
const NO_VISUALS = 'No visuals found: add a main image';

const round3 = (n) => Math.round(n * 1000) / 1000;

async function defaultSearchVideos(query) {
  return pexels.getVideos(encodeURIComponent(query));
}

/** Best file of a Pexels video: portrait mp4, width closest to 1080. Null when none is portrait mp4. */
function pickFile(video) {
  const files = ((video && video.video_files) || []).filter((f) => f && f.link && f.height > f.width && (!f.file_type || f.file_type === 'video/mp4'));
  if (!files.length) return null;
  return files.slice().sort((a, b) => Math.abs(a.width - TARGET_WIDTH) - Math.abs(b.width - TARGET_WIDTH))[0];
}

async function findClip(keywords, used, searchVideos) {
  // Full keyword list first, then the first keyword alone (broad queries often return nothing).
  const queries = [keywords.join(' ')];
  if (keywords.length > 1) queries.push(keywords[0]);
  for (const q of queries) {
    let res;
    try { res = await searchVideos(q); } catch { continue; }
    for (const v of (res && res.videos) || []) {
      if (used.has(v.id)) continue;
      const file = pickFile(v);
      if (file) { used.add(v.id); return file.link; }
    }
  }
  return null;
}

/**
 * @returns {Promise<{type:'image'|'video', src:string, start:number, length:number}[]>}
 * The image (if any) comes first, then clips in beat order; the span is split equally.
 */
async function pickVisuals({ imageUrl, beats = [], durationSec } = {}, deps = {}) {
  const searchVideos = deps.searchVideos || defaultSearchVideos;
  const used = new Set();
  const sources = [];
  if (imageUrl) sources.push({ type: 'image', src: imageUrl });
  let clips = 0;
  for (const beat of beats) {
    if (clips >= MAX_CLIPS) break;
    const keywords = ((beat && beat.keywords) || []).map((k) => String(k).trim()).filter(Boolean);
    if (!keywords.length) continue;
    const src = await findClip(keywords, used, searchVideos);
    if (src) { sources.push({ type: 'video', src }); clips++; }
  }
  if (!sources.length) throw new Error(NO_VISUALS);
  const from = CARD_SEC;
  const span = Math.max(0, durationSec - 2 * CARD_SEC);
  const seg = span / sources.length;
  return sources.map((s, i) => {
    const start = round3(from + i * seg);
    const end = round3(from + (i + 1) * seg);
    return { ...s, start, length: round3(end - start) };
  });
}

module.exports = { pickVisuals, pickFile, MAX_CLIPS, NO_VISUALS };
