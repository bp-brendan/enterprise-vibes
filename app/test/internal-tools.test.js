import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ACCESS_MODES, decide } from '../src/data/rules.js';
import { createDataService, createRateLimiter, parseQuery } from '../src/data/service.js';
import { createCloudantDataStore, createLocalDataStore } from '../src/data/store.js';
import { createSamlStatus } from '../src/saml.js';
import { createApp } from '../src/server.js';
import { createSiteAuth, hashNonce, sanitizeReturnPath } from '../src/site-auth.js';
import { createZip, extractZip } from '../src/zip.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const ISSUER = 'https://us-south.appid.test/oauth/v4/tenant-123';
const MGMT = 'https://us-south.appid.test/management/v4/tenant-123';
const CLIENT_ID = 'client-abc';
const OWNER = 'owner@example.com';

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evibes-it-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function listen(app) {
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  return {
    ...app,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => {
      app.server.closeAllConnections?.();
      app.server.close(resolve);
    })
  };
}

function quietErrors() {
  const orig = console.error;
  console.error = () => {};
  return () => {
    console.error = orig;
  };
}

function cookieOf(res, name) {
  const c = res.headers.getSetCookie().find((v) => v.startsWith(`${name}=`));
  return c || null;
}

function pair(c) {
  return c.split(';')[0];
}

/**
 * Starts a studio + site pair sharing one local data dir, with a fake App ID (OIDC + management API).
 */
