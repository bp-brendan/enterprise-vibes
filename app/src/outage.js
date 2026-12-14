// IBM Cloud outage messaging (same approach as Teamspace's src/outage.js): when IAM or Object Storage is down, say so plainly
// instead of a generic error. Wraps the shared da-kit IAM client and the services' fetch from outside (iam.js and
// errors.js are da-kit files CI checks are unedited).
import { httpError } from './errors.js';

export const IBM_STATUS_URL = 'https://cloud.ibm.com/status';
export const OUTAGE_CODE = 'ibm_cloud_outage';
const RECENT_MS = 2 * 60 * 1000;
const NETWORK_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT']);

/** What each IBM Cloud dependency is called, and what fails without it. `{p}` is the product ("the studio"). */
const SERVICES = {
  iam: { name: 'IBM Cloud sign-in (IAM)', upstream: 'IBM Cloud IAM', impact: '{p} can’t reach your site’s storage' },
  cos: { name: 'IBM Cloud Object Storage', upstream: 'IBM Cloud Object Storage', impact: '{p} can’t load or save your site' },
  appid: { name: 'IBM Cloud App ID', upstream: 'IBM Cloud App ID', impact: 'sign-in settings can’t be read or changed' },
  ibm: { name: 'IBM Cloud', upstream: 'IBM Cloud', impact: '{p} can’t finish this' }
};

/** Map an upstream service name ("IBM Cloud Projects", "COS") to a SERVICES key. */
export function serviceKeyFor(name = '') {
  const s = String(name);
  if (/\bIAM\b|identity/i.test(s)) return 'iam';
  if (/object storage|\bCOS\b/i.test(s)) return 'cos';
  if (/app ?id/i.test(s)) return 'appid';
  return 'ibm';
}

export function outageMessage(key, product = 'the app') {
  const svc = SERVICES[key] || SERVICES.ibm;
  return `${svc.name} isn’t responding right now, so ${svc.impact.replace('{p}', product)}. This is on IBM Cloud’s side; try again in a few minutes.`;
}

/** True for a fetch that failed before an answer: connection refused/reset, DNS, or a timeout. */
export function isNetworkError(err) {
  if (!err) return false;
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
  const code = err.code || err.cause?.code;
  if (code && NETWORK_CODES.has(code)) return true;
  return err instanceof TypeError && /fetch failed|network|socket/i.test(err.message || '');
}

/** An exposable 503 that names the IBM Cloud service, links IBM Cloud status and keeps the upstream status for Admins. */
export function outageError(key, upstream = {}, product = 'the app') {
  const k = SERVICES[key] ? key : 'ibm';
  const err = httpError(503, outageMessage(k, product), { expose: true });
  err.code = OUTAGE_CODE;
  err.outage = { service: k, statusUrl: IBM_STATUS_URL };
  err.upstream = {
    service: upstream.service || SERVICES[k].upstream,
    status: Number.isInteger(upstream.status) ? upstream.status : 0,
    transactionId: upstream.transactionId || '',
    requestId: upstream.requestId || ''
  };
  return err;
}

/**
 * The outage error for a caught error, or null when it isn't one: an upstream 5xx, a network failure tagged by
 * serviceFetch, or an outage error already made.
 */
export function asOutage(err, product = 'the app') {
  if (!err) return null;
  if (err.outage?.service) return err;
  const up = err.upstream;
  if (up && (up.status === 0 || up.status >= 500)) return outageError(serviceKeyFor(up.service), up, product);
  for (const e of [err, err.cause]) {
    const m = /^COS \w+ failed \((5\d\d)\)/.exec(e?.message || '');
    if (m) return outageError('cos', { status: Number(m[1]) }, product);
    if (e?.upstream && e !== err) return asOutage(e, product);
  }
  return null;
}

/** Remembers the last failure of each IBM Cloud dependency, so a generic error can be traced to its cause. */
export function createOutageTracker({ now = () => Date.now() } = {}) {
  const last = new Map();
  return {
    fail(key, details) {
      last.set(key, { ...details, at: now() });
    },
    ok(key) {
      last.delete(key);
    },
    recent(key) {
      const f = last.get(key);
      return f && now() - f.at < RECENT_MS ? f : null;
    }
  };
}

function idsFrom(res) {
  const get = (n) => String(res?.headers?.get?.(n) || '').slice(0, 128);
  return { transactionId: get('x-global-transaction-id') || get('transaction-id'), requestId: get('x-request-id') || get('x-correlation-id') };
}

/**
 * A fetch for one IBM Cloud dependency: idempotent reads (GET/HEAD, and the IAM token exchange) get a timeout and are
 * retried once with backoff on a 5xx or network failure; failures are recorded on the tracker; network failures are
 * tagged with the service so asOutage can name it.
 */
export function serviceFetch(fetchImpl, key, { tracker = null, timeoutMs = 30_000, retryDelayMs = 400, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const svc = SERVICES[key] || SERVICES.ibm;
  return async function fetchWithOutage(url, opts = {}) {
    const method = String(opts.method || 'GET').toUpperCase();
    const idempotent = method === 'GET' || method === 'HEAD' || /\/identity\/token\b/.test(String(url));
    const attempts = idempotent ? 2 : 1;
    for (let i = 0; i < attempts; i += 1) {
      const last = i === attempts - 1;
      try {
        const init = idempotent && !opts.signal && timeoutMs ? { ...opts, signal: AbortSignal.timeout(timeoutMs) } : opts;
        const res = await fetchImpl(url, init);
        if (res.status >= 500 && !last) {
          await res.body?.cancel?.().catch?.(() => {});
          await sleep(retryDelayMs);
          continue;
        }
        if (res.status >= 500) tracker?.fail(key, { service: svc.upstream, status: res.status, ...idsFrom(res) });
        else if (res.ok) tracker?.ok(key);
        return res;
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        if (!last) {
          await sleep(retryDelayMs);
          continue;
        }
        tracker?.fail(key, { service: svc.upstream, status: 0 });
        if (err && typeof err === 'object' && !err.upstream) err.upstream = { service: svc.upstream, status: 0, transactionId: '', requestId: '' };
        throw err;
      }
    }
    throw new Error('unreachable');
  };
}

/**
 * The da-kit IAM client, with its generic "could not get credentials" error replaced by the outage message when IAM
 * itself just failed (5xx, timeout or no connection). Pass it the IAM client built with serviceFetch(…, 'iam').
 */
export function wrapIamClient(iamClient, tracker, product = 'the app') {
  return {
    ...iamClient,
    async getAccessToken() {
      try {
        return await iamClient.getAccessToken();
      } catch (err) {
        const f = tracker.recent('iam');
        if (f) throw outageError('iam', f, product);
        throw err;
      }
    }
  };
}
