// Shared IBM Cloud API client: one fetch wrapper every IBM Cloud service reader goes through (Projects, Catalog,
// IAM groups, Global Tagging, Schematics, the status feed, watsonx.ai). It adds, per endpoint:
//   - a stale-while-revalidate cache for GETs, keyed by (endpoint, credential, URL, Accept), with per-endpoint TTLs;
//   - request coalescing: one in-flight GET per key, shared by every caller;
//   - retries with exponential backoff and jitter on 429/502/503/504 and network failures, honouring Retry-After
//     (GET/HEAD only, at most 3 tries; writes are never retried);
//   - a per-host concurrency limit and a timeout;
//   - invalidation of an endpoint's cached GETs after one of our own writes to it succeeds;
//   - counters (hits, stale hits, misses, coalesced, retries, errors) for the Admin diagnostics endpoint.
// Only publicly documented IBM Cloud APIs are called, exactly as the services asked; the client never adds calls.
import { createHash } from 'node:crypto';
import { upstreamDetails } from '../upstream.js';
import { cleanBaseUrl, parseSecretCrn } from './aiProvider.js';
import { enBaseUrl } from '../eventNotifications.js';

/** Regions with their own Schematics endpoint (https://<region>.schematics.cloud.ibm.com). */
export const SCHEMATICS_REGIONS = ['us-south', 'us-east', 'eu-de', 'eu-gb', 'ca-tor', 'ca-mon', 'us', 'eu'];

const MINUTE = 60_000;
const RETRY_STATUSES = new Set([429, 502, 503, 504]);
const NULL_BODY = new Set([101, 204, 205, 304]);
const NETWORK_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT']);

/**
 * The endpoints the client knows, most specific first. `ttlMs: 0` means no caching (retries, timeout and the
 * concurrency limit still apply). IAM, App ID and user management are never cached, so access changes show at once.
 */
function secretsManagerPrefix(crn) {
  const parts = parseSecretCrn(crn);
  return parts ? `https://${parts.instanceId}.${parts.region}.secrets-manager.appdomain.cloud/` : '';
}

export function ibmEndpoints(config = {}) {
  const list = [
    // The team's private catalog changes when people add offerings; the public catalog rarely does.
    { name: 'catalog-private', prefix: `${config.catalogApiUrl}/api/v1-beta/catalogs/`, ttlMs: 2 * MINUTE, service: 'IBM Cloud Catalog' },
    { name: 'catalog', prefix: config.catalogApiUrl, ttlMs: 15 * MINUTE, service: 'IBM Cloud Catalog' },
    { name: 'projects', prefix: config.projectsApiUrl, ttlMs: MINUTE, service: 'IBM Cloud Projects' },
    { name: 'tagging', prefix: config.taggingApiUrl, ttlMs: MINUTE, service: 'IBM Cloud Global Tagging' },
    { name: 'schematics', prefix: config.schematicsApiUrl, ttlMs: MINUTE, service: 'IBM Cloud Schematics' },
    // Workspaces answer at their own region's endpoint (src/services/ibmProjects.js workspaceFromCrn).
    ...SCHEMATICS_REGIONS.map((r) => ({ name: 'schematics', prefix: `https://${r}.schematics.cloud.ibm.com/`, ttlMs: MINUTE, service: 'IBM Cloud Schematics' })),
    { name: 'resource-controller', prefix: 'https://resource-controller.cloud.ibm.com', ttlMs: MINUTE, service: 'IBM Cloud Resource Controller' },
    { name: 'status', prefix: 'https://cloud.ibm.com/status/', ttlMs: 5 * MINUTE, timeoutMs: 10_000, service: 'IBM Cloud status' },
    { name: 'iam-groups', prefix: config.iamGroupsApiUrl, ttlMs: 0, service: 'IBM Cloud IAM' },
    { name: 'iam', prefix: config.iamUrl, ttlMs: 0, service: 'IBM Cloud IAM' },
    { name: 'user-management', prefix: config.userManagementApiUrl, ttlMs: 0, service: 'IBM Cloud user management' },
    { name: 'watsonx', prefix: config.watsonxUrl, ttlMs: 0, service: 'watsonx.ai' },
    // External AI for Ask (src/services/aiProvider.js): the key secret is never cached; neither are chat calls.
    { name: 'secrets-manager', prefix: secretsManagerPrefix(config.llmApiKeySecretCrn), ttlMs: 0, service: 'IBM Cloud Secrets Manager' },
    // Notifications (src/notifySecrets.js, src/eventNotifications.js): the notify secret and Event Notifications. Never cached.
    { name: 'code-engine', prefix: config.ceProjectId ? `https://api.${config.ceRegion || config.region || 'us-south'}.codeengine.cloud.ibm.com/v2/projects/` : '', ttlMs: 0, service: 'IBM Cloud Code Engine' },
    { name: 'event-notifications', prefix: enBaseUrl(config), ttlMs: 0, service: 'IBM Cloud Event Notifications' },
    { name: 'ai-provider', prefix: config.aiProvider === 'openai_compatible' ? cleanBaseUrl(config.llmBaseUrl) : '', ttlMs: 0, service: 'AI provider' }
  ];
  return list.filter((e) => typeof e.prefix === 'string' && /^https?:\/\/[^/]+/.test(e.prefix));
}

