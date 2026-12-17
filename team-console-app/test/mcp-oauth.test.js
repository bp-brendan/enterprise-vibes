import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';
import { privateUseScheme, validRedirectUri } from '../src/oauth.js';

// MCP authorization (2025-06-18): discovery, dynamic client registration, authorization code + PKCE with a consent
// screen after Workplane sign-in, rotating refresh tokens, revocation and policy gates, driven by a fake client.

const REDIRECT = 'http://127.0.0.1:33418/callback';
const b64url = (buf) => Buffer.from(buf).toString('base64url');

function pkce() {
  const verifier = b64url(crypto.randomBytes(32));
  return { verifier, challenge: b64url(crypto.createHash('sha256').update(verifier).digest()) };
}

const start = (env = {}) => startServer({ ...PROD_ENV, ...env }, { iamService: fakeIamService(), mcpLog: null, oauthLimiter: { take: () => true } });
const admin = (srv) => srv.cookieFor('admin@corp.example', 'admin');
const member = (srv) => srv.cookieFor('user@corp.example', 'user');

async function register(srv, meta = {}) {
  return fetch(`${srv.baseUrl}/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'Fake Agent', redirect_uris: [REDIRECT], ...meta })
  });
}

function authorizeUrl(srv, clientId, { challenge, scope = 'mcp:read', state = 'st-123', redirectUri = REDIRECT, method = 'S256', extra = {} } = {}) {
  const qs = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: method, state, scope, resource: `${srv.baseUrl}/mcp`, ...extra });
  return `${srv.baseUrl}/oauth/authorize?${qs}`;
}

/** Sign-in done (cookie), consent page, Allow: returns the redirect URL with the code. */
async function consent(srv, clientId, { cookie, decision = 'allow', ...opts }) {
  const page = await fetch(authorizeUrl(srv, clientId, opts), { headers: { Cookie: cookie }, redirect: 'manual' });
  assert.equal(page.status, 200, await page.clone().text());
  const html = await page.text();
  const request = html.match(/name="request" value="([^"]+)"/)[1];
  const res = await fetch(`${srv.baseUrl}/oauth/authorize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
    body: new URLSearchParams({ request: request.replace(/&amp;/g, '&'), decision }).toString(),
    redirect: 'manual'
  });
  assert.equal(res.status, 302);
  return { html, location: new URL(res.headers.get('location')) };
}

