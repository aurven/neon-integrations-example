'use strict';
const { safeLogRequest } = require('../helpers/utils.js');

const defaultDeps = () => ({
  clientFor: (env) => require('../helpers/neon-bo-api-v3.js').clientFor(env),
  publishNetworks: (...a) => require('../helpers/social/publish.js').publishNetworks(...a),
});
let deps = defaultDeps();
function _setDeps(partial) { deps = partial ? { ...deps, ...partial } : defaultDeps(); }

/**
 * Neon publish webhook -> post approved social drafts.
 * The Neon model carries no reliable publish/unpublish event field (the event is chosen in the webhook
 * config, "created" = first publish), so every call is treated as a publish. This is safe because
 * publishNetworks only posts enabled drafts and skips networks already posted. The response is immediate
 * (fire-and-forget); NIEx writes the Hook metadata itself, so the payload carries no Hook.
 */
async function handleWebhook(request, reply, { requireAuth }) {
  console.log('postSocialWebhook << IN:');
  const safe = safeLogRequest(request.headers || {}, request.body || {});
  console.log('Request Headers:', JSON.stringify(safe.headers));
  console.log('Request Body:', JSON.stringify(safe.body));

  const env = request.neonEnv;
  if (!env || (requireAuth && !(request.neonAuth && request.neonAuth.authenticated))) {
    return reply.status(401).send({ error: 'Unauthorized' });
  }

  const { model, rootData } = request.body || {};
  if (!model && !rootData) return reply.status(400).send({ error: 'Missing model in request body' });
  const neonModel = (model && model.data) || rootData || model;
  const familyRef = neonModel && neonModel.id;
  if (!familyRef) return reply.status(400).send({ error: 'Missing id in model' });

  const at = new Date().toISOString();
  let status = 'queued';
  try {
    const context = require('../helpers/neon-env/context.js');
    const publishedBy = (request.neonAuth && request.neonAuth.role) || 'webhook';
    Promise.resolve(context.run(env, () => deps.publishNetworks({
      neon: deps.clientFor(env), familyRef, publishedBy, requireLive: false,
    }))).catch((err) => console.error(`postSocialWebhook publish failed for ${familyRef}:`, err && err.message));
  } catch (err) {
    console.error(`postSocialWebhook could not start publish for ${familyRef}:`, err && err.message);
    status = 'skipped';
  }
  const payload = { status, at };
  console.log('postSocialWebhook << OUT:', JSON.stringify(payload));
  return reply.status(200).send({ action: 'writeback', payload });
}

// /out/social: apikey required. /out/social/legacy: gated by withInsecureEnvParam instead.
const postSocialWebhook = (request, reply) => handleWebhook(request, reply, { requireAuth: true });
const postSocialWebhookLegacy = (request, reply) => handleWebhook(request, reply, { requireAuth: false });
async function getSocialWebhookHandler() { return { status: 'success' }; }

module.exports = { postSocialWebhook, postSocialWebhookLegacy, getSocialWebhookHandler, _setDeps };
