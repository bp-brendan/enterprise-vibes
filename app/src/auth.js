import crypto from 'node:crypto';

const COOKIE_NAME = 'ev_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MAX_ACTIVE_AGENT_TOKENS = 5;
const ALLOWED_TOKEN_TTL_DAYS = new Set([7, 30, 90]);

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
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createAuthManager(config, { storage, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const signingSecret = config.sessionSecret || crypto.randomBytes(32).toString('hex');
  const pkceStore = new Map();

  const isAppIdConfigured = Boolean(config.appIdOauthServerUrl && config.appIdClientId && config.appIdClientSecret);
  const isBootstrapConfigured = Boolean(config.bootstrapToken);
  const isLocalDevAutoMode = !isAppIdConfigured && !isBootstrapConfigured;

  function signSession(payloadObj) {
    const payloadB64 = base64UrlEncode(JSON.stringify(payloadObj));
    const sig = base64UrlEncode(crypto.createHmac('sha256', signingSecret).update(payloadB64).digest());
    return `${payloadB64}.${sig}`;
  }

  function verifySessionCookie(req) {
    const cookies = parseCookies(req.headers.cookie || '');
    const token = cookies[COOKIE_NAME];
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, sig] = parts;
    const expectedSig = base64UrlEncode(crypto.createHmac('sha256', signingSecret).update(payloadB64).digest());
    if (!timingSafeEqualStr(sig, expectedSig)) return null;

    try {
      const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));
      if (!payload || typeof payload.exp !== 'number' || now() > payload.exp) {
        return null;
      }
      return payload;
    } catch {
      return null;
    }
  }

  function getSession(req) {
    const cookieSession = verifySessionCookie(req);
    if (cookieSession) return cookieSession;
    if (isLocalDevAutoMode) {
      return {
        email: config.adminEmail || 'developer@local.enterprise-vibes',
        method: 'local-dev',
        exp: now() + SESSION_TTL_MS
      };
    }
    return null;
  }

  function buildSessionCookieHeader(sessionPayload, isHttps) {
    const value = signSession({
      ...sessionPayload,
      exp: now() + SESSION_TTL_MS
    });
    const attrs = [
      `${COOKIE_NAME}=${encodeURIComponent(value)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
    ];
    if (isHttps) attrs.push('Secure');
    return attrs.join('; ');
  }

  function buildClearCookieHeader(isHttps) {
    const attrs = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
    if (isHttps) attrs.push('Secure');
    return attrs.join('; ');
  }

  async function handleBootstrap(token) {
    if (!isBootstrapConfigured) {
      return { ok: false, status: 404, reason: 'Magic bootstrap token is not enabled in this environment' };
    }
    if (!timingSafeEqualStr(token, config.bootstrapToken)) {
      return { ok: false, status: 401, reason: 'Invalid bootstrap token' };
    }
    const consumed = await storage.isBootstrapConsumed();
    if (consumed) {
      return { ok: false, status: 403, reason: 'One-time launch URL has already been used. Sign in via App ID.' };
    }
    await storage.markBootstrapConsumed(config.adminEmail || 'deployer');
    return {
      ok: true,
      session: {
        email: config.adminEmail || 'deployer@ibm-cloud',
        method: 'bootstrap-launch-url'
      }
    };
  }

  function getBaseUrl(req) {
    if (config.publicBaseUrl) return config.publicBaseUrl;
    const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
    const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${config.port}`;
    return `${proto}://${host}`;
  }

  function createOidcLoginUrl(req) {
    if (!isAppIdConfigured) {
      return null;
    }
    const state = base64UrlEncode(crypto.randomBytes(24));
    const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
    const codeChallenge = base64UrlEncode(crypto.createHash('sha256').update(codeVerifier).digest());

    // Prune stale states
    const cutoff = now() - 10 * 60 * 1000;
    for (const [k, v] of pkceStore.entries()) {
      if (v.createdAt < cutoff) pkceStore.delete(k);
    }
    pkceStore.set(state, { codeVerifier, createdAt: now() });

    const redirectUri = `${getBaseUrl(req)}/auth/callback`;
    const qs = new URLSearchParams({
      client_id: config.appIdClientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: 'openid email profile',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256'
    });
    return `${config.appIdOauthServerUrl}/authorization?${qs.toString()}`;
  }

  async function handleOidcCallback(req, code, state) {
    if (!isAppIdConfigured) {
      return { ok: false, status: 400, reason: 'App ID OIDC is not configured' };
    }
    const entry = pkceStore.get(state);
    if (!entry) {
      return { ok: false, status: 400, reason: 'Invalid or expired OIDC state' };
    }
    pkceStore.delete(state);

    const redirectUri = `${getBaseUrl(req)}/auth/callback`;
    const basicAuth = Buffer.from(`${config.appIdClientId}:${config.appIdClientSecret}`).toString('base64');
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: entry.codeVerifier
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

    if (!res.ok) {
      const errText = await res.text();
      return { ok: false, status: 401, reason: `App ID token exchange failed: ${errText}` };
    }

    const tokens = await res.json();
    const idToken = tokens.id_token || '';
    const jwtParts = idToken.split('.');
    if (jwtParts.length < 2) {
      return { ok: false, status: 401, reason: 'Missing or invalid id_token from App ID' };
    }

    let claims;
    try {
      claims = JSON.parse(base64UrlDecode(jwtParts[1]).toString('utf8'));
    } catch {
      return { ok: false, status: 401, reason: 'Unable to parse App ID id_token claims' };
    }

    const userEmail = String(claims.email || '').trim().toLowerCase();
    if (config.adminEmail && userEmail && userEmail !== config.adminEmail) {
      return { ok: false, status: 403, reason: `Access restricted to deploying owner (${config.adminEmail})` };
    }

    return {
      ok: true,
      session: {
        email: userEmail || config.adminEmail || 'appid-user',
        method: 'appid-oidc'
      }
    };
  }

  function hashToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken || ''), 'utf8').digest('hex');
  }

  function isTokenActive(record, currentMs = now()) {
    if (!record || record.revokedAt) return false;
    if (record.expiresAt && Date.parse(record.expiresAt) <= currentMs) return false;
    return true;
  }

  function sanitizeTokenRecord(record, currentMs = now()) {
    return {
      id: record.id,
      label: record.label,
      prefix: record.prefix,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      lastUsedAt: record.lastUsedAt || null,
      revokedAt: record.revokedAt || null,
      active: isTokenActive(record, currentMs)
    };
  }

  async function listAgentTokens() {
    if (!storage?.getAgentTokens) return [];
    const tokens = await storage.getAgentTokens();
    const currentMs = now();
    return tokens.map((rec) => sanitizeTokenRecord(rec, currentMs));
  }

  async function countActiveAgentTokens() {
    if (!storage?.getAgentTokens) return 0;
    const tokens = await storage.getAgentTokens();
    const currentMs = now();
    return tokens.filter((rec) => isTokenActive(rec, currentMs)).length;
  }

  async function createAgentToken({ label, ttlDays = 30 } = {}) {
    if (!storage?.getAgentTokens || !storage?.saveAgentTokens) {
      throw new Error('Storage backend does not support agent tokens');
    }
    const parsedTtl = Number(ttlDays);
    if (!ALLOWED_TOKEN_TTL_DAYS.has(parsedTtl)) {
      const err = new Error('ttlDays must be one of 7, 30, or 90');
      err.statusCode = 400;
      throw err;
    }

    const existing = await storage.getAgentTokens();
    const currentMs = now();
    const activeCount = existing.filter((rec) => isTokenActive(rec, currentMs)).length;
    if (activeCount >= MAX_ACTIVE_AGENT_TOKENS) {
      const err = new Error(`Maximum of ${MAX_ACTIVE_AGENT_TOKENS} active agent tokens reached; revoke an existing token first.`);
      err.statusCode = 400;
      throw err;
    }

    const rawLabel = String(label || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 64);
    const token = `ev_agent_${base64UrlEncode(crypto.randomBytes(32))}`;
    const id = `tok_${crypto.randomBytes(6).toString('hex')}`;
    const createdAt = new Date(currentMs).toISOString();
    const expiresAt = new Date(currentMs + parsedTtl * 24 * 60 * 60 * 1000).toISOString();

    const record = {
      id,
      label: rawLabel || 'AI Agent',
      prefix: `${token.slice(0, 14)}…`,
      hash: hashToken(token),
      createdAt,
      expiresAt,
      lastUsedAt: null,
      revokedAt: null
    };

    const next = [record, ...existing].slice(0, 25);
    await storage.saveAgentTokens(next);

    return {
      token,
      record: sanitizeTokenRecord(record, currentMs)
    };
  }

  async function revokeAgentToken(tokenId) {
    if (!storage?.getAgentTokens || !storage?.saveAgentTokens) {
      throw new Error('Storage backend does not support agent tokens');
    }
    const id = String(tokenId || '').trim();
    const existing = await storage.getAgentTokens();
    const idx = existing.findIndex((rec) => rec.id === id);
    if (idx === -1) {
      const err = new Error(`Agent token not found: ${id}`);
      err.statusCode = 404;
      throw err;
    }
    const currentMs = now();
    if (!existing[idx].revokedAt) {
      existing[idx] = {
        ...existing[idx],
        revokedAt: new Date(currentMs).toISOString()
      };
      await storage.saveAgentTokens(existing);
    }
    return { ok: true, id };
  }

  async function authenticateRequest(req) {
    const authHeader = String(req.headers.authorization || '').trim();
    if (authHeader && /^bearer\s+/i.test(authHeader)) {
      const rawBearer = authHeader.replace(/^bearer\s+/i, '').trim();
      if (!rawBearer || !storage?.getAgentTokens) {
        return null;
      }
      const incomingHash = hashToken(rawBearer);
      const tokens = await storage.getAgentTokens();
      const currentMs = now();
      let matchedIndex = -1;
      for (let i = 0; i < tokens.length; i += 1) {
        const rec = tokens[i];
        if (!isTokenActive(rec, currentMs)) continue;
        if (timingSafeEqualStr(rec.hash, incomingHash)) {
          matchedIndex = i;
          break;
        }
      }
      if (matchedIndex === -1) {
        // Explicit invalid/revoked Bearer token must never fall back to local-dev auto mode
        return null;
      }

      const matched = tokens[matchedIndex];
      const lastUsedMs = matched.lastUsedAt ? Date.parse(matched.lastUsedAt) : 0;
      if (!lastUsedMs || currentMs - lastUsedMs > 5 * 60 * 1000) {
        tokens[matchedIndex] = { ...matched, lastUsedAt: new Date(currentMs).toISOString() };
        try {
          await storage.saveAgentTokens(tokens);
        } catch {
          // Best-effort lastUsedAt tracking
        }
      }

      return {
        email: config.adminEmail || 'owner@enterprise-vibes',
        method: 'agent-token',
        isOwnerBrowser: false,
        tokenId: matched.id,
        tokenLabel: matched.label
      };
    }

    const cookieSession = verifySessionCookie(req);
    if (cookieSession) {
      return {
        ...cookieSession,
        isOwnerBrowser: true
      };
    }

    if (isLocalDevAutoMode) {
      return {
        email: config.adminEmail || 'developer@local.enterprise-vibes',
        method: 'local-dev',
        isOwnerBrowser: true,
        exp: now() + SESSION_TTL_MS
      };
    }

    return null;
  }

  return {
    isAppIdConfigured,
    isBootstrapConfigured,
    isLocalDevAutoMode,
    getSession,
    authenticateRequest,
    getBaseUrl,
    buildSessionCookieHeader,
    buildClearCookieHeader,
    handleBootstrap,
    createOidcLoginUrl,
    handleOidcCallback,
    createAgentToken,
    listAgentTokens,
    revokeAgentToken,
    countActiveAgentTokens
  };
}
