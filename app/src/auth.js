import crypto from 'node:crypto';
import { OWNER_SIGNIN_MODES } from './config.js';
import { httpError, logError } from './errors.js';
import { asOutage } from './outage.js';
import { sanitizeReturnPath } from './return-path.js';

const COOKIE_NAME = 'ev_session';
const OIDC_COOKIE_NAME = 'ev_oidc';
// Passkey sessions on HTTPS: the browser then refuses a cookie of this name set by any other host, such as the site's.
const HOST_COOKIE_NAME = `__Host-${COOKIE_NAME}`;
// Shown for an owner who has not given an email address (the launch link only).
const OWNER_PLACEHOLDER = 'owner@enterprise-vibes';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const OIDC_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const CLOCK_SKEW_MS = 60 * 1000;
// Hints appended to the OIDC state, which App ID returns unchanged (base64url never contains '~'). They survive a lost
// or expired ev_oidc cookie: "~r" marks an automatic retry (so it happens once), "~s<return path>" a hosted-tool
// sign-in. They are not signed and grant nothing: they only choose which sign-in to start again.
const OIDC_RETRY_MARK = 'r';
const OIDC_SITE_MARK = 's';
const MAX_STATE_RETURN = 300;
const EPOCH_CACHE_MS = 30 * 1000;
const JWKS_CACHE_MS = 60 * 60 * 1000;
const JWKS_MIN_REFETCH_MS = 60 * 1000;
const MAX_ACTIVE_AGENT_TOKENS = 5;
const ALLOWED_TOKEN_TTL_DAYS = new Set([7, 30, 90]);
const TOKEN_USAGE_WRITE_INTERVAL_MS = 5 * 60 * 1000;
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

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

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isLoopbackRequest(req) {
  const remote = req?.socket?.remoteAddress || '';
  if (!LOOPBACK_ADDRESSES.has(remote)) return false;
  // A local reverse proxy forwarding a remote client is not "local".
  const xff = String(req.headers?.['x-forwarded-for'] || '').trim();
  if (xff) {
    return xff.split(',').every((h) => LOOPBACK_ADDRESSES.has(h.trim()));
  }
  return true;
}

/** The hints in an OIDC state: { retried, site: { ret } | null }. Anything unreadable is ignored. */
export function parseStateHints(state) {
  const [, ...marks] = String(state || '').slice(0, 2048).split('~');
  const site = marks.find((m) => m.startsWith(OIDC_SITE_MARK));
  return {
    retried: marks.includes(OIDC_RETRY_MARK),
    site: site === undefined ? null : { ret: sanitizeReturnPath(base64UrlDecode(site.slice(1)).toString('utf8')) }
  };
}

class IdTokenError extends Error {}

const OWNER_IDPS = ['cloud_directory', 'google', 'saml'];
// App ID identity providers the studio never accepts. A token naming any of them is refused even if it also
// names an accepted provider. SAML (company SSO) is accepted only while App ID's SAML provider is active
// (checked at sign-in, fail-closed).
const REFUSED_IDPS = new Set(['facebook', 'appid_anon', 'ibmid', 'appid_custom', 'custom']);

/**
 * The App ID identity provider that signed the user in, from the id_token's `amr` claim
 * (["cloud_directory"], ["google"] or ["saml"]). Returns null unless exactly one accepted provider is named and no
 * refused one is, so a missing, empty or ambiguous amr fails closed. Other entries (such as an MFA factor)
 * are ignored.
 */
export function signInProvider(claims) {
  const amr = Array.isArray(claims?.amr) ? claims.amr.map((a) => String(a).toLowerCase()) : [];
  if (amr.some((a) => REFUSED_IDPS.has(a))) return amr.find((a) => REFUSED_IDPS.has(a));
  const named = OWNER_IDPS.filter((idp) => amr.includes(idp));
  return named.length === 1 ? named[0] : null;
}

// The one-time launch link works for 7 days after Terraform issued its token (BOOTSTRAP_TOKEN_ISSUED_AT).
export const LAUNCH_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ISSUED_AT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const ISSUED_AT_SKEW_MS = 60 * 60 * 1000;

