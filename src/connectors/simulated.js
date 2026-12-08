'use strict';

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function simulatedPublish(platform, text, now = new Date()) {
  const publishedAt = now.toISOString();
  const postId = 'sim-' + platform + '-' + fnv1a(text + publishedAt).toString(36);
  return { success: true, postId, postUrl: '/panels/social-suite/sim/' + platform + '/' + postId, publishedAt, simulated: true };
}

/** Deterministic metrics that grow with the post's age and never decrease. */
function simulatedMetrics(postId, publishedAt, now = new Date()) {
  const seed = fnv1a(postId);
  const hours = Math.max(0, (now - Date.parse(publishedAt)) / 3.6e6);
  const growth = 1 - Math.exp(-hours / 6);
  const views = Math.round((500 + seed % 4500) * growth);
  const likes = Math.round(views * (0.02 + (seed % 7) / 100));
  return { likes, reposts: Math.round(likes * 0.15), replies: Math.round(likes * 0.05), views };
}

module.exports = { fnv1a, simulatedPublish, simulatedMetrics };
