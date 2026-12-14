// Teamspace Open Service Broker on Cloudflare Workers (free plan): plain ES modules, no dependencies.
import { config } from './config.js';
import { json, osbError, checkBasicAuth, checkApiVersion, Budget } from './util.js';
import { catalog, provision, update, deprovision, lastOperation, fetchInstance, requestMeta } from './osb.js';
import { dashboardPage } from './dashboard.js';
import { health } from './monitor.js';
import { runMetering } from './metering.js';
import { startReconcile, continueReconcile } from './reconcile.js';

export const DAILY_CRON = '17 3 * * *';

export async function handleRequest(request, env, now = Date.now()) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method;

  if (path === '/health' && method === 'GET') {
    const body = await health(env, now);
    return json(body, body.status === 'ok' ? 200 : 503);
  }
  const dash = /^\/dashboard\/([^/]+)$/.exec(path);
  if (dash && method === 'GET') {
    let id;
    try {
      id = decodeURIComponent(dash[1]);
    } catch {
      id = '';
    }
    return /^[A-Za-z0-9._:-]{1,200}$/.test(id) ? dashboardPage(id) : new Response('Not found', { status: 404 });
  }
  if (!path.startsWith('/v2/')) return new Response('Not found', { status: 404 });

  if (!checkBasicAuth(request, env)) {
    return json({ description: 'Unauthorized' }, 401, { 'www-authenticate': 'Basic realm="teamspace-broker"' });
  }
  const v = checkApiVersion(request);
  if (!v.ok) return osbError(412, v.reason);
  const meta = requestMeta(request, v.version);

  if (path === '/v2/catalog') return method === 'GET' ? json(catalog(env)) : osbError(405, 'Method not allowed');

  const m = /^\/v2\/service_instances\/([^/]+)(\/last_operation)?$/.exec(path);
  if (m) {
    let id;
    try {
      id = decodeURIComponent(m[1]);
    } catch {
      return osbError(400, 'Invalid instance_id');
    }
    if (m[2]) return method === 'GET' ? lastOperation(env, id) : osbError(405, 'Method not allowed');
    if (method === 'PUT') return provision(request, env, id, meta, now);
    if (method === 'PATCH') return update(request, env, id, meta, now);
    if (method === 'DELETE') return deprovision(request, env, id, meta, now);
    if (method === 'GET') return fetchInstance(request, env, id);
    return osbError(405, 'Method not allowed');
  }
  if (/^\/v2\/service_instances\/[^/]+\/service_bindings\//.test(path)) {
    return osbError(400, 'Teamspace is not bindable', 'NotBindable');
  }
  return osbError(404, 'Not found');
}

export function jobContext(env, fetchImpl = (url, init) => fetch(url, init), now = () => Date.now()) {
  const cfg = config(env);
  return { env, cfg, now, budget: new Budget(cfg.maxSubrequests, fetchImpl), token: null };
}

export async function handleScheduled(cron, env, fetchImpl, now) {
  const ctx = jobContext(env, fetchImpl, now);
  if (cron === DAILY_CRON) {
    await startReconcile(ctx);
    return { reconcile: await continueReconcile(ctx, 1) };
  }
  // Hourly: metering first, then spend what's left on an unfinished reconciliation pass.
  const metering = await runMetering(ctx);
  const reconcile = await continueReconcile(ctx, 2);
  return { metering, reconcile };
}

export default {
  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch (err) {
      console.error('broker error', err && err.message);
      return osbError(500, 'Internal error');
    }
  },
  async scheduled(event, env, ctx) {
    // Wrap fetch: passing the global unbound can throw "Illegal invocation" in Workers.
    ctx.waitUntil(handleScheduled(event.cron, env, (url, init) => fetch(url, init), () => Date.now()));
  },
};
