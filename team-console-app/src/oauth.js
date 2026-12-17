import crypto from 'node:crypto';
import { agentsPolicyOf, createRateLimiter } from './agentActions.js';
import { logError } from './errors.js';
import { MCP_ACTIVE_KEY_LIMIT, OAUTH_SIGNINS_PER_PERSON, limitMessages } from './platformLimits.js';

/**
 * MCP authorization (spec 2025-06-18) for coding agents: OAuth 2.1 with this Workplane as both the protected resource
 * (/mcp) and the authorization server.
 *
 * - Discovery: Protected Resource Metadata (RFC 9728) and Authorization Server Metadata (RFC 8414); /mcp answers 401
 *   with WWW-Authenticate resource_metadata.
 * - Dynamic Client Registration (RFC 7591): public clients only, redirect URIs on loopback http or https.
 * - Authorization code + PKCE (S256 only), consent after the normal Workplane sign-in (App ID / SSO).
 * - Opaque access tokens (1 hour) and rotating refresh tokens, stored hashed with the MCP keys, so a grant shows in the
 *   keys list and Connected agents, counts in the caps and is revoked the same way. Tokens are bound to this
 *   Workplane's MCP URL (RFC 8707) and, like keys, are refused on /api/*.
 */

export const OAUTH_SCOPES = ['mcp:read', 'mcp:write'];
export const ACCESS_TOKEN_TTL_SEC = 3600;
export const DEFAULT_MAX_SESSION_DAYS = 30;
export const MAX_SESSION_DAYS = 90;
const WRITE_MAX_SESSION_DAYS = 7;
const CODE_TTL_MS = 2 * 60 * 1000;
const CONSENT_TTL_MS = 10 * 60 * 1000;
const MAX_CLIENTS = 200;
const MAX_GRANTS_PER_PERSON = OAUTH_SIGNINS_PER_PERSON;
const MAX_ACTIVE_TOKENS = MCP_ACTIVE_KEY_LIMIT;
const MAX_FORM_BYTES = 16 * 1024;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
const sha256Hex = (v) => crypto.createHash('sha256').update(String(v || ''), 'utf8').digest('hex');
const randomToken = (prefix) => `${prefix}${b64url(crypto.randomBytes(32))}`;
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Effective OAuth policy from the console config (fleet policy keys mcp.oauthEnabled, mcp.oauthMaxSessionDays). */
export function oauthPolicyOf(cfg = {}) {
  const days = Number(cfg.mcpOauthMaxSessionDays);
  return {
    enabled: cfg.mcpOauthEnabled !== false,
    maxSessionDays: Number.isInteger(days) && days >= 1 && days <= MAX_SESSION_DAYS ? days : DEFAULT_MAX_SESSION_DAYS
  };
}

/**
 * Private-use URI schemes (RFC 8252 §7.1) without a dot that we still accept, because well-known
 * agent clients register them: Cursor (cursor://anysphere.cursor-retrieval/…) and Visual Studio Code.
 */
export const PRIVATE_SCHEME_ALLOWLIST = new Set(['cursor', 'vscode', 'vscode-insiders']);
const BLOCKED_SCHEMES = new Set(['javascript', 'data', 'file', 'blob', 'about', 'vbscript', 'filesystem', 'ws', 'wss', 'ftp', 'mailto', 'tel', 'sms', 'intent', 'chrome', 'view-source']);

/** The lowercase private-use scheme of a redirect URI (null for http/https or a refused scheme). */
export function privateUseScheme(raw) {
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(String(raw || ''));
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  if (scheme === 'http' || scheme === 'https' || BLOCKED_SCHEMES.has(scheme)) return null;
  // Reverse-DNS style (com.example.app) with real labels, or an explicitly allowlisted client scheme.
  if (scheme.includes('.')) return /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/.test(scheme) ? scheme : null;
  return PRIVATE_SCHEME_ALLOWLIST.has(scheme) ? scheme : null;
}

/**
 * Loopback http (any port, RFC 8252 §7.3), https, or a private-use scheme (RFC 8252 §7.1: reverse-DNS,
 * or allowlisted), without a fragment or credentials. PKCE S256 and exact matching still apply.
 */
export function validRedirectUri(raw) {
  const v = String(raw || '');
  if (!v || v.length > 500 || /[\u0000-\u0020\u007f\\]/.test(v)) return false;
  let u;
  try {
    u = new URL(v);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password || v.includes('#')) return false;
  if (u.protocol === 'https:') return Boolean(u.hostname);
  if (u.protocol === 'http:') return LOOPBACK_HOSTS.has(u.hostname);
  return privateUseScheme(v) !== null && u.protocol === `${privateUseScheme(v)}:`;
}

