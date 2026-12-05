/**
 * Liveness/readiness endpoint for Kubernetes probes.
 * Unauthenticated and makes no Neon call.
 */
function registerHealth(fastify) {
  fastify.get('/healthz', async () => ({ status: 'ok' }));
}

module.exports = { registerHealth };
