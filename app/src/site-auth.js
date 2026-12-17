import crypto from 'node:crypto';
import { parseCookies } from './auth.js';
import { sanitizeReturnPath } from './return-path.js';

export { sanitizeReturnPath };

/**
 * Site-user sign-in (share_mode = "users" and invited colleagues).
 *
 * The site app is anonymous and cookie-less for the studio: it never holds SESSION_SECRET, so it can never mint
 * or accept an owner studio session. Sign-in for hosted tools therefore works like this:
 *
 *   1. site  GET /_auth/login?return=/path
 *        sets ev_site_login (HttpOnly, Path=/_auth, 10 min) = random nonce and redirects (top level) to
 *   2. studio GET /auth/login?for=site&h=<sha256(nonce)>&return=/path
 *        App ID sign-in (or an existing owner studio session), then checks the owner / invited-user list and
 *        redirects (top level) to
 *   3. site  GET /_auth/ticket?t=<site-user ticket>
 *        the ticket is signed with SHARE_SECRET (purpose "evst1"), names the user and role, expires after 60 s,
 *        is single-use per instance and is bound to the browser that started the sign-in (h must match the
 *        ev_site_login nonce), so a leaked ticket URL is useless elsewhere. The site then sets its own
 *        first-party cookie ev_site_user (HttpOnly, SameSite=Lax, host-only, purpose "evsc1", 8 h) and
 *        redirects to the return path.
 *
 * Cookies are host-only (no Domain attribute), so a site cookie is never sent to the studio origin and the studio
 * cookie is never sent to the site. Each token type has its own HMAC purpose, so a share token, ticket and site
 * cookie can never be swapped for one another; and the studio verifies ev_session with SESSION_SECRET only.
 */

export const SITE_USER_COOKIE = 'ev_site_user';
export const SITE_LOGIN_COOKIE = 'ev_site_login';
export const TICKET_PREFIX = 'evt_';
export const TICKET_TTL_MS = 60 * 1000;
export const SITE_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
export const SITE_LOGIN_TTL_MS = 10 * 60 * 1000;
const TICKET_PURPOSE = 'evst1';
const COOKIE_PURPOSE = 'evsc1';
const HASH_RE = /^[A-Za-z0-9_-]{43}$/;
const ROLES = new Set(['owner', 'user']);

/**
 * With passkeys a ticket and the site cookie also say which sign-in they belong to, so removing a passkey or a person
 * ends them: `e` is the studio's session epoch (the owner), `u` the person's signInId in _meta/users.json (a colleague).
 * The site compares both with the bucket on each request (server.js).
 */
function bindingOf(value) {
  if (Number.isInteger(value?.e)) return { e: value.e };
  return typeof value?.u === 'string' && value.u ? { u: value.u } : null;
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  const pad = (4 - (str.length % 4)) % 4;
  return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad), 'base64');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function hashNonce(nonce) {
  return b64url(crypto.createHash('sha256').update(String(nonce || ''), 'utf8').digest());
}

export function isValidNonceHash(h) {
  return HASH_RE.test(String(h || ''));
}

