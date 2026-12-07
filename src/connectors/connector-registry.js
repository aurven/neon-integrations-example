'use strict';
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

const isLive = (connector) => connector.getStatus().configured === true;

function networkStatus() {
  return getAllConnectors().map((c) => ({
    platform: c.platform,
    displayName: c.displayName,
    mode: isLive(c) ? 'live' : 'simulated'
  }));
}

async function publishVia(platform, text, opts = {}) {
  const connector = getConnector(platform);
  if (!isLive(connector)) return simulatedPublish(platform, text);
  const result = await connector.publish(text, opts);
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