/** What kind of upstream failure a status (or a thrown network error, status 0) is. */
export function classifyUpstream(status) {
  if (status === 429) return 'throttled';
  if (status === 0) return 'network';
  if (status >= 500) return 'unavailable';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status >= 400) return 'client';
  return 'ok';
}

function isNetworkError(err) {
  if (!err) return false;
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
  const code = err.code || err.cause?.code;
  if (code && NETWORK_CODES.has(code)) return true;
  return err instanceof TypeError && /fetch failed|network|socket/i.test(err.message || '');
}

function headerOf(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return String(headers.get(name) || '');
  const hit = Object.keys(headers).find((k) => k.toLowerCase() === name);
  return hit ? String(headers[hit] || '') : '';
}

/** Retry-After (seconds or an HTTP date) in ms, or null. */
export function retryAfterMs(value, now = Date.now()) {
  const v = String(value || '').trim();
  if (!v) return null;
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

function abortError(signal) {
  const reason = signal?.reason;
  if (reason instanceof Error) return reason;
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

/** Read a response into a plain snapshot that can be replayed to any number of callers. */
async function snapshotOf(res) {
  let body = '';
  if (typeof res.text === 'function') body = await res.text();
  else if (typeof res.json === 'function') body = JSON.stringify(await res.json());
  const headers = [];
  if (res.headers && typeof res.headers.forEach === 'function') res.headers.forEach((v, k) => headers.push([k, v]));
  else if (res.headers && typeof res.headers === 'object') for (const [k, v] of Object.entries(res.headers)) headers.push([k.toLowerCase(), String(v)]);
  return { status: Number(res.status) || 0, statusText: String(res.statusText || ''), headers, body };
}

function responseOf(snap) {
  const status = snap.status >= 200 && snap.status <= 599 ? snap.status : 502;
  return new Response(NULL_BODY.has(status) ? null : snap.body, { status, statusText: snap.statusText, headers: snap.headers });
}

function emptyCounters() {
  return { requests: 0, hits: 0, staleHits: 0, misses: 0, coalesced: 0, retries: 0, errors: 0, invalidations: 0, lastError: null };
}

/**
 * Create the shared client. `fetchImpl` is the network fetch; `wrap(otherFetch)` gives a fetch that shares this
 * client's cache, limits and counters but sends through another fetch. Options are mainly for tests.
 */
export function createIbmClient({
  fetchImpl = globalThis.fetch,
  endpoints = [],
  maxAttempts = 3,
  retryBaseMs = 300,
  maxRetryAfterMs = 10_000,
  maxConcurrentPerHost = 6,
  timeoutMs = 30_000,
  maxEntries = 500,
  staleFactor = 4,
  now = () => Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  random = Math.random
} = {}) {
  const cache = new Map(); // key -> { snap, at, ttlMs, staleMs, endpoint }
  const inflight = new Map(); // key -> Promise<snapshot>
  const hosts = new Map(); // host -> { active, queue }
  const counters = new Map(); // endpoint name -> counters
  const ordered = [...endpoints].sort((a, b) => b.prefix.length - a.prefix.length);

  const endpointFor = (url) => ordered.find((e) => url.startsWith(e.prefix)) || null;
  const countersFor = (name) => {
    if (!counters.has(name)) counters.set(name, emptyCounters());
    return counters.get(name);
  };

  async function withHostSlot(url, fn) {
    let host = '';
    try {
      host = new URL(url).host;
    } catch {
      return fn();
    }
    if (!hosts.has(host)) hosts.set(host, { active: 0, queue: [] });
    const slot = hosts.get(host);
    if (slot.active >= maxConcurrentPerHost) await new Promise((resolve) => slot.queue.push(resolve));
    slot.active += 1;
    try {
      return await fn();
    } finally {
      slot.active -= 1;
      slot.queue.shift()?.();
    }
  }

  function noteError(endpoint, c, status, res, bodyText = '') {
    c.errors += 1;
    const ids = res ? upstreamDetails(endpoint.service || endpoint.name, res, bodyText) : { transactionId: '', requestId: '' };
    c.lastError = { status, class: classifyUpstream(status), transactionId: ids.transactionId, requestId: ids.requestId, at: new Date(now()).toISOString() };
  }

  /** One GET/HEAD to the network with retries; resolves to a snapshot, or throws a network error after the last try. */
  async function fetchWithRetries(baseFetch, url, opts, endpoint, c) {
    const perTry = endpoint.timeoutMs || timeoutMs;
    for (let attempt = 1; ; attempt += 1) {
      const last = attempt >= maxAttempts;
      let res;
      try {
        res = await withHostSlot(url, () => baseFetch(url, { ...opts, signal: AbortSignal.timeout(perTry) }));
      } catch (err) {
        if (!isNetworkError(err) || last) {
          if (isNetworkError(err)) noteError(endpoint, c, 0, null);
          throw err;
        }
        c.retries += 1;
        await sleep(backoff(attempt));
        continue;
      }
      if (RETRY_STATUSES.has(res.status) && !last) {
        const wait = retryAfterMs(headerOf(res.headers, 'retry-after'), now());
        if (wait === null || wait <= maxRetryAfterMs) {
          await res.body?.cancel?.().catch?.(() => {});
          c.retries += 1;
          await sleep(wait === null ? backoff(attempt) : wait);
          continue;
        }
      }
      const snap = await snapshotOf(res);
      if (snap.status >= 400) noteError(endpoint, c, snap.status, res, snap.body);
      return snap;
    }
  }

  function backoff(attempt) {
    const base = retryBaseMs * 2 ** (attempt - 1);
    return Math.round(base / 2 + random() * base);
  }

  /** The shared fetch for one key: coalesced, cached on 2xx when the endpoint has a TTL. */
  function load(baseFetch, key, url, opts, endpoint, c) {
    const running = inflight.get(key);
    if (running) {
      c.coalesced += 1;
      return running;
    }
    const p = fetchWithRetries(baseFetch, url, opts, endpoint, c)
      .then((snap) => {
        if (endpoint.ttlMs > 0 && snap.status >= 200 && snap.status < 300) {
          cache.delete(key);
          cache.set(key, { snap, at: now(), ttlMs: endpoint.ttlMs, staleMs: endpoint.staleMs ?? endpoint.ttlMs * staleFactor, endpoint: endpoint.name });
          while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
        }
        return snap;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }

  /** Wait for a shared promise, but let this caller give up on its own abort signal. */
  function forCaller(promise, signal) {
    if (!signal) return promise;
    if (signal.aborted) return Promise.reject(abortError(signal));
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(abortError(signal));
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (v) => (signal.removeEventListener('abort', onAbort), resolve(v)),
        (e) => (signal.removeEventListener('abort', onAbort), reject(e))
      );
    });
  }

  function invalidate({ endpoint = '', prefix = '' } = {}) {
    let n = 0;
    for (const [key, entry] of cache) {
      if ((endpoint && entry.endpoint !== endpoint) || (prefix && !key.includes(` ${prefix}`))) continue;
      cache.delete(key);
      n += 1;
    }
    if (endpoint) countersFor(endpoint).invalidations += n;
    return n;
  }

  function wrap(baseFetch = fetchImpl) {
    return async function ibmFetch(input, opts = {}) {
      const url = String(input?.url || input);
      const endpoint = endpointFor(url);
      if (!endpoint) {
        const { ibmFresh: _fresh, ...plain } = opts;
        return baseFetch(input, plain);
      }
      const c = countersFor(endpoint.name);
      c.requests += 1;
      const method = String(opts.method || 'GET').toUpperCase();

      if (method !== 'GET' && method !== 'HEAD') {
        // Writes: never retried or cached; a successful one drops this endpoint's cached reads.
        let res;
        try {
          res = await withHostSlot(url, () => baseFetch(input, opts));
        } catch (err) {
          if (isNetworkError(err)) noteError(endpoint, c, 0, null);
          throw err;
        }
        if (res.status < 400) invalidate({ endpoint: endpoint.name });
        else noteError(endpoint, c, res.status, res);
        return res;
      }

      const auth = headerOf(opts.headers, 'authorization');
      const cred = auth ? createHash('sha256').update(auth).digest('hex').slice(0, 16) : 'anon';
      const key = `${endpoint.name} ${cred} ${method} ${headerOf(opts.headers, 'accept')} ${url}`;
      // `ibmFresh: true` (a caller that polls for state changes) skips the cache read; the answer still refreshes it.
      const { signal, ibmFresh, ...rest } = opts;
      const entry = endpoint.ttlMs > 0 && !ibmFresh ? cache.get(key) : null;
      const age = entry ? now() - entry.at : Infinity;
      if (entry && age < entry.ttlMs) {
        c.hits += 1;
        return responseOf(entry.snap);
      }
      if (entry && age < entry.ttlMs + entry.staleMs) {
        // Serve what we have now; refresh in the background (one refresh per key).
        c.staleHits += 1;
        load(baseFetch, key, url, rest, endpoint, c).catch(() => {});
        return responseOf(entry.snap);
      }
      c.misses += 1;
      return responseOf(await forCaller(load(baseFetch, key, url, rest, endpoint, c), signal));
    };
  }

  function metrics() {
    const byEndpoint = {};
    for (const e of ordered) byEndpoint[e.name] = { ttlSeconds: Math.round(e.ttlMs / 1000), ...countersFor(e.name) };
    const totals = emptyCounters();
    delete totals.lastError;
    for (const c of Object.values(byEndpoint)) for (const k of Object.keys(totals)) totals[k] += c[k];
    return { cacheEntries: cache.size, inFlight: inflight.size, maxConcurrentPerHost, maxAttempts, totals, endpoints: byEndpoint };
  }

  return { fetch: wrap(fetchImpl), wrap, invalidate, metrics };
}
