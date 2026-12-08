'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pickVisuals, pickFile } = require('../../src/helpers/social/video-visuals.js');
const { CARD_SEC } = require('../../src/connectors/shotstack-connector.js');

const vid = (id, files) => ({ id, duration: 120, video_files: files });
const f = (link, width, height, file_type = 'video/mp4') => ({ link, width, height, file_type });
const beats = [
  { text: 'a', keywords: ['rome metro', 'train'] },
  { text: 'b', keywords: ['colosseum'] },
  { text: 'c', keywords: ['commuters'] },
  { text: 'd', keywords: ['station'] },
  { text: 'e', keywords: ['extra'] },
];
const byQuery = (map) => async (q) => {
  const r = map[q];
  if (r instanceof Error) throw r;
  return { videos: r || [] };
};
const noGaps = (list, dur) => {
  assert.equal(list[0].start, CARD_SEC);
  for (let i = 1; i < list.length; i++) assert.equal(Math.round((list[i - 1].start + list[i - 1].length) * 1000), Math.round(list[i].start * 1000));
  const last = list[list.length - 1];
  assert.equal(Math.round((last.start + last.length) * 1000), Math.round((dur - CARD_SEC) * 1000));
};

test('image + 3 clips cover the timeline with no gaps', async () => {
  const searchVideos = byQuery({
    'rome metro train': [vid(1, [f('https://v/1.mp4', 1080, 1920)])],
    colosseum: [vid(2, [f('https://v/2.mp4', 1080, 1920)])],
    commuters: [vid(3, [f('https://v/3.mp4', 1080, 1920)])],
  });
  const out = await pickVisuals({ imageUrl: 'https://i/m.jpg', beats: beats.slice(0, 3), durationSec: 35 }, { searchVideos });
  assert.deepEqual(out.map((o) => o.type), ['image', 'video', 'video', 'video']);
  assert.equal(out[0].src, 'https://i/m.jpg');
  noGaps(out, 35);
});

test('no image: clips only, at most 4', async () => {
  const searchVideos = async (q) => ({ videos: [vid(q, [f(`https://v/${q}.mp4`, 1080, 1920)])] });
  const out = await pickVisuals({ beats, durationSec: 40 }, { searchVideos });
  assert.equal(out.length, 4);
  assert.ok(out.every((o) => o.type === 'video'));
  noGaps(out, 40);
});

test('no image and no clips: throws exact message', async () => {
  await assert.rejects(() => pickVisuals({ beats, durationSec: 40 }, { searchVideos: byQuery({}) }), { message: 'No visuals found: add a main image' });
});

test('Pexels error on one beat: that beat skipped, others used', async () => {
  const searchVideos = byQuery({
    'rome metro train': new Error('Pexels API error: 500'),
    train: new Error('Pexels API error: 500'),
    colosseum: [vid(2, [f('https://v/2.mp4', 1080, 1920)])],
    commuters: [vid(3, [f('https://v/3.mp4', 1080, 1920)])],
  });
  const out = await pickVisuals({ beats: beats.slice(0, 3), durationSec: 30 }, { searchVideos });
  assert.deepEqual(out.map((o) => o.src), ['https://v/2.mp4', 'https://v/3.mp4']);
  noGaps(out, 30);
});

test('does not reuse a video; falls back to first keyword; image only still works', async () => {
  const same = vid(9, [f('https://v/9.mp4', 1080, 1920)]);
  const searchVideos = byQuery({ 'rome metro train': [], 'rome metro': [same], colosseum: [same] });
  const out = await pickVisuals({ imageUrl: 'https://i/m.jpg', beats: beats.slice(0, 2), durationSec: 30 }, { searchVideos });
  assert.deepEqual(out.map((o) => o.src), ['https://i/m.jpg', 'https://v/9.mp4']);
  const only = await pickVisuals({ imageUrl: 'https://i/m.jpg', beats, durationSec: 30 }, { searchVideos: byQuery({}) });
  assert.equal(only.length, 4);
  assert.equal(only.reduce((a, o) => a + o.length, 0), 25);
});

test('pickFile prefers portrait mp4 closest to 1080 wide', () => {
  const v = vid(1, [f('land', 1920, 1080), f('webm', 1080, 1920, 'video/webm'), f('p720', 720, 1280), f('p1080', 1080, 1920), f('p2160', 2160, 3840)]);
  assert.equal(pickFile(v).link, 'p1080');
  assert.equal(pickFile(vid(2, [f('land', 1920, 1080)])), null);
});

