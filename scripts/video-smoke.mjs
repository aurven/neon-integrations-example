// Live smoke for the Shotstack (stage) and Cloudinary connectors. Prints statuses, ids and public URLs only.
// Usage: node --env-file=.env scripts/video-smoke.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const shotstack = require('../src/connectors/shotstack-connector.js');
const cloudinary = require('../src/connectors/cloudinary-connector.js');

const step = (name, fn) => fn().then((v) => { console.log(`[ok] ${name}`); return v; }, (e) => { console.log(`[fail] ${name}: ${e.message}`); return null; });

let renderUrl = null;
if (!shotstack.isConfigured()) console.log('[skip] shotstack: not configured');
else {
  const edit = shotstack.buildVerticalEdit({
    durationSec: 3,
    clips: [{ type: 'image', src: process.env.SMOKE_IMAGE_URL || 'https://images.pexels.com/photos/414612/pexels-photo-414612.jpeg', start: 0, length: 3 }],
    captions: [{ text: 'NIEx smoke test', start: 0, length: 3 }],
  });
  const sub = await step('shotstack submitRender', () => shotstack.submitRender(edit));
  if (sub) {
    console.log('render id:', sub.id);
    const done = await step('shotstack waitForRender', () => shotstack.waitForRender(sub.id, { intervalMs: 4000, timeoutMs: 240000 }));
    if (done) { renderUrl = done.url; console.log('render url:', renderUrl); }
  }
}

if (!cloudinary.isConfigured()) console.log('[skip] cloudinary: not configured');
else {
  const src = renderUrl || null;
  if (!src) console.log('[skip] cloudinary: no render URL to upload');
  else {
    const up = await step('cloudinary uploadFromUrl', () => cloudinary.uploadFromUrl(src, { resourceType: 'video', folder: 'niex/tests', tags: ['niex-smoke'] }));
    if (up) {
      console.log('public id:', up.publicId, 'url:', up.secureUrl, `${up.width}x${up.height}`, `${up.duration}s`);
      const got = await step('cloudinary getResource', () => cloudinary.getResource(up.publicId, 'video'));
      if (got) console.log('thumbnail:', got.thumbnailUrl);
      const found = await step('cloudinary search', () => cloudinary.search({ expression: 'tags=niex-smoke', resourceType: 'video' }));
      if (found) console.log('search hits:', found.items.length, 'contains upload:', found.items.some((i) => i.publicId === up.publicId));
      const del = await step('cloudinary deleteResource', () => cloudinary.deleteResource(up.publicId, 'video', { invalidate: true }));
      if (del) console.log('delete result:', del.result);
    }
  }
}