/**
 * Whether a launch link issued at `issuedAt` (RFC 3339) has expired, by the server's clock. Fails closed: a missing or
 * invalid time, or one more than an hour ahead, counts as expired.
 */
export function launchLinkExpired(issuedAt, nowMs = Date.now()) {
  const issued = ISSUED_AT_RE.test(String(issuedAt || '')) ? Date.parse(issuedAt) : NaN;
  if (!Number.isFinite(issued) || issued - nowMs > ISSUED_AT_SKEW_MS) return true;
  return nowMs - issued >= LAUNCH_LINK_TTL_MS;
}

export function createAuthManager(config, { storage, fetchImpl = globalThis.fetch, now = () => Date.now(), userDirectory = null, samlStatus = null, passkeys = null } = {}) {
  // SIGNIN_METHOD=passkey: App ID is off whatever else is set, and only sessions made with a passkey count.
  const passkeyMode = config.signinMethod === 'passkey';
  const signingSecret = config.sessionSecret || crypto.randomBytes(32).toString('hex');

  const isAppIdConfigured = !passkeyMode && Boolean(config.appIdOauthServerUrl && config.appIdClientId && config.appIdClientSecret);
  const isBootstrapConfigured = Boolean(config.bootstrapToken);
  // Local-dev auto sign-in: only with local storage, no auth configured, studio role, loopback callers.
  const isLocalDevAutoMode =
    !passkeyMode &&
    !isAppIdConfigured &&
    !isBootstrapConfigured &&
    config.storageMode === 'local' &&
    (config.appRole || 'studio') === 'studio';
  const configuredOwner = String(config.adminEmail || '').trim().toLowerCase();
  // Which App ID identity providers may sign the owner in (owner_signin in Terraform). Cloud Directory
  // (email and password) is always accepted: it is the break-glass path even when owner_signin is "google".
  // Company SSO (SAML) is accepted only while App ID's SAML provider is active (samlStatus, read at sign-in and
  // fail-closed). Every other provider (Facebook, anonymous, IBMid, custom) is refused, whatever the tenant allows.
  const ownerSignin = OWNER_SIGNIN_MODES.includes(config.ownerSignin) ? config.ownerSignin : 'both';
  const allowedProviders = new Set(ownerSignin === 'password' ? ['cloud_directory'] : ['cloud_directory', 'google']);
  const OWNER_CACHE_MS = 30 * 1000;
  let ownerCache = null; // { value, at }

  /** Owner email of record: ADMIN_EMAIL, else the first-run claim in _meta/owner.json. */
  async function getOwnerEmail() {
    if (configuredOwner) return configuredOwner;
    if (ownerCache && (ownerCache.value || now() - ownerCache.at < OWNER_CACHE_MS)) return ownerCache.value;
    const rec = storage?.getOwner ? await storage.getOwner() : null;
    ownerCache = { value: rec?.email || '', at: now() };
    return ownerCache.value;
  }

  function setOwnerCache(email) {
    ownerCache = { value: String(email || '').toLowerCase(), at: now() };
  }

  // ---------- signed cookie primitives ----------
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

  // ---------- session epoch (logout invalidates outstanding cookies) ----------
  let epochCache = null; // { value, at }

  async function getEpoch({ fresh = false } = {}) {
    if (!fresh && epochCache && now() - epochCache.at < EPOCH_CACHE_MS) return epochCache.value;
    const value = storage?.getSessionEpoch ? await storage.getSessionEpoch() : 0;
    epochCache = { value, at: now() };
    return value;
  }

  async function logout() {
    if (!storage?.bumpSessionEpoch) return;
    const value = await storage.bumpSessionEpoch();
    epochCache = { value, at: now() };
  }

  async function verifySessionCookie(req) {
    const cookies = parseCookies(req.headers.cookie || '');
    const payload = verifyValue('session', cookies[passkeyMode && passkeys?.isHttps(req) ? HOST_COOKIE_NAME : COOKIE_NAME]);
    if (!payload || passkeyMode !== (payload.method === 'passkey')) return null;
    let epoch;
    let email;
    try {
      epoch = await getEpoch();
      if (passkeyMode) {
        if (!(await passkeys?.ownerHasPasskey(payload.pk))) return null;
        email = (await getOwnerEmail()) || OWNER_PLACEHOLDER; // a label that may change: the passkey is what counts
      }
    } catch (err) {
      // Still refused, but not as "signed out": the cookie can't be checked while the session record is unreadable.
      logError('Session epoch read failed', err);
      throw asOutage(err, 'the studio') || httpError(503, "Your sign-in can't be checked right now because the studio can't read its storage. Try again in a few minutes.", { expose: true });
    }
    if ((payload.ep ?? 0) !== epoch) return null;
    return passkeyMode ? { ...payload, email } : payload;
  }

  function localDevSession(req) {
    if (!isLocalDevAutoMode || !isLoopbackRequest(req)) return null;
    return {
      email: configuredOwner || 'developer@local.enterprise-vibes',
      method: 'local-dev',
      exp: now() + SESSION_TTL_MS
    };
  }

  async function getSession(req) {
    const cookieSession = await verifySessionCookie(req);
    if (cookieSession) return cookieSession;
    return localDevSession(req);
  }

  async function createSessionPayload(email, method, idp = '') {
    return { email, method, ...(idp ? { idp } : {}), ep: await getEpoch() };
  }

  const sessionCookieName = (isHttps) => (passkeyMode && isHttps ? HOST_COOKIE_NAME : COOKIE_NAME);

  function buildSessionCookieHeader(sessionPayload, isHttps) {
    const value = signValue('session', { ...sessionPayload, exp: now() + SESSION_TTL_MS });
    return cookieAttrs(sessionCookieName(isHttps), value, { maxAgeSec: Math.floor(SESSION_TTL_MS / 1000), isHttps });
  }

  function buildClearCookieHeader(isHttps) {
    return cookieAttrs(sessionCookieName(isHttps), '', { maxAgeSec: 0, isHttps });
  }

  /** The studio session for the owner who just used this passkey. */
  async function createPasskeySession(recordId) {
    return { ...passkeys.sessionFor(recordId), ep: await getEpoch({ fresh: true }) };
  }

  /**
   * Ends every session of the owner, here and on the site, except the one that asks: its cookie, with the time it has
   * left, when it may go on.
   */
  async function endOtherSessions(session, isHttps, { keep }) {
    await logout();
    if (!keep) return buildClearCookieHeader(isHttps);
    const { method, pk, at, exp } = session;
    return cookieAttrs(sessionCookieName(isHttps), signValue('session', { method, pk, at, ep: await getEpoch(), exp }), { maxAgeSec: Math.max(0, Math.floor((exp - now()) / 1000)), isHttps });
  }

  // ---------- one-time bootstrap launch URL ----------
  // The consumed marker records a SHA-256 hash of the token that used it, so a new BOOTSTRAP_TOKEN
  // (rotate_bootstrap_token in IBM Cloud Projects) re-arms the launch link. Markers written before v2 carry
  // no hash; they count as consumed unless the deployment says the token has been rotated since.
  const bootstrapTokenHash = isBootstrapConfigured
    ? crypto.createHash('sha256').update(config.bootstrapToken, 'utf8').digest('hex')
    : '';
  const bootstrapOpts = { legacyConsumed: !config.bootstrapTokenRotated };

  async function isBootstrapConsumed() {
    if (!storage?.isBootstrapConsumed) return false;
    if (passkeyMode && isBootstrapConfigured && passkeys?.enabled && (await passkeys.launchLinkUsed(bootstrapTokenHash))) return true;
    return storage.isBootstrapConsumed(bootstrapTokenHash, bootstrapOpts);
  }

  async function checkBootstrapToken(token) {
    if (!isBootstrapConfigured) {
      return { ok: false, status: 404, code: 'disabled', reason: 'The one-time launch link is not enabled for this studio.' };
    }
    if (!timingSafeEqualStr(token, config.bootstrapToken)) {
      return { ok: false, status: 401, code: 'invalid', reason: 'This launch link is not valid.' };
    }
    if (await isBootstrapConsumed()) {
      return { ok: false, status: 403, code: 'used', reason: 'This one-time launch link has already been used.' };
    }
    if (launchLinkExpired(config.bootstrapTokenIssuedAt, now())) {
      return { ok: false, status: 403, code: 'expired', reason: 'This one-time launch link has expired.' };
    }
    return { ok: true };
  }

  async function handleBootstrap(token) {
    // With passkeys the link lets its holder create one (passkeys.js); by itself it never signs anyone in.
    if (passkeyMode) return { ok: false, status: 404, code: 'disabled', reason: 'The launch link opens the page that creates your passkey.' };
    const check = await checkBootstrapToken(token);
    if (!check.ok) return check;
    const email = (await getOwnerEmail()) || 'deployer@ibm-cloud';
    const consumed = await storage.consumeBootstrap(email, bootstrapTokenHash, bootstrapOpts);
    if (!consumed) {
      return { ok: false, status: 403, code: 'used', reason: 'This one-time launch link has already been used.' };
    }
    return { ok: true, session: await createSessionPayload(email, 'bootstrap-launch-url') };
  }

  function getBaseUrl(req) {
    if (config.publicBaseUrl) return config.publicBaseUrl;
    if (config.passkeyOrigin) return config.passkeyOrigin;
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim().toLowerCase() === 'https' ? 'https' : 'http';
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${config.port}`).split(',')[0].trim();
    const host = /^[A-Za-z0-9.\-:[\]]+$/.test(rawHost) ? rawHost : `localhost:${config.port}`;
    return `${proto}://${host}`;
  }

  // ---------- App ID OIDC (state/PKCE/nonce in a signed, browser-bound cookie) ----------
  async function getOidcConfigProblem() {
    if (!isAppIdConfigured) return 'App ID sign-in is not configured for this studio.';
    if (!(await getOwnerEmail())) {
      return 'App ID sign-in is not set up yet because this studio has no owner email. ' +
        'Open the one-time studio_launch_url from IBM Cloud Projects first and finish "Set up sign-in", ' +
        'or set admin_email in IBM Cloud Projects and redeploy. Link used or expired? Change rotate_bootstrap_token there and deploy for a new one.';
    }
    return null;
  }

  /**
   * Starts App ID sign-in. `site` ({ h, ret }) marks a hosted-tool sign-in (share_mode "users" / invited
   * colleagues): the callback then issues a site-user ticket instead of a studio session. `retry` marks the one
   * automatic retry after an expired attempt.
   */
  async function createOidcLogin(req, isHttps, { site = null, retry = false } = {}) {
    if (await getOidcConfigProblem()) return null;
    const siteRet = site ? sanitizeReturnPath(site.ret) : '/';
    const state = base64UrlEncode(crypto.randomBytes(24)) +
      (retry ? `~${OIDC_RETRY_MARK}` : '') +
      (site ? `~${OIDC_SITE_MARK}${base64UrlEncode(siteRet.length <= MAX_STATE_RETURN ? siteRet : '/')}` : '');
    const nonce = base64UrlEncode(crypto.randomBytes(24));
    const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
    const codeChallenge = base64UrlEncode(crypto.createHash('sha256').update(codeVerifier).digest());
    const cookieValue = signValue('oidc', {
      s: state,
      v: codeVerifier,
      n: nonce,
      ...(site ? { f: 'site', h: String(site.h), ret: String(site.ret || '/') } : {}),
      exp: now() + OIDC_STATE_TTL_MS
    });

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

  // JWKS cache for App ID public keys
  let jwksCache = { keys: [], fetchedAt: 0 };

  async function fetchJwks() {
    const res = await fetchImpl(`${config.appIdOauthServerUrl}/publickeys`, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new IdTokenError(`App ID public keys unavailable (${res.status})`);
    const data = await res.json();
    const keys = Array.isArray(data?.keys) ? data.keys : [];
    jwksCache = { keys, fetchedAt: now() };
    return keys;
  }

  async function getSigningKey(kid) {
    const pick = (keys) => (kid ? keys.find((k) => k.kid === kid) : keys.length === 1 ? keys[0] : null);
    let jwk = now() - jwksCache.fetchedAt < JWKS_CACHE_MS ? pick(jwksCache.keys) : null;
    if (!jwk && (jwksCache.fetchedAt === 0 || now() - jwksCache.fetchedAt >= JWKS_MIN_REFETCH_MS || jwksCache.keys.length === 0)) {
      jwk = pick(await fetchJwks());
    }
    if (!jwk) throw new IdTokenError('No App ID public key matches the id_token');
    if (jwk.kty !== 'RSA') throw new IdTokenError('Unexpected App ID key type');
    const { kty, n, e } = jwk;
    return crypto.createPublicKey({ key: { kty, n, e }, format: 'jwk' });
  }

  async function verifyIdToken(idToken, expectedNonce) {
    const parts = String(idToken || '').split('.');
    if (parts.length !== 3) throw new IdTokenError('Missing or malformed id_token');
    let header;
    let claims;
    try {
      header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8'));
      claims = JSON.parse(base64UrlDecode(parts[1]).toString('utf8'));
    } catch {
      throw new IdTokenError('Unreadable id_token');
    }
    if (header?.alg !== 'RS256') throw new IdTokenError('id_token must be RS256 signed');
    const key = await getSigningKey(header.kid);
    const valid = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8'),
      key,
      base64UrlDecode(parts[2])
    );
    if (!valid) throw new IdTokenError('id_token signature is invalid');

    const expectedIss = config.appIdOauthServerUrl.replace(/\/+$/, '');
    if (String(claims.iss || '').replace(/\/+$/, '') !== expectedIss) throw new IdTokenError('id_token issuer mismatch');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(config.appIdClientId)) throw new IdTokenError('id_token audience mismatch');
    const nowMs = now();
    if (typeof claims.exp !== 'number' || claims.exp * 1000 + CLOCK_SKEW_MS < nowMs) throw new IdTokenError('id_token has expired');
    if (typeof claims.iat === 'number' && claims.iat * 1000 - CLOCK_SKEW_MS > nowMs) {
      throw new IdTokenError('id_token issued in the future');
    }
    if (!expectedNonce || !timingSafeEqualStr(claims.nonce, expectedNonce)) throw new IdTokenError('id_token nonce mismatch');
    return claims;
  }

  async function handleOidcCallback(req, code, state) {
    const problem = await getOidcConfigProblem();
    if (problem) return { ok: false, status: 503, code: 'config', reason: problem };
    const ownerEmail = await getOwnerEmail();

    const cookies = parseCookies(req.headers.cookie || '');
    const stored = verifyValue('oidc', cookies[OIDC_COOKIE_NAME]);
    if (!stored || !timingSafeEqualStr(stored.s, state)) {
      return {
        ok: false,
        status: 400,
        code: 'state',
        expired: true,
        reason: 'Your sign-in attempt expired or was started in a different browser. Please sign in again.'
      };
    }

    const redirectUri = `${getBaseUrl(req)}/auth/callback`;
    const basicAuth = Buffer.from(`${config.appIdClientId}:${config.appIdClientSecret}`).toString('base64');
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: stored.v
    });

    let tokens;
    try {
      const res = await fetchImpl(`${config.appIdOauthServerUrl}/token`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json'
        },
        body: body.toString()
      });
      if (!res.ok) {
        let detail = '';
        try {
          detail = (await res.text()).slice(0, 300);
        } catch {
          // ignore
        }
        logError(`App ID token exchange failed (${res.status})`, new Error(detail));
        return { ok: false, status: 401, code: 'exchange', reason: 'IBM Cloud App ID did not accept the sign-in. Please try again.' };
      }
      tokens = await res.json();
    } catch (err) {
      logError('App ID token exchange error', err);
      return { ok: false, status: 502, code: 'exchange', reason: 'IBM Cloud App ID could not be reached. Please try again.' };
    }

    let claims;
    try {
      claims = await verifyIdToken(tokens?.id_token, stored.n);
    } catch (err) {
      logError('App ID id_token rejected', err);
      return { ok: false, status: 401, code: 'id_token', reason: 'The sign-in response could not be verified. Please try again.' };
    }

    const userEmail = String(claims.email || '').trim().toLowerCase();
    const provider = signInProvider(claims);
    // The same providers are accepted for the owner and for invited colleagues: a colleague can use any
    // sign-in this studio allows, but only if their email is on the users list (checked below).
    if (!provider || (provider !== 'saml' && !allowedProviders.has(provider))) {
      return {
        ok: false,
        status: 403,
        code: 'provider',
        reason: ownerSignin === 'password'
          ? 'This studio only accepts sign-in with your email and password.'
          : 'This studio only accepts sign-in with Google or with your email and password.'
      };
    }
    // Company SSO (SAML): only while App ID's SAML provider is active, which the studio reads from App ID's
    // management API (cached 60 s). If that read fails, SAML sign-ins are refused. The company identity provider
    // asserts the email (NameID emailAddress); App ID may not pass email_verified for SAML, so a SAML sign-in
    // counts as verified, but it must carry an email and still has to match the owner or the invite list below.
    if (provider === 'saml') {
      const sso = samlStatus ? await samlStatus.getStatus() : { active: false, error: true };
      if (!sso.active) {
        return {
          ok: false,
          status: 403,
          code: 'sso_off',
          reason: sso.error
            ? "Company sign-in can't be checked right now, so it is refused. Try again in a minute, or sign in another way."
            : 'Company sign-in is turned off for this studio.'
        };
      }
      if (!userEmail) {
        return {
          ok: false,
          status: 403,
          code: 'sso_no_email',
          reason: 'Your company sign-in did not include an email address. Ask your IT team to send the email as the NameID (emailAddress format) or as the email attribute.'
        };
      }
    }
    const isOwner = Boolean(userEmail) && timingSafeEqualStr(userEmail, ownerEmail);
    const forSite = stored.f === 'site' ? { h: String(stored.h || ''), ret: String(stored.ret || '/') } : null;
    // Invited colleagues (fail-closed lookup in _meta/users.json; null when colleague access is off).
    const invited = !isOwner && userEmail && userDirectory ? await userDirectory.lookup(userEmail, { fresh: true }) : null;
    // Cloud Directory users created through the management API (Terraform, the first-run claim, or a colleague
    // invite) may be unverified, and Cloud Directory's identity_confirm_access_mode is OFF, so an unverified email
    // is accepted only through Cloud Directory and only for the exact owner of record, or for a colleague whose
    // App ID account this studio created (they set their password from the reset email App ID sent to that
    // address). Google and pre-existing App ID accounts must vouch for the email: an email_verified of false is
    // refused (App ID passes Google's verified primary email).
    if (claims.email_verified === false && provider !== 'saml') {
      const viaCloudDirectory = provider === 'cloud_directory';
      const ownerOk = isOwner && viaCloudDirectory;
      const colleagueOk = Boolean(forSite && invited && invited.createdByStudio === true && viaCloudDirectory);
      if (!ownerOk && !colleagueOk) {
        return { ok: false, status: 403, code: 'unverified', reason: 'Your email address is not verified yet.' };
      }
    }

    if (forSite) {
      if (isOwner) return { ok: true, email: userEmail, role: 'owner', forSite };
      if (invited) return { ok: true, email: userEmail, role: 'user', forSite };
      return {
        ok: false,
        status: 403,
        code: 'not_invited',
        reason: "You don't have access to these tools yet. Ask the person who shared them to invite your email address."
      };
    }

    if (!isOwner) {
      return {
        ok: false,
        status: 403,
        code: 'not_owner',
        invited: Boolean(invited),
        reason: invited
          ? 'The studio is only for its owner. To use the tools you were invited to, open the tool link you were sent.'
          : 'This studio is locked to its owner. Sign in with the admin email used to deploy it.'
      };
    }

    return { ok: true, email: userEmail, role: 'owner', session: await createSessionPayload(userEmail, 'appid-oidc', provider) };
  }

  // ---------- agent tokens ----------
  function hashToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken || ''), 'utf8').digest('hex');
  }

  function isTokenActive(record, currentMs = now()) {
    if (!record || record.revokedAt) return false;
    if (record.expiresAt && Date.parse(record.expiresAt) <= currentMs) return false;
    return true;
  }

  function sanitizeTokenRecord(record, usage = {}, currentMs = now()) {
    return {
      id: record.id,
      label: record.label,
      prefix: record.prefix,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      lastUsedAt: usage[record.id] || record.lastUsedAt || null,
      revokedAt: record.revokedAt || null,
      active: isTokenActive(record, currentMs)
    };
  }

  async function listAgentTokens() {
    if (!storage?.getAgentTokens) return [];
    const tokens = await storage.getAgentTokens();
    const usage = storage.getAgentTokenUsage ? await storage.getAgentTokenUsage() : {};
    const currentMs = now();
    return tokens.map((rec) => sanitizeTokenRecord(rec, usage, currentMs));
  }

  async function countActiveAgentTokens() {
    if (!storage?.getAgentTokens) return 0;
    const tokens = await storage.getAgentTokens();
    const currentMs = now();
    return tokens.filter((rec) => isTokenActive(rec, currentMs)).length;
  }

  async function createAgentToken({ label, ttlDays = 30 } = {}) {
    if (!storage?.updateAgentTokens) {
      throw new Error('Storage backend does not support agent tokens');
    }
    const parsedTtl = Number(ttlDays);
    if (!ALLOWED_TOKEN_TTL_DAYS.has(parsedTtl)) {
      throw httpError(400, 'ttlDays must be one of 7, 30, or 90');
    }

    const rawLabel = String(label || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 64);
    const token = `ev_agent_${base64UrlEncode(crypto.randomBytes(32))}`;
    const id = `tok_${crypto.randomBytes(6).toString('hex')}`;
    const currentMs = now();
    const record = {
      id,
      label: rawLabel || 'AI Agent',
      prefix: `${token.slice(0, 14)}…`,
      hash: hashToken(token),
      createdAt: new Date(currentMs).toISOString(),
      expiresAt: new Date(currentMs + parsedTtl * 24 * 60 * 60 * 1000).toISOString(),
      revokedAt: null
    };

    await storage.updateAgentTokens((existing) => {
      const activeCount = existing.filter((rec) => isTokenActive(rec, currentMs)).length;
      if (activeCount >= MAX_ACTIVE_AGENT_TOKENS) {
        throw httpError(400, `Maximum of ${MAX_ACTIVE_AGENT_TOKENS} active agent tokens reached; revoke an existing token first.`);
      }
      return [record, ...existing].slice(0, 25);
    });

    return { token, record: sanitizeTokenRecord(record, {}, currentMs) };
  }

  /**
   * Regenerate prompt: tokens are stored hashed, so the plaintext can't be shown again. Issues a replacement with the
   * same label and expiry choice (7, 30 or 90 days, nearest to the old key's) and revokes the old one in the same
   * write, so the 5-key cap stays as it was.
   */
  async function regenerateAgentToken(tokenId) {
    if (!storage?.updateAgentTokens) {
      throw new Error('Storage backend does not support agent tokens');
    }
    const id = String(tokenId || '').trim();
    const token = `ev_agent_${base64UrlEncode(crypto.randomBytes(32))}`;
    const newId = `tok_${crypto.randomBytes(6).toString('hex')}`;
    let result = null;
    await storage.updateAgentTokens((existing) => {
      const currentMs = now();
      const idx = existing.findIndex((rec) => rec.id === id);
      if (idx === -1) throw httpError(404, `Agent token not found: ${id}`);
      const old = existing[idx];
      if (!isTokenActive(old, currentMs)) throw httpError(409, 'This key is no longer active. Generate a new prompt instead.');
      const lifeDays = (Date.parse(old.expiresAt) - Date.parse(old.createdAt)) / (24 * 60 * 60 * 1000);
      const ttlDays = [...ALLOWED_TOKEN_TTL_DAYS].reduce((best, d) => (Math.abs(d - lifeDays) < Math.abs(best - lifeDays) ? d : best), 30);
      const record = {
        id: newId,
        label: old.label,
        prefix: `${token.slice(0, 14)}…`,
        hash: hashToken(token),
        createdAt: new Date(currentMs).toISOString(),
        expiresAt: new Date(currentMs + ttlDays * 24 * 60 * 60 * 1000).toISOString(),
        revokedAt: null,
        replaces: old.id
      };
      existing[idx] = { ...old, revokedAt: new Date(currentMs).toISOString(), replacedBy: newId };
      result = { token, record: sanitizeTokenRecord(record, {}, currentMs), replaced: { id: old.id, label: old.label, prefix: old.prefix }, ttlDays };
      return [record, ...existing].slice(0, 25);
    });
    return result;
  }

  async function revokeAgentToken(tokenId) {
    if (!storage?.updateAgentTokens) {
      throw new Error('Storage backend does not support agent tokens');
    }
    const id = String(tokenId || '').trim();
    let found = false;
    await storage.updateAgentTokens((existing) => {
      const idx = existing.findIndex((rec) => rec.id === id);
      if (idx === -1) return null;
      found = true;
      if (existing[idx].revokedAt) return null;
      existing[idx] = { ...existing[idx], revokedAt: new Date(now()).toISOString() };
      return existing;
    });
    if (!found) throw httpError(404, `Agent token not found: ${id}`);
    return { ok: true, id };
  }

  const lastUsageWrite = new Map();

  async function authenticateBearer(rawBearer) {
    if (!rawBearer || !storage?.getAgentTokens) return null;
    const incomingHash = hashToken(rawBearer);
    const tokens = await storage.getAgentTokens();
    const currentMs = now();
    const matched = tokens.find((rec) => isTokenActive(rec, currentMs) && timingSafeEqualStr(rec.hash, incomingHash));
    // Explicit invalid/revoked Bearer token must never fall back to any other auth mode
    if (!matched) return null;

    const last = lastUsageWrite.get(matched.id) || 0;
    if (storage.touchAgentTokenUsage && currentMs - last > TOKEN_USAGE_WRITE_INTERVAL_MS) {
      lastUsageWrite.set(matched.id, currentMs);
      try {
        await storage.touchAgentTokenUsage(matched.id, new Date(currentMs).toISOString());
      } catch (err) {
        logError('Agent token lastUsedAt update failed', err);
      }
    }

    return {
      email: (await getOwnerEmail()) || 'owner@enterprise-vibes',
      method: 'agent-token',
      isOwnerBrowser: false,
      tokenId: matched.id,
      tokenLabel: matched.label
    };
  }

  async function authenticateRequest(req) {
    const authHeader = String(req.headers.authorization || '').trim();
    if (authHeader && /^bearer\s+/i.test(authHeader)) {
      return authenticateBearer(authHeader.replace(/^bearer\s+/i, '').trim());
    }

    const cookieSession = await verifySessionCookie(req);
    if (cookieSession) {
      return { ...cookieSession, isOwnerBrowser: true };
    }

    const dev = localDevSession(req);
    if (dev) return { ...dev, isOwnerBrowser: true };
    return null;
  }

  return {
    passkeyMode,
    sessionEpoch: getEpoch,
    createPasskeySession,
    endOtherSessions,
    isAppIdConfigured,
    isBootstrapConfigured,
    ownerSignin,
    isLocalDevAutoMode,
    getOwnerEmail,
    setOwnerCache,
    getSession,
    authenticateRequest,
    getBaseUrl,
    buildSessionCookieHeader,
    buildClearCookieHeader,
    buildClearOidcCookieHeader,
    checkBootstrapToken,
    isBootstrapConsumed,
    handleBootstrap,
    getOidcConfigProblem,
    createOidcLogin,
    handleOidcCallback,
    verifyIdToken,
    logout,
    createAgentToken,
    listAgentTokens,
    revokeAgentToken,
    regenerateAgentToken,
    countActiveAgentTokens
  };
}