test('default searchVideos url-encodes the query', async () => {
  const pexels = require('../../src/connectors/pexels-connector.js');
  const orig = pexels.getVideos;
  const seen = [];
  pexels.getVideos = async (q) => { seen.push(q); return { videos: [] }; };
  try { await pickVisuals({ imageUrl: 'x', beats: [{ text: 'a', keywords: ['rome & metro'] }], durationSec: 30 }); }
  finally { pexels.getVideos = orig; }
  assert.deepEqual(seen, ['rome%20%26%20metro']);
});

test('a clip shorter than its segment is repeated back to back, gapless, each entry <= clip duration', async () => {
  const searchVideos = async () => ({ videos: [{ id: 1, duration: 10, video_files: [f('https://v/1.mp4', 1080, 1920)] }] });
  const out = await pickVisuals({ beats: beats.slice(0, 1), durationSec: 45 }, { searchVideos });
  assert.ok(out.length >= 4);
  assert.ok(out.every((o) => o.type === 'video' && o.src === 'https://v/1.mp4' && o.length <= 10 && o.length > 0));
  noGaps(out, 45);
});

test('a longer candidate is preferred over a shorter one for the same beat', async () => {
  const searchVideos = async () => ({
    videos: [
      { id: 1, duration: 8, video_files: [f('https://v/short.mp4', 1080, 1920)] },
      { id: 2, duration: 60, video_files: [f('https://v/long.mp4', 1080, 1920)] },
    ],
  });
  const out = await pickVisuals({ beats: beats.slice(0, 1), durationSec: 45 }, { searchVideos });
  assert.deepEqual(out.map((o) => o.src), ['https://v/long.mp4']);
});

test('image only: split into 4 gapless sub-clips with alternating effects', async () => {
  const out = await pickVisuals({ imageUrl: 'https://i/m.jpg', beats, durationSec: 30 }, { searchVideos: byQuery({}) });
  assert.equal(out.length, 4);
  assert.deepEqual(out.map((o) => o.effect), ['zoomIn', 'slideLeft', 'zoomOut', 'slideRight']);
  assert.ok(out.every((o) => o.type === 'image' && o.src === 'https://i/m.jpg'));
  noGaps(out, 30);
});

test('image + clips: the image stays a single clip', async () => {
  const searchVideos = byQuery({ colosseum: [vid(2, [f('https://v/2.mp4', 1080, 1920)])] });
  const out = await pickVisuals({ imageUrl: 'https://i/m.jpg', beats: beats.slice(1, 2), durationSec: 30 }, { searchVideos });
  assert.deepEqual(out.map((o) => o.type), ['image', 'video']);
});

test('logs the first Pexels error once per call, no secrets', async () => {
  const lines = [];
  const orig = console.warn;
  console.warn = (...a) => lines.push(a.join(' '));
  try {
    await pickVisuals({ imageUrl: 'x', beats: beats.slice(0, 3), durationSec: 30 }, { searchVideos: byQuery({ 'rome metro train': new Error('Pexels 429'), 'rome metro': new Error('Pexels 429'), colosseum: new Error('Pexels 429') }) });
  } finally { console.warn = orig; }
  assert.equal(lines.length, 1);
  assert.match(lines[0], /Pexels 429/);
});

test('default searchVideos times out (15 s) and is treated as an error for the beat', async () => {
  const pexels = require('../../src/connectors/pexels-connector.js');
  const orig = pexels.getVideos;
  const origWarn = console.warn;
  const lines = [];
  console.warn = (...a) => lines.push(a.join(' '));
  pexels.getVideos = () => new Promise(() => {});
  const { mock } = require('node:test');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const p = pickVisuals({ imageUrl: 'x', beats: [{ text: 'a', keywords: ['k'] }], durationSec: 30 });
    for (let i = 0; i < 5; i++) { await new Promise((r) => setImmediate(r)); mock.timers.tick(15000); }
    const out = await p;
    assert.equal(out.length, 4); // image only, split
    assert.match(lines.join('\n'), /timed out/);
  } finally { mock.timers.reset(); pexels.getVideos = orig; console.warn = origWarn; }
});
