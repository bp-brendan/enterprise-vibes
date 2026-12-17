import crypto from 'node:crypto';
import { OWNER_SIGNIN_MODES } from './config.js';
import { httpError, logError } from './errors.js';
import { MAX_WRITE_KEYS_PER_PERSON, WRITE_KEY_TTLS } from './agentActions.js';
import { MCP_ACTIVE_KEY_LIMIT, MEMBER_KEY_LIMIT, limitMessages } from './platformLimits.js';
import { asOutage, outageError } from './outage.js';
import { accountOf } from './passkeys.js';
import { SESSION_TTL_MS, createSessionGuard } from './sessionGuard.js';
import { needsFresh } from './session-policy.js';
import { createRoleGrace, graceMessage, isIamOutage, lowerRole } from './roleGrace.js';

const COOKIE_NAME = 'tc_session';
// Passkey sessions on HTTPS: the browser then refuses a cookie of this name set by any other host.
const HOST_COOKIE_NAME = `__Host-${COOKIE_NAME}`;
const OIDC_COOKIE_NAME = 'tc_oidc';
const DEMO_ROLE_COOKIE = 'tc_demo_role';
const OIDC_STATE_TTL_MS = 10 * 60 * 1000;
/** Ends the OIDC state of an automatic retry after an expired sign-in (base64url never contains '~'). */
const OIDC_RETRY_MARK = '~r';
export const DEPLOY_KEY_LABEL = 'watsonx Orchestrate (deploy)';
/** Read-only deploy key lifetime; a release update re-issues it sooner. */
export const DEPLOY_KEY_TTL_DAYS = 365;
const CLOCK_SKEW_MS = 60 * 1000;
const NAME_LOOKUP_MS = 3000;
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

/** How many key and sign-in records the store keeps; only revoked or expired ones are ever dropped to stay under it. */
export const MAX_TOKEN_RECORDS = 60;

/**
 * Trim the key store to `max` records without ever dropping an active (unexpired, unrevoked) key or OAuth sign-in,
 * the deploy-time Orchestrate key included: revoked and expired records go first, oldest first. Order is kept.
 */
