'use strict';
const { storeKey } = require('./social-auth');
const { getStore } = require('../helpers/social/tokens');
const { simulatedPublish, simulatedMetrics } = require('./simulated');

const connectors = {
  bluesky:   require('./bluesky-connector'),
  twitter:   require('./twitter-connector'),
  threads:   require('./threads-connector'),
  instagram: require('./instagram-connector'),
  facebook:  require('./facebook-connector'),
  linkedin:  require('./linkedin-connector'),
  tiktok:        require('./tiktok-connector'),
  youtubeshorts: require('./youtubeshorts-connector'),
  reels:         require('./reels-connector'),
  vimeo:         require('./vimeo-connector'),
};

// Platforms whose credentials live in the token store (reels shares the instagram key).
const TOKEN_PLATFORMS = ['linkedin', 'tiktok', 'youtubeshorts', 'reels', 'instagram'];

function getConnector(platform) {
  const connector = connectors[platform];
  if (!connector) throw new Error(`Unknown platform: ${platform}`);
  return connector;
}

function getAllConnectors() {
  return Object.values(connectors);
}

// Live only if the platform is in SOCIAL_LIVE_NETWORKS (comma list, default "bluesky") AND its connector is configured.
function liveNetworks() {
  const raw = process.env.SOCIAL_LIVE_NETWORKS;
  return (raw === undefined ? 'bluesky' : raw).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}
const isLive = (connector) => liveNetworks().includes(connector.platform) && connector.getStatus().configured === true;

function networkStatus() {
  return getAllConnectors().map((c) => ({
    platform: c.platform,
    displayName: c.displayName,
    mode: isLive(c) ? 'live' : 'simulated'
  }));
}

// Token health per live platform that uses the token store. Metadata only, no secrets.
async function tokenHealth() {
  const platforms = TOKEN_PLATFORMS.filter((p) => isLive(connectors[p]));
  if (!platforms.length) return {};
  const keys = [...new Set(platforms.map(storeKey))];
  const byKey = await getStore().tokenHealth(keys);
  return Object.fromEntries(platforms.filter((p) => byKey[storeKey(p)]).map((p) => [p, byKey[storeKey(p)]]));
}

async function publishVia(platform, text, opts = {}) {
  const connector = getConnector(platform);
  if (!isLive(connector)) return simulatedPublish(platform, text);
  // opts.loadImage (optional): resolves the post image ({ buffer, contentType, alt } or null), only for live posts.
  const { loadImage, ...rest } = opts;
  const image = loadImage ? await loadImage() : null;
  const result = await connector.publish(text, image ? { ...rest, image } : rest);
  return { ...result, simulated: false };
}

async function metricsVia(platform, postId, publishedAt) {
  if (String(postId).startsWith('sim-')) return simulatedMetrics(postId, publishedAt);
  const res = await getConnector(platform).getMetrics(postId);
  const m = (res && res.metrics) || {};
  return {
    likes: m.likes || 0,
    reposts: m.reposts || 0,
    replies: m.replies || 0,
    views: m.views || m.impressions || 0
  };
}

module.exports = { getConnector, getAllConnectors, networkStatus, tokenHealth, publishVia, metricsVia };
