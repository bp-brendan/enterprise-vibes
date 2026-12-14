// Broker authentication. IBM's recommended scheme is "Bearer CRN": Resource Controller sends an IAM access token
// (JWT, RS256) whose identity is the broker's CRN. We verify it with WebCrypto against IAM's published keys and
// check the identity against ALLOWED_BROKER_CRNS. Basic stays as a fallback (BROKER_AUTH_MODE=basic|bearer_crn|both).
import { checkBasicAuth, withTimeout } from './util.js';

const SKEW_S = 60;
const JWKS_TTL_MS = 6 * 3_600_000; // re-read IAM's keyset at most every 6 hours unless a kid is missing
const MISS_REFETCH_MS = 60_000; // a token with an unknown kid triggers at most one IAM fetch a minute

// Per-isolate caches: imported CryptoKeys (importKey is the costly part) and the last keyset fetch.
const keyCache = new Map(); // `${jwksUrl}|${kid}` -> CryptoKey
const jwksState = new Map(); // jwksUrl -> { fetchedAt, lastMissFetch }
export function resetAuthCache() {
  keyCache.clear();
  jwksState.clear();
}

export function authMode(env) {
  const m = String(env.BROKER_AUTH_MODE || 'both').toLowerCase();
  return ['basic', 'bearer_crn', 'both'].includes(m) ? m : 'both';
}

const list = (v) => String(v || '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);

function b64urlBytes(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));

async function importJwk(jwk) {
  return crypto.subtle.importKey(
    'jwk',
    { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
}

async function loadKeys(url, fetchImpl, now) {
  const res = await fetchImpl(url, withTimeout({ headers: { accept: 'application/json' } }, 5000));
  if (!res.ok) throw new Error(`IAM keys HTTP ${res.status}`);
  const body = await res.json();
  for (const k of Array.isArray(body.keys) ? body.keys : []) {
    if (k && k.kid && k.kty === 'RSA' && k.n && k.e && (!k.use || k.use === 'sig')) {
      const id = `${url}|${k.kid}`;
      if (!keyCache.has(id)) keyCache.set(id, await importJwk(k));
    }
  }
  const st = jwksState.get(url) || {};
  jwksState.set(url, { ...st, fetchedAt: now });
}

async function keyFor(kid, cfg, fetchImpl, now) {
  const url = cfg.jwksUrl;
  const id = `${url}|${kid}`;
  const st = jwksState.get(url);
  const stale = !st || now - st.fetchedAt > JWKS_TTL_MS;
  if (keyCache.has(id) && !stale) return keyCache.get(id);
  if (stale || (now - (st.lastMissFetch || 0) > MISS_REFETCH_MS)) {
    jwksState.set(url, { ...(st || { fetchedAt: 0 }), lastMissFetch: now });
    try {
      await loadKeys(url, fetchImpl, now);
    } catch (err) {
      if (!keyCache.has(id)) throw err; // IAM down: keep using a key we already trust
    }
  }
  return keyCache.get(id) || null;
}

// Identity check per IBM's Bearer CRN docs: the token's subject is the broker's CRN (sub_type CRN, iam_id "crn-<crn>").
// Entries that are service IDs ("ServiceId-..." or "iam-ServiceId-...") match a service ID token (IBM's Bearer scheme).
export function identityAllowed(claims, allowed) {
  for (const a of allowed) {
    if (a.startsWith('crn:')) {
      if (claims.sub_type === 'CRN' && claims.sub === a) return true;
      if (claims.iam_id === `crn-${a}`) return true;
    } else {
      const sid = a.replace(/^iam-/, '');
      if (claims.sub === sid || claims.iam_id === `iam-${sid}`) return true;
    }
  }
  return false;
}

// Returns { ok, reason, claims }. Never throws.
export async function verifyBearer(token, env, cfg, fetchImpl, nowMs) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return { ok: false, reason: 'malformed token' };
    const header = b64urlJson(parts[0]);
    if (header.alg !== 'RS256' || !header.kid) return { ok: false, reason: 'unsupported token algorithm' };
    const claims = b64urlJson(parts[1]);
    const now = Math.floor(nowMs / 1000);
    // Cheap claim checks first so junk tokens never cost an RSA verify or an IAM fetch.
    if (typeof claims.exp !== 'number' || claims.exp + SKEW_S < now) return { ok: false, reason: 'token expired' };
    if (typeof claims.iat !== 'number' || claims.iat - SKEW_S > now) return { ok: false, reason: 'token issued in the future' };
    if (typeof claims.nbf === 'number' && claims.nbf - SKEW_S > now) return { ok: false, reason: 'token not yet valid' };
    if (!cfg.tokenIssuers.includes(claims.iss)) return { ok: false, reason: 'wrong issuer' };
    if (cfg.tokenAudience) {
      const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      if (!aud.includes(cfg.tokenAudience)) return { ok: false, reason: 'wrong audience' };
    }
    const allowed = list(env.ALLOWED_BROKER_CRNS);
    if (!allowed.length) return { ok: false, reason: 'ALLOWED_BROKER_CRNS is not set' };
    if (!identityAllowed(claims, allowed)) return { ok: false, reason: 'caller identity not allowed' };
    const key = await keyFor(header.kid, cfg, fetchImpl, nowMs);
    if (!key) return { ok: false, reason: 'unknown signing key' };
    const ok = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      b64urlBytes(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    return ok ? { ok: true, claims } : { ok: false, reason: 'bad signature' };
  } catch (err) {
    return { ok: false, reason: `token rejected: ${err && err.message}` };
  }
}

export async function authenticate(request, env, cfg, fetchImpl, nowMs) {
  const mode = authMode(env);
  const header = request.headers.get('authorization') || '';
  const bearer = /^Bearer\s+(\S+)$/i.exec(header);
  if (bearer && mode !== 'basic') return verifyBearer(bearer[1], env, cfg, fetchImpl, nowMs);
  if (/^Basic\s/i.test(header) && mode !== 'bearer_crn') {
    return checkBasicAuth(request, env) ? { ok: true } : { ok: false, reason: 'bad basic credentials' };
  }
  return { ok: false, reason: 'missing credentials' };
}

export function challenge(env) {
  const mode = authMode(env);
  const parts = [];
  if (mode !== 'basic') parts.push('Bearer realm="teamspace-broker"');
  if (mode !== 'bearer_crn') parts.push('Basic realm="teamspace-broker"');
  return parts.join(', ');
}
