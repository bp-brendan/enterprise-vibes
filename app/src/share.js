import crypto from 'node:crypto';
import { httpError } from './errors.js';

/**
 * Share tokens (SPEC §1):
 *   evs_<b64url(JSON payload)>.<b64url(HMAC-SHA256(SHARE_SECRET, "evs1." + payloadB64))>
 * payload = { v:1, id, k:'link'|'preview', r:<revibe>, exp:<epoch ms> }
 *
 * `link` tokens are recorded (without the token) in _meta/share-links.json and can be revoked.
 * `preview` tokens are short-lived owner grants (2 h) that are never recorded and never revibe. One made for an agent
 * token carries `a: true`: it opens the pages but may only read saved data.
 * HMAC is deterministic, so a link's URL can always be re-derived from its stored payload fields.
 *
 * SHARE_SECRET is separate from SESSION_SECRET so the site app (which must verify share tokens) never
 * holds the key that signs owner session cookies. SESSION_SECRET is only a local-development fallback.
 */

export const SHARE_TOKEN_PREFIX = 'evs_';
export const MAX_ACTIVE_SHARE_LINKS = 20;
export const SHARE_TTL_DAYS = [1, 7, 30, 90];
export const DEFAULT_SHARE_TTL_DAYS = 7;
export const PREVIEW_TTL_MS = 2 * 60 * 60 * 1000;
// Revocations reach the site app within this many milliseconds.
export const SHARE_CACHE_MS = 5_000;
const MAX_STORED_LINKS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const TOKEN_RE = /^evs_[A-Za-z0-9_-]{10,600}\.[A-Za-z0-9_-]{43}$/;

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  const pad = (4 - (str.length % 4)) % 4;
  return Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad), 'base64');
}

