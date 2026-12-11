'use strict';
const { VIDEO_NETWORKS } = require('../helpers/social/metadata');
const { RULES } = require('../helpers/social/networks');
const { simulatedPublish, simulatedMetrics } = require('./simulated');

const connectors = {
  bluesky:   require('./bluesky-connector'),
  twitter:   require('./twitter-connector'),
  threads:   require('./threads-connector'),
  instagram: require('./instagram-connector'),
  facebook:  require('./facebook-connector'),
  linkedin:  require('./linkedin-connector'),
};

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

// Video networks have no connector yet: always simulated, whatever SOCIAL_LIVE_NETWORKS says.
function networkStatus() {
  const text = getAllConnectors().map((c) => ({
    platform: c.platform,
    displayName: c.displayName,
    mode: isLive(c) ? 'live' : 'simulated'
  }));
  const video = VIDEO_NETWORKS.map((platform) => ({ platform, displayName: RULES[platform].displayName, mode: 'simulated' }));
  return [...text, ...video];
}

async function publishVia(platform, text, opts = {}) {
  // Video networks have no connector yet: always simulated.
  if (VIDEO_NETWORKS.includes(platform)) return simulatedPublish(platform, text);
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

module.exports = { getConnector, getAllConnectors, networkStatus, publishVia, metricsVia };