export function pruneTokenRecords(list, isActive, max = MAX_TOKEN_RECORDS) {
  if (!Array.isArray(list) || list.length <= max) return list;
  const created = (r) => Date.parse(r?.createdAt || '') || 0;
  const inactive = list.filter((r) => !isActive(r)).sort((a, b) => created(a) - created(b));
  const drop = new Set(inactive.slice(0, list.length - max));
  return list.filter((r) => !drop.has(r));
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

export function createAuthManager(
  config,
  { store, iamService = null, samlStatus = null, fetchImpl = globalThis.fetch, now = () => Date.now(), roleGrace = null, passkeys = null } = {}
) {
  const grace = roleGrace || createRoleGrace({ store, now });
  // SIGNIN_METHOD=passkey: App ID is off whatever else is set, and only sessions made with a passkey count.
  const passkeyMode = Boolean(config.passkeyMode && passkeys);
  const isAppIdConfigured = !passkeyMode && Boolean(config.appIdOauthServerUrl && config.appIdClientId && config.appIdClientSecret);
  const isBootstrapConfigured = Boolean(config.bootstrapToken);
  const ownerSignin = OWNER_SIGNIN_MODES.includes(config.ownerSignin) ? config.ownerSignin : 'both';
  const allowedProviders = new Set(ownerSignin === 'password' ? ['cloud_directory'] : ['cloud_directory', 'google']);

  // Sessions: sessionGuard.js decides whether one is still good, and signs them. admitSession() adds what this person may do.
  const sessionCookieName = (isHttps) => (passkeyMode && isHttps ? HOST_COOKIE_NAME : COOKIE_NAME);
  const guard = createSessionGuard({
    secret: config.sessionSecret,
    storage: store,
    cookieName: sessionCookieName,
    isHttps: (req) => passkeyMode && passkeys.isHttps(req),
    passkeyAccount: passkeyMode ? accountOf : null,
    needsFresh,
    admit: admitSession,
    now
  });

  function cookieAttrs(name, value, { path = '/', maxAgeSec, isHttps }) {
    const attrs = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
    if (isHttps) attrs.push('Secure');
    return attrs.join('; ');
  }

  /** Outside demo mode, sign-in needs the Users access group; without it only admin_emails Admins get in. */
  const membershipUnconfigured = () => !config.demoMode && !config.usersAccessGroupId;
  const NO_GROUP_REASON =
    "Sign-in is closed: this Workplane has no users access group (the deployment's USERS_ACCESS_GROUP_ID is empty). An Admin listed in admin_emails can still sign in; ask your Platform Team to redeploy with the access group set.";

  /** Ask IAM for a person's role; every answer IAM gives is remembered (or forgotten) for the outage grace window. */
  async function askIam(normalized) {
    const m = { role: await iamService.resolveMembership(normalized), iamId: iamService.iamIdFor?.(normalized) || '' };
    if (!config.demoMode) {
      if (m.role === 'admin' || m.role === 'user') grace.remember({ iamId: m.iamId, email: normalized, role: m.role });
      else grace.forget({ iamId: m.iamId, email: normalized });
    }
    return m.role;
  }

  async function resolveMembershipForEmail(email, fallbackRole = 'user') {
    const normalized = String(email || '').trim().toLowerCase();
    if (!normalized) return 'none';
    if (config.adminEmails.includes(normalized)) return 'admin';
    if (iamService?.resolveMembership) {
      try {
        return await askIam(normalized);
      } catch (err) {
        logError('IAM membership resolution failed', err);
        return config.demoMode ? fallbackRole : 'none';
      }
    }
    return config.demoMode ? fallbackRole : 'none';
  }

  /**
   * A signed-in person's role for this request. When IAM is unavailable (5xx, timeout, no connection) they keep the
   * role last verified for them within 15 minutes, never higher than `ceiling` (their session's role), and the
   * result carries `grace`. An explicit answer (not a member, a 403 from IAM) is 'none' at once.
   */
  async function membershipWithGrace(email, ceiling = 'user') {
    const normalized = String(email || '').trim().toLowerCase();
    if (!normalized) return { role: 'none' };
    if (config.adminEmails.includes(normalized)) return { role: 'admin' };
    if (!iamService?.resolveMembership) return { role: 'none' };
    try {
      return { role: await askIam(normalized) };
    } catch (err) {
      logError('IAM membership resolution failed', err);
      if (!isIamOutage(err)) {
        grace.forget({ email: normalized });
        return { role: 'none' };
      }
      const hit = await grace.lookup({ email: normalized });
      if (!hit) return { role: 'none' };
      return { role: lowerRole(hit.role, ceiling), grace: { since: new Date(hit.verifiedAt).toISOString(), message: graceMessage(hit.verifiedAt) } };
    }
  }

  function demoUserFromRequest(req) {
    if (!config.demoMode) return null;
    const cookies = parseCookies(req.headers.cookie || '');
    const headerRole = String(req.headers['x-demo-role'] || '').trim().toLowerCase();
    const roleRaw = headerRole || cookies[DEMO_ROLE_COOKIE] || 'admin';
    const role = roleRaw === 'user' ? 'user' : 'admin';
    return {
      // The User view is a stand-in, not one of the demo team members.
      email: role === 'admin' ? 'alex@workplane.example' : 'user@workplane.example',
      name: role === 'admin' ? 'Alex B.' : 'Artificial User',
      initials: role === 'admin' ? 'AB' : 'AU',
      role,
      method: 'demo-mode',
      isBrowser: true
    };
  }

  /** A good session as it counts for this request: with the role this person has now, or null when they have none. */
  async function admitSession(payload) {
    if (membershipUnconfigured()) {
      // Fail closed: only admin_emails Admins and the one-time launch link's Admin keep a session.
      if (config.adminEmails.includes(String(payload.email || '').toLowerCase())) return { ...payload, role: 'admin', isBrowser: true };
      if (payload.method === 'bootstrap-launch-url' && payload.role === 'admin') return { ...payload, isBrowser: true };
      return null;
    }
    if (!config.demoMode) {
      const { role: membership, grace: iamGrace } = await membershipWithGrace(payload.email, payload.role === 'admin' ? 'admin' : 'user');
      if (membership === 'none') {
        await dropIfLeft(payload.email);
        return null;
      }
      if (passkeyMode && !iamGrace) {
        await passkeys.isInTeam(payload.email);
        await passkeys.roleSeen(payload.email, membership);
      }
      return { ...payload, role: membership, isBrowser: true, ...(iamGrace ? { iamGrace } : {}) };
    }
    const role = await resolveMembershipForEmail(payload.email, payload.role || 'user');
    return { ...payload, role: role === 'none' ? (payload.role || 'user') : role, isBrowser: true };
  }

  function hashToken(raw) {
    return crypto.createHash('sha256').update(String(raw || ''), 'utf8').digest('hex');
  }

  function isTokenActive(rec, currentMs = now()) {
    if (!rec || rec.revokedAt) return false;
    if (rec.expiresAt && Date.parse(rec.expiresAt) <= currentMs) return false;
    return true;
  }
  function pruneTokens(list, currentMs = now()) {
    return pruneTokenRecords(list, (rec) => isTokenActive(rec, currentMs));
  }

  const lastUsageWriteMs = new Map();
  const lastUsageClient = new Map();

  function cleanStr(raw, max = 64) {
    return String(raw || '').replace(/[\r\n\t\u0000-\u001f]+/g, ' ').trim().slice(0, max);
  }

  function sanitizeMcpToken(rec, currentMs = now()) {
    return {
      id: rec.id,
      label: rec.label,
      prefix: rec.prefix,
      ownerEmail: rec.ownerEmail || '',
      ownerName: rec.ownerName || '',
      ownerRole: rec.ownerRole || 'admin',
      access: rec.access === 'write' ? 'write' : 'read',
      createdAt: rec.createdAt,
      expiresAt: rec.expiresAt,
      revokedAt: rec.revokedAt || null,
      lastUsedAt: rec.lastUsedAt || null,
      lastClientName: rec.lastClientName || '',
      lastClientVersion: rec.lastClientVersion || '',
      useCount: Number(rec.useCount || 0),
      active: isTokenActive(rec, currentMs),
      ...(rec.source === 'deploy' ? { source: 'deploy' } : {}),
      ...(rec.source === 'oauth' ? { source: 'oauth', clientName: rec.clientName || '', scope: rec.scope || 'mcp:read' } : {})
    };
  }

  async function listMcpTokens() {
    if (!store?.getMcpTokens) return [];
    const tokens = await store.getMcpTokens();
    const currentMs = now();
    return tokens.map((rec) => sanitizeMcpToken(rec, currentMs));
  }

  /** Active keys as connected agents. `canRevoke` follows the revoke route: Admins any key, others only their own. */
  async function listConnectedAgents({ viewerEmail = '', viewerAdmin = false } = {}) {
    const tokens = await listMcpTokens();
    const viewer = String(viewerEmail || '').trim().toLowerCase();
    return tokens
      .filter((t) => t.active)
      .map((t) => ({
        write: t.access === 'write',
        canRevoke: Boolean(viewerAdmin || (viewer && String(t.ownerEmail || '').toLowerCase() === viewer)),
        id: t.id,
        label: t.label,
        ownerName: t.ownerName,
        ownerRole: t.ownerRole,
        createdAt: t.createdAt,
        expiresAt: t.expiresAt,
        lastUsedAt: t.lastUsedAt,
        lastClientName: t.lastClientName,
        lastClientVersion: t.lastClientVersion,
        useCount: t.useCount,
        ...(t.source === 'deploy' ? { deploy: true } : {}),
        ...(t.source === 'oauth' ? { oauth: true, clientName: t.clientName } : {})
      }));
  }

  /** A fresh key and its stored record (only the hash is kept). */
  function newMcpTokenRecord({ label, ttlDays, ownerEmail, ownerName, ownerRole, write, currentMs }) {
    const token = `tc_mcp_${base64UrlEncode(crypto.randomBytes(32))}`;
    const record = {
      id: `mcp_${crypto.randomBytes(6).toString('hex')}`,
      label,
      prefix: `${token.slice(0, 14)}…`,
      hash: hashToken(token),
      ownerEmail,
      ownerName,
      ownerRole,
      ...(write ? { access: 'write' } : {}),
      createdAt: new Date(currentMs).toISOString(),
      expiresAt: new Date(currentMs + ttlDays * 24 * 60 * 60 * 1000).toISOString(),
      revokedAt: null,
      lastUsedAt: null,
      lastClientName: '',
      lastClientVersion: '',
      useCount: 0
    };
    return { token, record };
  }

  /**
   * Regenerate prompt: keys are stored hashed, so the plaintext can't be shown again. This issues a replacement with
   * the same label, owner, access and expiry choice (snapped to what the owner's role and access allow), and revokes
   * the old key in the same write, so the active-key caps stay as they were. Members may only replace their own keys.
   */
  async function regenerateMcpToken(tokenId, { actorEmail = '', isAdmin = false, writeAllowed = true } = {}) {
    if (!store?.updateMcpTokens) throw new Error('Store does not support MCP tokens');
    const id = String(tokenId || '').trim();
    const actor = String(actorEmail || '').trim().toLowerCase();
    let result = null;
    await store.updateMcpTokens((existing) => {
      const currentMs = now();
      const idx = existing.findIndex((rec) => rec.id === id);
      if (idx === -1) throw httpError(404, `MCP token not found: ${id}`);
      const old = existing[idx];
      if (old.source === 'oauth') throw httpError(409, 'This agent signed in with OAuth: reconnect it from the agent, or revoke it here.');
      if (!isAdmin && (!actor || String(old.ownerEmail || '').toLowerCase() !== actor)) {
        throw httpError(403, 'You can only regenerate prompts for your own MCP keys.');
      }
      if (!isTokenActive(old, currentMs)) throw httpError(409, 'This key is no longer active. Generate a new prompt instead.');
      const write = old.access === 'write';
      if (write && !writeAllowed) throw httpError(403, 'Write keys need agent actions turned on by an Admin (Customize → AI → Agent actions).');
      const role = old.ownerRole === 'user' ? 'user' : 'admin';
      const allowed = write ? WRITE_KEY_TTLS : role === 'user' ? [7, 30] : [7, 30, 90];
      const lifeDays = (Date.parse(old.expiresAt) - Date.parse(old.createdAt)) / (24 * 60 * 60 * 1000);
      const ttlDays = allowed.reduce((best, d) => (Math.abs(d - lifeDays) < Math.abs(best - lifeDays) ? d : best), allowed[0]);
      const fresh = newMcpTokenRecord({ label: old.label, ttlDays, ownerEmail: old.ownerEmail || '', ownerName: old.ownerName || '', ownerRole: role, write, currentMs });
      existing[idx] = { ...old, revokedAt: new Date(currentMs).toISOString(), replacedBy: fresh.record.id };
      result = { token: fresh.token, record: sanitizeMcpToken(fresh.record, currentMs), replaced: { id: old.id, label: old.label, prefix: old.prefix }, ttlDays };
      return pruneTokens([fresh.record, ...existing], currentMs);
    });
    return result;
  }

  async function createMcpToken({ label, ttlDays = 30, ownerEmail = '', ownerName = '', ownerRole = 'admin', access = 'read', replaceOldestUnused = false } = {}) {
    if (!store?.updateMcpTokens) throw new Error('Store does not support MCP tokens');
    const roleNorm = ownerRole === 'user' ? 'user' : 'admin';
    const write = access === 'write';
    // Write keys (governed agent actions) are short-lived and always owned by a person.
    const allowedTtls = write ? WRITE_KEY_TTLS : roleNorm === 'user' ? [7, 30] : [7, 30, 90];
    const parsedTtl = Number(ttlDays);
    if (!allowedTtls.includes(parsedTtl)) {
      throw httpError(
        400,
        write ? `Write keys must expire after ${WRITE_KEY_TTLS.join(' or ')} days.` : roleNorm === 'user' ? 'Member MCP keys must expire after 7 or 30 days.' : 'ttlDays must be one of 7, 30, or 90.'
      );
    }
    if (write && !String(ownerEmail || '').trim()) throw httpError(400, 'A write key needs an owner.');
    const cleanEmail = String(ownerEmail || '').trim().toLowerCase().slice(0, 160);
    const cleanName = cleanStr(ownerName || cleanEmail.split('@')[0] || '', 80);
    const cleanLabel = cleanStr(label, 64) || 'Team AI Agent';
    const currentMs = now();
    const { token, record } = newMcpTokenRecord({ label: cleanLabel, ttlDays: parsedTtl, ownerEmail: cleanEmail, ownerName: cleanName, ownerRole: roleNorm, write, currentMs });
    let replaced = null;
    await store.updateMcpTokens((existing) => {
      const activeList = existing.filter((rec) => isTokenActive(rec, currentMs));
      const own = activeList.filter((rec) => String(rec.ownerEmail || '').toLowerCase() === cleanEmail);
      const ownStatic = own.filter((rec) => rec.source !== 'oauth' && rec.source !== 'deploy');
      // At a cap: the person's oldest never-used key of the same kind may be swapped for the new one (on request).
      const atCap = (pool, message) => {
        const unused = pool.filter((rec) => !rec.lastUsedAt).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0];
        if (unused && replaceOldestUnused) {
          const idx = existing.indexOf(unused);
          existing[idx] = { ...unused, revokedAt: new Date(currentMs).toISOString(), replacedBy: record.id };
          replaced = { id: unused.id, label: unused.label, prefix: unused.prefix };
          return;
        }
        throw Object.assign(httpError(400, message), { code: 'key_cap', replace: unused ? { id: unused.id, label: unused.label } : null });
      };
      if (write && ownStatic.filter((rec) => rec.access === 'write').length >= MAX_WRITE_KEYS_PER_PERSON) {
        atCap(ownStatic.filter((rec) => rec.access === 'write'), limitMessages.writeKeys(MAX_WRITE_KEYS_PER_PERSON));
      }
      if (!replaced && !write && roleNorm === 'user' && cleanEmail) {
        const ownRead = ownStatic.filter((rec) => rec.access !== 'write');
        if (ownRead.length >= MEMBER_KEY_LIMIT) atCap(ownRead, limitMessages.memberKeys());
      }
      if (!replaced && activeList.length >= MCP_ACTIVE_KEY_LIMIT) {
        atCap(ownStatic, limitMessages.teamKeys());
      }
      return pruneTokens([record, ...existing], currentMs);
    });
    return { token, record: sanitizeMcpToken(record, currentMs), ...(replaced ? { replaced } : {}) };
  }

  /**
   * The deploy-time watsonx Orchestrate key (ORCHESTRATE_MCP_KEY from the Code Engine secret, generated by Terraform
   * when auto_register_orchestrate is on). Stored like any other key: hash only, read-only, 90 days, revocable and
   * Regenerate works. A new secret (redeploy with a rotated key) revokes the previous deploy key; a key the team
   * revoked or regenerated is never brought back on restart.
   */
  /**
   * The deploy-time watsonx Orchestrate key: always read-only, 365 days, hash-only. Workplane can't update Orchestrate's
   * stored credential (its trusted profile has no Orchestrate role, by design), so it can't rotate a short-lived write
   * key on its own; write keys for Orchestrate are created by a person in Connect your agent. A release update issues a
   * fresh deploy key. A deploy write key from an earlier release is downgraded to read-only (never revived if revoked).
   */
  async function ensureDeployMcpKey(raw) {
    const token = String(raw || '').trim();
    if (!/^tc_mcp_[A-Za-z0-9_-]{20,80}$/.test(token) || !store?.updateMcpTokens) return { changed: false };
    const hash = hashToken(token);
    let changed = false;
    await store.updateMcpTokens((existing) => {
      const currentMs = now();
      const match = existing.findIndex((rec) => rec.hash && timingSafeEqualStr(rec.hash, hash));
      if (match !== -1) {
        const rec = existing[match];
        if (rec.source !== 'deploy' || rec.access !== 'write' || rec.revokedAt) return null;
        const { access, ...rest } = rec;
        existing[match] = { ...rest, ownerEmail: '', ownerName: 'Deploy', expiresAt: new Date(Date.parse(rec.createdAt) + DEPLOY_KEY_TTL_DAYS * 86400000).toISOString() };
        changed = true;
        return existing;
      }
      const stampedAt = new Date(currentMs).toISOString();
      const next = existing.map((rec) => (rec.source === 'deploy' && isTokenActive(rec, currentMs) ? { ...rec, revokedAt: stampedAt } : rec));
      const { record } = newMcpTokenRecord({ label: DEPLOY_KEY_LABEL, ttlDays: DEPLOY_KEY_TTL_DAYS, ownerEmail: '', ownerName: 'Deploy', ownerRole: 'admin', write: false, currentMs });
      record.prefix = `${token.slice(0, 14)}…`;
      record.hash = hash;
      record.source = 'deploy';
      changed = true;
      return pruneTokens([record, ...next], currentMs);
    });
    return { changed };
  }

  async function recordMcpTokenUsage(tokenId, { clientName = '', clientVersion = '' } = {}) {
    if (!tokenId || !store?.updateMcpTokens) return;
    const id = String(tokenId).trim();
    if (!id) return;
    const currentMs = now();
    const cleanClient = cleanStr(clientName, 64);
    const cleanVersion = cleanStr(clientVersion, 32);
    const prevWrite = lastUsageWriteMs.get(id) || 0;
    const prevClient = lastUsageClient.get(id) || '';
    const clientChanged = Boolean(cleanClient && cleanClient !== prevClient);
    if (prevWrite && !clientChanged && currentMs - prevWrite < 60_000) return;

    try {
      let updated = false;
      await store.updateMcpTokens((existing) => {
        const idx = existing.findIndex((rec) => rec.id === id);
        if (idx === -1 || !isTokenActive(existing[idx], currentMs)) return null;
        updated = true;
        existing[idx] = {
          ...existing[idx],
          lastUsedAt: new Date(currentMs).toISOString(),
          useCount: Number(existing[idx].useCount || 0) + 1,
          ...(cleanClient ? { lastClientName: cleanClient } : {}),
          ...(cleanVersion ? { lastClientVersion: cleanVersion } : {})
        };
        return existing;
      });
      if (updated) {
        lastUsageWriteMs.set(id, currentMs);
        if (cleanClient) lastUsageClient.set(id, cleanClient);
      }
    } catch {
      // Usage tracking is best-effort and must never fail /mcp calls.
    }
  }

  async function revokeMcpToken(tokenId, { ownerEmail = '', isAdmin = true } = {}) {
    if (!store?.updateMcpTokens) throw new Error('Store does not support MCP tokens');
    const id = String(tokenId || '').trim();
    const cleanOwner = String(ownerEmail || '').trim().toLowerCase();
    let found = null;
    await store.updateMcpTokens((existing) => {
      const idx = existing.findIndex((rec) => rec.id === id);
      if (idx === -1) return null;
      found = existing[idx];
      if (!isAdmin && (!cleanOwner || String(existing[idx].ownerEmail || '').toLowerCase() !== cleanOwner)) {
        throw httpError(403, 'You can only revoke your own MCP keys.');
      }
      if (existing[idx].revokedAt) return null;
      existing[idx] = { ...existing[idx], revokedAt: new Date(now()).toISOString() };
      return existing;
    });
    if (!found) throw httpError(404, `MCP token not found: ${id}`);
    // Label, owner and prefix for the Activity entry (never the hash).
    return { ok: true, id, label: found.label || '', prefix: found.prefix || '', ownerName: found.ownerName || '', ownerEmail: found.ownerEmail || '', ...(found.source ? { source: found.source } : {}), ...(found.access === 'write' ? { access: 'write' } : {}) };
  }

  async function revokeTokensForOwner(email) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !store?.updateMcpTokens) return 0;
    const currentMs = now();
    let count = 0;
    await store.updateMcpTokens((existing) => {
      let dirty = false;
      const stampedAt = new Date(currentMs).toISOString();
      const next = existing.map((rec) => {
        if (String(rec.ownerEmail || '').toLowerCase() === cleanEmail && isTokenActive(rec, currentMs)) {
          dirty = true;
          count += 1;
          return { ...rec, revokedAt: stampedAt };
        }
        return rec;
      });
      return dirty ? next : null;
    });
    return count;
  }

  /**
   * `resource` is this Workplane's MCP URL for the request: OAuth access tokens are bound to the resource they were
   * issued for (RFC 8707) and expire after an hour; static keys are not bound.
   */
  async function authenticateBearer(raw, { resource = '' } = {}) {
    if (!raw) return null;
    if (config.mcpApiToken && timingSafeEqualStr(raw, config.mcpApiToken)) {
      return {
        email: config.adminEmail || 'mcp-agent@team-console',
        name: 'MCP Agent',
        initials: 'AI',
        role: 'user',
        scope: 'mcp-readonly',
        method: 'mcp-bearer',
        isBrowser: false
      };
    }
    if (store?.getMcpTokens) {
      const incomingHash = hashToken(raw);
      const tokens = await store.getMcpTokens();
      const currentMs = now();
      const matched = tokens.find((rec) => isTokenActive(rec, currentMs) && timingSafeEqualStr(rec.hash, incomingHash));
      const oauth = matched?.source === 'oauth';
      if (oauth && (!matched.accessExpiresAt || Date.parse(matched.accessExpiresAt) <= currentMs)) return null;
      if (oauth && (!resource || matched.resource !== resource)) return null;
      if (matched) {
        return {
          email: `agent+${matched.id}@team-console`,
          name: matched.label,
          initials: 'AI',
          role: 'user',
          scope: matched.access === 'write' ? 'mcp-write' : 'mcp-readonly',
          tokenId: matched.id,
          ownerEmail: matched.ownerEmail || '',
          ownerName: matched.ownerName || '',
          // The role the key was made with (the MCP view re-checks it), its kind and when it stops working.
          ownerRole: matched.ownerRole === 'admin' ? 'admin' : 'user',
          ...(matched.source ? { source: matched.source } : {}),
          ...(matched.expiresAt ? { expiresAt: matched.expiresAt } : {}),
          method: oauth ? 'mcp-oauth' : 'mcp-token',
          ...(oauth ? { clientId: matched.clientId } : {}),
          isBrowser: false
        };
      }
    }
    return null;
  }

  /**
   * The person behind a write key, with their role as it is now (never the role the key was created with). Null when
   * they left the team or the key is no longer active, so an agent never does more than its owner could in the UI.
   */
  async function ownerSessionFor({ ownerEmail, ownerName, tokenId } = {}) {
    const email = String(ownerEmail || '').trim().toLowerCase();
    if (!email || !store?.getMcpTokens) return null;
    // A request a person made in the UI ("Suggest a skill"): no key, so their current team membership decides.
    if (tokenId === 'ui') {
      const role = await resolveMembershipForEmail(email, 'user');
      return role === 'none' ? null : { email, name: cleanStr(ownerName || email.split('@')[0], 80), role: role === 'admin' ? 'admin' : 'user', method: 'session', tokenId: 'ui' };
    }
    const rec = (await store.getMcpTokens()).find((r) => r.id === tokenId);
    if (!rec || !isTokenActive(rec, now()) || String(rec.ownerEmail || '').toLowerCase() !== email) return null;
    const role = await resolveMembershipForEmail(email, rec.ownerRole === 'admin' ? 'admin' : 'user');
    if (role === 'none') return null;
    return { email, name: cleanStr(ownerName || rec.ownerName || email.split('@')[0], 80), role: role === 'admin' ? 'admin' : 'user', method: 'agent', tokenId: rec.id };
  }

  async function authenticateRequest(req) {
    const authHeader = String(req.headers.authorization || '').trim();
    if (authHeader && /^bearer\s+/i.test(authHeader)) {
      return authenticateBearer(authHeader.replace(/^bearer\s+/i, '').trim(), { resource: `${getBaseUrl(req)}/mcp` });
    }

    const cookieSession = await guard.check(req);
    if (cookieSession) return cookieSession;
    return demoUserFromRequest(req);
  }

  /** `start` is guard.begin(), from before the sign-in was checked: if everyone is signed out meanwhile, so is this. */
  async function createSessionPayload(start, email, name, method, roleOverride = null, avatarUrl = '') {
    const resolved = await resolveMembershipForEmail(email, 'user');
    const role = roleOverride || (resolved === 'none' ? 'user' : resolved);
    const parts = String(name || email || 'User').trim().split(/[\s@._-]+/).filter(Boolean);
    const initials = parts.length >= 2
      ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
      : String(parts[0] || 'TC').slice(0, 2).toUpperCase();
    const safePicture =
      typeof avatarUrl === 'string' && /^https:\/\/[^\s<>"]{1,300}$/.test(avatarUrl.trim())
        ? avatarUrl.trim()
        : '';
    return {
      email,
      name: name || email,
      initials,
      ...(safePicture ? { avatarUrl: safePicture } : {}),
      role,
      method,
      sid: crypto.randomBytes(16).toString('hex'),
      ep: start.ep
    };
  }

  /** The same session after a change to it (guard.renew): it keeps the time it had left. */
  function buildRenewedCookieHeader({ value, maxAgeMs }, isHttps) {
    return cookieAttrs(sessionCookieName(isHttps), value, { maxAgeSec: Math.floor(maxAgeMs / 1000), isHttps });
  }
  function buildSessionCookieHeader(sessionPayload, isHttps) {
    return cookieAttrs(sessionCookieName(isHttps), guard.issue(sessionPayload, sessionPayload), { maxAgeSec: Math.floor(SESSION_TTL_MS / 1000), isHttps });
  }

  function buildClearCookieHeader(isHttps) {
    return cookieAttrs(sessionCookieName(isHttps), '', { maxAgeSec: 0, isHttps });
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

  /** Whether the launch link would work now. Never uses it up. */
  async function checkBootstrapToken(token) {
    if (!isBootstrapConfigured) {
      return { ok: false, status: 404, code: 'disabled', reason: 'Launch link is not enabled.' };
    }
    if (!timingSafeEqualStr(token, config.bootstrapToken)) {
      return { ok: false, status: 401, code: 'invalid', reason: 'Invalid launch token.' };
    }
    if ((passkeyMode && (await passkeys.launchLinkUsed(bootstrapTokenHash))) || (await store.isBootstrapConsumed(bootstrapTokenHash))) {
      return { ok: false, status: 403, code: 'used', reason: 'This one-time launch link has already been used.' };
    }
    if (launchLinkExpired(config.bootstrapTokenIssuedAt, now())) {
      return { ok: false, status: 403, code: 'expired', reason: 'This one-time launch link has expired.' };
    }
    return { ok: true };
  }

  async function handleBootstrap(token) {
    // With passkeys the link lets an Admin create one (passkeys.js); by itself it never signs anyone in.
    if (passkeyMode) return { ok: false, status: 404, code: 'disabled', reason: 'The launch link opens the page that creates your passkey.' };
    const check = await checkBootstrapToken(token);
    if (!check.ok) return check;
    const start = await guard.begin();
    const email = config.adminEmail || 'admin@team-console.local';
    const consumed = await store.consumeBootstrap(email, bootstrapTokenHash);
    if (!consumed) {
      return { ok: false, status: 403, code: 'used', reason: 'This one-time launch link has already been used.' };
    }
    return {
      ok: true,
      session: await createSessionPayload(start, email, email.split('@')[0], 'bootstrap-launch-url', 'admin')
    };
  }

  /**
   * Whether someone may come in now: 'admin' or 'user', or 'none' when they aren't in the team. Stricter than
   * membershipWithGrace: a new sign-in is never let in on an earlier answer, and an IAM outage is said to be one.
   */
  async function canSignIn(email) {
    if (config.adminEmails.includes(email)) return 'admin';
    if (membershipUnconfigured()) throw httpError(503, NO_GROUP_REASON, { expose: true });
    if (!iamService?.resolveMembership) return 'none';
    try {
      return await askIam(email);
    } catch (err) {
      logError('IAM membership resolution failed', err);
      throw asOutage(err, 'Workplane') || (isIamOutage(err) ? outageError('iam', err.upstream || {}, 'Workplane') : httpError(503, "Workplane can't check your team membership right now. Try again in a few minutes.", { expose: true }));
    }
  }

  /** True only when IBM Cloud says for certain that this person isn't in the team: never on an outage or half an answer. */
  async function hasLeft(email) {
    if (membershipUnconfigured() || config.adminEmails.includes(email) || !iamService?.isNotInTeam) return false;
    try {
      return await iamService.isNotInTeam(email);
    } catch (err) {
      logError('Asking IBM Cloud whether someone left the team', err);
      return false;
    }
  }

  /** True only when IBM Cloud says for certain that this person isn't an Admin: never on an outage or half an answer. */
  async function isNotAdmin(email) {
    if (membershipUnconfigured() || config.adminEmails.includes(email) || !iamService?.isNotAdmin) return false;
    try {
      return await iamService.isNotAdmin(email);
    } catch (err) {
      logError('Asking IBM Cloud whether someone is an Admin', err);
      return false;
    }
  }

  const askedIfLeft = new Map(); // email → when: a browser that keeps trying costs one question a minute

  /** Someone with a passkey was refused because they aren't in the team: if they left it, their passkeys go once that's sure (passkeys.js). */
  async function dropIfLeft(rawEmail) {
    const email = String(rawEmail || '').toLowerCase();
    if (!passkeyMode || now() - (askedIfLeft.get(email) ?? -Infinity) < 60_000) return;
    if (askedIfLeft.size > 1000) askedIfLeft.clear();
    askedIfLeft.set(email, now());
    if (!(await hasLeft(email))) return;
    await passkeys.leftTeam(email).catch((err) => logError('Dropping the passkeys of someone who left', err));
    await passkeys.roleSeen(email, 'none');
  }

  /** The session payload for someone who just used (or created) this passkey, or null when they aren't in the team. */
  async function signInWithPasskey(start, used) {
    const { email } = used;
    const role = await canSignIn(email);
    if (role === 'none') {
      await dropIfLeft(email);
      return null;
    }
    await passkeys.markAdmitted(used);
    await passkeys.roleSeen(email, role);
    return { ...(await createSessionPayload(start, email, await displayNameFor(email), 'passkey', role)), ...passkeys.sessionFor(used) };
  }

  /** Their name in IBM Cloud, when it can be read quickly; the sign-in never waits for it or depends on it. */
  async function displayNameFor(email) {
    const own = email.split('@')[0];
    if (!iamService?.listAccountUsers) return own;
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, NAME_LOOKUP_MS, []); });
    const people = await Promise.race([iamService.listAccountUsers().catch(() => []), late]);
    clearTimeout(timer);
    const name = people.find((u) => String(u.email || '').toLowerCase() === email)?.name || '';
    return cleanStr(name, 80) || own;
  }

  function getBaseUrl(req) {
    if (config.passkeyOrigin) return config.passkeyOrigin;
    if (config.publicBaseUrl) return config.publicBaseUrl;
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim().toLowerCase() === 'https' ? 'https' : 'http';
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${config.port}`).split(',')[0].trim();
    const host = /^[A-Za-z0-9.\-:[\]]+$/.test(rawHost) ? rawHost : `localhost:${config.port}`;
    return `${proto}://${host}`;
  }

  async function createOidcLogin(req, isHttps, returnTo = '', { retry = false } = {}) {
    if (!isAppIdConfigured) return null;
    // An automatic retry after an expired sign-in marks its state (App ID returns it unchanged), so the callback
    // retries at most once even when the browser keeps no cookies.
    const state = `${base64UrlEncode(crypto.randomBytes(24))}${retry ? OIDC_RETRY_MARK : ''}`;
    const nonce = base64UrlEncode(crypto.randomBytes(24));
    const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
    const codeChallenge = base64UrlEncode(crypto.createHash('sha256').update(codeVerifier).digest());
    // Only the MCP OAuth consent page may ask to come back after sign-in (no open redirect).
    const back = safeReturnTo(returnTo);
    const cookieValue = guard.sign('oidc', { s: state, v: codeVerifier, n: nonce, ...(back ? { r: back } : {}), exp: now() + OIDC_STATE_TTL_MS });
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

  function safeReturnTo(raw) {
    const v = String(raw || '');
    if (v === '/auth/signed-in') return v;
    return v.length <= 3000 && /^\/oauth\/authorize\?[\x21-\x7e]*$/.test(v) ? v : '';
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
    const stored = guard.open('oidc', cookies[OIDC_COOKIE_NAME]);
    if (!stored || !timingSafeEqualStr(stored.s, state)) {
      // The 10-minute sign-in cookie is gone or belongs to another attempt (a tab left open, a reloaded callback):
      // the caller starts a fresh sign-in once (`retried` says this already was that retry).
      return {
        ok: false,
        status: 400,
        reason: 'Sign-in attempt expired. Please try again.',
        expired: true,
        retried: String(state || '').endsWith(OIDC_RETRY_MARK),
        returnTo: safeReturnTo(stored?.r)
      };
    }
    const start = await guard.begin(); // before the sign-in is checked: signed out everywhere meanwhile counts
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
    if (membershipUnconfigured() && !config.adminEmails.includes(email)) {
      logError('Sign-in refused', new Error('USERS_ACCESS_GROUP_ID is not set; only admin_emails Admins can sign in.'));
      return { ok: false, status: 503, reason: NO_GROUP_REASON };
    }
    if (!config.demoMode && config.usersAccessGroupId) {
      const membership = await resolveMembershipForEmail(email, 'none');
      if (membership === 'none') {
        return {
          ok: false,
          status: 403,
          reason: "Your account is not a member of this Workplane's IAM Access Group."
        };
      }
    }
    const displayName = String(claims.name || email.split('@')[0]).trim();
    const claimPicture = String(claims.picture || '').trim();
    return {
      ok: true,
      session: await createSessionPayload(start, email, displayName, provider === 'saml' ? 'saml-sso' : 'appid-oidc', null, claimPicture),
      returnTo: safeReturnTo(stored.r)
    };
  }

  function requireAdmin(session) {
    if (!session) throw httpError(401, 'Authentication required.');
    if (session.role !== 'admin') {
      throw httpError(403, 'Admin privileges are required for this action.');
    }
  }

  /**
   * requireAdmin, plus a fresh IAM check: an Admin running on a cached role (IAM unavailable) can't do destructive
   * Admin actions until IAM answers again.
   */
  function requireFreshAdmin(session) {
    requireAdmin(session);
    if (session.iamGrace) {
      const err = outageError('iam', {}, 'Workplane');
      err.message = `${err.message.split(',')[0]}, so Workplane can’t confirm you’re still an Admin. This action needs a fresh check; try again in a few minutes.`;
      throw err;
    }
  }

  /** Whether a large request is worth accepting: the sender has a key or a session. It decides nothing else. */
  async function knows(req) {
    if (config.demoMode) return true;
    return String(req.headers.authorization || '').trim() ? Boolean(await authenticateRequest(req)) : guard.seemsSignedIn(req);
  }

  return {
    guard,
    knows,
    signValue: guard.sign,
    verifyValue: guard.open,
    hashToken,
    isTokenActive,
    requireFreshAdmin,
    isAppIdConfigured,
    isBootstrapConfigured,
    authenticateRequest,
    requireAdmin,
    getBaseUrl,
    buildSessionCookieHeader,
    buildRenewedCookieHeader,
    buildClearCookieHeader,
    buildClearOidcCookieHeader,
    buildDemoRoleCookieHeader,
    checkBootstrapToken,
    handleBootstrap,
    createOidcLogin,
    handleOidcCallback,
    verifyIdToken,
    logout: guard.endOne, // the caller's own session; false when the request carries none
    signOutEveryone: guard.endAll,
    safeReturnTo,
    signInWithPasskey,
    canSignIn,
    hasLeft,
    isNotAdmin,
    listMcpTokens,
    listConnectedAgents,
    createMcpToken,
    ensureDeployMcpKey,
    recordMcpTokenUsage,
    revokeMcpToken,
    regenerateMcpToken,
    ownerSessionFor,
    pruneTokens,
    revokeTokensForOwner
  };
}