export function createSiteAuth(config, { now = () => Date.now(), secret } = {}) {
  const signingSecret = secret || config.shareSecret || config.sessionSecret || crypto.randomBytes(32).toString('hex');
  // jti -> expiry (ms). Tickets are single-use per instance; the browser binding covers other instances.
  const usedTickets = new Map();

  function sign(purpose, payloadB64) {
    return b64url(crypto.createHmac('sha256', signingSecret).update(`${purpose}.${payloadB64}`).digest());
  }

  function encode(purpose, payload) {
    const payloadB64 = b64url(JSON.stringify(payload));
    return `${payloadB64}.${sign(purpose, payloadB64)}`;
  }

  function decode(purpose, token, { allowExpired = false } = {}) {
    const raw = String(token || '');
    if (raw.length > 2048) return null;
    const parts = raw.split('.');
    if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return null;
    if (!safeEqual(parts[1], sign(purpose, parts[0]))) return null;
    let payload;
    try {
      payload = JSON.parse(b64urlDecode(parts[0]).toString('utf8'));
    } catch {
      return null;
    }
    if (!payload || typeof payload !== 'object' || payload.v !== 1) return null;
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || (!allowExpired && payload.exp <= now())) return null;
    if (typeof payload.sub !== 'string' || !payload.sub || !ROLES.has(payload.r)) return null;
    return payload;
  }

  function cookieAttrs(name, value, { path = '/', maxAgeSec, isHttps }) {
    const attrs = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
    if (isHttps) attrs.push('Secure');
    return attrs.join('; ');
  }

  // ---------- step 1 (site): login nonce ----------
  function newLoginNonce() {
    const nonce = b64url(crypto.randomBytes(32));
    return { nonce, hash: hashNonce(nonce) };
  }

  function buildLoginCookie(nonce, isHttps) {
    return cookieAttrs(SITE_LOGIN_COOKIE, nonce, { path: '/_auth', maxAgeSec: Math.floor(SITE_LOGIN_TTL_MS / 1000), isHttps });
  }

  function buildClearLoginCookie(isHttps) {
    return cookieAttrs(SITE_LOGIN_COOKIE, '', { path: '/_auth', maxAgeSec: 0, isHttps });
  }

  function readLoginNonce(req) {
    const value = parseCookies(req.headers.cookie || '')[SITE_LOGIN_COOKIE];
    return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
  }

  // ---------- step 2 (studio): ticket ----------
  function issueTicket({ email, role, h, ret, bound = null }) {
    if (!ROLES.has(role)) throw new Error('Invalid site-user role');
    if (!isValidNonceHash(h)) throw new Error('Invalid sign-in nonce hash');
    if (bound && !bindingOf(bound)) throw new Error('Invalid sign-in binding');
    const payload = {
      v: 1,
      sub: String(email || '').toLowerCase(),
      r: role,
      h,
      ret: sanitizeReturnPath(ret),
      ...(bound ? { b: bindingOf(bound) } : {}),
      jti: b64url(crypto.randomBytes(12)),
      exp: now() + TICKET_TTL_MS
    };
    return `${TICKET_PREFIX}${encode(TICKET_PURPOSE, payload)}`;
  }

  // ---------- step 3 (site): redeem ----------
  function pruneUsed(currentMs) {
    if (usedTickets.size < 256) return;
    for (const [jti, exp] of usedTickets) if (exp <= currentMs) usedTickets.delete(jti);
  }

  /** Verifies signature, expiry, browser binding and single use. Returns the payload or null. */
  function redeemTicket(ticket, loginNonce) {
    const raw = String(ticket || '');
    if (!raw.startsWith(TICKET_PREFIX)) return null;
    const payload = decode(TICKET_PURPOSE, raw.slice(TICKET_PREFIX.length));
    if (!payload || typeof payload.jti !== 'string' || !payload.jti) return null;
    if (payload.exp - now() > TICKET_TTL_MS + 5_000) return null;
    if (!loginNonce || !safeEqual(payload.h, hashNonce(loginNonce))) return null;
    const currentMs = now();
    pruneUsed(currentMs);
    if (usedTickets.has(payload.jti)) return null;
    usedTickets.set(payload.jti, payload.exp);
    return { email: payload.sub, role: payload.r, ret: sanitizeReturnPath(payload.ret), ...(payload.b ? { bound: bindingOf(payload.b) } : {}) };
  }

  /**
   * The return path inside a ticket this studio signed, even when the ticket is used or expired ('/' otherwise).
   * Never signs anyone in: it only says where to go for someone who already has a valid site cookie, or signs in again.
   */
  function ticketReturnPath(ticket) {
    const raw = String(ticket || '');
    const payload = raw.startsWith(TICKET_PREFIX) ? decode(TICKET_PURPOSE, raw.slice(TICKET_PREFIX.length), { allowExpired: true }) : null;
    return sanitizeReturnPath(payload?.ret || '/');
  }

  // ---------- site session cookie ----------
  function buildSessionCookie({ email, role, bound = null }, isHttps) {
    const value = encode(COOKIE_PURPOSE, { v: 1, sub: String(email).toLowerCase(), r: role, iat: now(), exp: now() + SITE_SESSION_TTL_MS, ...(bound ? { b: bound } : {}) });
    return cookieAttrs(SITE_USER_COOKIE, value, { maxAgeSec: Math.floor(SITE_SESSION_TTL_MS / 1000), isHttps });
  }

  function buildClearSessionCookie(isHttps) {
    return cookieAttrs(SITE_USER_COOKIE, '', { maxAgeSec: 0, isHttps });
  }

  /** Signature + expiry only; callers must still check the user is allowed (removed users). */
  function readSession(req) {
    const value = parseCookies(req.headers.cookie || '')[SITE_USER_COOKIE];
    if (!value) return null;
    const payload = decode(COOKIE_PURPOSE, value);
    if (!payload || payload.exp - now() > SITE_SESSION_TTL_MS + 60_000) return null;
    return { email: payload.sub, role: payload.r, exp: payload.exp, ...(payload.b ? { bound: bindingOf(payload.b) } : {}) };
  }

  return {
    newLoginNonce,
    buildLoginCookie,
    buildClearLoginCookie,
    readLoginNonce,
    issueTicket,
    redeemTicket,
    ticketReturnPath,
    buildSessionCookie,
    buildClearSessionCookie,
    readSession
  };
}
