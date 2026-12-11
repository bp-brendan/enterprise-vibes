import crypto from 'node:crypto';
import { OWNER_SIGNIN_MODES } from './config.js';
import { httpError, logError } from './errors.js';

const COOKIE_NAME = 'tc_session';
const OIDC_COOKIE_NAME = 'tc_oidc';
const DEMO_ROLE_COOKIE = 'tc_demo_role';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const OIDC_STATE_TTL_MS = 10 * 60 * 1000;
const CLOCK_SKEW_MS = 60 * 1000;
const EPOCH_CACHE_MS = 30 * 1000;
const JWKS_CACHE_MS = 60 * 60 * 1000;
const JWKS_MIN_REFETCH_MS = 60 * 1000;
const ALLOWED_IDPS = new Set(['cloud_directory', 'google', 'saml']);
const REFUSED_IDPS = new Set(['facebook', 'appid_anon', 'ibmid', 'appid_custom', 'custom']);

function base64UrlEncode(bufOrStr) {
  const buf = Buffer.isBuffer(bufOrStr) ? bufOrStr : Buffer.from(String(bufOrStr), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str) {
  const pad = (4 - (str.length % 4)) % 4;
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad);
  return Buffer.from(padded, 'base64');
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signInProvider(claims) {
  const amr = Array.isArray(claims?.amr) ? claims.amr.map((a) => String(a).toLowerCase()) : [];
  if (amr.some((a) => REFUSED_IDPS.has(a))) return amr.find((a) => REFUSED_IDPS.has(a));
  const named = Array.from(ALLOWED_IDPS).filter((idp) => amr.includes(idp));
  return named.length === 1 ? named[0] : null;
}

export function createSamlStatus(config, { iamClient, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const managementBase = config.appIdManagementUrl || (config.appIdTenantId ? `https://${config.region}.appid.cloud.ibm.com/management/v4/${config.appIdTenantId}` : '');
  let cache = null;
  let inFlight = null;

  async function read() {
    if (!managementBase || !iamClient?.isConfigured()) {
      return { active: false, displayName: null, error: true };
    }
    try {
      const token = await iamClient.getAccessToken();
      const res = await fetchImpl(`${managementBase}/config/idps/saml`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      });
      if (!res.ok) return { active: false, displayName: null, error: true };
      const body = await res.json();
      const active = body?.isActive === true;
      const rawName = typeof body?.config?.displayName === 'string' ? body.config.displayName.trim() : '';
      return { active, displayName: active ? rawName.slice(0, 50) || 'Company SSO' : null, error: false };
    } catch {
      return { active: false, displayName: null, error: true };
    }
  }

  async function getStatus() {
    const at = now();
    if (cache && at < cache.until) return cache.value;
    if (!inFlight) {
      inFlight = read()
        .then((value) => {
          cache = { value, until: now() + (value.error ? 10_000 : 60_000) };
          return value;
        })
        .finally(() => {
          inFlight = null;
        });
    }
    return inFlight;
  }

  return { getStatus };
}

export function createAuthManager(
  config,
  { store, iamService = null, samlStatus = null, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}
) {
  const signingSecret = config.sessionSecret || crypto.randomBytes(32).toString('hex');
  const isAppIdConfigured = Boolean(config.appIdOauthServerUrl && config.appIdClientId && config.appIdClientSecret);
  const isBootstrapConfigured = Boolean(config.bootstrapToken);
  const ownerSignin = OWNER_SIGNIN_MODES.includes(config.ownerSignin) ? config.ownerSignin : 'both';
  const allowedProviders = new Set(ownerSignin === 'password' ? ['cloud_directory'] : ['cloud_directory', 'google']);

  function hmac(purpose, payloadB64) {
    return base64UrlEncode(crypto.createHmac('sha256', signingSecret).update(`${purpose}.${payloadB64}`).digest());
  }

  function signValue(purpose, payloadObj) {
    const payloadB64 = base64UrlEncode(JSON.stringify(payloadObj));
    return `${payloadB64}.${hmac(purpose, payloadB64)}`;
  }

  function verifyValue(purpose, token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, sig] = parts;
    if (!timingSafeEqualStr(sig, hmac(purpose, payloadB64))) return null;
    try {
      const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));
      if (!payload || typeof payload.exp !== 'number' || now() > payload.exp) return null;
      return payload;
    } catch {
      return null;
    }
  }

  function cookieAttrs(name, value, { path = '/', maxAgeSec, isHttps }) {
    const attrs = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
    if (isHttps) attrs.push('Secure');
    return attrs.join('; ');
  }

  let epochCache = null;
  async function getEpoch() {
    if (epochCache && now() - epochCache.at < EPOCH_CACHE_MS) return epochCache.value;
    const value = store?.getSessionEpoch ? await store.getSessionEpoch() : 0;
    epochCache = { value, at: now() };
    return value;
  }

  async function logout() {
    if (!store?.bumpSessionEpoch) return;
    const value = await store.bumpSessionEpoch();
    epochCache = { value, at: now() };
  }

  async function resolveRoleForEmail(email, fallbackRole = 'user') {
    const normalized = String(email || '').trim().toLowerCase();
    if (!normalized) return fallbackRole;
    if (config.adminEmails.includes(normalized)) return 'admin';
    if (iamService?.resolveRole) {
      try {
        return await iamService.resolveRole(normalized);
      } catch (err) {
        logError('IAM role resolution failed', err);
      }
    }
    return fallbackRole;
  }

  function demoUserFromRequest(req) {
    if (!config.demoMode) return null;
    const cookies = parseCookies(req.headers.cookie || '');
    const headerRole = String(req.headers['x-demo-role'] || '').trim().toLowerCase();
    const roleRaw = headerRole || cookies[DEMO_ROLE_COOKIE] || 'admin';
    const role = roleRaw === 'user' ? 'user' : 'admin';
    return {
      email: role === 'admin' ? 'brendan@team-console.demo' : 'maya@team-console.demo',
      name: role === 'admin' ? 'Brendan F.' : 'Maya K.',
      initials: role === 'admin' ? 'BF' : 'MK',
      role,
      method: 'demo-mode',
      isBrowser: true
    };
  }

  async function verifySessionCookie(req) {
    const cookies = parseCookies(req.headers.cookie || '');
    const payload = verifyValue('session', cookies[COOKIE_NAME]);
    if (!payload) return null;
    const epoch = await getEpoch();
    if ((payload.ep ?? 0) !== epoch) return null;
    const role = await resolveRoleForEmail(payload.email, payload.role || 'user');
    return { ...payload, role, isBrowser: true };
  }

  async function authenticateRequest(req) {
    const authHeader = String(req.headers.authorization || '').trim();
    if (authHeader && /^bearer\s+/i.test(authHeader)) {
      const raw = authHeader.replace(/^bearer\s+/i, '').trim();
      if (config.mcpApiToken && timingSafeEqualStr(raw, config.mcpApiToken)) {
        return {
          email: config.adminEmail || 'mcp-agent@team-console',
          name: 'MCP Agent',
          initials: 'AI',
          role: 'user',
          method: 'mcp-bearer',
          isBrowser: false
        };
      }
      return null;
    }

    const cookieSession = await verifySessionCookie(req);
    if (cookieSession) return cookieSession;
    return demoUserFromRequest(req);
  }

  async function createSessionPayload(email, name, method, roleOverride = null) {
    const role = roleOverride || (await resolveRoleForEmail(email, 'user'));
    const parts = String(name || email || 'User').trim().split(/[\s@._-]+/).filter(Boolean);
    const initials = parts.length >= 2
      ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
      : String(parts[0] || 'TC').slice(0, 2).toUpperCase();
    return {
      email,
      name: name || email,
      initials,
      role,
      method,
      ep: await getEpoch()
    };
  }

  function buildSessionCookieHeader(sessionPayload, isHttps) {
    const value = signValue('session', { ...sessionPayload, exp: now() + SESSION_TTL_MS });
    return cookieAttrs(COOKIE_NAME, value, { maxAgeSec: Math.floor(SESSION_TTL_MS / 1000), isHttps });
  }

  function buildClearCookieHeader(isHttps) {
    return cookieAttrs(COOKIE_NAME, '', { maxAgeSec: 0, isHttps });
  }

  function buildDemoRoleCookieHeader(role, isHttps) {
    return cookieAttrs(DEMO_ROLE_COOKIE, role === 'user' ? 'user' : 'admin', {
      maxAgeSec: 7 * 24 * 3600,
      isHttps
    });
  }

  const bootstrapTokenHash = isBootstrapConfigured
    ? crypto.createHash('sha256').update(config.bootstrapToken, 'utf8').digest('hex')
    : '';

  async function handleBootstrap(token) {
    if (!isBootstrapConfigured) {
      return { ok: false, status: 404, reason: 'Launch link is not enabled.' };
    }
    if (!timingSafeEqualStr(token, config.bootstrapToken)) {
      return { ok: false, status: 401, reason: 'Invalid launch token.' };
    }
    if (await store.isBootstrapConsumed(bootstrapTokenHash)) {
      return { ok: false, status: 403, reason: 'This one-time launch link has already been used.' };
    }
    const email = config.adminEmail || 'admin@team-console.local';
    const consumed = await store.consumeBootstrap(email, bootstrapTokenHash);
    if (!consumed) {
      return { ok: false, status: 403, reason: 'This one-time launch link has already been used.' };
    }
    return {
      ok: true,
      session: await createSessionPayload(email, email.split('@')[0], 'bootstrap-launch-url', 'admin')
    };
  }

  function getBaseUrl(req) {
    if (config.publicBaseUrl) return config.publicBaseUrl;
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim().toLowerCase() === 'https' ? 'https' : 'http';
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${config.port}`).split(',')[0].trim();
    const host = /^[A-Za-z0-9.\-:[\]]+$/.test(rawHost) ? rawHost : `localhost:${config.port}`;
    return `${proto}://${host}`;
  }

  async function createOidcLogin(req, isHttps) {
    if (!isAppIdConfigured) return null;
    const state = base64UrlEncode(crypto.randomBytes(24));
    const nonce = base64UrlEncode(crypto.randomBytes(24));
    const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
    const codeChallenge = base64UrlEncode(crypto.createHash('sha256').update(codeVerifier).digest());
    const cookieValue = signValue('oidc', { s: state, v: codeVerifier, n: nonce, exp: now() + OIDC_STATE_TTL_MS });
    const redirectUri = `${getBaseUrl(req)}/auth/callback`;
    const qs = new URLSearchParams({
      client_id: config.appIdClientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256'
    });
    return {
      url: `${config.appIdOauthServerUrl}/authorization?${qs.toString()}`,
      cookie: cookieAttrs(OIDC_COOKIE_NAME, cookieValue, {
        path: '/auth',
        maxAgeSec: Math.floor(OIDC_STATE_TTL_MS / 1000),
        isHttps
      })
    };
  }

  function buildClearOidcCookieHeader(isHttps) {
    return cookieAttrs(OIDC_COOKIE_NAME, '', { path: '/auth', maxAgeSec: 0, isHttps });
  }

  let jwksCache = { keys: [], fetchedAt: 0 };
  async function getSigningKey(kid) {
    const pick = (keys) => (kid ? keys.find((k) => k.kid === kid) : keys.length === 1 ? keys[0] : null);
    let jwk = now() - jwksCache.fetchedAt < JWKS_CACHE_MS ? pick(jwksCache.keys) : null;
    if (!jwk && (jwksCache.fetchedAt === 0 || now() - jwksCache.fetchedAt >= JWKS_MIN_REFETCH_MS)) {
      const res = await fetchImpl(`${config.appIdOauthServerUrl}/publickeys`, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`App ID public keys unavailable (${res.status})`);
      const data = await res.json();
      jwksCache = { keys: Array.isArray(data?.keys) ? data.keys : [], fetchedAt: now() };
      jwk = pick(jwksCache.keys);
    }
    if (!jwk || jwk.kty !== 'RSA') throw new Error('No matching App ID signing key');
    return crypto.createPublicKey({ key: { kty: jwk.kty, n: jwk.n, e: jwk.e }, format: 'jwk' });
  }

  async function verifyIdToken(idToken, expectedNonce) {
    const parts = String(idToken || '').split('.');
    if (parts.length !== 3) throw new Error('Malformed id_token');
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8'));
    const claims = JSON.parse(base64UrlDecode(parts[1]).toString('utf8'));
    if (header?.alg !== 'RS256') throw new Error('id_token must use RS256');
    const key = await getSigningKey(header.kid);
    const valid = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8'), key, base64UrlDecode(parts[2]));
    if (!valid) throw new Error('Invalid id_token signature');
    const expectedIss = config.appIdOauthServerUrl.replace(/\/+$/, '');
    if (String(claims.iss || '').replace(/\/+$/, '') !== expectedIss) throw new Error('Issuer mismatch');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(config.appIdClientId)) throw new Error('Audience mismatch');
    const nowMs = now();
    if (typeof claims.exp !== 'number' || claims.exp * 1000 + CLOCK_SKEW_MS < nowMs) throw new Error('Token expired');
    if (!expectedNonce || !timingSafeEqualStr(claims.nonce, expectedNonce)) throw new Error('Nonce mismatch');
    return claims;
  }

  async function handleOidcCallback(req, code, state) {
    if (!isAppIdConfigured) return { ok: false, status: 503, reason: 'App ID is not configured.' };
    const cookies = parseCookies(req.headers.cookie || '');
    const stored = verifyValue('oidc', cookies[OIDC_COOKIE_NAME]);
    if (!stored || !timingSafeEqualStr(stored.s, state)) {
      return { ok: false, status: 400, reason: 'Sign-in attempt expired. Please try again.' };
    }
    const redirectUri = `${getBaseUrl(req)}/auth/callback`;
    const basicAuth = Buffer.from(`${config.appIdClientId}:${config.appIdClientSecret}`).toString('base64');
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: stored.v
    });
    const res = await fetchImpl(`${config.appIdOauthServerUrl}/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: body.toString()
    });
    if (!res.ok) return { ok: false, status: 401, reason: 'App ID rejected authorization code.' };
    const tokens = await res.json();
    let claims;
    try {
      claims = await verifyIdToken(tokens?.id_token, stored.n);
    } catch {
      return { ok: false, status: 401, reason: 'Could not verify App ID token.' };
    }
    const provider = signInProvider(claims);
    if (!provider || (provider !== 'saml' && !allowedProviders.has(provider))) {
      return { ok: false, status: 403, reason: 'Sign-in provider is not permitted.' };
    }
    if (provider === 'saml') {
      const sso = samlStatus ? await samlStatus.getStatus() : { active: false };
      if (!sso.active) return { ok: false, status: 403, reason: 'Company SSO is disabled.' };
    }
    const email = String(claims.email || '').trim().toLowerCase();
    if (!email) return { ok: false, status: 403, reason: 'Signed-in identity did not provide an email.' };
    const displayName = String(claims.name || email.split('@')[0]).trim();
    return {
      ok: true,
      session: await createSessionPayload(email, displayName, provider === 'saml' ? 'saml-sso' : 'appid-oidc')
    };
  }

  function requireAdmin(session) {
    if (!session) throw httpError(401, 'Authentication required.');
    if (session.role !== 'admin') {
      throw httpError(403, 'Admin privileges are required for this action.');
    }
  }

  return {
    isAppIdConfigured,
    isBootstrapConfigured,
    authenticateRequest,
    requireAdmin,
    getBaseUrl,
    buildSessionCookieHeader,
    buildClearCookieHeader,
    buildClearOidcCookieHeader,
    buildDemoRoleCookieHeader,
    handleBootstrap,
    createOidcLogin,
    handleOidcCallback,
    verifyIdToken,
    logout
  };
}