function tokenRequest(srv, params) {
  return fetch(`${srv.baseUrl}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString() });
}

async function connect(srv, { cookie, scope = 'mcp:read', clientMeta = {} } = {}) {
  const client = await (await register(srv, clientMeta)).json();
  const { verifier, challenge } = pkce();
  const { location, html } = await consent(srv, client.client_id, { cookie: cookie || admin(srv), challenge, scope });
  const code = location.searchParams.get('code');
  const res = await tokenRequest(srv, { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier, resource: `${srv.baseUrl}/mcp` });
  return { client, code, verifier, html, res, tokens: res.status === 200 ? await res.json() : null };
}

function mcpCall(srv, token, method = 'tools/list', headers = {}) {
  return fetch(`${srv.baseUrl}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}`, ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake-agent', version: '1' } } : {} })
  });
}

test('redirect URIs: RFC 8252 private-use schemes (reverse-DNS or allowlisted), never script, data or file', () => {
  for (const ok of [
    'cursor://anysphere.cursor-retrieval/oauth/callback',
    'vscode://vscode.github-authentication/did-authenticate',
    'vscode-insiders://vscode.github-authentication/cb',
    'com.example.agent:/oauth2redirect',
    'io.github.someone.agent://callback?x=1',
    'http://127.0.0.1:4111/cb',
    'https://vscode.dev/redirect'
  ]) assert.equal(validRedirectUri(ok), true, ok);
  for (const bad of [
    'javascript:alert(1)',
    'JavaScript://%0aalert(1)',
    'data:text/html,<script>x</script>',
    'file:///etc/passwd',
    'blob:https://x.example/1',
    'vbscript:msgbox',
    'myagent://callback',
    'claude://cb',
    'com..example:/cb',
    'com.example.:/cb',
    'com.example.app:/cb#frag',
    'com.example.app://user:pw@host/cb', // pragma: allowlist secret
    'com.example app:/cb',
    'http://evil.example/cb',
    'ftp://files.example/cb'
  ]) assert.equal(validRedirectUri(bad), false, bad);
  assert.equal(privateUseScheme('Cursor://anysphere.cursor-retrieval/cb'), 'cursor');
  assert.equal(privateUseScheme('https://x.example'), null);
});

test('a Cursor-style private-use redirect completes with PKCE S256 and exact matching', async () => {
  const srv = await start();
  try {
    const CURSOR = 'cursor://anysphere.cursor-retrieval/oauth/user-workplane/callback';
    const client = await (await register(srv, { client_name: 'Cursor', redirect_uris: [CURSOR] })).json();
    assert.match(client.client_id, /^tcc_/);
    const { verifier, challenge } = pkce();
    // Plain PKCE is still refused for app schemes.
    const plain = await fetch(authorizeUrl(srv, client.client_id, { challenge, method: 'plain', redirectUri: CURSOR }), { headers: { Cookie: admin(srv) }, redirect: 'manual' });
    assert.equal(plain.status, 302);
    assert.equal(new URL(plain.headers.get('location')).searchParams.get('error'), 'invalid_request');
    // A different path on the same scheme is not the registered redirect: no redirect at all.
    const other = await fetch(authorizeUrl(srv, client.client_id, { challenge, redirectUri: 'cursor://anysphere.cursor-retrieval/oauth/other/callback' }), { headers: { Cookie: admin(srv) }, redirect: 'manual' });
    assert.equal(other.status, 400);
    const { html, location } = await consent(srv, client.client_id, { cookie: admin(srv), challenge, redirectUri: CURSOR });
    assert.match(html, /the cursor app on this computer/);
    assert.equal(`${location.protocol}//${location.host}${location.pathname}`, CURSOR);
    const res = await tokenRequest(srv, { grant_type: 'authorization_code', code: location.searchParams.get('code'), redirect_uri: CURSOR, client_id: client.client_id, code_verifier: verifier, resource: `${srv.baseUrl}/mcp` });
    assert.equal(res.status, 200);
    assert.match((await res.json()).access_token, /^tc_oat_/);
  } finally {
    await srv.close();
  }
});

