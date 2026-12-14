export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export const osbError = (status, description, error) => json(error ? { error, description } : { description }, status);

const enc = new TextEncoder();

// Constant-time string compare: always walks the longer input, folds the length difference into the result.
export function safeEqual(a, b) {
  const x = enc.encode(String(a));
  const y = enc.encode(String(b));
  const n = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function checkBasicAuth(request, env) {
  if (!env.BROKER_USER || !env.BROKER_PASSWORD) return false; // fail closed when secrets are missing
  const header = request.headers.get('authorization') || '';
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header);
  let decoded = '';
  try {
    decoded = m ? atob(m[1]) : '';
  } catch {
    decoded = '';
  }
  const i = decoded.indexOf(':');
  const user = i >= 0 ? decoded.slice(0, i) : '';
  const pass = i >= 0 ? decoded.slice(i + 1) : '';
  // Evaluate both so timing doesn't reveal which half was wrong.
  const okUser = safeEqual(user, env.BROKER_USER);
  const okPass = safeEqual(pass, env.BROKER_PASSWORD);
  return okUser && okPass && i >= 0;
}

// OSB: X-Broker-API-Version is required; this broker implements 2.12+ semantics (IBM sends 2.12).
export const MIN_MINOR = 11;
export function checkApiVersion(request) {
  const v = request.headers.get('x-broker-api-version');
  const m = /^(\d+)\.(\d+)$/.exec((v || '').trim());
  if (!m) return { ok: false, version: v, reason: 'X-Broker-API-Version header is required (2.x)' };
  if (Number(m[1]) !== 2 || Number(m[2]) < MIN_MINOR) {
    return { ok: false, version: v, reason: `Unsupported X-Broker-API-Version ${v}; this broker supports 2.${MIN_MINOR} and later 2.x` };
  }
  return { ok: true, version: v };
}

// "X-Broker-API-Originating-Identity: <platform> <base64 JSON>"; IBM Cloud sends platform "ibmcloud" and
// a JSON object with the caller's IAM ID ({"iam_id":"IBMid-..."}). Never throws.
export function parseOriginatingIdentity(value) {
  if (!value) return null;
  const m = /^(\S+)\s+([A-Za-z0-9+/=_-]+)$/.exec(value.trim());
  if (!m) return null;
  try {
    const bin = atob(m[2].replace(/-/g, '+').replace(/_/g, '/'));
    const obj = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    const iamId = obj && (obj.iam_id || obj.user_id || obj.iamId);
    return { platform: m[1], iamId: typeof iamId === 'string' ? iamId.slice(0, 200) : null };
  } catch {
    return null;
  }
}

export const INSTANCE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

export function regionFromCrn(crn) {
  // crn:v1:<cname>:<ctype>:<service>:<location>:<scope>:<instance>:<resource-type>:<resource>
  const parts = typeof crn === 'string' ? crn.split(':') : [];
  return parts.length >= 6 && parts[0] === 'crn' && parts[5] ? parts[5] : null;
}

// Never hang on IBM: every outbound call carries a deadline (an aborted fetch rejects, and callers treat it as a
// retryable failure). Keeps request handlers inside IBM's broker timeout and cron runs inside Workers' wall clock.
export const FETCH_TIMEOUT_MS = 10_000;
export function withTimeout(init = {}, ms = FETCH_TIMEOUT_MS) {
  if (init.signal || typeof AbortSignal === 'undefined' || !AbortSignal.timeout) return init;
  return { ...init, signal: AbortSignal.timeout(ms) };
}

// Counts outbound fetches so one invocation stays under the free plan's 50-subrequest cap.
export class Budget {
  constructor(max, fetchImpl) {
    this.max = max;
    this.used = 0;
    this.fetchImpl = fetchImpl;
  }
  remaining() {
    return this.max - this.used;
  }
  async fetch(url, init) {
    if (this.used >= this.max) throw new BudgetExceeded();
    this.used++;
    return this.fetchImpl(url, withTimeout(init));
  }
}
export class BudgetExceeded extends Error {
  constructor() {
    super('subrequest budget exhausted');
  }
}