export function createShareManager(config, { storage, now = () => Date.now(), secret } = {}) {
  const signingSecret = secret || config.shareSecret || config.sessionSecret || crypto.randomBytes(32).toString('hex');
  let cache = null; // { at, links }

  function sign(payloadB64) {
    return b64url(crypto.createHmac('sha256', signingSecret).update(`evs1.${payloadB64}`).digest());
  }

  function encodeToken({ id, k, r, exp, a = false, e }) {
    // Fixed key order so re-signing a stored link always reproduces the same token.
    const payload = { v: 1, id, k, r: Boolean(r), exp: Number(exp), ...(a ? { a: true } : {}), ...(Number.isInteger(e) ? { e } : {}) };
    const payloadB64 = b64url(JSON.stringify(payload));
    return `${SHARE_TOKEN_PREFIX}${payloadB64}.${sign(payloadB64)}`;
  }

  /** Verifies format, HMAC (timing-safe) and expiry. Does NOT check revocation. */
  function decodeToken(token) {
    const raw = String(token || '');
    if (!TOKEN_RE.test(raw)) return null;
    const [payloadB64, sig] = raw.slice(SHARE_TOKEN_PREFIX.length).split('.');
    const expected = Buffer.from(sign(payloadB64));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
    let payload;
    try {
      payload = JSON.parse(b64urlDecode(payloadB64).toString('utf8'));
    } catch {
      return null;
    }
    if (!payload || payload.v !== 1 || typeof payload.id !== 'string' || !payload.id) return null;
    if (payload.k !== 'link' && payload.k !== 'preview') return null;
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= now()) return null;
    if (payload.k === 'preview' && (payload.r || payload.exp - now() > PREVIEW_TTL_MS + 60_000)) return null;
    return payload;
  }

  async function getLinksCached({ fresh = false } = {}) {
    if (!fresh && cache && now() - cache.at < SHARE_CACHE_MS) return cache.links;
    const links = await storage.getShareLinks();
    cache = { at: now(), links };
    return links;
  }

  function invalidateCache() {
    cache = null;
  }

  function isLinkActive(rec, currentMs = now()) {
    if (!rec || rec.revokedAt) return false;
    const exp = Number(rec.exp ?? Date.parse(rec.expiresAt));
    return Number.isFinite(exp) && exp > currentMs;
  }

  /**
   * Resolves a share token. Returns { payload, link|null } or null when invalid, expired, revoked,
   * or not allowed by the current share mode.
   *   kinds: which token kinds are acceptable ('link', 'preview')
   *   requireRevibe: only revibe-enabled link tokens
   */
  async function resolveToken(token, { kinds = ['link', 'preview'], requireRevibe = false } = {}) {
    const payload = decodeToken(token);
    if (!payload || !kinds.includes(payload.k)) return null;
    if (payload.k === 'preview') {
      return requireRevibe ? null : { payload, link: null };
    }
    if (config.shareMode === 'private') return null;
    if (requireRevibe && !payload.r) return null;
    const links = await getLinksCached();
    const rec = links.find((l) => l.id === payload.id);
    if (!rec || !isLinkActive(rec)) return null;
    if (Boolean(rec.revibe) !== Boolean(payload.r)) return null;
    return { payload, link: rec };
  }

  function linkUrls(rec, { siteBase, studioBase }) {
    const token = encodeToken({ id: rec.id, k: 'link', r: rec.revibe, exp: rec.exp ?? Date.parse(rec.expiresAt) });
    const siteUrl = `${siteBase}/s/${token}/`;
    return {
      token,
      siteUrl,
      url: rec.revibe ? `${studioBase}/revibe/${token}` : siteUrl
    };
  }

  function publicRecord(rec, bases) {
    const { url, siteUrl } = linkUrls(rec, bases);
    return {
      id: rec.id,
      label: rec.label,
      revibe: Boolean(rec.revibe),
      createdAt: rec.createdAt,
      expiresAt: rec.expiresAt,
      revokedAt: rec.revokedAt || null,
      active: isLinkActive(rec),
      url,
      siteUrl
    };
  }

  async function listLinks(bases) {
    const links = await getLinksCached({ fresh: true });
    return links.map((rec) => publicRecord(rec, bases));
  }

  async function createLink({ label, ttlDays, revibe } = {}, bases) {
    if (config.shareMode === 'private') {
      throw httpError(
        403,
        'Sharing is turned off for this studio (share mode is "private"). Change share_mode in IBM Cloud Projects to "link", "users" or "public" to create share links.'
      );
    }
    const days = ttlDays === undefined || ttlDays === null || ttlDays === '' ? DEFAULT_SHARE_TTL_DAYS : Number(ttlDays);
    if (!SHARE_TTL_DAYS.includes(days)) {
      throw httpError(400, `Link expiry must be one of ${SHARE_TTL_DAYS.join(', ')} days.`);
    }
    const cleanLabel = String(label || '')
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .trim()
      .slice(0, 64);
    const currentMs = now();
    const exp = currentMs + days * DAY_MS;
    const rec = {
      id: b64url(crypto.randomBytes(16)),
      label: cleanLabel || (revibe ? 'Revibe link' : 'Site link'),
      revibe: revibe === true,
      createdAt: new Date(currentMs).toISOString(),
      expiresAt: new Date(exp).toISOString(),
      exp,
      revokedAt: null
    };

    await storage.updateShareLinks((links) => {
      const active = links.filter((l) => isLinkActive(l, currentMs));
      if (active.length >= MAX_ACTIVE_SHARE_LINKS) {
        throw httpError(
          400,
          `You already have ${MAX_ACTIVE_SHARE_LINKS} active share links. Revoke one before creating another.`
        );
      }
      const inactive = links.filter((l) => !isLinkActive(l, currentMs));
      return [rec, ...active, ...inactive].slice(0, MAX_STORED_LINKS);
    });
    invalidateCache();
    return publicRecord(rec, bases);
  }

  async function revokeLink(id) {
    const target = String(id || '').trim();
    let found = false;
    await storage.updateShareLinks((links) => {
      const idx = links.findIndex((l) => l.id === target);
      if (idx === -1) return null;
      found = true;
      if (!links[idx].revokedAt) {
        links[idx] = { ...links[idx], revokedAt: new Date(now()).toISOString() };
        return links;
      }
      return null;
    });
    invalidateCache();
    if (!found) throw httpError(404, 'Share link not found');
    return { ok: true, id: target };
  }

  /** `agent`: a preview for an agent token, which opens the pages but never carries the owner's data rights. */
  /** `stamp` (sessionGuard.js): the epoch of the session that asked, so signing out ends its preview links too. */
  function createPreviewToken({ agent = false, stamp = null } = {}) {
    return encodeToken({ id: b64url(crypto.randomBytes(16)), k: 'preview', r: false, exp: now() + PREVIEW_TTL_MS, a: agent === true, e: stamp?.e });
  }

  return {
    encodeToken,
    decodeToken,
    resolveToken,
    listLinks,
    createLink,
    revokeLink,
    createPreviewToken,
    invalidateCache,
    isLinkActive
  };
}
