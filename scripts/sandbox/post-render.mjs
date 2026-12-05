#!/usr/bin/env node
// Post-renderer for the sandbox release: reads rendered manifests on stdin, injects hostAliases into the
// Deployment (em-generic-chart has no hostAliases key), writes the result to stdout.
// Env: SANDBOX_GATEWAY_IP (APISIX gateway ClusterIP), SANDBOX_NEON_HOSTS (comma separated hostnames).
// Why a pipe and not `helm --post-renderer`: helm 4 only accepts a post-renderer PLUGIN name, not an
// executable path, so sandbox-up.mjs runs `helm template | post-render.mjs | kubectl apply`.
import { injectHostAliases } from './lib.mjs';

const ip = process.env.SANDBOX_GATEWAY_IP;
const hosts = (process.env.SANDBOX_NEON_HOSTS || '').split(',').map((h) => h.trim()).filter(Boolean);
if (!ip || hosts.length === 0) {
  console.error('post-render: SANDBOX_GATEWAY_IP and SANDBOX_NEON_HOSTS are required');
  process.exit(1);
}
const chunks = [];
for await (const c of process.stdin) chunks.push(c);
process.stdout.write(injectHostAliases(Buffer.concat(chunks).toString('utf8'), ip, hosts));
