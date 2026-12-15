// Workplane Open Service Broker on Cloudflare Workers (free plan): plain ES modules, no dependencies.
import { config } from './config.js';
import { json, osbError, checkApiVersion, Budget } from './util.js';
import { authenticate, challenge } from './auth.js';
import { catalog, provision, update, deprovision, lastOperation, fetchInstance, requestMeta, getState, putState } from './osb.js';
import { dashboardPage, ssoStart, ssoCallback } from './dashboard.js';
import { health } from './monitor.js';
import { runMetering } from './metering.js';
import { startReconcile, continueReconcile, checkPeriods } from './reconcile.js';

export const DAILY_CRON = '17 3 * * *';

const globalFetch = (url, init) => fetch(url, init);

export async function handleRequest(request, env, now = Date.now(), fetchImpl = globalFetch) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method;

  if (path === '/health' && method === 'GET') {
    const body = await health(env, now);
    return json(body, body.status === 'ok' ? 200 : 503);
  }
  if (path === '/dashboard/callback' && method === 'GET') {
    const cfg = config(env);
    return cfg.sso.enabled ? ssoCallback(request, env, cfg, fetchImpl, now) : new Response('Not found', { status: 404 });
  }
  const dash = /^\/dashboard\/([^/]+)$/.exec(path);
  if (dash && method === 'GET') {
    let id;
    try {
      id = decodeURIComponent(dash[1]);
    } catch {
      id = '';
    }
    if (!/^[A-Za-z0-9._:-]{1,200}$/.test(id)) return new Response('Not found', { status: 404 });
    const cfg = config(env);
    return cfg.sso.enabled ? ssoStart(cfg, id, fetchImpl, now) : dashboardPage(id);
  }
  const ext = /^\/bluemix_v1\/service_instances\/([^/]+)$/.exec(path);
  if (!path.startsWith('/v2/') && !ext) return new Response('Not found', { status: 404 });

  const auth = await authenticate(request, env, config(env), fetchImpl, now);
  if (!auth.ok) {
    return json({ description: 'Unauthorized' }, 401, { 'www-authenticate': challenge(env) });
  }
  if (ext) {
    // IBM extension: X-Broker-API-Version is optional here; validate it only when sent.
    let id;
    try {
      id = decodeURIComponent(ext[1]);
    } catch {
      return osbError(400, 'Invalid instance_id');
    }
    const hv = request.headers.get('x-broker-api-version');
    const meta = requestMeta(request, hv);
    if (method === 'GET') return getState(request, env, id);
    if (method === 'PUT') return putState(request, env, id, meta, now);
    return osbError(405, 'Method not allowed');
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
    return osbError(400, 'Workplane is not bindable', 'NotBindable');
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
    const periods = await checkPeriods(ctx);
    await startReconcile(ctx);
    return { periods, reconcile: await continueReconcile(ctx, 1) };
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
      // D1 or IBM unavailable: answer at once with a retryable 503 rather than hang. D1 batches are atomic, so a
      // failed provision/deprovision left nothing half-written and IBM's retry (or orphan-mitigation DELETE) is safe.
      console.error('broker error', err && err.message);
      return json({ description: 'Temporarily unavailable; retry shortly.' }, 503, { 'retry-after': '30' });
    }
  },
  async scheduled(event, env, ctx) {
    // Wrap fetch: passing the global unbound can throw "Illegal invocation" in Workers.
    ctx.waitUntil(handleScheduled(event.cron, env, (url, init) => fetch(url, init), () => Date.now()));
  },
};