async function startPair(dir, { shareMode = 'users', colleagueAccess = 'invite', dataEnabled = true, usersCacheMs, siteOverrides = {}, studioOverrides = {}, extraFetch = null } = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const signJwt = (claims) => {
    const head = b64({ alg: 'RS256', typ: 'JWT', kid: 'k1' });
    const body = b64(claims);
    const sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url');
    return `${head}.${body}.${sig}`;
  };
  const appId = { calls: [], nextIdToken: null, signUpStatus: 201, forgotStatus: 200, nextId: 1 };
  const fetchImpl = async (url, init = {}) => {
    if (extraFetch) {
      const extra = await extraFetch(String(url), init);
      if (extra) return extra;
    }
    if (url === `${ISSUER}/publickeys`) return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
    if (url === `${ISSUER}/token`) return new Response(JSON.stringify({ id_token: appId.nextIdToken, access_token: 'x' }), { status: 200 });
    if (String(url).startsWith(MGMT)) {
      const rel = String(url).slice(MGMT.length);
      appId.calls.push({ rel, method: init.method, body: init.body, auth: init.headers?.Authorization, ct: init.headers?.['Content-Type'] });
      if (rel.startsWith('/cloud_directory/sign_up')) {
        if (appId.signUpStatus !== 201) return new Response('{"message":"nope"}', { status: appId.signUpStatus });
        return new Response(JSON.stringify({ id: `appid-user-${appId.nextId++}` }), { status: 201 });
      }
      if (rel === '/cloud_directory/forgot_password') return new Response('{}', { status: appId.forgotStatus });
      if (rel === '/cloud_directory/forgot_password/confirmation_result') return new Response(JSON.stringify({ success: true, uuid: JSON.parse(init.body).context.replace('context-', '') }), { status: 200 });
      if (rel.startsWith('/cloud_directory/change_password')) return new Response('{}', { status: 200 });
      if (rel.startsWith('/cloud_directory/Users/')) {
        const email = appId.users?.[rel.split('/').pop()];
        return email ? new Response(JSON.stringify({ emails: [{ value: email, primary: true }] }), { status: 200 }) : new Response('{}', { status: 404 });
      }
      if (rel.startsWith('/cloud_directory/remove/')) return new Response(null, { status: 204 });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  const iamClient = { getAccessToken: async () => 'iam-test-token', isTrustedProfileReady: async () => true, getAuthMethod: () => 'trusted-profile' };
  const common = {
    localDataDir: dir,
    shareSecret: 'share-secret-only',
    adminEmail: OWNER,
    shareMode,
    colleagueAccess,
    dataEnabled,
    storageMode: 'local',
    appIdOauthServerUrl: ISSUER,
    appIdClientId: CLIENT_ID,
    appIdClientSecret: 'shh',
    appIdManagementUrl: MGMT,
    bootstrapToken: 'boot-123',
    bootstrapTokenIssuedAt: new Date().toISOString(),
    dataRulesCacheMs: 0,
    ...(usersCacheMs !== undefined ? { usersCacheMs } : {})
  };
  const site = await listen(createApp({ ...common, appRole: 'site', studioOrigin: 'http://studio.invalid', ...siteOverrides }, { fetchImpl, iamClient }));
  const studio = await listen(createApp({ ...common, appRole: 'studio', sessionSecret: 'studio-session-secret', siteOrigin: site.baseUrl, ...studioOverrides }, { fetchImpl, iamClient }));
  site.config.studioOrigin = studio.baseUrl;

  async function ownerLogin() {
    const confirm = await fetch(`${studio.baseUrl}/auth/bootstrap?token=boot-123`, { redirect: 'manual' });
    assert.equal(confirm.status, 200);
    const res = await fetch(`${studio.baseUrl}/auth/bootstrap`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: studio.baseUrl },
      body: 'token=boot-123'
    });
    assert.equal(res.status, 303);
    return pair(cookieOf(res, 'ev_session'));
  }

  /**
   * Full browser flow: site /_auth/login -> studio /auth/login?for=site -> (App ID) -> site /_auth/ticket.
   * Returns { siteCookie, ticketUrl, loginCookie, final } (siteCookie null when refused).
   */
  async function siteSignIn({ studioCookie = null, email = null, claims = (c) => c, ret = '/' } = {}) {
    const start = await fetch(`${site.baseUrl}/_auth/login?return=${encodeURIComponent(ret)}`, { redirect: 'manual' });
    assert.equal(start.status, 302);
    const loginCookie = pair(cookieOf(start, 'ev_site_login'));
    const toStudio = start.headers.get('location');
    assert.ok(toStudio.startsWith(`${studio.baseUrl}/auth/login?for=site&h=`));
    let res = await fetch(toStudio, { redirect: 'manual', headers: studioCookie ? { Cookie: studioCookie } : {} });
    if (email) {
      assert.equal(res.status, 302);
      const loc = new URL(res.headers.get('location'));
      assert.equal(`${loc.origin}${loc.pathname}`, `${ISSUER}/authorization`);
      const oidc = pair(cookieOf(res, 'ev_oidc'));
      const nowSec = Math.floor(Date.now() / 1000);
      appId.nextIdToken = signJwt(claims({ iss: ISSUER, aud: [CLIENT_ID], exp: nowSec + 300, iat: nowSec, nonce: loc.searchParams.get('nonce'), email, amr: ['cloud_directory'] }));
      res = await fetch(`${studio.baseUrl}/auth/callback?code=c&state=${loc.searchParams.get('state')}`, { redirect: 'manual', headers: { Cookie: oidc } });
      // A site sign-in never creates a studio session.
      assert.equal(cookieOf(res, 'ev_session'), null);
    }
    if (res.status !== 302 || !String(res.headers.get('location') || '').startsWith(`${site.baseUrl}/_auth/ticket?t=`)) {
      return { siteCookie: null, final: res, loginCookie };
    }
    const ticketUrl = res.headers.get('location');
    const done = await fetch(ticketUrl, { redirect: 'manual', headers: { Cookie: loginCookie } });
    const set = cookieOf(done, 'ev_site_user');
    return { siteCookie: done.status === 303 && set ? pair(set) : null, ticketUrl, loginCookie, final: done, setCookie: set };
  }

  /** Ordinary studio sign-in (no for=site) with the given App ID identity. */
  async function studioOidc(email, claims = (c) => c) {
    const login = await fetch(`${studio.baseUrl}/auth/login`, { redirect: 'manual' });
    const loc = new URL(login.headers.get('location'));
    const oidc = pair(cookieOf(login, 'ev_oidc'));
    const nowSec = Math.floor(Date.now() / 1000);
    appId.nextIdToken = signJwt(claims({ iss: ISSUER, aud: [CLIENT_ID], exp: nowSec + 300, iat: nowSec, nonce: loc.searchParams.get('nonce'), email, amr: ['cloud_directory'] }));
    return fetch(`${studio.baseUrl}/auth/callback?code=c&state=${loc.searchParams.get('state')}`, { redirect: 'manual', headers: { Cookie: oidc } });
  }

  async function studioApi(cookie, method, p, body) {
    return fetch(`${studio.baseUrl}${p}`, {
      method,
      headers: { Cookie: cookie, Origin: studio.baseUrl, ...(body !== undefined ? JSON_HEADERS : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
  }

  async function data(cookie, method, p, body, extraHeaders = {}) {
    return fetch(`${site.baseUrl}${p}`, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(method !== 'GET' ? { Origin: site.baseUrl } : {}),
        ...(body !== undefined ? JSON_HEADERS : {}),
        ...extraHeaders
      },
      ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {})
    });
  }

  async function publish(cookie, files) {
    const res = await studioApi(cookie, 'POST', '/api/site/upload', { fileName: 'b.zip', dataBase64: createZip(files).toString('base64') });
    assert.equal(res.status, 200);
    return res.json();
  }

  return {
    site,
    studio,
    appId,
    ownerLogin,
    siteSignIn,
    studioOidc,
    studioApi,
    data,
    publish,
    close: async () => {
      await site.close();
      await studio.close();
    }
  };
}

// ---------------------------------------------------------------------------
// Site-user tickets (unit)
// ---------------------------------------------------------------------------

test('site-user tickets: forgery, expiry, replay and browser binding are rejected; return paths are same-origin', () => {
  let clock = 1_000_000;
  const auth = createSiteAuth({ shareSecret: 's1' }, { now: () => clock });
  const other = createSiteAuth({ shareSecret: 's2' }, { now: () => clock });
  const { nonce, hash } = auth.newLoginNonce();
  assert.equal(hash, hashNonce(nonce));

  const t = auth.issueTicket({ email: 'A@Example.com', role: 'user', h: hash, ret: '/tool.html?x=1' });
  // Wrong signing key (forgery), wrong nonce (someone else's browser), tampered payload.
  assert.equal(other.redeemTicket(t, nonce), null);
  assert.equal(auth.redeemTicket(t, auth.newLoginNonce().nonce), null);
  assert.equal(auth.redeemTicket(t, null), null);
  const [payload, sig] = t.slice(4).split('.');
  const evil = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url')), r: 'owner' })).toString('base64url');
  assert.equal(auth.redeemTicket(`evt_${evil}.${sig}`, nonce), null);
  assert.equal(auth.redeemTicket(t.slice(4), nonce), null, 'prefix required');

  const ok = auth.redeemTicket(t, nonce);
  assert.deepEqual(ok, { email: 'a@example.com', role: 'user', ret: '/tool.html?x=1' });
  assert.equal(auth.redeemTicket(t, nonce), null, 'single use');

  const t2 = auth.issueTicket({ email: 'a@example.com', role: 'user', h: hash, ret: '/' });
  clock += 61_000;
  assert.equal(auth.redeemTicket(t2, nonce), null, 'expired after 60 s');

  // A site session cookie value is not a ticket and vice versa (separate HMAC purposes).
  const cookie = auth.buildSessionCookie({ email: 'a@example.com', role: 'user' }, false);
  const cookieValue = decodeURIComponent(cookie.split(';')[0].split('=')[1]);
  assert.equal(auth.redeemTicket(`evt_${cookieValue}`, nonce), null);
  const t3 = auth.issueTicket({ email: 'a@example.com', role: 'owner', h: hash, ret: '/' });
  assert.equal(auth.readSession({ headers: { cookie: `ev_site_user=${t3.slice(4)}` } }), null);
  assert.equal(auth.readSession({ headers: { cookie: cookie.split(';')[0] } }).role, 'user');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.doesNotMatch(cookie, /Domain=/i);
  assert.throws(() => auth.issueTicket({ email: 'a@example.com', role: 'admin', h: hash }));
  assert.throws(() => auth.issueTicket({ email: 'a@example.com', role: 'user', h: 'short' }));

  for (const bad of ['//evil.example/', 'https://evil.example/', '/\\evil', 'javascript:alert(1)', '/_auth/login', '', 'x'.repeat(600), '/a\nb', '/.//evil.example/', '/a/..//evil.example', '/x/../_auth/login']) {
    assert.equal(sanitizeReturnPath(bad), '/', bad);
  }
  assert.equal(sanitizeReturnPath('/tools/a.html?b=1'), '/tools/a.html?b=1');
});

// ---------------------------------------------------------------------------
// End-to-end sign-in, isolation, fail-closed
// ---------------------------------------------------------------------------

test('users share mode: colleagues sign in to the site only; cookies never cross origins; fail-closed', async () => {
  await withTempDir(async (dir) => {
    const restore = quietErrors();
    const t = await startPair(dir);
    try {
      const owner = await t.ownerLogin();
      await t.publish(owner, { 'index.html': '<h1>Team tools</h1>', 'tool.html': '<h1>Tool</h1>' });

      // Anonymous: bare site redirects to sign-in, and inside a frame offers a new tab instead.
      const anon = await fetch(`${t.site.baseUrl}/tool.html?x=1`, { redirect: 'manual' });
      assert.equal(anon.status, 302);
      assert.equal(anon.headers.get('location'), `/_auth/login?return=${encodeURIComponent('/tool.html?x=1')}`);
      const framed = await fetch(`${t.site.baseUrl}/tool.html`, { redirect: 'manual', headers: { 'Sec-Fetch-Dest': 'iframe' } });
      assert.equal(framed.status, 401);
      assert.match(await framed.text(), /new tab/i);
      const framedLogin = await fetch(`${t.site.baseUrl}/_auth/login`, { redirect: 'manual', headers: { 'Sec-Fetch-Dest': 'iframe' } });
      assert.equal(framedLogin.status, 401);

      // Not invited -> refused, no cookies.
      const stranger = await t.siteSignIn({ email: 'stranger@example.com' });
      assert.equal(stranger.siteCookie, null);
      assert.equal(stranger.final.status, 403);

      // Invite a colleague (App ID mocked) and sign them in.
      const inv = await t.studioApi(owner, 'POST', '/api/users', { email: 'Colleague@Example.com' });
      assert.equal(inv.status, 201);
      const colleague = await t.siteSignIn({ email: 'colleague@example.com', ret: '/tool.html' });
      assert.ok(colleague.siteCookie, 'colleague gets a site cookie');
      assert.equal(colleague.final.headers.get('location'), '/tool.html');
      assert.equal(colleague.final.headers.get('referrer-policy'), 'no-referrer');
      assert.match(colleague.setCookie, /HttpOnly/);
      assert.doesNotMatch(colleague.setCookie, /Domain=/i);
      const page = await fetch(`${t.site.baseUrl}/tool.html`, { headers: { Cookie: colleague.siteCookie } });
      assert.equal(page.status, 200);
      assert.match(await page.text(), /Tool/);
      assert.match(page.headers.get('cache-control'), /private/);

      // Ticket replay (same browser, or a different browser without the login cookie) fails.
      assert.equal((await fetch(colleague.ticketUrl, { redirect: 'manual', headers: { Cookie: colleague.loginCookie } })).status, 400);
      assert.equal((await fetch(colleague.ticketUrl, { redirect: 'manual' })).status, 400);

      // The colleague can never use the studio: normal studio sign-in is refused, and the site cookie
      // means nothing there.
      const studioAttempt = await t.studioOidc('colleague@example.com');
      assert.equal(studioAttempt.status, 403);
      assert.equal(cookieOf(studioAttempt, 'ev_session'), null);
      assert.match(await studioAttempt.text(), /only for its owner/);
      for (const p of ['/api/site', '/api/share', '/api/users', '/api/data', '/api/posture', '/api/agent/tokens']) {
        assert.equal((await fetch(`${t.studio.baseUrl}${p}`, { headers: { Cookie: colleague.siteCookie } })).status, 401, p);
      }
      const asSession = colleague.siteCookie.replace('ev_site_user=', 'ev_session=');
      assert.equal((await fetch(`${t.studio.baseUrl}/api/site`, { headers: { Cookie: asSession } })).status, 401);
      const vibe = await fetch(`${t.studio.baseUrl}/api/vibe`, { method: 'POST', headers: { Cookie: colleague.siteCookie, Origin: t.studio.baseUrl, ...JSON_HEADERS }, body: '{}' });
      assert.equal(vibe.status, 401);
      const mcp = await fetch(`${t.studio.baseUrl}/api/mcp`, { method: 'POST', headers: { Cookie: colleague.siteCookie, ...JSON_HEADERS }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
      assert.equal(mcp.status, 401);
      const studioPage = await fetch(`${t.studio.baseUrl}/studio`, { headers: { Cookie: colleague.siteCookie } });
      assert.doesNotMatch(await studioPage.text(), /id="editor"|studio\.js/);

      // The studio session never authorizes site requests (and is not a site cookie).
      const ownerOnSite = await fetch(`${t.site.baseUrl}/tool.html`, { redirect: 'manual', headers: { Cookie: owner } });
      assert.equal(ownerOnSite.status, 302);
      const ownerAsSiteCookie = owner.replace('ev_session=', 'ev_site_user=');
      assert.equal((await fetch(`${t.site.baseUrl}/tool.html`, { redirect: 'manual', headers: { Cookie: ownerAsSiteCookie } })).status, 302);
      assert.equal((await t.data(owner, 'GET', '/_data/me')).status, 200);
      assert.equal((await (await t.data(owner, 'GET', '/_data/me')).json()).signedIn, false);

      // The owner signs in to the site through their studio session (no App ID round trip).
      const ownerSite = await t.siteSignIn({ studioCookie: owner });
      assert.ok(ownerSite.siteCookie);
      const me = await (await t.data(ownerSite.siteCookie, 'GET', '/_data/me')).json();
      assert.equal(me.role, 'owner');

      // Bad nonce hash at the studio -> 400; site without a known studio -> 503 (fail-closed).
      assert.equal((await fetch(`${t.studio.baseUrl}/auth/login?for=site&h=bad`, { redirect: 'manual', headers: { Cookie: owner } })).status, 400);
      t.site.config.studioOrigin = '';
      assert.equal((await fetch(`${t.site.baseUrl}/_auth/login`, { redirect: 'manual' })).status, 503);
      t.site.config.studioOrigin = t.studio.baseUrl;

      // Unreadable invite list -> colleagues are refused (fail-closed); the owner still gets in.
      await fs.writeFile(path.join(dir, '_meta', 'users.json'), '{not json');
      t.site.config.usersCacheMs = 0;
      const broken = await t.siteSignIn({ email: 'colleague@example.com' });
      assert.equal(broken.siteCookie, null);
      assert.ok((await t.siteSignIn({ studioCookie: owner })).siteCookie);
    } finally {
      restore();
      await t.close();
    }
  });
});

test('colleague studio sign-in is refused; unverified email only for studio-created Cloud Directory users', async () => {
  await withTempDir(async (dir) => {
    const restore = quietErrors();
    const t = await startPair(dir);
    try {
      const owner = await t.ownerLogin();
      await t.publish(owner, { 'index.html': '<h1>x</h1>' });
      assert.equal((await t.studioApi(owner, 'POST', '/api/users', { email: 'new@example.com' })).status, 201);
      t.appId.signUpStatus = 409; // already has an App ID account
      const existing = await (await t.studioApi(owner, 'POST', '/api/users', { email: 'old@example.com' })).json();
      assert.match(existing.message, /already had an App ID account/);
      t.appId.signUpStatus = 201;

      const unverifiedNew = await t.siteSignIn({ email: 'new@example.com', claims: (c) => ({ ...c, email_verified: false }) });
      assert.ok(unverifiedNew.siteCookie, 'studio-created user proved the mailbox through the set-password email');
      const unverifiedOld = await t.siteSignIn({ email: 'old@example.com', claims: (c) => ({ ...c, email_verified: false }) });
      assert.equal(unverifiedOld.siteCookie, null);
      const socialNew = await t.siteSignIn({ email: 'new@example.com', claims: (c) => ({ ...c, email_verified: false, amr: ['google'] }) });
      assert.equal(socialNew.siteCookie, null);
      assert.ok((await t.siteSignIn({ email: 'old@example.com' })).siteCookie, 'verified pre-existing account is fine');

      // Studio sign-in (no for=site) with a colleague identity: 403 and no session, even when unverified.
      for (const claims of [(c) => c, (c) => ({ ...c, email_verified: false })]) {
        const res = await t.studioOidc('new@example.com', claims);
        assert.equal(res.status, 403);
        assert.equal(cookieOf(res, 'ev_session'), null);
      }
      const ownerOidc = await t.studioOidc(OWNER);
      assert.equal(ownerOidc.status, 302);
      assert.ok(cookieOf(ownerOidc, 'ev_session'));
      const users = await (await t.studioApi(owner, 'GET', '/api/users')).json();
      assert.deepEqual(users.users.map((u) => [u.email, u.status]), [['new@example.com', 'active'], ['old@example.com', 'active']]);
    } finally {
      restore();
      await t.close();
    }
  });
});

test('colleagues may use any provider the studio allows, only when invited; owner_signin limits both', async () => {
  for (const ownerSignin of ['both', 'password']) {
    await withTempDir(async (dir) => {
      const restore = quietErrors();
      const t = await startPair(dir, { studioOverrides: { ownerSignin } });
      try {
        const owner = await t.ownerLogin();
        await t.publish(owner, { 'index.html': '<h1>x</h1>' });
        assert.equal((await t.studioApi(owner, 'POST', '/api/users', { email: 'pat@example.com' })).status, 201);
        const google = (c) => ({ ...c, amr: ['google'], email_verified: true });
        const invitedGoogle = await t.siteSignIn({ email: 'pat@example.com', claims: google });
        if (ownerSignin === 'both') assert.ok(invitedGoogle.siteCookie, 'invited colleague signs in with Google');
        else assert.equal(invitedGoogle.siteCookie, null, 'Google is refused when owner_signin is password');
        assert.equal((await t.siteSignIn({ email: 'stranger@example.com', claims: google })).siteCookie, null);
        assert.equal((await t.siteSignIn({ email: 'pat@example.com', claims: (c) => ({ ...c, amr: ['facebook'], email_verified: true }) })).siteCookie, null);
        assert.ok((await t.siteSignIn({ email: 'pat@example.com' })).siteCookie, 'Cloud Directory always works for invited colleagues');
        const studioGoogle = await t.studioOidc('pat@example.com', google);
        assert.equal(studioGoogle.status, 403);
        assert.equal(cookieOf(studioGoogle, 'ev_session'), null);
      } finally {
        restore();
        await t.close();
      }
    });
  }
});

test('invite flow with a mocked App ID: sign_up CONFIRMED + forgot_password, failures save nothing, remove deletes', async () => {
  await withTempDir(async (dir) => {
    const restore = quietErrors();
    const t = await startPair(dir, { usersCacheMs: 150 });
    try {
      const owner = await t.ownerLogin();
      await t.publish(owner, { 'index.html': '<h1>x</h1>' });

      const inv = await t.studioApi(owner, 'POST', '/api/users', { email: 'Pat@Example.com' });
      assert.equal(inv.status, 201);
      const body = await inv.json();
      assert.equal(body.emailSent, true);
      const [signUp, forgot] = t.appId.calls;
      assert.match(signUp.rel, /^\/cloud_directory\/sign_up\?shouldCreateProfile=true$/);
      assert.equal(signUp.auth, 'Bearer iam-test-token');
      const signUpBody = JSON.parse(signUp.body);
      assert.equal(signUpBody.status, 'CONFIRMED');
      assert.equal(signUpBody.emails[0].value, 'pat@example.com');
      assert.ok(signUpBody.password.length >= 16);
      assert.equal(JSON.stringify(body).includes(signUpBody.password), false);
      assert.equal(forgot.rel, '/cloud_directory/forgot_password');
      assert.equal(forgot.ct, 'application/x-www-form-urlencoded');
      assert.equal(forgot.body, 'user=pat%40example.com');

      assert.equal((await t.studioApi(owner, 'POST', '/api/users', { email: 'pat@example.com' })).status, 409);
      assert.equal((await t.studioApi(owner, 'POST', '/api/users', { email: OWNER })).status, 400);
      assert.equal((await t.studioApi(owner, 'POST', '/api/users', { email: 'not-an-email' })).status, 400);
      assert.equal((await t.studioApi(owner, 'POST', '/api/users/resend', { email: 'pat@example.com' })).status, 429);

      // App ID refuses -> 502 and nothing is saved.
      t.appId.signUpStatus = 403;
      assert.equal((await t.studioApi(owner, 'POST', '/api/users', { email: 'blocked@example.com' })).status, 502);
      t.appId.signUpStatus = 201;
      // Email not sent -> listed, with a hint to resend.
      t.appId.forgotStatus = 500;
      const noMail = await (await t.studioApi(owner, 'POST', '/api/users', { email: 'nomail@example.com' })).json();
      assert.equal(noMail.emailSent, false);
      t.appId.forgotStatus = 200;
      const list = await (await t.studioApi(owner, 'GET', '/api/users')).json();
      assert.deepEqual(list.users.map((u) => u.email), ['nomail@example.com', 'pat@example.com']);

      // Signed-in colleague, then removed: access ends within the cache TTL (150 ms here; 30 s deployed).
      const pat = await t.siteSignIn({ email: 'pat@example.com' });
      assert.ok(pat.siteCookie);
      assert.equal((await fetch(`${t.site.baseUrl}/`, { headers: { Cookie: pat.siteCookie }, redirect: 'manual' })).status, 200);
      const removed = await t.studioApi(owner, 'DELETE', '/api/users?email=pat%40example.com');
      assert.equal(removed.status, 200);
      assert.equal((await removed.json()).appIdDeleted, true);
      assert.ok(t.appId.calls.some((c) => c.method === 'DELETE' && c.rel === '/cloud_directory/remove/appid-user-1'));
      await new Promise((r) => setTimeout(r, 200));
      assert.equal((await fetch(`${t.site.baseUrl}/`, { headers: { Cookie: pat.siteCookie }, redirect: 'manual' })).status, 302);
      assert.equal((await t.data(pat.siteCookie, 'GET', '/_data/me').then((r) => r.json())).signedIn, false);
      assert.equal((await t.siteSignIn({ email: 'pat@example.com' })).siteCookie, null);

      // Agent tokens cannot manage people.
      const tok = await (await t.studioApi(owner, 'POST', '/api/agent/tokens', { label: 'a', ttlDays: 7 })).json();
      const agentRes = await fetch(`${t.studio.baseUrl}/api/users`, { headers: { Authorization: `Bearer ${tok.token}` } });
      assert.equal(agentRes.status, 403);
    } finally {
      restore();
      await t.close();
    }
  });
});

test('colleague access off: invites refused and only the owner can sign in to the site', async () => {
  await withTempDir(async (dir) => {
    const restore = quietErrors();
    const t = await startPair(dir, { colleagueAccess: 'none' });
    try {
      const owner = await t.ownerLogin();
      await t.publish(owner, { 'index.html': '<h1>x</h1>' });
      assert.equal((await t.studioApi(owner, 'POST', '/api/users', { email: 'a@example.com' })).status, 403);
      await fs.writeFile(path.join(dir, '_meta', 'users.json'), JSON.stringify({ version: 1, users: [{ email: 'a@example.com' }] }));
      assert.equal((await t.siteSignIn({ email: 'a@example.com' })).siteCookie, null);
      assert.ok((await t.siteSignIn({ studioCookie: owner })).siteCookie);
    } finally {
      restore();
      await t.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Vibes Data: rules, ownership, injection, limits, CSRF
// ---------------------------------------------------------------------------

test('data rules: every access mode for owner, user and anonymous', () => {
  const owner = { kind: 'owner' };
  const user = { kind: 'user', email: 'u@example.com' };
  const anon = { kind: 'anon', key: 'x' };
  const mine = { owner: 'u@example.com' };
  const theirs = { owner: 'v@example.com' };
  const expected = {
    private: { owner: 'LRCUD', user: '', anon: '' },
    'users-read': { owner: 'LRCUD', user: 'LRr', anon: '' },
    'users-write': { owner: 'LRCUD', user: 'LRrCUD', anon: '' },
    'submit-only': { owner: 'LRCUD', user: 'LRCUD', anon: 'C' },
    'public-read': { owner: 'LRCUD', user: 'LRr', anon: 'LRr' }
  };
  // L list, R read own, r read others', C create, U update own, D delete own (others' never without editOthers)
  for (const access of ACCESS_MODES) {
    const rule = { access };
    for (const [name, p] of [['owner', owner], ['user', user], ['anon', anon]]) {
      const got = [
        decide(p, 'list', rule) ? 'L' : '',
        decide(p, 'read', rule, mine) ? 'R' : '',
        decide(p, 'read', rule, theirs) && p !== owner ? 'r' : '',
        decide(p, 'create', rule) ? 'C' : '',
        decide(p, 'update', rule, mine) ? 'U' : '',
        decide(p, 'delete', rule, mine) ? 'D' : ''
      ].join('');
      assert.equal(got, expected[access][name], `${access} / ${name}`);
      if (p !== owner) {
        assert.equal(decide(p, 'update', rule, theirs), false, `${access} / ${name} update others`);
        assert.equal(decide(p, 'delete', rule, theirs), false, `${access} / ${name} delete others`);
      }
    }
  }
  assert.equal(decide(user, 'update', { access: 'users-write', editOthers: true }, theirs), true);
  assert.equal(decide(user, 'update', { access: 'submit-only', editOthers: true }, theirs), false);
  assert.equal(decide({ kind: 'admin' }, 'list', { access: 'public-read' }), false);
  assert.equal(decide(user, 'list', null), false);
  assert.equal(decide(user, 'list', { access: 'bogus' }), false);
});

test('data API over HTTP: ownership, submit-only privacy, anonymous links, unknown collections', async () => {
  await withTempDir(async (dir) => {
    const restore = quietErrors();
    const t = await startPair(dir);
    try {
      const owner = await t.ownerLogin();
      await t.publish(owner, { 'index.html': '<h1>x</h1>' });
      for (const email of ['ann@example.com', 'bob@example.com']) {
        assert.equal((await t.studioApi(owner, 'POST', '/api/users', { email })).status, 201);
      }
      const ann = (await t.siteSignIn({ email: 'ann@example.com' })).siteCookie;
      const bob = (await t.siteSignIn({ email: 'bob@example.com' })).siteCookie;
      const ownerSite = (await t.siteSignIn({ studioCookie: owner })).siteCookie;

      assert.equal((await t.studioApi(owner, 'PUT', '/api/data/rules/tasks', { access: 'users-write' })).status, 200);
      assert.equal((await t.studioApi(owner, 'PUT', '/api/data/rules/requests', { access: 'submit-only' })).status, 200);
      assert.equal((await t.studioApi(owner, 'PUT', '/api/data/rules/secret', { access: 'private' })).status, 200);
      assert.equal((await t.studioApi(owner, 'PUT', '/api/data/rules/Bad_Name', { access: 'private' })).status, 400);
      assert.equal((await t.studioApi(owner, 'PUT', '/api/data/rules/x', { access: 'everyone' })).status, 400);

      // users-write: Ann creates; server fields are set by the server, not the client.
      const created = await t.data(ann, 'POST', '/_data/tasks', { title: 'Ship', status: 'open', _owner: 'bob@example.com', _created: '1999' });
      assert.equal(created.status, 201);
      const task = await created.json();
      assert.equal(task._owner, 'ann@example.com');
      assert.notEqual(task._created, '1999');
      assert.match(task._id, /^[a-z0-9]{8,40}$/);

      // Bob can read it but not change or delete it.
      assert.equal((await t.data(bob, 'GET', `/_data/tasks/${task._id}`)).status, 200);
      assert.equal((await t.data(bob, 'PATCH', `/_data/tasks/${task._id}`, { status: 'done' })).status, 403);
      assert.equal((await t.data(bob, 'DELETE', `/_data/tasks/${task._id}`)).status, 403);
      const patched = await t.data(ann, 'PATCH', `/_data/tasks/${task._id}`, { status: 'done', title: null });
      assert.equal(patched.status, 200);
      const after = await patched.json();
      assert.equal(after.status, 'done');
      assert.equal('title' in after, false);
      assert.equal(after._owner, 'ann@example.com');
      // editOthers lets Bob update.
      await t.studioApi(owner, 'PUT', '/api/data/rules/tasks', { access: 'users-write', editOthers: true });
      assert.equal((await t.data(bob, 'PATCH', `/_data/tasks/${task._id}`, { status: 'blocked' })).status, 200);
      assert.equal((await (await t.data(ann, 'GET', `/_data/tasks/${task._id}`)).json())._owner, 'ann@example.com');

      // submit-only: each colleague sees only their own; the owner sees all.
      await t.data(ann, 'POST', '/_data/requests', { what: 'laptop' });
      const bobReq = await (await t.data(bob, 'POST', '/_data/requests', { what: 'chair' })).json();
      const annList = await (await t.data(ann, 'GET', '/_data/requests')).json();
      assert.deepEqual(annList.items.map((i) => i.what), ['laptop']);
      assert.equal((await t.data(ann, 'GET', `/_data/requests/${bobReq._id}`)).status, 404);
      assert.equal((await t.data(ann, 'DELETE', `/_data/requests/${bobReq._id}`)).status, 404);
      const ownerList = await (await t.data(ownerSite, 'GET', '/_data/requests')).json();
      assert.equal(ownerList.items.length, 2);

      // private: colleagues get 403; unknown collections are 404 for everyone.
      assert.equal((await t.data(ann, 'GET', '/_data/secret')).status, 403);
      assert.equal((await t.data(ann, 'POST', '/_data/secret', { a: 1 })).status, 403);
      assert.equal((await t.data(ownerSite, 'GET', '/_data/nope')).status, 404);
      assert.equal((await t.data(ann, 'POST', '/_data/nope', { a: 1 })).status, 404);

      // Anonymous: no principal without a link (users mode) -> 401; a share link gives anonymous access.
      assert.equal((await t.data(null, 'GET', '/_data/tasks')).status, 401);
      const link = await (await t.studioApi(owner, 'POST', '/api/share/links', { label: 'l', ttlDays: 7 })).json();
      const token = new URL(link.link.siteUrl).pathname.split('/')[2];
      assert.equal((await t.data(null, 'GET', `/s/${token}/_data/tasks`)).status, 403);
      const anonSubmit = await t.data(null, 'POST', `/s/${token}/_data/requests`, { what: 'desk' });
      assert.equal(anonSubmit.status, 201);
      const anonDoc = await anonSubmit.json();
      assert.equal('_owner' in anonDoc, false, 'anonymous visitors never see owner emails');
      assert.equal((await t.data(null, 'GET', `/s/${token}/_data/requests`)).status, 403);
      await t.studioApi(owner, 'PUT', '/api/data/rules/news', { access: 'public-read' });
      await t.data(ownerSite, 'POST', '/_data/news', { headline: 'hi' });
      const news = await (await t.data(null, 'GET', `/s/${token}/_data/news`)).json();
      assert.equal(news.items[0].headline, 'hi');
      assert.equal('_owner' in news.items[0], false);
      assert.equal((await t.data(null, 'POST', `/s/${token}/_data/news`, { headline: 'spam' })).status, 403);
      assert.equal((await t.data(null, 'GET', '/s/not-a-token/_data/news')).status, 404);
      // Preview links act for the owner; the client script is public.
      const preview = t.site.share.createPreviewToken();
      assert.equal((await t.data(null, 'GET', `/s/${preview}/_data/secret`)).status, 200);
      const client = await fetch(`${t.site.baseUrl}/_data/client.js`);
      assert.equal(client.status, 200);
      assert.match(client.headers.get('content-type'), /javascript/);
      assert.match(await client.text(), /window\.vibesData/);

      // Owner studio browsing + deleting.
      const docs = await (await t.studioApi(owner, 'GET', '/api/data/collections/requests/docs')).json();
      assert.equal(docs.items.length, 3);
      assert.equal((await t.studioApi(owner, 'DELETE', `/api/data/collections/requests/docs/${bobReq._id}`)).status, 200);
      assert.equal((await t.studioApi(owner, 'DELETE', '/api/data/collections/news')).status, 200);
      assert.equal((await t.data(ownerSite, 'GET', '/_data/news')).status, 404);
    } finally {
      restore();
      await t.close();
    }
  });
});

test('data API: CSRF, JSON-only, selector injection, size and collection limits, rate limit', async () => {
  await withTempDir(async (dir) => {
    const restore = quietErrors();
    const t = await startPair(dir, { shareMode: 'public' });
    try {
      const owner = await t.ownerLogin();
      await t.publish(owner, { 'index.html': '<h1>x</h1>' });
      await t.studioApi(owner, 'PUT', '/api/data/rules/notes', { access: 'submit-only' });
      const ownerSite = (await t.siteSignIn({ studioCookie: owner })).siteCookie;

      // CSRF / cross-origin
      assert.equal((await t.data(ownerSite, 'POST', '/_data/notes', { a: 1 }, { Origin: 'https://evil.example' })).status, 403);
      assert.equal((await t.data(ownerSite, 'POST', '/_data/notes', { a: 1 }, { Origin: 'null' })).status, 403);
      assert.equal((await t.data(ownerSite, 'POST', '/_data/notes', { a: 1 }, { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' })).status, 403);
      // Shared and preview pages use Referrer-Policy: no-referrer, so a browser's same-origin POST from them carries
      // `Origin: null` plus `Sec-Fetch-Site: same-origin`; that must work.
      await t.studioApi(owner, 'PUT', '/api/data/rules/inbox', { access: 'submit-only' });
      assert.equal((await t.data(ownerSite, 'POST', '/_data/inbox', { a: 1 }, { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' })).status, 201);
      assert.equal((await t.data(ownerSite, 'GET', '/_data/notes', undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
      assert.equal((await t.data(ownerSite, 'POST', '/_data/notes', 'a=1', { 'Content-Type': 'text/plain' })).status, 415);
      assert.equal((await t.data(ownerSite, 'POST', '/_data/notes', '{bad', {})).status, 400);

      // Selector injection: operators, nested paths, objects, unknown sorts are all 400.
      const bad = [
        { where: { status: { $ne: null } } },
        { where: { $or: [{ a: 1 }] } },
        { where: { 'a.b': 1 } },
        { where: { tags: ['x'] } },
        { where: ['a'] },
        { sort: 'status' },
        { sort: { $gt: 1 } },
        { order: 'sideways' },
        { limit: 101 },
        { limit: 0 },
        { bookmark: '{"$gt":null}' }
      ];
      for (const q of bad) {
        assert.equal((await t.data(ownerSite, 'POST', '/_data/notes/_query', q)).status, 400, JSON.stringify(q));
      }
      assert.throws(() => parseQuery({ where: { a: 'x'.repeat(501) } }));
      assert.deepEqual(parseQuery({ where: { status: 'open', _owner: 'a@b.c' }, sort: '_updated', order: 'asc', limit: 5 }), {
        where: [['status', 'open'], ['_owner', 'a@b.c']], sort: 'updated', order: 'asc', limit: 5, bookmark: null
      });
      for (const body of [{ $where: 1 }, { 'a.b': 1 }, { _secret: 1 }, { '1abc': 1 }]) {
        assert.equal((await t.data(ownerSite, 'POST', '/_data/notes', body)).status, 400, JSON.stringify(body));
      }
      // Filters and pagination work.
      for (let i = 0; i < 5; i += 1) {
        await t.data(ownerSite, 'POST', '/_data/notes', { n: i, even: i % 2 === 0 });
        // Items made in the same millisecond have no order of their own (then the random ID decides).
        for (const at = Date.now(); Date.now() === at;) await new Promise((r) => setTimeout(r, 1));
      }
      const evens = await (await t.data(ownerSite, 'POST', '/_data/notes/_query', { where: { even: true } })).json();
      assert.equal(evens.items.length, 3);
      const p1 = await (await t.data(ownerSite, 'GET', '/_data/notes?limit=2&order=asc')).json();
      assert.deepEqual(p1.items.map((i) => i.n), [0, 1]);
      const p2 = await (await t.data(ownerSite, 'GET', `/_data/notes?limit=2&order=asc&bookmark=${encodeURIComponent(p1.bookmark)}`)).json();
      assert.deepEqual(p2.items.map((i) => i.n), [2, 3]);
      await t.studioApi(owner, 'PUT', '/api/data/rules/other', { access: 'private' });
      assert.equal((await t.data(ownerSite, 'GET', `/_data/other?bookmark=${encodeURIComponent(p1.bookmark)}`)).status, 400, 'bookmarks are bound to their collection');

      // Size limits
      assert.equal((await t.data(ownerSite, 'POST', '/_data/notes', { big: 'x'.repeat(65 * 1024) })).status, 413);
      assert.equal((await t.data(ownerSite, 'POST', '/_data/notes', { big: 'x'.repeat(200 * 1024) })).status, 413);
      const many = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`f${i}`, i]));
      assert.equal((await t.data(ownerSite, 'POST', '/_data/notes', many)).status, 400);
      let deep = { v: 1 };
      for (let i = 0; i < 25; i += 1) deep = { d: deep };
      assert.equal((await t.data(ownerSite, 'POST', '/_data/notes', { deep })).status, 400);

      // Collection limit (50)
      for (let i = 0; i < 47; i += 1) { // 47 more reaches the 50-collection limit (with notes, inbox and one other)
        assert.equal((await t.studioApi(owner, 'PUT', `/api/data/rules/c${i}`, { access: 'private' })).status, 200);
      }
      assert.equal((await t.studioApi(owner, 'PUT', '/api/data/rules/one-too-many', { access: 'private' })).status, 400);
      assert.equal((await t.studioApi(owner, 'PUT', '/api/data/rules/c1', { access: 'users-read' })).status, 200, 'updating an existing rule is fine');

      // Rate limit: anonymous visitors (public mode) get 10 writes a minute.
      let last;
      for (let i = 0; i < 11; i += 1) last = await t.data(null, 'POST', '/_data/notes', { i });
      assert.equal(last.status, 429);
      assert.ok(Number(last.headers.get('retry-after')) >= 1);
      // ...and a signed-in owner is unaffected.
      assert.equal((await t.data(ownerSite, 'POST', '/_data/notes', { ok: true })).status, 201);
    } finally {
      restore();
      await t.close();
    }
  });
});

test('data service: rate limiter windows and owner-only management', async () => {
  let clock = 0;
  const limiter = createRateLimiter({ now: () => clock, limits: { read: { user: 2 }, write: { user: 1 } } });
  const u = { kind: 'user', email: 'a@b.c' };
  limiter.check(u, 'read');
  limiter.check(u, 'read');
  assert.throws(() => limiter.check(u, 'read'), (e) => e.statusCode === 429 && e.retryAfterSec === 60);
  limiter.check({ kind: 'user', email: 'other@b.c' }, 'read');
  clock += 60_000;
  limiter.check(u, 'read');

  await withTempDir(async (dir) => {
    let rules = {};
    const storage = { getDataRules: async () => rules, updateDataRules: async (fn) => { rules = await fn(JSON.parse(JSON.stringify(rules))); return rules; } };
    const svc = createDataService({ dataEnabled: true }, { storage, store: createLocalDataStore(dir) });
    await assert.rejects(svc.putRule(u, 'x', { access: 'private' }), (e) => e.statusCode === 403);
    await assert.rejects(svc.putRule({ kind: 'owner', agent: true }, 'x', { access: 'public-read' }), (e) => e.statusCode === 403);
    await svc.putRule({ kind: 'owner', agent: true }, 'x', { access: 'users-read' });
    await assert.rejects(svc.exportAll(u), (e) => e.statusCode === 403);
    await assert.rejects(svc.importAll(u, {}), (e) => e.statusCode === 403);
    const off = createDataService({ dataEnabled: false }, { storage, store: null });
    await assert.rejects(off.list({ kind: 'owner' }, 'x', {}), (e) => e.statusCode === 404);
  });
});

test('Cloudant store: IAM bearer only, equality-only _find selectors, collection-bound bookmarks', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    const u = new URL(url);
    if (u.pathname.endsWith('/_find')) return new Response(JSON.stringify({ docs: [{ _id: 'tasks:abc12345', _rev: '1-a', c: 'tasks', o: 'a@b.c', ct: 't', ut: 't', d: { s: 1 } }, { _id: 'evil:zzz', c: 'evil' }], bookmark: 'bm' }), { status: 200 });
    if (u.pathname.endsWith('/_all_docs')) return new Response(JSON.stringify({ rows: [] }), { status: 200 });
    if (u.pathname.includes('tasks%3A')) return new Response(JSON.stringify({ ok: true, rev: '1-b' }), { status: 201 });
    return new Response('{}', { status: 404 });
  };
  const store = createCloudantDataStore({ cloudantUrl: 'https://acct.cloudant.test', cloudantDb: 'ev-vibes-data' }, { iamClient: { getAccessToken: async () => 'iam-x' }, fetchImpl });
  const res = await store.list('tasks', { owner: 'a@b.c', where: [['status', 'open'], ['_owner', 'a@b.c']], sort: 'updated', order: 'asc', limit: 1 });
  const find = calls.find((c) => c.url.endsWith('/_find'));
  assert.equal(find.init.headers.Authorization, 'Bearer iam-x');
  const body = JSON.parse(find.init.body);
  assert.deepEqual(body.selector, { c: { $eq: 'tasks' }, ut: { $gt: null }, o: { $eq: 'a@b.c' }, 'd.status': { $eq: 'open' } });
  assert.deepEqual(body.sort, [{ c: 'asc' }, { ut: 'asc' }]);
  assert.equal(res.items.length, 1, 'documents from other collections are dropped');
  assert.equal(res.bookmark, 'f.bm');

  await store.list('tasks', { limit: 5 });
  const all = calls.find((c) => c.url.includes('/_all_docs'));
  const q = new URL(all.url).searchParams;
  assert.equal(q.get('startkey'), JSON.stringify('tasks:￰'));
  assert.equal(q.get('endkey'), JSON.stringify('tasks:'));
  const foreign = `a.${Buffer.from('secret:abcdefgh1').toString('base64url')}`;
  await assert.rejects(store.list('tasks', { limit: 5, bookmark: foreign }), (e) => e.statusCode === 400);
  await assert.rejects(store.list('tasks', { limit: 5, where: [['a', 1]], bookmark: 'a.xyz' }), (e) => e.statusCode === 400);
  await store.create('tasks', 'abc12345', { owner: 'a', created: 't', updated: 't', data: { x: 1 } });
  const put = calls.at(-1);
  assert.equal(put.init.method, 'PUT');
  assert.deepEqual(JSON.parse(put.init.body), { _id: 'tasks:abc12345', c: 'tasks', o: 'a', ct: 't', ut: 't', d: { x: 1 } });
  assert.ok(calls.every((c) => c.url.startsWith('https://acct.cloudant.test/ev-vibes-data/')));
});

test('backups: Export ZIP carries data.json, uploads never publish it, Data restore brings it back', async () => {
  await withTempDir(async (dir) => {
    const restore = quietErrors();
    const t = await startPair(dir, { shareMode: 'link' });
    try {
      const owner = await t.ownerLogin();
      await t.publish(owner, { 'index.html': '<h1>x</h1>' });
      await t.studioApi(owner, 'PUT', '/api/data/rules/tasks', { access: 'users-write' });
      const preview = t.site.share.createPreviewToken();
      await t.data(null, 'POST', `/s/${preview}/_data/tasks`, { title: 'keep me' });

      const zipRes = await fetch(`${t.studio.baseUrl}/api/site/export`, { headers: { Cookie: owner } });
      const files = extractZip(Buffer.from(await zipRes.arrayBuffer()));
      assert.ok(files.has('_vibes/data.json'));
      const backup = JSON.parse(files.get('_vibes/data.json').toString('utf8'));
      assert.equal(backup.format, 'enterprise-vibes-data');
      assert.equal(backup.collections.tasks[0].title, 'keep me');
      assert.deepEqual(backup.rules.tasks, { access: 'users-write', editOthers: false });

      // Agent tokens get site files only.
      const tok = await (await t.studioApi(owner, 'POST', '/api/agent/tokens', { label: 'a', ttlDays: 7 })).json();
      const agentZip = extractZip(Buffer.from(await (await fetch(`${t.studio.baseUrl}/api/site/export`, { headers: { Authorization: `Bearer ${tok.token}` } })).arrayBuffer()));
      assert.equal(agentZip.has('_vibes/data.json'), false);

      // Re-uploading the export publishes the site but never the backup.
      const reup = await t.studioApi(owner, 'POST', '/api/site/upload', { fileName: 'export.zip', dataBase64: createZip(Object.fromEntries([...files].map(([k, v]) => [k, v.toString('utf8')]))).toString('base64') });
      assert.equal(reup.status, 200);
      assert.equal((await reup.json()).dataBackupFound, true);
      assert.equal((await fetch(`${t.site.baseUrl}/s/${preview}/_vibes/data.json`)).status, 404);
      const single = await t.studioApi(owner, 'PUT', '/api/site/file', { path: '_vibes/data.json', content: '{}' });
      assert.equal(single.status, 400);

      // Delete the collection, then restore from the ZIP.
      assert.equal((await t.studioApi(owner, 'DELETE', '/api/data/collections/tasks')).status, 200);
      const zipB64 = createZip(Object.fromEntries([...files].map(([k, v]) => [k, v.toString('utf8')]))).toString('base64');
      const restored = await t.studioApi(owner, 'POST', '/api/data/import', { fileName: 'enterprise-vibes-bundle.zip', dataBase64: zipB64 });
      assert.equal(restored.status, 200);
      assert.deepEqual(await restored.json(), { ok: true, collections: 1, documents: 1, failed: 0 });
      const list = await (await t.studioApi(owner, 'GET', '/api/data/collections/tasks/docs')).json();
      assert.equal(list.items[0].title, 'keep me');
      assert.equal(list.items[0]._id, backup.collections.tasks[0]._id);
      assert.equal((await t.studioApi(owner, 'POST', '/api/data/import', { fileName: 'x.json', dataBase64: Buffer.from('{"format":"nope"}').toString('base64') })).status, 400);
    } finally {
      restore();
      await t.close();
    }
  });
});

test('MCP: data tools appear only with Vibes Data; agent tokens cannot make data public', async () => {
  await withTempDir(async (dir) => {
    const restore = quietErrors();
    const t = await startPair(dir);
    const off = await startPair(path.join(dir, 'off'), { dataEnabled: false });
    try {
      const owner = await t.ownerLogin();
      const tok = (await (await t.studioApi(owner, 'POST', '/api/agent/tokens', { label: 'a', ttlDays: 7 })).json()).token;
      const mcp = (base, body) => fetch(`${base}/api/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${tok}`, ...JSON_HEADERS }, body: JSON.stringify(body) }).then((r) => r.json());
      const listed = await mcp(t.studio.baseUrl, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
      const names = listed.result.tools.map((x) => x.name);
      assert.equal(names.length, 17);
      for (const n of ['data_list_collections', 'data_query', 'data_put_rules']) assert.ok(names.includes(n), n);

      const call = (name, args) => mcp(t.studio.baseUrl, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } });
      const pub = await call('data_put_rules', { collection: 'news', access: 'public-read' });
      assert.equal(pub.result.isError, true);
      assert.match(pub.result.content[0].text, /public-read/);
      const okRule = await call('data_put_rules', { collection: 'tasks', access: 'users-write' });
      assert.equal(okRule.result.isError, undefined);
      const injected = await call('data_query', { collection: 'tasks', where: { a: { $gt: 1 } } });
      assert.equal(injected.result.isError, true);
      const q = await call('data_query', { collection: 'tasks' });
      assert.deepEqual(JSON.parse(q.result.content[0].text).items, []);
      const cols = JSON.parse((await call('data_list_collections', {})).result.content[0].text);
      assert.deepEqual(cols.collections.map((c) => c.name), ['tasks']);

      const ownerOff = await off.ownerLogin();
      const tokOff = (await (await off.studioApi(ownerOff, 'POST', '/api/agent/tokens', { label: 'a', ttlDays: 7 })).json()).token;
      const listedOff = await fetch(`${off.studio.baseUrl}/api/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${tokOff}`, ...JSON_HEADERS }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }).then((r) => r.json());
      assert.equal(listedOff.result.tools.length, 14);
      // Without Vibes Data the site has no /_data routes.
      assert.equal((await fetch(`${off.site.baseUrl}/_data/client.js`, { redirect: 'manual' })).status, 302);
    } finally {
      restore();
      await t.close();
      await off.close();
    }
  });
});

test('share modes: links keep working in users mode; private mode refuses colleague cookies; posture reports it', async () => {
  await withTempDir(async (dir) => {
    const restore = quietErrors();
    const t = await startPair(dir);
    try {
      const owner = await t.ownerLogin();
      await t.publish(owner, { 'index.html': '<h1>Shared page</h1>' });
      const link = await (await t.studioApi(owner, 'POST', '/api/share/links', { label: 'l', ttlDays: 7 })).json();
      const shared = await fetch(link.link.siteUrl);
      assert.equal(shared.status, 200);
      assert.match(await shared.text(), /Shared page/);

      const posture = await (await t.studioApi(owner, 'GET', '/api/posture')).json();
      assert.equal(posture.security.shareMode, 'users');
      assert.equal(posture.security.teamSiteUrl, `${t.site.baseUrl}/`);
      assert.equal(posture.data.enabled, true);
      assert.equal(posture.colleagues.inviteEnabled, true);

      await t.studioApi(owner, 'POST', '/api/users', { email: 'c@example.com' });
      const c = (await t.siteSignIn({ email: 'c@example.com' })).siteCookie;
      t.site.config.shareMode = 'private';
      assert.equal((await fetch(`${t.site.baseUrl}/`, { headers: { Cookie: c }, redirect: 'manual' })).status, 404);
      assert.equal((await t.data(c, 'GET', '/_data/me').then((r) => r.json())).signedIn, false);
    } finally {
      restore();
      await t.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Company SSO (SAML): runtime discovery, fail-closed
// ---------------------------------------------------------------------------

/** A fake App ID SAML settings endpoint: mode is 'active' | 'inactive' | 'error' | 'throw'. */
function samlEndpoint(state) {
  return async (url, init) => {
    if (url !== `${MGMT}/config/idps/saml`) return null;
    state.calls += 1;
    assert.equal(init.headers.Authorization, 'Bearer iam-test-token');
    if (state.mode === 'throw') throw new Error('network down');
    if (state.mode === 'error') return new Response('{"message":"forbidden"}', { status: 403 });
    return new Response(JSON.stringify({
      isActive: state.mode === 'active',
      config: { entityID: 'https://idp.example/', signInUrl: 'https://idp.example/sso', displayName: 'Acme SSO', certificates: ['x'] }
    }), { status: 200 });
  };
}

test('SAML discovery: cached 60 s, failures fail closed and are retried sooner', async () => {
  const restore = quietErrors();
  try {
    let clock = 1_000;
    const state = { mode: 'active', calls: 0 };
    const iamClient = { getAccessToken: async () => 'iam-test-token' };
    const st = createSamlStatus({ appIdManagementUrl: MGMT }, { iamClient, fetchImpl: samlEndpoint(state), now: () => clock });
    assert.deepEqual(await st.getStatus(), { active: true, displayName: 'Acme SSO', error: false });
    clock += 59_000;
    await st.getStatus();
    assert.equal(state.calls, 1, 'cached for 60 s');
    clock += 2_000;
    state.mode = 'error';
    const failed = await st.getStatus();
    assert.equal(failed.active, false);
    assert.equal(failed.error, true);
    assert.equal(state.calls, 2);
    clock += 11_000;
    state.mode = 'inactive';
    assert.deepEqual(await st.getStatus(), { active: false, displayName: null, error: false });
    assert.equal(state.calls, 3, 'a failure is cached for at most 10 s');
    state.mode = 'throw';
    clock += 61_000;
    assert.equal((await st.getStatus()).active, false);
    // Not configured (no management URL or no IAM client): never active.
    assert.equal((await createSamlStatus({}, { iamClient }).getStatus()).active, false);
    assert.equal((await createSamlStatus({ appIdManagementUrl: MGMT }, {}).getStatus()).active, false);
  } finally {
    restore();
  }
});

test('SAML sign-in: accepted only while App ID SAML is active, with an email that is the owner or invited', async () => {
  await withTempDir(async (dir) => {
    const restore = quietErrors();
    const state = { mode: 'active', calls: 0 };
    const t = await startPair(dir, { studioOverrides: { samlStatusCacheMs: 0 }, extraFetch: samlEndpoint(state) });
    try {
      // App ID passes no email_verified for SAML: the company identity provider asserts the email.
      const saml = (c) => ({ ...c, amr: ['saml'], email_verified: undefined });

      // Studio (Quickstart / Carbon rules): owner only.
      const ok = await t.studioOidc(OWNER, saml);
      assert.equal(ok.status, 302, 'active SAML + owner email');
      assert.ok(cookieOf(ok, 'ev_session'));
      const unverifiedFlag = await t.studioOidc(OWNER, (c) => ({ ...saml(c), email_verified: false }));
      assert.equal(unverifiedFlag.status, 302, 'the company IdP vouches for the email');

      const other = await t.studioOidc('someone@example.com', saml);
      assert.equal(other.status, 403, 'other email');
      assert.equal(cookieOf(other, 'ev_session'), null);
      const noEmail = await t.studioOidc(OWNER, (c) => ({ ...saml(c), email: undefined }));
      assert.equal(noEmail.status, 403, 'missing email');
      assert.match(await noEmail.text(), /did not include an email/);
      assert.equal((await t.studioOidc(OWNER, (c) => ({ ...saml(c), email: '' }))).status, 403, 'empty email');
      assert.equal((await t.studioOidc(OWNER, (c) => ({ ...c, amr: ['saml', 'cloud_directory'] }))).status, 403, 'ambiguous amr');
      assert.equal((await t.studioOidc(OWNER, (c) => ({ ...c, amr: ['saml', 'facebook'] }))).status, 403, 'refused provider named too');

      state.mode = 'inactive';
      const inactive = await t.studioOidc(OWNER, saml);
      assert.equal(inactive.status, 403, 'inactive');
      assert.equal(cookieOf(inactive, 'ev_session'), null);
      assert.match(await inactive.text(), /turned off/);

      for (const mode of ['error', 'throw']) {
        state.mode = mode;
        const failed = await t.studioOidc(OWNER, saml);
        assert.equal(failed.status, 403, `management API failure (${mode})`);
        assert.equal(cookieOf(failed, 'ev_session'), null);
      }
      // Password sign-in is unaffected by a failed SAML lookup.
      assert.equal((await t.studioOidc(OWNER)).status, 302);

      // Internal Tools: an invited colleague signs in to the tools with company SSO; the studio stays owner-only.
      state.mode = 'active';
      const owner = await t.ownerLogin();
      await t.publish(owner, { 'index.html': '<h1>x</h1>' });
      assert.equal((await t.studioApi(owner, 'POST', '/api/users', { email: 'pat@example.com' })).status, 201);
      const colleague = await t.siteSignIn({ email: 'pat@example.com', claims: saml });
      assert.ok(colleague.siteCookie, 'Internal Tools colleague via SAML');
      assert.equal((await t.siteSignIn({ email: 'stranger@example.com', claims: saml })).siteCookie, null, 'uninvited');
      assert.equal((await t.studioOidc('pat@example.com', saml)).status, 403, 'colleague never gets the studio');
      state.mode = 'inactive';
      assert.equal((await t.siteSignIn({ email: 'pat@example.com', claims: saml })).siteCookie, null, 'colleague refused once SAML is off');

      // Sign-in page status: the company button name while SAML is active, nothing otherwise.
      assert.equal((await (await fetch(`${t.studio.baseUrl}/api/auth/status`)).json()).sso, null);
      state.mode = 'active';
      assert.deepEqual((await (await fetch(`${t.studio.baseUrl}/api/auth/status`)).json()).sso, { displayName: 'Acme SSO' });
    } finally {
      restore();
      await t.close();
    }
  });
});

test('expired tool sign-in: one automatic retry from the site with the return path, then a page; reloads go back in', async () => {
  await withTempDir(async (dir) => {
    const t = await startPair(dir);
    const go = (url, cookie) => fetch(url, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
    try {
      const owner = await t.ownerLogin();
      await t.studioApi(owner, 'POST', '/api/users', { email: 'pat@example.com' });
      // Start at the site, then lose the studio's sign-in cookie (older than 10 minutes, or cookies blocked).
      const start = async (path) => {
        const toStudio = await go(`${t.site.baseUrl}${path}`);
        const toAppId = await go(toStudio.headers.get('location'));
        return new URL(toAppId.headers.get('location')).searchParams.get('state');
      };
      const state = await start('/_auth/login?return=%2Ftool.html%3Fx%3D1');
      const first = await go(`${t.studio.baseUrl}/auth/callback?code=c&state=${encodeURIComponent(state)}`);
      assert.equal(first.status, 302);
      const retryUrl = first.headers.get('location');
      assert.equal(retryUrl, `${t.site.baseUrl}/_auth/login?return=${encodeURIComponent('/tool.html?x=1')}&retry=1`);
      // The retry is marked, so a second failure stops on a page that still leads to the tool, not the studio.
      const retryState = await start(retryUrl.slice(t.site.baseUrl.length));
      assert.match(retryState, /~r~s/);
      const second = await go(`${t.studio.baseUrl}/auth/callback?code=c&state=${encodeURIComponent(retryState)}`);
      assert.equal(second.status, 400);
      const html = await second.text();
      assert.match(html, /timed out/);
      assert.ok(html.includes(`href="${t.site.baseUrl}/_auth/login?return=${encodeURIComponent('/tool.html?x=1')}"`));
      assert.doesNotMatch(html, /href="\/auth\/login"/);

      // Other callback failures lead back to the tool too.
      const cancelled = await go(`${t.studio.baseUrl}/auth/callback?error=access_denied&state=${encodeURIComponent(state)}`);
      assert.ok((await cancelled.text()).includes(`${t.site.baseUrl}/_auth/login?return=`));

      // A crafted state can only name a path on this site.
      const evil = `abc~s${Buffer.from('//evil.example/x').toString('base64url')}`;
      assert.equal((await go(`${t.studio.baseUrl}/auth/callback?code=c&state=${evil}`)).headers.get('location'), `${t.site.baseUrl}/_auth/login?return=%2F&retry=1`);

      // Signed in already: the retry and a reloaded ticket go straight to the tool.
      const pat = await t.siteSignIn({ email: 'pat@example.com', ret: '/tool.html' });
      assert.equal((await go(retryUrl, pat.siteCookie)).headers.get('location'), '/tool.html?x=1');
      const reloaded = await go(pat.ticketUrl, pat.siteCookie);
      assert.equal(reloaded.status, 303);
      assert.equal(reloaded.headers.get('location'), '/tool.html');
      // Without a session a used ticket never signs anyone in, but the way back keeps the path.
      const replay = await go(pat.ticketUrl, pat.loginCookie);
      assert.equal(replay.status, 400);
      assert.equal(cookieOf(replay, 'ev_site_user'), null);
      assert.match(await replay.text(), /\/_auth\/login\?return=%2Ftool\.html/);

      // Studio sign-in: the same retry and page, and a reload with a session goes to the studio.
      const ownerState = new URL((await go(`${t.studio.baseUrl}/auth/login`)).headers.get('location')).searchParams.get('state');
      const cb = `${t.studio.baseUrl}/auth/callback?code=c&state=${encodeURIComponent(ownerState)}`;
      assert.equal((await go(cb)).headers.get('location'), '/auth/login?retry=1');
      assert.equal((await go(cb, owner)).headers.get('location'), '/studio');
      const retried = new URL((await go(`${t.studio.baseUrl}/auth/login?retry=1`)).headers.get('location')).searchParams.get('state');
      assert.equal((await go(`${t.studio.baseUrl}/auth/callback?code=c&state=${encodeURIComponent(retried)}`)).status, 400);
      // A used launch link opens the studio for the signed-in owner, and only for them.
      assert.equal((await go(`${t.studio.baseUrl}/auth/bootstrap?token=boot-123`, owner)).headers.get('location'), '/studio');
      assert.equal((await go(`${t.studio.baseUrl}/auth/bootstrap?token=boot-123`)).status, 403);
      assert.equal((await go(`${t.studio.baseUrl}/auth/bootstrap?token=wrong`, owner)).status, 401);
    } finally {
      await t.close();
    }
  });
});

test('set password: colleagues go on to their tools, the owner to the studio', async () => {
  await withTempDir(async (dir) => {
    const restore = quietErrors();
    const t = await startPair(dir);
    const set = async (uuid, target = t) => {
      const res = await fetch(`${target.studio.baseUrl}/auth/set-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: target.studio.baseUrl },
        body: new URLSearchParams({ context: `context-${uuid}`, password: 'correct horse battery', confirm: 'correct horse battery' }).toString()
      });
      assert.equal(res.status, 200);
      return res.text();
    };
    try {
      t.appId.users = { 'owner-uuid': OWNER, 'existing-uuid': 'kim@example.com' };
      const owner = await t.ownerLogin();
      await t.studioApi(owner, 'POST', '/api/users', { email: 'pat@example.com' }); // App ID user appid-user-1
      const tools = `href="${t.site.baseUrl}/_auth/login?return=%2F"`;
      for (const uuid of ['appid-user-1', 'existing-uuid']) {
        const html = await set(uuid);
        assert.ok(html.includes(tools), uuid);
        assert.doesNotMatch(html, /href="\/auth\/login"/, uuid);
      }
      const ownerHtml = await set('owner-uuid');
      assert.match(ownerHtml, /Sign in to your studio/);
      assert.ok(!ownerHtml.includes(tools));
      // App ID can't say who: both ways on.
      const unknown = await set('someone-else');
      assert.ok(unknown.includes(tools));
      assert.match(unknown, /Studio sign-in \(owner\)/);
    } finally {
      restore();
      await t.close();
    }
  });
});

test("agent preview link: opens pages and reads saved data, never writes; the owner's own link still can", async () => {
  await withTempDir(async (dir) => {
    const t = await startPair(dir);
    try {
      const owner = await t.ownerLogin();
      await t.publish(owner, { 'index.html': '<h1>x</h1>' });
      assert.equal((await t.studioApi(owner, 'PUT', '/api/data/rules/tasks', { access: 'submit-only' })).status, 200);
      const { token } = await (await t.studioApi(owner, 'POST', '/api/agent/tokens', { label: 'a', ttlDays: 7 })).json();
      const ownerBase = new URL((await (await t.studioApi(owner, 'GET', '/api/site')).json()).siteUrl).pathname;
      const bearer = { Authorization: `Bearer ${token}` };
      const agentUrls = [
        (await (await fetch(`${t.studio.baseUrl}/api/site`, { headers: bearer })).json()).siteUrl,
        (await (await fetch(`${t.studio.baseUrl}/api/agent-guide?format=json`, { headers: bearer })).json()).hostedSiteUrl
      ];
      const mcp = await fetch(`${t.studio.baseUrl}/api/mcp`, { method: 'POST', headers: { ...bearer, ...JSON_HEADERS }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_files', arguments: {} } }) });
      agentUrls.push(JSON.parse((await mcp.json()).result.content[0].text).siteUrl);

      const made = await t.data(null, 'POST', `${ownerBase}_data/tasks`, { title: 'one' });
      assert.equal(made.status, 201);
      const id = (await made.json())._id;
      for (const url of agentUrls) {
        const base = new URL(url).pathname;
        assert.equal((await fetch(url)).status, 200);
        assert.equal((await (await t.data(null, 'GET', `${base}_data/tasks`)).json()).items.length, 1);
        assert.equal((await t.data(null, 'POST', `${base}_data/tasks/_query`, { where: { title: 'one' } })).status, 200);
        assert.equal((await (await t.data(null, 'GET', `${base}_data/me`)).json()).readOnly, true);
        assert.equal((await t.data(null, 'POST', `${base}_data/tasks`, { title: 'two' })).status, 403);
        assert.equal((await t.data(null, 'PATCH', `${base}_data/tasks/${id}`, { title: 'x' })).status, 403);
        assert.equal((await t.data(null, 'DELETE', `${base}_data/tasks/${id}`)).status, 403);
      }
      assert.equal((await t.data(null, 'DELETE', `${ownerBase}_data/tasks/${id}`)).status, 200);
      for (const action of ['create', 'update', 'delete']) assert.equal(decide({ kind: 'owner', agent: true }, action, { access: 'users-write' }), false, action);
    } finally {
      await t.close();
    }
  });
});
