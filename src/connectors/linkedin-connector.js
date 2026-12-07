'use strict';
const { missingServiceFields } = require('../helpers/neon-env');

const REQUIRED_FIELDS = ['orgId', 'accessToken'];

function getStatus() {
  const missing = missingServiceFields('linkedin', REQUIRED_FIELDS);
  if (missing.length > 0) return { configured: false, error: `Missing: ${missing.join(', ')}` };
  return { configured: true };
}

async function publish() {
  throw new Error('LinkedIn live posting not implemented');
}

async function getMetrics() {
  throw new Error('LinkedIn live posting not implemented');
}

module.exports = {
  platform: 'linkedin',
  displayName: 'LinkedIn',
  maxLength: 3000,
  requiresImage: false,
  getStatus,
  publish,
  getMetrics
};
