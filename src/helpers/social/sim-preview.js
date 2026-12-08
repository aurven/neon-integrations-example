'use strict';
const { RULES, composeText } = require('./networks.js');

// Same accents and handles as the panel's NETWORK_STYLE (SocialSettings.ts).
const LOOK = {
  bluesky: { accent: '#1083fe', handle: '@newsroom.bsky.social' },
  twitter: { accent: '#111827', handle: '@newsroom' },
  threads: { accent: '#111827', handle: '@newsroom' },
  instagram: { accent: '#c13584', handle: 'newsroom' },
  facebook: { accent: '#1877f2', handle: 'Newsroom' },
  linkedin: { accent: '#0a66c2', handle: 'Newsroom · Media' }
};

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ESC[c]);

function relativeTime(iso, now = new Date()) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const s = Math.max(0, Math.round((now.getTime() - ms) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

// Hashtags get the accent colour; everything is escaped before the markup is added.
function highlight(text, accent) {
  return esc(text).replace(/#[\p{L}\p{N}_]+/gu, (t) => `<span style="color:${accent};font-weight:500">${t}</span>`);
}

const PAGE_CSS = `body{margin:0;background:#f3f4f6;color:#111827;font:15px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
.banner{background:#fef3c7;color:#92400e;padding:12px 16px;text-align:center;font-weight:600;border-bottom:1px solid #fcd34d}
main{max-width:560px;margin:24px auto;padding:0 16px}
.card{background:#fff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden}
.head{display:flex;align-items:center;gap:10px;padding:12px 14px 6px}
.avatar{width:40px;height:40px;border-radius:50%;color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center}
.name{font-weight:600;line-height:1.2}.handle,.muted{color:#6b7280;font-size:.85rem}
.body{padding:4px 14px 12px;white-space:pre-wrap;word-break:break-word}
.img{display:block;width:100%;max-height:420px;object-fit:cover;background:#f3f4f6}
.metrics{display:flex;gap:16px;flex-wrap:wrap;padding:10px 14px;border-top:1px solid #e5e7eb;font-variant-numeric:tabular-nums}
.foot{margin-top:16px;font-size:.8rem;color:#6b7280;word-break:break-all}.foot div{margin:2px 0}`;

function shell(title, bannerHtml, bodyHtml) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${PAGE_CSS}</style></head><body>${bannerHtml}<main>${bodyHtml}</main></body></html>`;
}

function notFoundPage() {
  return shell('Post not found', '', '<h1>Post not found</h1><p class="muted">This simulated post does not exist or is no longer available.</p>');
}

function loadErrorPage() {
  return shell('Could not load post', '', '<h1>Could not load post</h1><p class="muted">The post could not be read right now. Try again in a moment.</p>');
}

const safeImage = (u) => (typeof u === 'string' && /^(https?:\/\/|\/)/i.test(u) ? u : '');

const CLOUDINARY = 'https://res.cloudinary.com/';
const cloudinaryUrl = (u) => (typeof u === 'string' && u.startsWith(CLOUDINARY) ? u : '');

const VIDEO_CSS = `.phone{position:relative;aspect-ratio:9/16;max-height:80vh;margin:0 auto;background:#000;border-radius:24px;overflow:hidden}
.phone video{width:100%;height:100%;object-fit:cover;display:block}
.phone .unavail{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#d1d5db}
.cap{position:absolute;left:0;right:0;bottom:0;padding:48px 14px 16px;color:#fff;background:linear-gradient(transparent,rgba(0,0,0,.75));white-space:pre-wrap;word-break:break-word;pointer-events:none}
.cap .vtitle{font-weight:700;margin-bottom:4px}`;

function renderVideoPreview({ network, draft, hook, articleUrl, familyRef, now }) {
  const name = RULES[network].displayName;
  const look = LOOK[network] || { accent: '#374151', handle: '@newsroom' };
  const text = composeText(network, draft, articleUrl);
  const video = cloudinaryUrl(hook.videoUrl);
  const poster = cloudinaryUrl(hook.posterUrl);
  const title = RULES[network].titleMaxLength ? (draft.title || hook.title || '') : '';
  const snaps = (Array.isArray(hook.metrics) ? hook.metrics : []).filter((m) => m && typeof m === 'object');
  const latest = snaps[snaps.length - 1];
  const metrics = latest
    ? `<span>${esc(latest.views ?? 0)} views</span><span>${esc(latest.likes ?? 0)} likes</span><span>${esc(latest.reposts ?? 0)} reposts</span><span>${esc(latest.replies ?? 0)} replies</span><span class="muted">${snaps.length} snapshot${snaps.length === 1 ? '' : 's'}</span>`
    : '<span class="muted">No metrics yet</span>';
  const when = relativeTime(hook.publishedAt, now);
  const media = video
    ? `<video controls playsinline${poster ? ` poster="${esc(poster)}"` : ''} src="${esc(video)}"></video>`
    : '<div class="unavail">Video unavailable</div>';
  const banner = `<div class="banner">Simulated post — not published on ${esc(name)}. Real posting turns on when ${esc(name)} API keys are configured.</div>`;
  const card = `<style>${VIDEO_CSS}</style><div class="card" aria-label="${esc(name)} post">
<div class="head"><div class="avatar" style="background:${look.accent}" aria-hidden="true">N</div><div><div class="name">Your newsroom</div><div class="handle">${esc(look.handle)}${when ? ' · ' + esc(when) : ''}</div></div></div>
<div class="phone">${media}<div class="cap">${title ? `<div class="vtitle">${esc(title)}</div>` : ''}${highlight(text, '#93c5fd')}</div></div>
<div class="metrics">${metrics}</div></div>
<div class="foot"><div>Post ID: ${esc(hook.postId)}</div><div>Published at: ${esc(hook.publishedAt)}</div><div>Published by: ${esc(hook.publishedBy)}</div><div>Article: ${esc(familyRef)}</div></div>`;
  return shell(`Simulated ${name} post`, banner, card);
}

function renderSimPreview({ network, draft, hook, articleUrl, familyRef, now = new Date() }) {
  if (RULES[network].kind === 'video') return renderVideoPreview({ network, draft, hook, articleUrl, familyRef, now });
  const name = RULES[network].displayName;
  const look = LOOK[network] || { accent: '#374151', handle: '@newsroom' };
  const accent = look.accent === '#111827' ? '#2563eb' : look.accent;
  const text = composeText(network, draft, articleUrl);
  const snaps = Array.isArray(hook.metrics) ? hook.metrics : [];
  const valid = snaps.filter((m) => m && typeof m === 'object');
  const latest = valid[valid.length - 1];
  const metrics = latest
    ? `<span>${esc(latest.views ?? 0)} views</span><span>${esc(latest.likes ?? 0)} likes</span><span>${esc(latest.reposts ?? 0)} reposts</span><span>${esc(latest.replies ?? 0)} replies</span><span class="muted">${valid.length} snapshot${valid.length === 1 ? '' : 's'}</span>`
    : '<span class="muted">No metrics yet</span>';
  const img = safeImage(draft.imageUrl);
  const image = img ? `<img class="img" src="${esc(img)}" alt="">` : '';
  const when = relativeTime(hook.publishedAt, now);
  const banner = `<div class="banner">Simulated post — not published on ${esc(name)}. Real posting turns on when ${esc(name)} API keys are configured.</div>`;
  const card = `<div class="card" aria-label="${esc(name)} post">
<div class="head"><div class="avatar" style="background:${look.accent}" aria-hidden="true">N</div><div><div class="name">Your newsroom</div><div class="handle">${esc(look.handle)}${when ? ' · ' + esc(when) : ''}</div></div></div>
${network === 'instagram' ? image : ''}<div class="body">${highlight(text, accent)}</div>${network === 'instagram' ? '' : image}
<div class="metrics">${metrics}</div></div>
<div class="foot"><div>Post ID: ${esc(hook.postId)}</div><div>Published at: ${esc(hook.publishedAt)}</div><div>Published by: ${esc(hook.publishedBy)}</div><div>Article: ${esc(familyRef)}</div></div>`;
  return shell(`Simulated ${name} post`, banner, card);
}

module.exports = { renderSimPreview, notFoundPage, loadErrorPage, esc, relativeTime };