test('discovery: 401 on /mcp points at Protected Resource Metadata, which points at the authorization server', async () => {
  const srv = await start();
  try {
    const res = await fetch(`${srv.baseUrl}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 401);
    const www = res.headers.get('www-authenticate');
    assert.match(www, new RegExp(`^Bearer resource_metadata="${srv.baseUrl}/\\.well-known/oauth-protected-resource"`));
    const bad = await mcpCall(srv, 'tc_oat_not-a-real-token');
    assert.match(bad.headers.get('www-authenticate'), /error="invalid_token"/);

    const prm = await (await fetch(`${srv.baseUrl}/.well-known/oauth-protected-resource`)).json();
    assert.equal(prm.resource, `${srv.baseUrl}/mcp`);
    assert.deepEqual(prm.authorization_servers, [srv.baseUrl]);
    assert.deepEqual(await (await fetch(`${srv.baseUrl}/.well-known/oauth-protected-resource/mcp`)).json(), prm);
    const as = await (await fetch(`${srv.baseUrl}/.well-known/oauth-authorization-server`)).json();
    assert.equal(as.issuer, srv.baseUrl);
    assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
    assert.deepEqual(as.token_endpoint_auth_methods_supported, ['none']);
    assert.equal(as.registration_endpoint, `${srv.baseUrl}/oauth/register`);
  } finally {
    await srv.close();
  }
});

test('dynamic client registration: public clients with loopback, https or app-scheme redirect URIs only', async () => {
  const srv = await start();
  try {
    const ok = await register(srv, { redirect_uris: [REDIRECT, 'https://vscode.dev/redirect', 'http://localhost:7777/cb', 'http://[::1]:9000/cb'] });
    assert.equal(ok.status, 201);
    const client = await ok.json();
    assert.match(client.client_id, /^tcc_/);
    assert.equal(client.token_endpoint_auth_method, 'none');
    assert.equal(client.client_secret, undefined);
    for (const [meta, why] of [
      [{ redirect_uris: ['http://evil.example/cb'] }, 'non-loopback http'],
      [{ redirect_uris: ['myagent://cb'] }, 'bare custom scheme without a dot'],
      [{ redirect_uris: ['javascript:alert(1)'] }, 'javascript scheme'],
      [{ redirect_uris: ['https://ok.example/cb#frag'] }, 'fragment'],
      [{ redirect_uris: ['https://user:pw@ok.example/cb'] }, 'credentials'], // pragma: allowlist secret
      [{ redirect_uris: [] }, 'none'],
      [{ redirect_uris: Array.from({ length: 6 }, (_, i) => `http://127.0.0.1:${4000 + i}/cb`) }, 'too many'],
      [{ token_endpoint_auth_method: 'client_secret_basic' }, 'confidential'],
      [{ grant_types: ['client_credentials'] }, 'grant type'],
      [{ response_types: ['token'] }, 'implicit']
    ]) {
      const res = await register(srv, meta);
      assert.equal(res.status, 400, why);
      assert.match((await res.json()).error, /^invalid_/, why);
    }
    const junk = await fetch(`${srv.baseUrl}/oauth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '[1]' });
    assert.equal(junk.status, 400);
  } finally {
    await srv.close();
  }
});

test('end to end: sign-in, consent, code + PKCE, MCP calls, and tokens stay off /api/*', async () => {
  const srv = await start();
  try {
    const client = await (await register(srv)).json();
    const { verifier, challenge } = pkce();
    // Not signed in: off to the Workplane sign-in, which brings the person back to this consent request.
    const anon = await fetch(authorizeUrl(srv, client.client_id, { challenge }), { redirect: 'manual' });
    assert.equal(anon.status, 302);
    const login = new URL(anon.headers.get('location'), srv.baseUrl);
    assert.equal(login.pathname, '/auth/login');
    assert.match(login.searchParams.get('return'), /^\/oauth\/authorize\?/);

    const { html, location } = await consent(srv, client.client_id, { cookie: admin(srv), challenge });
    assert.match(html, /Allow Fake Agent to use/);
    assert.match(html, /mcp:read/);
    assert.doesNotMatch(html, /mcp:write/);
    assert.match(html, /hasn’t verified this app/);
    assert.equal(location.origin + location.pathname, REDIRECT);
    assert.equal(location.searchParams.get('state'), 'st-123');
    assert.equal(location.searchParams.get('iss'), srv.baseUrl);
    const code = location.searchParams.get('code');
    assert.match(code, /^tc_oac_/);

    const res = await tokenRequest(srv, { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier, resource: `${srv.baseUrl}/mcp` });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const tokens = await res.json();
    assert.equal(tokens.token_type, 'Bearer');
    assert.equal(tokens.expires_in, 3600);
    assert.equal(tokens.scope, 'mcp:read');
    assert.match(tokens.access_token, /^tc_oat_/);
    assert.match(tokens.refresh_token, /^tc_ort_/);

    assert.equal((await mcpCall(srv, tokens.access_token, 'initialize')).status, 200);
    const list = await (await mcpCall(srv, tokens.access_token)).json();
    assert.ok(list.result.tools.length > 0);
    assert.equal((await fetch(`${srv.baseUrl}/api/me`, { headers: { Authorization: `Bearer ${tokens.access_token}` } })).status, 403);
    // A refresh token is not an access token.
    assert.equal((await mcpCall(srv, tokens.refresh_token)).status, 401);
    // Audience binding: the token only works for the Workplane MCP URL it was issued for.
    assert.equal((await mcpCall(srv, tokens.access_token, 'tools/list', { 'X-Forwarded-Host': 'other-workplane.example' })).status, 401);

    // Hashed at rest; listed with the keys and as a connected agent.
    const raw = JSON.stringify(await srv.store.getMcpTokens());
    assert.ok(!raw.includes(tokens.access_token) && !raw.includes(tokens.refresh_token));
    assert.ok(!JSON.stringify(await srv.store.getOauthState()).includes(code));
    const keys = (await (await fetch(`${srv.baseUrl}/api/mcp-tokens`, { headers: { Cookie: admin(srv) } })).json()).tokens;
    const grant = keys.find((k) => k.source === 'oauth');
    assert.equal(grant.label, 'Fake Agent');
    assert.equal(grant.active, true);
    const team = await (await fetch(`${srv.baseUrl}/api/team`, { headers: { Cookie: admin(srv) } })).json();
    assert.ok(team.connectedAgents.some((a) => a.id === grant.id && a.oauth));
    // Regenerate makes no sense for a sign-in.
    assert.equal((await fetch(`${srv.baseUrl}/api/mcp-tokens/${grant.id}/regenerate`, { method: 'POST', headers: { Cookie: admin(srv), 'Content-Type': 'application/json' }, body: '{}' })).status, 409);
    const audit = await srv.store.getAuditLog(20);
    assert.ok(audit.some((a) => a.action === 'mcp-oauth-connect' && /Fake Agent/.test(a.detail)));
  } finally {
    await srv.close();
  }
});

test('PKCE and code checks: S256 only, verifier must match, one use, redirect and client must match', async () => {
  const srv = await start();
  try {
    const client = await (await register(srv)).json();
    const { verifier, challenge } = pkce();
    // plain (or no) method is refused with a redirect error; unknown redirect URIs never get a redirect.
    const plain = await fetch(authorizeUrl(srv, client.client_id, { challenge, method: 'plain' }), { headers: { Cookie: admin(srv) }, redirect: 'manual' });
    assert.equal(plain.status, 302);
    assert.equal(new URL(plain.headers.get('location')).searchParams.get('error'), 'invalid_request');
    const noChallenge = await fetch(authorizeUrl(srv, client.client_id, { challenge: '' }), { headers: { Cookie: admin(srv) }, redirect: 'manual' });
    assert.equal(new URL(noChallenge.headers.get('location')).searchParams.get('error'), 'invalid_request');
    const badRedirect = await fetch(authorizeUrl(srv, client.client_id, { challenge, redirectUri: 'https://evil.example/cb' }), { headers: { Cookie: admin(srv) }, redirect: 'manual' });
    assert.equal(badRedirect.status, 400);
    assert.equal(badRedirect.headers.get('location'), null);
    const unknown = await fetch(authorizeUrl(srv, 'tcc_unknownclient123', { challenge }), { headers: { Cookie: admin(srv) }, redirect: 'manual' });
    assert.equal(unknown.status, 400);
    const badResource = await fetch(authorizeUrl(srv, client.client_id, { challenge, extra: { resource: 'https://elsewhere.example/mcp' } }), { headers: { Cookie: admin(srv) }, redirect: 'manual' });
    assert.equal(new URL(badResource.headers.get('location')).searchParams.get('error'), 'invalid_target');
    // A loopback redirect may use another port (RFC 8252).
    const otherPort = await fetch(authorizeUrl(srv, client.client_id, { challenge, redirectUri: 'http://127.0.0.1:50123/callback' }), { headers: { Cookie: admin(srv) } });
    assert.equal(otherPort.status, 200);

    const { location } = await consent(srv, client.client_id, { cookie: admin(srv), challenge });
    const code = location.searchParams.get('code');
    const base = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: client.client_id };
    const wrongVerifier = await tokenRequest(srv, { ...base, code_verifier: pkce().verifier });
    assert.equal(wrongVerifier.status, 400);
    assert.equal((await wrongVerifier.json()).error, 'invalid_grant');
    // The failed attempt used the code up.
    const after = await tokenRequest(srv, { ...base, code_verifier: verifier });
    assert.equal((await after.json()).error, 'invalid_grant');

    // Replay of a code that worked revokes what it issued.
    const second = await consent(srv, client.client_id, { cookie: admin(srv), challenge });
    const code2 = second.location.searchParams.get('code');
    const ok = await tokenRequest(srv, { ...base, code: code2, code_verifier: verifier });
    const tokens = await ok.json();
    assert.equal(ok.status, 200);
    assert.equal((await mcpCall(srv, tokens.access_token)).status, 200);
    const replay = await tokenRequest(srv, { ...base, code: code2, code_verifier: verifier });
    assert.equal((await replay.json()).error, 'invalid_grant');
    assert.equal((await mcpCall(srv, tokens.access_token)).status, 401);

    // Wrong client or redirect.
    const third = await consent(srv, client.client_id, { cookie: admin(srv), challenge });
    const other = await (await register(srv, { client_name: 'Other' })).json();
    const wrongClient = await tokenRequest(srv, { ...base, code: third.location.searchParams.get('code'), client_id: other.client_id, code_verifier: verifier });
    assert.equal((await wrongClient.json()).error, 'invalid_grant');
    const fourth = await consent(srv, client.client_id, { cookie: admin(srv), challenge });
    const wrongRedirect = await tokenRequest(srv, { ...base, code: fourth.location.searchParams.get('code'), redirect_uri: 'http://127.0.0.1:1/other', code_verifier: verifier });
    assert.equal((await wrongRedirect.json()).error, 'invalid_grant');
    assert.equal((await tokenRequest(srv, { grant_type: 'password', client_id: client.client_id })).status, 400);
  } finally {
    await srv.close();
  }
});

test('refresh tokens rotate, and reusing an old one revokes the sign-in', async () => {
  const srv = await start();
  try {
    const { client, tokens } = await connect(srv);
    const r1 = await tokenRequest(srv, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id });
    assert.equal(r1.status, 200);
    const t1 = await r1.json();
    assert.notEqual(t1.refresh_token, tokens.refresh_token);
    assert.notEqual(t1.access_token, tokens.access_token);
    assert.equal((await mcpCall(srv, t1.access_token)).status, 200);
    assert.equal((await mcpCall(srv, tokens.access_token)).status, 401, 'the old access token is replaced');
    const wrongClient = await tokenRequest(srv, { grant_type: 'refresh_token', refresh_token: t1.refresh_token, client_id: 'tcc_someoneelse12345' });
    assert.equal((await wrongClient.json()).error, 'invalid_grant');
    // The rotated-out refresh token comes back: treat it as stolen.
    const reuse = await tokenRequest(srv, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id });
    assert.equal((await reuse.json()).error, 'invalid_grant');
    assert.equal((await mcpCall(srv, t1.access_token)).status, 401);
    const r2 = await tokenRequest(srv, { grant_type: 'refresh_token', refresh_token: t1.refresh_token, client_id: client.client_id });
    assert.equal((await r2.json()).error, 'invalid_grant');
  } finally {
    await srv.close();
  }
});

test('revocation: Revoke in the keys list, RFC 7009 revoke, and connecting the same app again', async () => {
  const srv = await start();
  try {
    const a = await connect(srv);
    const grant = (await srv.auth.listMcpTokens()).find((k) => k.source === 'oauth' && k.active);
    const del = await fetch(`${srv.baseUrl}/api/mcp-tokens/${grant.id}`, { method: 'DELETE', headers: { Cookie: admin(srv) } });
    assert.equal(del.status, 200);
    assert.equal((await mcpCall(srv, a.tokens.access_token)).status, 401);
    const refresh = await tokenRequest(srv, { grant_type: 'refresh_token', refresh_token: a.tokens.refresh_token, client_id: a.client.client_id });
    assert.equal((await refresh.json()).error, 'invalid_grant');

    const b = await connect(srv);
    const rv = await fetch(`${srv.baseUrl}/oauth/revoke`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: b.tokens.refresh_token, client_id: b.client.client_id }).toString() });
    assert.equal(rv.status, 200);
    assert.equal((await mcpCall(srv, b.tokens.access_token)).status, 401);
    assert.equal((await fetch(`${srv.baseUrl}/oauth/revoke`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=nope' })).status, 200);

    // Same client, same person, again: the earlier sign-in is replaced, not stacked.
    const client = await (await register(srv)).json();
    const once = async () => {
      const { verifier, challenge } = pkce();
      const { location } = await consent(srv, client.client_id, { cookie: admin(srv), challenge });
      return (await tokenRequest(srv, { grant_type: 'authorization_code', code: location.searchParams.get('code'), redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier })).json();
    };
    const first = await once();
    const second = await once();
    assert.equal((await mcpCall(srv, first.access_token)).status, 401);
    assert.equal((await mcpCall(srv, second.access_token)).status, 200);
    assert.equal((await srv.auth.listMcpTokens()).filter((k) => k.source === 'oauth' && k.active).length, 1);
  } finally {
    await srv.close();
  }
});

test('scope and write gating: mcp:write only with agent actions on; members follow the self-service switch', async () => {
  const srv = await start();
  try {
    const off = await connect(srv, { scope: 'mcp:read mcp:write' });
    assert.match(off.html, /agent actions are off in this Workplane/);
    assert.equal(off.tokens.scope, 'mcp:read');

    const put = await fetch(`${srv.baseUrl}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: admin(srv) }, body: JSON.stringify({ agents: { writeEnabled: true } }) });
    assert.equal(put.status, 200);
    const on = await connect(srv, { scope: 'mcp:read mcp:write', clientMeta: { client_name: 'Writer' } });
    assert.match(on.html, /mcp:write/);
    assert.match(on.html, /up to 7 days/);
    assert.equal(on.tokens.scope, 'mcp:read mcp:write');
    const rec = (await srv.auth.listMcpTokens()).find((k) => k.label === 'Writer' && k.active);
    assert.equal(rec.access, 'write');

    // Member sign-in works by default, then stops when self-service keys are off.
    const mem = await connect(srv, { cookie: member(srv), clientMeta: { client_name: 'Member agent' } });
    assert.equal(mem.res.status, 200);
    await fetch(`${srv.baseUrl}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: admin(srv) }, body: JSON.stringify({ mcpUserTokensEnabled: false }) });
    const client = await (await register(srv)).json();
    const refused = await fetch(authorizeUrl(srv, client.client_id, { challenge: pkce().challenge }), { headers: { Cookie: member(srv) } });
    assert.equal(refused.status, 403);
    assert.match(await refused.text(), /turned off personal agent keys and connections/);
    const memRefresh = await tokenRequest(srv, { grant_type: 'refresh_token', refresh_token: mem.tokens.refresh_token, client_id: mem.client.client_id });
    assert.equal((await memRefresh.json()).error, 'invalid_grant');
  } finally {
    await srv.close();
  }
});

test('consent is CSRF-safe: other origins, other people and tampered requests are refused', async () => {
  const srv = await start();
  try {
    const client = await (await register(srv)).json();
    const page = await (await fetch(authorizeUrl(srv, client.client_id, { challenge: pkce().challenge }), { headers: { Cookie: admin(srv) } })).text();
    const request = page.match(/name="request" value="([^"]+)"/)[1];
    const post = (cookie, headers = {}, body = { request, decision: 'allow' }) =>
      fetch(`${srv.baseUrl}/oauth/authorize`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie, ...headers }, body: new URLSearchParams(body).toString(), redirect: 'manual' });
    assert.equal((await post(admin(srv), { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await post(admin(srv), { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await post(member(srv))).status, 400, 'bound to the person who saw the consent screen');
    assert.equal((await post('')).status, 400);
    assert.equal((await post(admin(srv), {}, { request: `${request}x`, decision: 'allow' })).status, 400);
    assert.equal((await post(admin(srv), { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await post(admin(srv), { Origin: 'null' })).status, 403);
    // What Chrome really sends from the consent page, which has Referrer-Policy: no-referrer.
    const deny = await post(admin(srv), { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' }, { request, decision: 'deny' });
    assert.equal(deny.status, 302);
    assert.equal(new URL(deny.headers.get('location')).searchParams.get('error'), 'access_denied');
    assert.equal(page.includes('<script'), false);
  } finally {
    await srv.close();
  }
});

test('policy: mcp.oauthEnabled off hides OAuth and stops existing sign-ins; oauthMaxSessionDays sets the sign-in length', async () => {
  const srv = await start({ FLEET_POLICY: JSON.stringify({ defaults: { 'mcp.oauthMaxSessionDays': 3 }, locked: ['mcp.oauthMaxSessionDays'] }) });
  try {
    await srv.fleetPolicyReady;
    const { tokens, html } = await connect(srv);
    assert.match(html, /up to 3 days/);
    const rec = (await srv.store.getMcpTokens()).find((r) => r.source === 'oauth');
    assert.equal(Math.round((Date.parse(rec.expiresAt) - Date.parse(rec.createdAt)) / 86400000), 3);
    const me = await (await fetch(`${srv.baseUrl}/api/me`, { headers: { Cookie: admin(srv) } })).json();
    assert.equal(me.mcpOauthEnabled, true);
    assert.match(me.agentOauthPrompt, /claude mcp add --transport http workplane .*\/mcp/);
    assert.doesNotMatch(me.agentOauthPrompt, /tc_mcp_|Authorization: Bearer/);

    const put = await fetch(`${srv.baseUrl}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: admin(srv) }, body: JSON.stringify({ mcpOauthEnabled: false }) });
    assert.equal(put.status, 200);
    assert.equal((await fetch(`${srv.baseUrl}/.well-known/oauth-protected-resource`)).status, 404);
    assert.equal((await register(srv)).status, 404);
    const res = await mcpCall(srv, tokens.access_token);
    assert.equal(res.status, 401);
    assert.doesNotMatch(res.headers.get('www-authenticate'), /resource_metadata/);
    assert.equal((await (await fetch(`${srv.baseUrl}/api/me`, { headers: { Cookie: admin(srv) } })).json()).mcpOauthEnabled, false);
    // Static keys keep working.
    const key = await (await fetch(`${srv.baseUrl}/api/mcp-tokens`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: admin(srv) }, body: JSON.stringify({ label: 'CI', ttlDays: 7 }) })).json();
    assert.equal((await mcpCall(srv, key.token)).status, 200);
  } finally {
    await srv.close();
  }
});