/** Exact match, except that a loopback redirect may use any port (native apps pick a free one). */
export function redirectMatches(registered, requested) {
  if (registered === requested) return true;
  try {
    const a = new URL(registered);
    const b = new URL(requested);
    return a.protocol === 'http:' && b.protocol === 'http:' && LOOPBACK_HOSTS.has(a.hostname) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
  } catch {
    return false;
  }
}

/**
 * Tells callers apart for the limits below. IBM doesn't document which hop of X-Forwarded-For can be trusted, so it's all
 * of it: a caller can add to the header but not take out what the platform put in, so nobody can use up the limit of
 * someone else. They can get around their own: the codes and tokens are 256-bit, so the limits aren't what protects them.
 */
function callerKey(req) {
  return sha256Hex(`${req.headers['x-forwarded-for'] || ''}|${req.socket?.remoteAddress || ''}`);
}

export function createOAuthServer({ config, store, auth, now = () => Date.now(), limiter = null }) {
  const registerLimiter = limiter || createRateLimiter({ perMinute: 10, perHour: 60, now });
  const tokenLimiter = limiter || createRateLimiter({ perMinute: 30, perHour: 600, now });
  // Registration is open (RFC 7591), so cap it for the whole instance too: forwarded-for headers can be forged.
  const registerAllLimiter = limiter || createRateLimiter({ perMinute: 30, perHour: 200, now });

  const resourceUrl = (base) => `${base}/mcp`;
  const metadataUrl = (base) => `${base}/.well-known/oauth-protected-resource`;

  async function policy() {
    const cfg = await store.getConfig();
    return { cfg, oauth: oauthPolicyOf(cfg), agents: agentsPolicyOf(cfg) };
  }

  function send(res, status, payload, headers = {}) {
    const body = JSON.stringify(payload);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(Buffer.byteLength(body)), 'Cache-Control': 'no-store', Pragma: 'no-cache', ...headers });
    res.end(body);
  }
  const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
  const oauthError = (res, status, error, description, headers = {}) => send(res, status, { error, error_description: description }, { ...CORS, ...headers });

  function page(res, status, title, bodyHtml) {
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<style>body{font-family:'IBM Plex Sans',system-ui,sans-serif;background:#f4f4f4;color:#161616;margin:0;padding:24px 16px;display:flex;justify-content:center}
main{background:#fff;border-radius:20px;max-width:440px;width:100%;padding:28px;box-shadow:0 1px 3px rgba(0,0,0,.12)}h1{font-size:1.25rem;margin:0 0 12px}
p,li{line-height:1.45;font-size:.95rem}.muted{color:#525252;font-size:.85rem}.warn{background:#fcf4d6;border-radius:12px;padding:10px 12px;font-size:.85rem}
ul{padding-left:1.2rem}code{font-family:'IBM Plex Mono',monospace;font-size:.85rem;word-break:break-all}.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:20px}
button{min-height:44px;padding:0 20px;border-radius:999px;border:1px solid #8d8d8d;background:#fff;font:inherit;cursor:pointer}button.primary{background:#0f62fe;border-color:#0f62fe;color:#fff}
@media (prefers-color-scheme:dark){body{background:#161616;color:#f4f4f4}main{background:#262626}.muted{color:#c6c6c6}.warn{background:#3e3510}button{background:#393939;color:#f4f4f4}}</style></head>
<body><main>${bodyHtml}</main></body></html>`;
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Pragma: 'no-cache' });
    res.end(html);
  }
  const errorPage = (res, status, title, text) => page(res, status, title, `<h1>${esc(title)}</h1><p>${esc(text)}</p><p class="muted">You can close this tab.</p>`);

  function redirectWith(res, redirectUri, params) {
    const u = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.searchParams.set(k, v);
    res.writeHead(302, { Location: u.toString(), 'Cache-Control': 'no-store' });
    res.end();
  }

  async function readBody(req) {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > MAX_FORM_BYTES) return null;
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  /** Form fields as strings (application/x-www-form-urlencoded, or a flat JSON object). Null when too large. */
  async function readForm(req) {
    const raw = await readBody(req);
    if (raw === null) return null;
    if (String(req.headers['content-type'] || '').toLowerCase().includes('application/json')) {
      try {
        const obj = JSON.parse(raw || '{}');
        return obj && typeof obj === 'object' ? Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, typeof v === 'string' ? v : ''])) : {};
      } catch {
        return {};
      }
    }
    return Object.fromEntries(new URLSearchParams(raw));
  }

  /** WWW-Authenticate for a 401 on /mcp. */
  async function challenge(base, { invalidToken = false } = {}) {
    const { oauth } = await policy();
    if (!oauth.enabled) return `Bearer realm="workplane"${invalidToken ? ', error="invalid_token"' : ''}`;
    return `Bearer resource_metadata="${metadataUrl(base)}", scope="mcp:read"${invalidToken ? ', error="invalid_token"' : ''}`;
  }

  function protectedResourceMetadata(base) {
    return {
      resource: resourceUrl(base),
      authorization_servers: [base],
      scopes_supported: OAUTH_SCOPES,
      bearer_methods_supported: ['header'],
      resource_name: 'Workplane MCP server'
    };
  }

  function authorizationServerMetadata(base) {
    return {
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      revocation_endpoint: `${base}/oauth/revoke`,
      scopes_supported: OAUTH_SCOPES,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true
    };
  }

  // ---------- Dynamic Client Registration (RFC 7591) ----------
  async function register(req, res) {
    if (!registerLimiter.take(`reg:${callerKey(req)}`) || !registerAllLimiter.take('reg:all')) return oauthError(res, 429, 'slow_down', 'Too many registrations; try again later.', { 'Retry-After': '60' });
    const raw = await readBody(req);
    if (raw === null) return oauthError(res, 413, 'invalid_client_metadata', 'Registration request is too large.');
    let meta;
    try {
      meta = JSON.parse(raw || '{}');
    } catch {
      meta = null;
    }
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return oauthError(res, 400, 'invalid_client_metadata', 'Send the client metadata as a JSON object.');
    const uris = Array.isArray(meta.redirect_uris) ? meta.redirect_uris : [];
    if (!uris.length || uris.length > 5 || !uris.every((u) => typeof u === 'string' && validRedirectUri(u))) {
      return oauthError(res, 400, 'invalid_redirect_uri', 'redirect_uris must list 1 to 5 URIs, each loopback http (127.0.0.1, localhost or [::1]), https, or an app scheme (reverse-DNS such as com.example.app:/callback, or cursor:// and vscode://), with no fragment.');
    }
    const grants = Array.isArray(meta.grant_types) && meta.grant_types.length ? meta.grant_types : ['authorization_code', 'refresh_token'];
    if (!grants.every((g) => g === 'authorization_code' || g === 'refresh_token') || !grants.includes('authorization_code')) {
      return oauthError(res, 400, 'invalid_client_metadata', 'grant_types may only be authorization_code and refresh_token.');
    }
    const responseTypes = Array.isArray(meta.response_types) && meta.response_types.length ? meta.response_types : ['code'];
    if (!responseTypes.every((t) => t === 'code')) return oauthError(res, 400, 'invalid_client_metadata', 'response_types may only be code.');
    const method = typeof meta.token_endpoint_auth_method === 'string' ? meta.token_endpoint_auth_method : 'none';
    if (method !== 'none') return oauthError(res, 400, 'invalid_client_metadata', 'Only public clients are supported: token_endpoint_auth_method must be none.');
    const client = {
      client_id: `tcc_${b64url(crypto.randomBytes(18))}`,
      client_name: clean(meta.client_name, 80) || 'Unnamed MCP client',
      redirect_uris: [...new Set(uris)],
      grant_types: [...new Set(grants)],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      client_id_issued_at: Math.floor(now() / 1000)
    };
    await store.updateOauthState((st) => {
      st.clients = [client, ...st.clients].sort((a, b) => (b.last_used_at || b.client_id_issued_at) - (a.last_used_at || a.client_id_issued_at)).slice(0, MAX_CLIENTS);
      return st;
    });
    const { client_id_issued_at, ...rest } = client;
    return send(res, 201, { ...rest, client_id_issued_at }, CORS);
  }

  async function findClient(clientId) {
    const id = String(clientId || '');
    if (!/^tcc_[A-Za-z0-9_-]{10,40}$/.test(id)) return null;
    return (await store.getOauthState()).clients.find((c) => c.client_id === id) || null;
  }

  // ---------- Authorization endpoint and consent ----------
  /** Validate an authorization request; `fatal` errors must not redirect (unknown client or redirect URI). */
  async function validateAuthorizeParams(params, base) {
    const client = await findClient(params.client_id);
    if (!client) return { fatal: 'This app isn’t registered with Workplane. Start the connection again from your agent.' };
    const requested = params.redirect_uri || (client.redirect_uris.length === 1 ? client.redirect_uris[0] : '');
    if (!requested || !client.redirect_uris.some((r) => redirectMatches(r, requested))) {
      return { fatal: 'The redirect address doesn’t match what this app registered, so Workplane won’t send it a code.' };
    }
    const out = { client, redirectUri: requested, state: String(params.state || '').slice(0, 500) };
    if (params.response_type !== 'code') return { ...out, error: 'unsupported_response_type', description: 'response_type must be code.' };
    if (params.code_challenge_method !== 'S256') return { ...out, error: 'invalid_request', description: 'PKCE with code_challenge_method=S256 is required.' };
    if (!/^[A-Za-z0-9_-]{43}$/.test(String(params.code_challenge || ''))) return { ...out, error: 'invalid_request', description: 'code_challenge must be a base64url SHA-256 (43 characters).' };
    const resource = String(params.resource || '').replace(/\/+$/, '');
    if (resource && resource !== resourceUrl(base) && resource !== base) return { ...out, error: 'invalid_target', description: `resource must be ${resourceUrl(base)}.` };
    const scopes = String(params.scope || '').split(/\s+/).filter((s) => OAUTH_SCOPES.includes(s));
    return { ...out, codeChallenge: params.code_challenge, wantsWrite: scopes.includes('mcp:write') };
  }

  /** Who may connect, and with what: the same rules as personal keys. */
  function consentRules(session, { cfg, oauth, agents }) {
    if (cfg.mcpEnabled === false) return { refuse: 'The Workplane MCP server is turned off, so agents can’t connect right now.' };
    const admin = session.role === 'admin';
    if (!admin && cfg.mcpUserTokensEnabled === false) return { refuse: limitMessages.memberKeysOff() };
    return { writeAllowed: Boolean(agents.writeEnabled && !agents.readOnly), maxSessionDays: oauth.maxSessionDays };
  }

  function browserSession(session) {
    return session && session.isBrowser && !String(session.scope || '').startsWith('mcp') && session.email ? session : null;
  }

  async function authorizeGet(req, res, url, base) {
    const params = Object.fromEntries(url.searchParams);
    const v = await validateAuthorizeParams(params, base);
    if (v.fatal) return errorPage(res, 400, 'Can’t connect this app', v.fatal);
    if (v.error) return redirectWith(res, v.redirectUri, { error: v.error, error_description: v.description, state: v.state, iss: base });
    const session = browserSession(await auth.authenticateRequest(req));
    if (!session) {
      const back = `/oauth/authorize?${url.searchParams.toString()}`;
      res.writeHead(302, { Location: `/auth/login?return=${encodeURIComponent(back)}`, 'Cache-Control': 'no-store' });
      return res.end();
    }
    const pol = await policy();
    const rules = consentRules(session, pol);
    if (rules.refuse) return errorPage(res, 403, 'Can’t connect this app', rules.refuse);
    const write = v.wantsWrite && rules.writeAllowed;
    const days = write ? Math.min(rules.maxSessionDays, WRITE_MAX_SESSION_DAYS) : rules.maxSessionDays;
    const request = auth.signValue('oauth-consent', {
      c: v.client.client_id,
      r: v.redirectUri,
      ch: v.codeChallenge,
      st: v.state,
      w: write ? 1 : 0,
      em: String(session.email).toLowerCase(),
      sid: session.sid || '',
      exp: now() + CONSENT_TTL_MS
    });
    const title = pol.cfg.title || config.teamName || 'Workplane';
    const name = v.client.client_name;
    const dest = new URL(v.redirectUri);
    const destText = dest.protocol === 'http:' ? `${dest.hostname} on this computer (port ${dest.port || '80'})` : dest.protocol === 'https:' ? dest.host : `the ${dest.protocol.slice(0, -1)} app on this computer`;
    const items = [
      '<li>read projects, outputs, team notes, skills and status (<code>mcp:read</code>)</li>',
      write ? '<li>take agent actions for you, never beyond what you can do yourself and only as the team’s agent action rules allow (<code>mcp:write</code>)</li>' : ''
    ].join('');
    const writeNote = v.wantsWrite && !write ? '<p class="warn">This app asked for write access, but agent actions are off in this Workplane, so the connection is read-only.</p>' : '';
    return page(
      res,
      200,
      `Connect ${name}`,
      `<h1>Allow ${esc(name)} to use ${esc(title)}?</h1>
<p class="muted">Signed in as ${esc(session.email)}.</p>
<p>${esc(name)} will be able to:</p><ul>${items}</ul>${writeNote}
<p class="warn">Workplane hasn’t verified this app’s name. Only allow it if you just started this connection from your agent. After you allow, Workplane sends you back to ${esc(destText)}.</p>
<p class="muted">Stays connected for up to ${days} day${days === 1 ? '' : 's'}. Revoke it anytime in Work with AI → Access or Manage team → Connected agents.</p>
<form method="post" action="/oauth/authorize"><input type="hidden" name="request" value="${esc(request)}">
<div class="row"><button class="primary" type="submit" name="decision" value="allow">Allow</button><button type="submit" name="decision" value="deny">Cancel</button></div></form>`
    );
  }

  function sameOrigin(req, base) {
    const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (site && site !== 'same-origin' && site !== 'none') return false;
    const origin = req.headers.origin;
    return !origin || origin === base;
  }

  async function authorizePost(req, res, base) {
    if (!sameOrigin(req, base)) return errorPage(res, 403, 'Can’t connect this app', 'Workplane refused a consent request from another site.');
    const form = (await readForm(req)) || {};
    const consent = auth.verifyValue('oauth-consent', form.request);
    const session = browserSession(await auth.authenticateRequest(req));
    if (!consent || !session || consent.em !== String(session.email).toLowerCase() || (consent.sid || '') !== (session.sid || '')) {
      return errorPage(res, 400, 'This request expired', 'Start the connection again from your agent.');
    }
    const client = await findClient(consent.c);
    if (!client || !client.redirect_uris.some((r) => redirectMatches(r, consent.r))) return errorPage(res, 400, 'Can’t connect this app', 'This app is no longer registered.');
    if (form.decision !== 'allow') return redirectWith(res, consent.r, { error: 'access_denied', error_description: 'The person declined.', state: consent.st, iss: base });
    const pol = await policy();
    const rules = consentRules(session, pol);
    if (rules.refuse) return redirectWith(res, consent.r, { error: 'access_denied', error_description: rules.refuse, state: consent.st, iss: base });
    const write = Boolean(consent.w && rules.writeAllowed);
    const code = randomToken('tc_oac_');
    const nowMs = now();
    await store.updateOauthState((st) => {
      st.codes = st.codes.filter((c) => c.exp > nowMs).slice(0, 200);
      st.codes.unshift({
        hash: sha256Hex(code),
        clientId: client.client_id,
        redirectUri: consent.r,
        challenge: consent.ch,
        write,
        resource: resourceUrl(base),
        email: String(session.email).toLowerCase(),
        name: clean(session.name || session.email, 80),
        role: session.role === 'admin' ? 'admin' : 'user',
        // The session that allowed it: signing out, or losing the passkey, before the code is used ends it too.
        ...(session.method === 'demo-mode' ? {} : { from: auth.guard.stamp(session) }),
        exp: nowMs + CODE_TTL_MS
      });
      return st;
    });
    return redirectWith(res, consent.r, { code, state: consent.st, iss: base });
  }

  // ---------- Grants (stored with the MCP keys) ----------
  async function issueGrant({ code, client, maxSessionDays }) {
    const access = randomToken('tc_oat_');
    const refresh = randomToken('tc_ort_');
    const nowMs = now();
    const days = code.write ? Math.min(maxSessionDays, WRITE_MAX_SESSION_DAYS) : maxSessionDays;
    const record = {
      id: `mcp_${crypto.randomBytes(6).toString('hex')}`,
      source: 'oauth',
      label: clean(client.client_name, 64) || 'MCP client',
      clientName: clean(client.client_name, 80),
      clientId: client.client_id,
      prefix: 'OAuth sign-in',
      hash: sha256Hex(access),
      accessExpiresAt: new Date(nowMs + ACCESS_TOKEN_TTL_SEC * 1000).toISOString(),
      refreshHash: sha256Hex(refresh),
      prevRefreshHashes: [],
      resource: code.resource,
      scope: code.write ? 'mcp:read mcp:write' : 'mcp:read',
      ...(code.write ? { access: 'write' } : {}),
      ownerEmail: code.email,
      ownerName: code.name,
      ownerRole: code.role,
      createdAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + days * 24 * 60 * 60 * 1000).toISOString(),
      revokedAt: null,
      lastUsedAt: null,
      lastClientName: '',
      lastClientVersion: '',
      useCount: 0
    };
    let replaced = 0;
    await store.updateMcpTokens((existing) => {
      const stamp = new Date(nowMs).toISOString();
      // Connecting the same app again replaces its earlier sign-in.
      const next = existing.map((rec) => {
        if (rec.source === 'oauth' && rec.clientId === client.client_id && rec.ownerEmail === code.email && auth.isTokenActive(rec, nowMs)) {
          replaced += 1;
          return { ...rec, revokedAt: stamp, replacedBy: record.id };
        }
        return rec;
      });
      const active = next.filter((rec) => auth.isTokenActive(rec, nowMs));
      if (active.filter((rec) => rec.source === 'oauth' && rec.ownerEmail === code.email).length >= MAX_GRANTS_PER_PERSON) {
        throw Object.assign(new Error(limitMessages.oauthPerPerson(MAX_GRANTS_PER_PERSON)), { oauthCode: 'access_denied' });
      }
      if (active.length >= MAX_ACTIVE_TOKENS) {
        throw Object.assign(new Error(limitMessages.teamKeys(MAX_ACTIVE_TOKENS)), { oauthCode: 'access_denied' });
      }
      return auth.pruneTokens([record, ...next], nowMs);
    });
    await store.updateOauthState((st) => {
      const c = st.clients.find((x) => x.client_id === client.client_id);
      if (c) c.last_used_at = Math.floor(nowMs / 1000);
      return st;
    }).catch(() => {});
    await store.appendAudit({
      action: 'mcp-oauth-connect',
      ...(code.role === 'admin' ? {} : { kind: 'member' }),
      actor: code.name,
      actorEmail: code.email,
      detail: `Connected "${record.label}" with OAuth sign-in (${code.write ? 'read and write' : 'read-only'}, up to ${days} days)${replaced ? ', replacing its earlier sign-in' : ''}`
    }).catch(() => {});
    return { access, refresh, record };
  }

  function tokenResponse(res, { access, refresh, record }) {
    return send(res, 200, { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TOKEN_TTL_SEC, refresh_token: refresh, scope: record.scope }, CORS);
  }

  async function revokeGrant(id, reason) {
    let rec = null;
    await store.updateMcpTokens((existing) => {
      const idx = existing.findIndex((r) => r.id === id);
      if (idx === -1 || existing[idx].revokedAt) return null;
      existing[idx] = { ...existing[idx], revokedAt: new Date(now()).toISOString() };
      rec = existing[idx];
      return existing;
    });
    if (rec) await store.appendAudit({ action: 'mcp-token-revoke', actor: 'Workplane', detail: `Revoked OAuth sign-in "${rec.label}" (${rec.ownerName || rec.ownerEmail}): ${reason}` }).catch(() => {});
  }

  async function exchangeCode(form, res, base) {
    const nowMs = now();
    const hash = sha256Hex(form.code);
    let code = null;
    let reused = null;
    await store.updateOauthState((st) => {
      const idx = st.codes.findIndex((c) => safeEqual(c.hash, hash));
      if (idx === -1) return null;
      const found = st.codes[idx];
      if (found.usedBy) {
        reused = found;
        return null;
      }
      code = found;
      // One use: keep a marker until it expires so a replay revokes what it issued.
      st.codes[idx] = { hash: found.hash, exp: found.exp, usedBy: 'pending' };
      return st;
    });
    if (reused) {
      if (reused.usedBy && reused.usedBy !== 'pending') await revokeGrant(reused.usedBy, 'its authorization code was used twice');
      return oauthError(res, 400, 'invalid_grant', 'Authorization code already used.');
    }
    if (!code || code.exp <= nowMs) return oauthError(res, 400, 'invalid_grant', 'Authorization code is invalid or expired.');
    if (code.clientId !== form.client_id) return oauthError(res, 400, 'invalid_grant', 'Authorization code was issued to another client.');
    if (!form.redirect_uri || form.redirect_uri !== code.redirectUri) return oauthError(res, 400, 'invalid_grant', 'redirect_uri does not match the authorization request.');
    const verifier = String(form.code_verifier || '');
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return oauthError(res, 400, 'invalid_grant', 'code_verifier is missing or malformed.');
    if (!safeEqual(b64url(crypto.createHash('sha256').update(verifier).digest()), code.challenge)) return oauthError(res, 400, 'invalid_grant', 'PKCE verification failed.');
    const resource = String(form.resource || '').replace(/\/+$/, '');
    if (resource && resource !== code.resource && resource !== base) return oauthError(res, 400, 'invalid_target', `resource must be ${code.resource}.`);
    const client = await findClient(code.clientId);
    if (!client) return oauthError(res, 400, 'invalid_client', 'Client is no longer registered.');
    if (!config.demoMode && !(await auth.guard.stampHolds(code.from, { fresh: true }))) return oauthError(res, 400, 'invalid_grant', 'The person signed out of Workplane before the agent was connected. Start again from your agent.');
    const pol = await policy();
    const rules = consentRules({ role: code.role }, pol);
    if (rules.refuse) return oauthError(res, 400, 'invalid_grant', rules.refuse);
    try {
      const grant = await issueGrant({ code: { ...code, write: Boolean(code.write && rules.writeAllowed) }, client, maxSessionDays: rules.maxSessionDays });
      await store.updateOauthState((st) => {
        const idx = st.codes.findIndex((c) => c.hash === hash);
        if (idx !== -1) st.codes[idx] = { ...st.codes[idx], usedBy: grant.record.id };
        return st;
      }).catch(() => {});
      return tokenResponse(res, grant);
    } catch (err) {
      if (err.oauthCode) return oauthError(res, 400, err.oauthCode, err.message);
      throw err;
    }
  }

  async function refreshGrant(form, res) {
    const hash = sha256Hex(form.refresh_token);
    const nowMs = now();
    const tokens = await store.getMcpTokens();
    const rec = tokens.find((r) => r.source === 'oauth' && r.refreshHash && safeEqual(r.refreshHash, hash));
    if (!rec) {
      // A rotated-out refresh token used again means it leaked: revoke the whole sign-in (OAuth 2.1 §4.3.1).
      const stolen = tokens.find((r) => r.source === 'oauth' && (r.prevRefreshHashes || []).some((h) => safeEqual(h, hash)));
      if (stolen && auth.isTokenActive(stolen, nowMs)) await revokeGrant(stolen.id, 'an old refresh token was used again');
      return oauthError(res, 400, 'invalid_grant', 'Refresh token is invalid, expired or revoked.');
    }
    if (!auth.isTokenActive(rec, nowMs)) return oauthError(res, 400, 'invalid_grant', 'This sign-in was revoked or has expired. Sign in again from your agent.');
    if (rec.clientId !== form.client_id) return oauthError(res, 400, 'invalid_grant', 'Refresh token was issued to another client.');
    const pol = await policy();
    const rules = consentRules({ role: rec.ownerRole }, pol);
    if (rules.refuse) return oauthError(res, 400, 'invalid_grant', rules.refuse);
    // The person must still be on the team, with their role as it is now.
    const owner = await auth.ownerSessionFor({ ownerEmail: rec.ownerEmail, ownerName: rec.ownerName, tokenId: rec.id });
    if (!owner) {
      await revokeGrant(rec.id, 'its owner is no longer on the team');
      return oauthError(res, 400, 'invalid_grant', 'This sign-in is no longer valid.');
    }
    const requested = String(form.scope || '').split(/\s+/).filter(Boolean);
    const keepWrite = rec.access === 'write' && rules.writeAllowed && (!requested.length || requested.includes('mcp:write'));
    const access = randomToken('tc_oat_');
    const refresh = randomToken('tc_ort_');
    let updated = null;
    await store.updateMcpTokens((existing) => {
      const idx = existing.findIndex((r) => r.id === rec.id);
      // Another refresh won the race with this same token: treat as reuse.
      if (idx === -1 || !existing[idx].refreshHash || !safeEqual(existing[idx].refreshHash, hash)) return null;
      const { access: _a, ...cur } = existing[idx];
      updated = {
        ...cur,
        ...(keepWrite ? { access: 'write' } : {}),
        ownerRole: owner.role,
        scope: keepWrite ? 'mcp:read mcp:write' : 'mcp:read',
        hash: sha256Hex(access),
        accessExpiresAt: new Date(nowMs + ACCESS_TOKEN_TTL_SEC * 1000).toISOString(),
        refreshHash: sha256Hex(refresh),
        prevRefreshHashes: [cur.refreshHash, ...(cur.prevRefreshHashes || [])].slice(0, 10)
      };
      existing[idx] = updated;
      return existing;
    });
    if (!updated) return oauthError(res, 400, 'invalid_grant', 'Refresh token was already used.');
    return tokenResponse(res, { access, refresh, record: updated });
  }

  async function token(req, res, base) {
    if (!tokenLimiter.take(`tok:${callerKey(req)}`)) return oauthError(res, 429, 'slow_down', 'Too many token requests; try again later.', { 'Retry-After': '60' });
    const form = await readForm(req);
    if (!form) return oauthError(res, 413, 'invalid_request', 'Token request is too large.');
    // Public clients send client_id in the body; accept HTTP Basic with an empty secret too.
    const basic = String(req.headers.authorization || '').match(/^basic\s+(.+)$/i);
    if (!form.client_id && basic) form.client_id = decodeURIComponent(Buffer.from(basic[1], 'base64').toString('utf8').split(':')[0] || '');
    if (!form.client_id) return oauthError(res, 401, 'invalid_client', 'client_id is required.');
    if (form.grant_type === 'authorization_code') return exchangeCode(form, res, base);
    if (form.grant_type === 'refresh_token') return refreshGrant(form, res);
    return oauthError(res, 400, 'unsupported_grant_type', 'grant_type must be authorization_code or refresh_token.');
  }

  /** RFC 7009: revoke by access or refresh token; always 200 so callers learn nothing. */
  async function revoke(req, res) {
    if (!tokenLimiter.take(`rev:${callerKey(req)}`)) return oauthError(res, 429, 'slow_down', 'Too many requests; try again later.', { 'Retry-After': '60' });
    const form = (await readForm(req)) || {};
    const hash = sha256Hex(form.token);
    if (form.token) {
      const rec = (await store.getMcpTokens()).find((r) => r.source === 'oauth' && (safeEqual(r.hash, hash) || safeEqual(r.refreshHash, hash)));
      if (rec && (!form.client_id || rec.clientId === form.client_id)) await revokeGrant(rec.id, 'the agent signed out');
    }
    res.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Length': '0', ...CORS });
    return res.end();
  }

  /** Route OAuth and discovery requests; returns false for anything else. */
  async function handle(req, res, url) {
    const p = url.pathname;
    const isOauth = p.startsWith('/oauth/') || p.startsWith('/.well-known/oauth-');
    if (!isOauth) return false;
    const method = (req.method || 'GET').toUpperCase();
    const base = auth.getBaseUrl(req);
    try {
      if (method === 'OPTIONS') {
        res.writeHead(204, { ...CORS, 'Access-Control-Max-Age': '600' });
        res.end();
        return true;
      }
      const { oauth } = await policy();
      if (!oauth.enabled) {
        oauthError(res, 404, 'not_found', 'MCP OAuth sign-in is turned off for this Workplane; use an MCP key instead.');
        return true;
      }
      if ((p === '/.well-known/oauth-protected-resource' || p === '/.well-known/oauth-protected-resource/mcp') && method === 'GET') {
        send(res, 200, protectedResourceMetadata(base), { ...CORS, 'Cache-Control': 'public, max-age=300' });
      } else if ((p === '/.well-known/oauth-authorization-server' || p === '/.well-known/oauth-authorization-server/mcp') && method === 'GET') {
        send(res, 200, authorizationServerMetadata(base), { ...CORS, 'Cache-Control': 'public, max-age=300' });
      } else if (p === '/oauth/register' && method === 'POST') {
        await register(req, res);
      } else if (p === '/oauth/authorize' && method === 'GET') {
        await authorizeGet(req, res, url, base);
      } else if (p === '/oauth/authorize' && method === 'POST') {
        await authorizePost(req, res, base);
      } else if (p === '/oauth/token' && method === 'POST') {
        await token(req, res, base);
      } else if (p === '/oauth/revoke' && method === 'POST') {
        await revoke(req, res);
      } else {
        oauthError(res, 404, 'not_found', 'Not found.');
      }
    } catch (err) {
      // Never log request bodies: they hold codes, verifiers and refresh tokens.
      logError('MCP OAuth', new Error(String(err?.message || err).slice(0, 200)));
      if (!res.headersSent) oauthError(res, 500, 'server_error', 'Workplane could not complete the request.');
    }
    return true;
  }

  return { handle, challenge, protectedResourceMetadata, authorizationServerMetadata };
}
