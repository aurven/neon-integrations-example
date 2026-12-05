const test = require('node:test');
const assert = require('node:assert/strict');
const fastifyLib = require('fastify');
const { registerHealth } = require('../src/requestHandlers/health.js');

function build() {
  const app = fastifyLib();
  registerHealth(app);
  return app;
}

test('GET /healthz returns 200 {status: ok}', async () => {
  const app = build();
  const res = await app.inject({ method: 'GET', url: '/healthz' });
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).status, 'ok');
});

test('GET /healthz needs no apikey header or cookie', async () => {
  const app = build();
  const res = await app.inject({ method: 'GET', url: '/healthz', headers: {} });
  assert.equal(res.statusCode, 200);
});
