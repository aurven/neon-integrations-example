'use strict';
const tiktok = require('./tiktok');
const youtubeshorts = require('./youtube');
const instagram = require('./instagram');
const linkedin = require('./linkedin');

// Reels publish through the Instagram token, so both platforms share one store key.
function storeKey(platform) {
  return platform === 'reels' ? 'instagram' : platform;
}

module.exports = { tiktok, youtubeshorts, reels: instagram, instagram, linkedin, storeKey };