test('registration and token requests are rate-limited', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), mcpLog: null });
  try {
    const codes = [];
    for (let i = 0; i < 12; i += 1) codes.push((await register(srv)).status);
    assert.ok(codes.slice(0, 10).every((c) => c === 201));
    assert.equal(codes[11], 429);
  } finally {
    await srv.close();
  }
});

test('sign-in returns only to the consent page (no open redirect); Connect your agent defaults to the sign-in path', async () => {
  const { createAuthManager } = await import('../src/auth.js');
  const auth = createAuthManager({ appIdOauthServerUrl: 'https://appid.example/oauth/v4/t', appIdClientId: 'cid', appIdClientSecret: 'sec', sessionSecret: 'x'.repeat(32), adminEmails: [] }, { store: null }); // pragma: allowlist secret
  const req = { headers: { host: 'workplane.example' } };
  const cookieOf = async (back) => decodeURIComponent((await auth.createOidcLogin(req, true, back)).cookie.split(';')[0].split('=')[1]);
  assert.equal(auth.verifyValue('oidc', await cookieOf('/oauth/authorize?client_id=tcc_x&state=1')).r, '/oauth/authorize?client_id=tcc_x&state=1');
  for (const bad of ['https://evil.example/', '//evil.example/oauth/authorize?', '/api/me', '/oauth/authorize?a=b c']) {
    assert.equal(auth.verifyValue('oidc', await cookieOf(bad)).r, undefined, bad);
  }
  const fs = await import('node:fs/promises');
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /const first = oauth \? 'claude-code' : '';/);
  assert.match(js, /Sign in when your agent asks/);
  assert.match(js, /mcpOauthMaxSessionDays/);
});
