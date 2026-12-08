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

const SEARCH_TIMEOUT_MS = 15000;
const IMAGE_EFFECTS = ['zoomIn', 'slideLeft', 'zoomOut', 'slideRight'];

// pexels.getVideos has no timeout of its own: race it so a hung request cannot stall the render job.
function defaultSearchVideos(query) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Pexels search timed out after ${SEARCH_TIMEOUT_MS / 1000}s`)), SEARCH_TIMEOUT_MS); });
  return Promise.race([pexels.getVideos(encodeURIComponent(query)), timeout]).finally(() => clearTimeout(timer));
}

/** Best file of a Pexels video: portrait mp4, width closest to 1080. Null when none is portrait mp4. */
function pickFile(video) {
  const files = ((video && video.video_files) || []).filter((f) => f && f.link && f.height > f.width && (!f.file_type || f.file_type === 'video/mp4'));
  if (!files.length) return null;
  return files.slice().sort((a, b) => Math.abs(a.width - TARGET_WIDTH) - Math.abs(b.width - TARGET_WIDTH))[0];
}

async function findClip(keywords, used, searchVideos, minDuration, onError) {
  // Full keyword list first, then the first keyword alone (broad queries often return nothing).
  const queries = [keywords.join(' ')];
  if (keywords.length > 1) queries.push(keywords[0]);
  for (const q of queries) {
    let res;
    try { res = await searchVideos(q); } catch (err) { if (onError) onError(err); continue; }
    const usable = [];
    for (const v of (res && res.videos) || []) {
      if (used.has(v.id)) continue;
      const file = pickFile(v);
      if (file) usable.push({ id: v.id, link: file.link, duration: Number(v.duration) > 0 ? Number(v.duration) : 0 });
    }
    if (!usable.length) continue;
    // Prefer the first clip long enough for its segment (missing duration counts as long enough);
    // otherwise the longest, so the fewest repeats are needed.
    const best = usable.find((c) => !c.duration || c.duration >= minDuration)
      || usable.reduce((a, c) => (c.duration > a.duration ? c : a));
    used.add(best.id);
    return best;
  }
  return null;
}

/**
 * @returns {Promise<{type:'image'|'video', src:string, start:number, length:number}[]>}
 * The image (if any) comes first, then clips in beat order; the span is split equally.
 * A clip shorter than its segment is repeated back to back (each entry <= clip duration).
 */
async function pickVisuals({ imageUrl, beats = [], durationSec } = {}, deps = {}) {
  const searchVideos = deps.searchVideos || defaultSearchVideos;
  const used = new Set();
  let logged = false;
  const onError = (err) => {
    if (logged) return;
    logged = true;
    console.warn(`[video-visuals] Pexels search failed: ${String((err && err.message) || err).split('\n')[0].slice(0, 200)}`);
  };
  const sources = [];
  if (imageUrl) sources.push({ type: 'image', src: imageUrl });
  const from = CARD_SEC;
  const span = Math.max(0, durationSec - 2 * CARD_SEC);
  // Estimated segment length used to prefer long-enough clips: span / expected number of sources.
  const searchable = beats.filter((b) => b && (b.keywords || []).some((k) => String(k).trim()));
  const expected = (imageUrl ? 1 : 0) + Math.min(MAX_CLIPS, searchable.length);
  const estSeg = expected ? span / expected : span;
  let clips = 0;
  for (const beat of beats) {
    if (clips >= MAX_CLIPS) break;
    const keywords = ((beat && beat.keywords) || []).map((k) => String(k).trim()).filter(Boolean);
    if (!keywords.length) continue;
    const clip = await findClip(keywords, used, searchVideos, estSeg, onError);
    if (clip) { sources.push({ type: 'video', src: clip.link, duration: clip.duration }); clips++; }
  }
  if (!sources.length) throw new Error(NO_VISUALS);
  // A lone image would sit static for the whole video: cut it into consecutive sub-clips with alternating effects.
  if (sources.length === 1 && sources[0].type === 'image' && span > 0) {
    const n = IMAGE_EFFECTS.length;
    const only = [];
    for (let i = 0; i < n; i++) {
      const start = round3(from + (span * i) / n);
      const end = round3(from + (span * (i + 1)) / n);
      only.push({ type: 'image', src: sources[0].src, start, length: round3(end - start), effect: IMAGE_EFFECTS[i] });
    }
    return only;
  }
  const seg = span / sources.length;
  const out = [];
  sources.forEach((s, i) => {
    const segStart = from + i * seg;
    const reps = s.type === 'video' && s.duration > 0 ? Math.max(1, Math.ceil(seg / s.duration - 1e-9)) : 1;
    const step = seg / reps;
    for (let r = 0; r < reps; r++) {
      const start = round3(segStart + r * step);
      const end = round3(segStart + (r + 1) * step);
      out.push({ type: s.type, src: s.src, start, length: round3(end - start) });
    }
  });
  return out;
}

module.exports = { pickVisuals, pickFile, MAX_CLIPS, NO_VISUALS };
