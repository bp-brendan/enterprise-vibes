import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

import { createAuthManager, launchLinkExpired } from '../src/auth.js';
import { CARBON_VERSION } from '../src/carbon/index.js';
import { loadConfig, resolveShareMode } from '../src/config.js';
import { createIamClient } from '../src/iam.js';
import { PASSWORD_EMAIL_MAX_PER_DAY, PASSWORD_EMAIL_MIN_INTERVAL_MS, SET_PASSWORD_MAX_ATTEMPTS, createOwnerManager } from '../src/owner.js';
import { createApp, withScript } from '../src/server.js';
import { SHARE_CACHE_MS, createShareManager } from '../src/share.js';
import { createStorage, seedWorkspaceOnBoot } from '../src/storage.js';
import { MAX_REFERENCE_BYTES, extractCodeFromReply, joinContinuation, looksTruncated, normalizeAttachments } from '../src/watsonx.js';
import { MAX_UNCOMPRESSED_BYTES, MAX_ZIP_FILES, createZip, extractZip } from '../src/zip.js';

const PKG = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'));
const JSON_HEADERS = { 'Content-Type': 'application/json' };

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evibes-test-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function startTestServer(overrides = {}, deps = {}) {
  // A launch link needs its issue time; tests that don't care get a fresh one.
  const app = createApp({ bootstrapTokenIssuedAt: new Date().toISOString(), ...overrides }, deps);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    ...app,
    baseUrl,
    port,
    close: () => new Promise((resolve) => {
      app.server.closeAllConnections?.();
      app.server.close(resolve);
    })
  };
}

/** Uses the one-time launch link the way a browser does: GET confirm page, then POST the form. */
async function bootstrapLogin(baseUrl, token) {
  const confirm = await fetch(`${baseUrl}/auth/bootstrap?token=${encodeURIComponent(token)}`, { redirect: 'manual' });
  assert.equal(confirm.status, 200);
  const res = await fetch(`${baseUrl}/auth/bootstrap`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: baseUrl },
    body: new URLSearchParams({ token }).toString()
  });
  assert.equal(res.status, 303);
  return res.headers.get('set-cookie').split(';')[0];
}

function rawHttp(port, payload) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1');
    let data = '';
    sock.setTimeout(3000, () => {
      sock.destroy();
      resolve(data);
    });
    sock.on('data', (d) => {
      data += d.toString('utf8');
    });
    sock.on('end', () => resolve(data));
    sock.on('error', reject);
    sock.write(payload);
  });
}

function memoryShareStorage() {
  let links = [];
  return {
    getShareLinks: async () => links.map((l) => ({ ...l })),
    updateShareLinks: async (mutator) => {
      const next = await mutator(links.map((l) => ({ ...l })));
      if (Array.isArray(next)) links = next;
      return links;
    }
  };
}

// ---------------------------------------------------------------------------
// ZIP handling
// ---------------------------------------------------------------------------

test('ZIP round-trip, wrapper-folder stripping, .xml support, and zip-slip blocking', () => {
  const inputFiles = new Map([
    ['my-bundle/index.html', Buffer.from('<!doctype html><html><body>Hello ZIP</body></html>')],
    ['my-bundle/css/site.css', Buffer.from('body { color: #0f62fe; }')],
    ['my-bundle/sitemap.xml', Buffer.from('<?xml version="1.0"?><urlset></urlset>')]
  ]);

  const extracted = extractZip(createZip(inputFiles));
  assert.equal(extracted.size, 3);
  assert.equal(extracted.get('index.html').toString('utf8'), '<!doctype html><html><body>Hello ZIP</body></html>');
  assert.equal(extracted.get('css/site.css').toString('utf8'), 'body { color: #0f62fe; }');
  assert.ok(extracted.get('sitemap.xml'));

  const cleanZip = createZip({ 'aa/evil.html': '<h1>pwn</h1>' });
  const patched = Buffer.from(cleanZip);
  const needle = Buffer.from('aa/evil.html', 'utf8');
  const replacement = Buffer.from('../evil.html', 'utf8');
  let idx = patched.indexOf(needle);
  while (idx !== -1) {
    replacement.copy(patched, idx);
    idx = patched.indexOf(needle, idx + replacement.length);
  }
  assert.throws(() => extractZip(patched), /Path traversal rejected/);
});

test('zip bombs are rejected: declared size, lying headers, overlapping entries, file count', () => {
  // 1. Honest headers, too big when extracted
  const big = createZip({ 'index.html': Buffer.alloc(MAX_UNCOMPRESSED_BYTES + 1024, 0x61) });
  assert.ok(big.length < 1024 * 1024, 'deflated bomb is small on the wire');
  assert.throws(() => extractZip(big), (err) => err.statusCode === 400 && /maximum extracted size/.test(err.message));

  // 2. Lying headers: claim 10 bytes but inflate to ~16 MB. Patch CD + LFH uncompressed size.
  const lying = Buffer.from(big);
  lying.writeUInt32LE(10, 22); // local file header uncompressed size
  const cdOffset = lying.readUInt32LE(lying.length - 22 + 16);
  lying.writeUInt32LE(10, cdOffset + 24);
  assert.throws(() => extractZip(lying), (err) => err.statusCode === 400 && /(size does not match|maximum extracted size)/.test(err.message));

  // 3. Overlapping entries: two central-directory records pointing at the same local header
  const two = Buffer.from(createZip({ 'a.html': '<p>a</p>', 'b.html': '<p>b</p>' }));
  const cd = two.readUInt32LE(two.length - 22 + 16);
  const firstNameLen = two.readUInt16LE(cd + 28);
  const secondCd = cd + 46 + firstNameLen;
  two.writeUInt32LE(0, secondCd + 42);
  assert.throws(() => extractZip(two), /Overlapping ZIP entries/);

  // 4. Too many files
  const many = {};
  for (let i = 0; i <= MAX_ZIP_FILES; i += 1) many[`f${i}.txt`] = 'x';
  many['index.html'] = '<p>hi</p>';
  assert.throws(() => extractZip(createZip(many)), /maximum allowed file count/);

  // 5. Valid deflate with corrupted stream data
  const raw = zlib.deflateRawSync(Buffer.from('hello world hello world'));
  assert.ok(raw.length > 0);
});

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

test('config: SHARE_MODE, legacy PUBLIC_HOSTED_SITE mapping, APP_ROLE and SITE_ORIGIN', () => {
  assert.equal(resolveShareMode({}), 'link');
  assert.equal(resolveShareMode({ PUBLIC_HOSTED_SITE: 'true' }), 'public');
  assert.equal(resolveShareMode({ PUBLIC_HOSTED_SITE: 'false' }), 'private');
  assert.equal(resolveShareMode({ SHARE_MODE: 'private', PUBLIC_HOSTED_SITE: 'true' }), 'private');
  const cfg = loadConfig({ APP_ROLE: 'site', SITE_ORIGIN: 'https://site.example.com/', SHARE_MODE: 'public' });
  assert.equal(cfg.appRole, 'site');
  assert.equal(cfg.siteOrigin, 'https://site.example.com');
  assert.equal(cfg.publicHostedSite, true);
  assert.equal(loadConfig({ APP_ROLE: 'bogus', SITE_ORIGIN: 'javascript:alert(1)' }).appRole, 'studio');
  assert.equal(loadConfig({ SITE_ORIGIN: 'javascript:alert(1)' }).siteOrigin, '');
  const secrets = loadConfig({ SESSION_SECRET: ' sess ', SHARE_SECRET: ' share ', BOOTSTRAP_TOKEN_ROTATED: 'true' });
  assert.equal(secrets.sessionSecret, 'sess');
  assert.equal(secrets.shareSecret, 'share');
  assert.equal(secrets.bootstrapTokenRotated, true);
  assert.equal(loadConfig({}).bootstrapTokenRotated, false);
  assert.equal(loadConfig({ BOOTSTRAP_TOKEN_ISSUED_AT: ' 2026-12-15T10:00:00Z ' }).bootstrapTokenIssuedAt, '2026-12-15T10:00:00Z');
  assert.equal(loadConfig({}).bootstrapTokenIssuedAt, '');
  assert.equal(loadConfig({}).ownerSignin, 'both');
  assert.equal(loadConfig({ OWNER_SIGNIN: ' Google ' }).ownerSignin, 'google');
  assert.equal(loadConfig({ OWNER_SIGNIN: 'password' }).ownerSignin, 'password');
  assert.equal(loadConfig({ OWNER_SIGNIN: 'facebook' }).ownerSignin, 'both');
  assert.equal(loadConfig({}).shareSecret, '');
});

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

test('initial_html via INITIAL_HTML_B64 renders on first load and never overwrites later edits', async () => {
  await withTempDir(async (dir) => {
    const snippet = '<style>h1{color:#0f62fe}</style><h1>Born With Deployment</h1>';
    const envConfig = loadConfig({
      LOCAL_DATA_DIR: dir,
      INITIAL_HTML_B64: Buffer.from(snippet, 'utf8').toString('base64')
    });

    const srv1 = await startTestServer(envConfig);
    try {
      const siteRes = await fetch(`${srv1.baseUrl}/site/`);
      assert.equal(siteRes.status, 200);
      const html = await siteRes.text();
      assert.match(html, /<!doctype html>/i);
      assert.match(html, /Born With Deployment/);

      const editRes = await fetch(`${srv1.baseUrl}/api/site/file`, {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ path: 'index.html', content: '<!doctype html><html><body>Edited Persisted</body></html>' })
      });
      assert.equal(editRes.status, 200);
    } finally {
      await srv1.close();
    }

    const srv2 = await startTestServer(envConfig);
    try {
      const html2 = await (await fetch(`${srv2.baseUrl}/site/`)).text();
      assert.match(html2, /Edited Persisted/);
      assert.doesNotMatch(html2, /Born With Deployment/);
    } finally {
      await srv2.close();
    }
  });
});

test('ensureInitialized never wipes live files: corrupt manifest -> 503, missing manifest -> rebuilt', async () => {
  await withTempDir(async (dir) => {
    const storage = createStorage({ storageMode: 'local', localDataDir: dir, initialHtml: '' });
    await storage.saveSiteFiles(new Map([['index.html', '<h1>Precious</h1>'], ['about.html', '<h1>About</h1>']]));

    await fs.writeFile(path.join(dir, '_meta/manifest.json'), '{not json', 'utf8');
    await assert.rejects(storage.getManifest(), (err) => err.statusCode === 503);
    assert.equal(await fs.readFile(path.join(dir, 'live/index.html'), 'utf8'), '<h1>Precious</h1>');

    await fs.rm(path.join(dir, '_meta/manifest.json'));
    const rebuilt = await storage.getManifest();
    assert.equal(rebuilt.source, 'recovered');
    assert.deepEqual(rebuilt.files.map((f) => f.path).sort(), ['about.html', 'index.html']);
    assert.equal(await fs.readFile(path.join(dir, 'live/index.html'), 'utf8'), '<h1>Precious</h1>');

    // Read-only site role never seeds
    await withTempDir(async (emptyDir) => {
      const ro = createStorage({ storageMode: 'local', localDataDir: emptyDir, appRole: 'site' });
      await assert.rejects(ro.getManifest(), (err) => err.statusCode === 503 && /not been published/.test(err.message));
    });
  });
});

test('concurrent updates do not lose files', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({ localDataDir: dir });
    try {
      const writes = [];
      for (let i = 0; i < 10; i += 1) {
        writes.push(
          fetch(`${srv.baseUrl}/api/site/file`, {
            method: 'PUT',
            headers: JSON_HEADERS,
            body: JSON.stringify({ path: `page${i}.html`, content: `<p>${i}</p>` })
          })
        );
      }
      const results = await Promise.all(writes);
      for (const r of results) assert.equal(r.status, 200);
      const site = await (await fetch(`${srv.baseUrl}/api/site`)).json();
      const paths = site.manifest.files.map((f) => f.path);
      for (let i = 0; i < 10; i += 1) assert.ok(paths.includes(`page${i}.html`), `page${i}.html survived`);
      for (let i = 0; i < 10; i += 1) {
        assert.equal(await fs.readFile(path.join(dir, `live/page${i}.html`), 'utf8'), `<p>${i}</p>`);
      }
    } finally {
      await srv.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Auth: bootstrap, sessions, local-dev, OIDC
// ---------------------------------------------------------------------------

test('bootstrap link: GET shows a confirm page without consuming; POST consumes once; replay explains how to sign in', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({
      localDataDir: dir,
      bootstrapToken: 'super-secret-one-time-bootstrap-token-42',
      sessionSecret: 'test-session-signing-secret-xyz',
      adminEmail: 'deployer@example.com'
    });

    try {
      assert.equal((await fetch(`${srv.baseUrl}/api/site`)).status, 401);

      const loginPage = await fetch(`${srv.baseUrl}/studio`);
      assert.equal(loginPage.status, 200);
      assert.equal(loginPage.headers.get('x-frame-options'), 'DENY');
      assert.match(loginPage.headers.get('content-security-policy'), /script-src 'self'/);
      assert.match(await loginPage.text(), /Sign in with Google if you use Google for IBM Cloud, or with your email and password/);

      const badBoot = await fetch(`${srv.baseUrl}/auth/bootstrap?token=wrong-token`, { redirect: 'manual' });
      assert.equal(badBoot.status, 401);
      assert.match(badBoot.headers.get('content-type'), /text\/html/);

      // A link-preview bot fetching the URL many times must not burn it
      for (let i = 0; i < 3; i += 1) {
        const preview = await fetch(`${srv.baseUrl}/auth/bootstrap?token=super-secret-one-time-bootstrap-token-42`, {
          redirect: 'manual'
        });
        assert.equal(preview.status, 200);
        assert.equal(preview.headers.get('set-cookie'), null);
        assert.equal(preview.headers.get('referrer-policy'), 'no-referrer');
        const html = await preview.text();
        assert.match(html, /<form method="post" action="\/auth\/bootstrap">/);
        assert.match(html, /Continue to studio/);
        assert.doesNotMatch(html, /<script/);
      }
      assert.equal(await srv.storage.isBootstrapConsumed(), false);

      // Cross-origin POST is blocked
      const csrf = await fetch(`${srv.baseUrl}/auth/bootstrap`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://evil.example' },
        body: 'token=super-secret-one-time-bootstrap-token-42'
      });
      assert.equal(csrf.status, 403);
      // An opaque origin (sandboxed frame) the browser marks cross-site is blocked too
      const opaque = await fetch(`${srv.baseUrl}/auth/bootstrap`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'null', 'Sec-Fetch-Site': 'cross-site' },
        body: 'token=super-secret-one-time-bootstrap-token-42'
      });
      assert.equal(opaque.status, 403);
      assert.equal(await srv.storage.isBootstrapConsumed(), false);

      // Concurrent POSTs: exactly one wins. They look like real Chrome submitting the confirm page, which is served
      // with Referrer-Policy: no-referrer, so the browser sends `Origin: null` with `Sec-Fetch-Site: same-origin`.
      const attempts = await Promise.all(
        [1, 2, 3, 4].map(() =>
          fetch(`${srv.baseUrl}/auth/bootstrap`, {
            method: 'POST',
            redirect: 'manual',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'null', 'Sec-Fetch-Site': 'same-origin' },
            body: 'token=super-secret-one-time-bootstrap-token-42'
          })
        )
      );
      const winners = attempts.filter((r) => r.status === 303);
      assert.equal(winners.length, 1);
      const setCookie = winners[0].headers.get('set-cookie');
      assert.match(setCookie, /ev_session=/);
      assert.match(setCookie, /HttpOnly/i);
      const cookiePair = setCookie.split(';')[0];

      const loser = attempts.find((r) => r.status !== 303);
      assert.equal(loser.status, 403);
      const loserHtml = await loser.text();
      assert.match(loserHtml, /rotate_bootstrap_token/);
      assert.doesNotMatch(loserHtml, /admin_initial_password/);
      assert.match(loserHtml, /href="\/studio"/);

      const authedApi = await fetch(`${srv.baseUrl}/api/site`, { headers: { Cookie: cookiePair } });
      assert.equal(authedApi.status, 200);
      assert.equal((await authedApi.json()).manifest.entryFile, 'index.html');

      const replayGet = await fetch(`${srv.baseUrl}/auth/bootstrap?token=super-secret-one-time-bootstrap-token-42`);
      assert.equal(replayGet.status, 403);
      assert.match(await replayGet.text(), /Email me a link to set my password/);

      // Logout bumps the session epoch: the old cookie stops working
      const logout = await fetch(`${srv.baseUrl}/auth/logout`, {
        method: 'POST',
        headers: { Cookie: cookiePair, ...JSON_HEADERS, Origin: srv.baseUrl },
        body: '{}'
      });
      assert.equal(logout.status, 200);
      assert.equal((await fetch(`${srv.baseUrl}/api/site`, { headers: { Cookie: cookiePair } })).status, 401);
    } finally {
      await srv.close();
    }
  });
});

test('local-dev auto sign-in only for local storage + loopback; never with COS or remote callers', async () => {
  const fakeReq = (remoteAddress, headers = {}) => ({ headers, socket: { remoteAddress } });
  const storage = { getSessionEpoch: async () => 0, getAgentTokens: async () => [] };

  const local = createAuthManager({ storageMode: 'local', appRole: 'studio', port: 8080, publicBaseUrl: '' }, { storage });
  assert.equal(local.isLocalDevAutoMode, true);
  assert.ok(await local.authenticateRequest(fakeReq('127.0.0.1')));
  assert.equal(await local.authenticateRequest(fakeReq('10.1.2.3')), null);
  assert.equal(await local.authenticateRequest(fakeReq('127.0.0.1', { 'x-forwarded-for': '203.0.113.9' })), null);

  const cos = createAuthManager({ storageMode: 'cos', appRole: 'studio', port: 8080, publicBaseUrl: '' }, { storage });
  assert.equal(cos.isLocalDevAutoMode, false);
  assert.equal(await cos.authenticateRequest(fakeReq('127.0.0.1')), null);
  assert.equal(await cos.getSession(fakeReq('127.0.0.1')), null);
});

test('App ID OIDC: state cookie round-trip, RS256 id_token validation, fail-closed owner email', async () => {
  await withTempDir(async (dir) => {
    const issuer = 'https://us-south.appid.test/oauth/v4/tenant-123';
    const clientId = 'client-abc';
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const { privateKey: rogueKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'key-1', alg: 'RS256', use: 'sig' };

    const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const signJwt = (claims, key = privateKey, kid = 'key-1') => {
      const head = b64({ alg: 'RS256', typ: 'JWT', kid });
      const body = b64(claims);
      const sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url');
      return `${head}.${body}.${sig}`;
    };

    let nextIdToken = null;
    let jwksCalls = 0;
    const fetchImpl = async (url, init) => {
      if (url === `${issuer}/publickeys`) {
        jwksCalls += 1;
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (url === `${issuer}/token`) {
        assert.match(init.body, /code_verifier=/);
        return new Response(JSON.stringify({ id_token: nextIdToken, access_token: 'x' }), { status: 200 });
      }
      throw new Error(`unexpected ${url}`);
    };

    const base = {
      localDataDir: dir,
      sessionSecret: 'oidc-secret',
      appIdOauthServerUrl: issuer,
      appIdClientId: clientId,
      appIdClientSecret: 'shh',
      adminEmail: 'owner@example.com'
    };
    const srv = await startTestServer(base, { fetchImpl });
    const origError = console.error;
    console.error = () => {};

    let target = srv;
    async function attempt(claimsFn, { key, dropCookie = false, tamperState = false } = {}) {
      const login = await fetch(`${target.baseUrl}/auth/login`, { redirect: 'manual' });
      assert.equal(login.status, 302);
      const loc = new URL(login.headers.get('location'));
      assert.equal(loc.origin + loc.pathname, `${issuer}/authorization`);
      const state = loc.searchParams.get('state');
      const nonce = loc.searchParams.get('nonce');
      assert.ok(state && nonce);
      assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
      const oidcCookie = login.headers.get('set-cookie');
      assert.match(oidcCookie, /ev_oidc=/);
      assert.match(oidcCookie, /Path=\/auth/);
      assert.match(oidcCookie, /HttpOnly/);
      assert.match(oidcCookie, /SameSite=Lax/);
      const nowSec = Math.floor(Date.now() / 1000);
      nextIdToken = signJwt(
        claimsFn({ iss: issuer, aud: [clientId], exp: nowSec + 300, iat: nowSec, nonce, email: 'owner@example.com', amr: ['cloud_directory'] }),
        key
      );
      const headers = dropCookie ? {} : { Cookie: oidcCookie.split(';')[0] };
      return fetch(`${target.baseUrl}/auth/callback?code=c0de&state=${tamperState ? 'x' + state : state}`, {
        redirect: 'manual',
        headers
      });
    }

    try {
      const ok = await attempt((c) => c);
      assert.equal(ok.status, 302);
      assert.equal(ok.headers.get('location'), '/studio');

      // The owner of record signing in through Cloud Directory is accepted even when App ID reports the
      // email as unverified (users created through the management API may be); nobody else is.
      const unverifiedOwner = await attempt((c) => ({ ...c, email_verified: false }));
      assert.equal(unverifiedOwner.status, 302);
      assert.ok(unverifiedOwner.headers.getSetCookie().some((c) => c.startsWith('ev_session=')));
      const unverifiedOwnerUpper = await attempt((c) => ({ ...c, email: 'Owner@Example.com', email_verified: false }));
      assert.equal(unverifiedOwnerUpper.status, 302);
      const cookies = ok.headers.getSetCookie();
      const session = cookies.find((c) => c.startsWith('ev_session='));
      assert.ok(session);
      assert.ok(cookies.some((c) => c.startsWith('ev_oidc=;') && /Max-Age=0/.test(c)));
      assert.equal((await fetch(`${srv.baseUrl}/api/site`, { headers: { Cookie: session.split(';')[0] } })).status, 200);

      const cases = [
        ['wrong email', (c) => ({ ...c, email: 'intruder@example.com' }), 403],
        ['missing email', (c) => ({ ...c, email: undefined }), 403],
        ['unverified other email', (c) => ({ ...c, email: 'intruder@example.com', email_verified: false }), 403],
        ['unverified owner email via a social provider', (c) => ({ ...c, email_verified: false, amr: ['facebook'] }), 403],
        ['unverified owner email without amr', (c) => ({ ...c, email_verified: false, amr: undefined }), 403],
        ['owner email with a different suffix, unverified', (c) => ({ ...c, email: 'owner@example.com.evil', email_verified: false }), 403],
        ['wrong audience', (c) => ({ ...c, aud: 'other-client' }), 401],
        ['wrong issuer', (c) => ({ ...c, iss: 'https://evil.example' }), 401],
        ['wrong nonce', (c) => ({ ...c, nonce: 'nope' }), 401],
        ['expired', (c) => ({ ...c, exp: Math.floor(Date.now() / 1000) - 3600 }), 401]
      ];
      for (const [label, fn, status] of cases) {
        const res = await attempt(fn);
        assert.equal(res.status, status, label);
        assert.match(res.headers.get('content-type'), /text\/html/, label);
        assert.equal(res.headers.getSetCookie().some((c) => c.startsWith('ev_session=')), false, label);
      }

      // Google sign-in (owner_signin "both", the default): only the owner's verified email is accepted.
      const google = (c) => ({ ...c, amr: ['google'], email_verified: true, identities: [{ provider: 'google', id: '1' }] });
      const googleOwner = await attempt(google);
      assert.equal(googleOwner.status, 302, 'Google token with the owner email');
      assert.equal(googleOwner.headers.get('location'), '/studio');
      const googleOwnerUpper = await attempt((c) => ({ ...google(c), email: 'OWNER@example.COM' }));
      assert.equal(googleOwnerUpper.status, 302, 'owner email matches case-insensitively');
      const refused = [
        ['Google token with another email', (c) => ({ ...google(c), email: 'intruder@example.com' }), 403],
        ['Google token with the owner email, unverified', (c) => ({ ...google(c), email_verified: false }), 403],
        ['Google token without an email', (c) => ({ ...google(c), email: undefined }), 403],
        ['Google token with an empty email', (c) => ({ ...google(c), email: '' }), 403],
        ['Facebook token with the owner email, verified', (c) => ({ ...c, amr: ['facebook'], email_verified: true }), 403],
        ['Facebook and Google both named', (c) => ({ ...c, amr: ['google', 'facebook'], email_verified: true }), 403],
        ['Google and Cloud Directory both named', (c) => ({ ...c, amr: ['google', 'cloud_directory'], email_verified: true }), 403],
        ['SAML token with the owner email', (c) => ({ ...c, amr: ['saml'], email_verified: true }), 403],
        ['anonymous token', (c) => ({ ...c, amr: ['appid_anon'] }), 403],
        ['no amr at all, verified owner email', (c) => ({ ...c, amr: undefined, email_verified: true }), 403],
        ['empty amr, verified owner email', (c) => ({ ...c, amr: [], email_verified: true }), 403]
      ];
      for (const [label, fn, status] of refused) {
        const res = await attempt(fn);
        assert.equal(res.status, status, label);
        assert.equal(res.headers.getSetCookie().some((c) => c.startsWith('ev_session=')), false, label);
      }

      const forged = await attempt((c) => c, { key: rogueKey });
      assert.equal(forged.status, 401);

      const noCookie = await attempt((c) => c, { dropCookie: true });
      assert.equal(noCookie.status, 302, 'an expired sign-in starts a fresh one');
      assert.equal(noCookie.headers.get('location'), '/auth/login?retry=1');

      const badState = await attempt((c) => c, { tamperState: true });
      assert.equal(badState.status, 302);
      assert.equal(badState.headers.get('location'), '/auth/login?retry=1');
      assert.equal(badState.headers.getSetCookie().some((c) => c.startsWith('ev_session=')), false);

      // JWKS is cached across sign-ins
      assert.equal(jwksCalls, 1);

      // owner_signin = "password": Google tokens are refused even with the owner's verified email;
      // Cloud Directory still works. owner_signin = "google" keeps Cloud Directory as the fallback.
      const pwOnly = await startTestServer({ ...base, ownerSignin: 'password' }, { fetchImpl });
      const googleOnly = await startTestServer({ ...base, ownerSignin: 'google' }, { fetchImpl });
      try {
        target = pwOnly;
        const pwGoogle = await attempt(google);
        assert.equal(pwGoogle.status, 403);
        assert.match(await pwGoogle.text(), /email and password/);
        assert.equal((await attempt((c) => c)).status, 302);
        target = googleOnly;
        assert.equal((await attempt(google)).status, 302);
        assert.equal((await attempt((c) => c)).status, 302);
        assert.equal((await attempt((c) => ({ ...c, amr: ['facebook'], email_verified: true }))).status, 403);
      } finally {
        target = srv;
        await pwOnly.close();
        await googleOnly.close();
      }
    } finally {
      console.error = origError;
      await srv.close();
    }

    // App ID configured without ADMIN_EMAIL: refuse to start a login
    const noOwner = await startTestServer({ ...base, adminEmail: '' }, { fetchImpl });
    try {
      const res = await fetch(`${noOwner.baseUrl}/auth/login`, { redirect: 'manual' });
      assert.equal(res.status, 503);
      assert.match(await res.text(), /admin_email/);
    } finally {
      await noOwner.close();
    }
  });
});

// ---------------------------------------------------------------------------
// HTTP hardening
// ---------------------------------------------------------------------------

test('malformed Host / request targets never crash the server; internal errors are not leaked', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({ localDataDir: dir });
    try {
      const r1 = await rawHttp(srv.port, 'GET /healthz HTTP/1.1\r\nHost: [::bad%%%\r\nConnection: close\r\n\r\n');
      assert.match(r1, /^HTTP\/1\.1 (200|400)/);
      const r2 = await rawHttp(srv.port, 'GET /site/%E0%A4%A HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
      assert.match(r2, /^HTTP\/1\.1 400/);
      const r3 = await rawHttp(srv.port, 'GET http://other.example/healthz HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
      assert.match(r3, /^HTTP\/1\.1 200/);
      const r4 = await rawHttp(srv.port, 'GET /studio HTTP/1.1\r\nHost: \r\nX-Forwarded-Host: <script>\r\nConnection: close\r\n\r\n');
      assert.match(r4, /^HTTP\/1\.1 /);
      assert.equal((await fetch(`${srv.baseUrl}/healthz`)).status, 200);
    } finally {
      await srv.close();
    }

    const real = createStorage({ storageMode: 'local', localDataDir: dir });
    const broken = {
      ...real,
      getAllLiveFiles: async () => {
        throw new Error('COS GET failed: <Error><Code>AccessDenied</Code><Secret>leaky</Secret></Error>');
      }
    };
    const srv2 = await startTestServer({ localDataDir: dir }, { storage: broken });
    const origError = console.error;
    console.error = () => {};
    try {
      const res = await fetch(`${srv2.baseUrl}/api/site`);
      assert.equal(res.status, 500);
      const body = await res.json();
      assert.equal(body.error, 'Internal server error');
      const bad = await fetch(`${srv2.baseUrl}/api/site/file`, {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ path: '../etc/passwd', content: 'x' })
      });
      assert.equal(bad.status, 400);
    } finally {
      console.error = origError;
      await srv2.close();
    }
  });
});

test('CSRF: mutating /api requests need JSON content type and same-origin for cookie sessions', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({
      localDataDir: dir,
      bootstrapToken: 'csrf-boot-token',
      sessionSecret: 'csrf-secret',
      adminEmail: 'owner@example.com'
    });
    try {
      const cookie = await bootstrapLogin(srv.baseUrl, 'csrf-boot-token');
      const put = (headers) =>
        fetch(`${srv.baseUrl}/api/site/file`, {
          method: 'PUT',
          headers: { Cookie: cookie, ...headers },
          body: JSON.stringify({ path: 'index.html', content: '<p>x</p>' })
        });

      assert.equal((await put({ 'Content-Type': 'text/plain' })).status, 415);
      assert.equal((await put({ ...JSON_HEADERS, Origin: 'https://evil.example' })).status, 403);
      assert.equal((await put({ ...JSON_HEADERS, Origin: 'null' })).status, 403);
      assert.equal((await put({ ...JSON_HEADERS, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
      assert.equal((await put({ ...JSON_HEADERS, Origin: srv.baseUrl, 'Sec-Fetch-Site': 'same-origin' })).status, 200);

      const crossDelete = await fetch(`${srv.baseUrl}/api/site/file?path=x.html`, {
        method: 'DELETE',
        headers: { Cookie: cookie, Origin: 'https://evil.example' }
      });
      assert.equal(crossDelete.status, 403);

      // Bearer agent tokens are exempt from the Origin check but not from the content type
      const tok = await (
        await fetch(`${srv.baseUrl}/api/agent/tokens`, {
          method: 'POST',
          headers: { Cookie: cookie, ...JSON_HEADERS },
          body: JSON.stringify({ label: 'csrf', ttlDays: 7 })
        })
      ).json();
      const bearer = { Authorization: `Bearer ${tok.token}` };
      const agentPut = await fetch(`${srv.baseUrl}/api/site/file`, {
        method: 'PUT',
        headers: { ...bearer, ...JSON_HEADERS, Origin: 'https://evil.example' },
        body: JSON.stringify({ path: 'index.html', content: '<p>agent</p>' })
      });
      assert.equal(agentPut.status, 200);
      const agentText = await fetch(`${srv.baseUrl}/api/site/file`, {
        method: 'PUT',
        headers: { ...bearer, 'Content-Type': 'text/plain' },
        body: JSON.stringify({ path: 'index.html', content: '<p>agent</p>' })
      });
      assert.equal(agentText.status, 415);

      // MCP rejects cross-origin browsers even with a bearer token
      const mcpCross = await fetch(`${srv.baseUrl}/api/mcp`, {
        method: 'POST',
        headers: { ...bearer, ...JSON_HEADERS, Origin: 'https://evil.example' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
      });
      assert.equal(mcpCross.status, 403);

      // Logout is also same-origin only
      const crossLogout = await fetch(`${srv.baseUrl}/auth/logout`, {
        method: 'POST',
        headers: { Cookie: cookie, Origin: 'https://evil.example' }
      });
      assert.equal(crossLogout.status, 403);
      assert.equal((await fetch(`${srv.baseUrl}/api/site`, { headers: { Cookie: cookie } })).status, 200);
    } finally {
      await srv.close();
    }
  });
});

test('upload HTML & ZIP, clean URLs, sandboxed /site/*, rollback versions, and export HTML/ZIP', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({ localDataDir: dir });
    try {
      const htmlUpload = await fetch(`${srv.baseUrl}/api/site/upload`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          fileName: 'landing.html',
          dataBase64: Buffer.from('<!doctype html><html><body><h1>V1 HTML</h1></body></html>').toString('base64')
        })
      });
      assert.equal(htmlUpload.status, 200);

      const v1Res = await fetch(`${srv.baseUrl}/site/`);
      assert.equal(v1Res.status, 200);
      assert.equal(v1Res.headers.get('x-content-type-options'), 'nosniff');
      const csp = v1Res.headers.get('content-security-policy');
      assert.match(csp, /frame-ancestors 'self'/);
      assert.match(csp, /sandbox allow-scripts allow-forms allow-popups allow-modals/);
      assert.doesNotMatch(csp, /allow-same-origin/);
      assert.match(v1Res.headers.get('permissions-policy'), /microphone=\(\)/);
      assert.match((await fetch(`${srv.baseUrl}/studio`)).headers.get('permissions-policy'), /microphone=\(self\)/);
      assert.match(await v1Res.text(), /V1 HTML/);

      const bundleZip = createZip({
        'dist/index.html': '<!doctype html><html><head><link rel="stylesheet" href="app.css"></head><body><h1>V2 ZIP</h1></body></html>',
        'dist/app.css': 'body { background: #161616; }',
        'dist/about.html': '<h1>About page</h1>',
        'dist/docs/index.html': '<h1>Docs home</h1>',
        'dist/feed.xml': '<rss></rss>'
      });
      const zipUpload = await fetch(`${srv.baseUrl}/api/site/upload`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ fileName: 'dist.zip', dataBase64: bundleZip.toString('base64') })
      });
      assert.equal(zipUpload.status, 200);

      const cssRes = await fetch(`${srv.baseUrl}/site/app.css`);
      assert.equal(cssRes.status, 200);
      assert.match(cssRes.headers.get('content-type'), /text\/css/);

      // Clean URLs
      assert.match(await (await fetch(`${srv.baseUrl}/site/about`)).text(), /About page/);
      assert.match(await (await fetch(`${srv.baseUrl}/site/docs`)).text(), /Docs home/);
      assert.match(await (await fetch(`${srv.baseUrl}/site/docs/`)).text(), /Docs home/);
      assert.match(await (await fetch(`${srv.baseUrl}/site/%61bout`)).text(), /About page/);
      const xmlRes = await fetch(`${srv.baseUrl}/site/feed.xml`);
      assert.match(xmlRes.headers.get('content-type'), /application\/xml/);
      assert.equal((await fetch(`${srv.baseUrl}/site/missing`)).status, 404);
      assert.equal((await fetch(`${srv.baseUrl}/site/%E0%A4%A`)).status, 400);

      const expHtml = await fetch(`${srv.baseUrl}/api/site/export?format=html`);
      assert.match(await expHtml.text(), /V2 ZIP/);
      const expZip = await fetch(`${srv.baseUrl}/api/site/export?format=zip`);
      const unpacked = extractZip(Buffer.from(await expZip.arrayBuffer()));
      assert.equal(unpacked.get('app.css').toString('utf8'), 'body { background: #161616; }');

      const { versions } = await (await fetch(`${srv.baseUrl}/api/site/versions`)).json();
      assert.ok(versions.length >= 2);
      const v1Version = versions.find((v) => v.summary.includes('landing.html'));
      assert.ok(v1Version);

      const restoreRes = await fetch(`${srv.baseUrl}/api/site/versions/${v1Version.versionId}/restore`, {
        method: 'POST',
        headers: JSON_HEADERS
      });
      assert.equal(restoreRes.status, 200);
      assert.match(await (await fetch(`${srv.baseUrl}/site/`)).text(), /V1 HTML/);
      // Stale files from V2 are removed from live/
      assert.equal((await fetch(`${srv.baseUrl}/site/about`)).status, 404);
    } finally {
      await srv.close();
    }
  });
});

// ---------------------------------------------------------------------------
// IAM + watsonx
// ---------------------------------------------------------------------------

test('versions: who made each change, content hashes, pins outlive pruning, compare reads, single-file restore', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({
      localDataDir: dir,
      bootstrapToken: 'boot-secret-versions-7',
      sessionSecret: 'session-secret-versions-abc',
      adminEmail: 'owner@example.com'
    });
    try {
      const ownerCookie = await bootstrapLogin(srv.baseUrl, 'boot-secret-versions-7');
      const owner = { Cookie: ownerCookie, Origin: srv.baseUrl, ...JSON_HEADERS };
      const put = (p, content, extra = {}) =>
        fetch(`${srv.baseUrl}/api/site/file`, { method: 'PUT', headers: owner, body: JSON.stringify({ path: p, content, ...extra }) });
      const versions = async () => (await (await fetch(`${srv.baseUrl}/api/site/versions`, { headers: { Cookie: ownerCookie } })).json()).versions;

      assert.equal((await put('index.html', '<!doctype html><h1>One</h1>')).status, 200);
      assert.equal((await put('styles.css', 'h1{color:red}')).status, 200);
      assert.equal((await put('index.html', '<!doctype html><h1>Two</h1>', { via: 'ai', model: 'ibm/granite-4-h-small', summary: 'AI edit' })).status, 200);

      let list = await versions();
      assert.deepEqual(list[0].actor, { kind: 'ai', name: 'ibm/granite-4-h-small' });
      assert.deepEqual(list[1].actor, { kind: 'owner' });
      const cssVersion = list[1];

      // The version manifest carries content hashes; a version's text file can be read for comparing.
      const v = (await (await fetch(`${srv.baseUrl}/api/site/versions/${cssVersion.versionId}`, { headers: { Cookie: ownerCookie } })).json()).version;
      const idx = v.files.find((f) => f.path === 'index.html');
      assert.match(idx.sha, /^[0-9a-f]{64}$/);
      const fileRes = await fetch(`${srv.baseUrl}/api/site/versions/${cssVersion.versionId}/file?path=index.html`, { headers: { Cookie: ownerCookie } });
      assert.equal((await fileRes.json()).content, '<!doctype html><h1>One</h1>');
      assert.equal((await fetch(`${srv.baseUrl}/api/site/versions/${cssVersion.versionId}/file?path=nope.html`, { headers: { Cookie: ownerCookie } })).status, 404);
      assert.equal((await fetch(`${srv.baseUrl}/api/site/versions/..%2Fx/file?path=index.html`, { headers: { Cookie: ownerCookie } })).status, 404);

      // Restore one file: index.html goes back, styles.css (added later) stays.
      const restoreFile = await fetch(`${srv.baseUrl}/api/site/versions/${cssVersion.versionId}/restore`, {
        method: 'POST',
        headers: owner,
        body: JSON.stringify({ path: 'index.html' })
      });
      assert.equal(restoreFile.status, 200);
      const site = await (await fetch(`${srv.baseUrl}/api/site`, { headers: { Cookie: ownerCookie } })).json();
      assert.equal(site.contents['index.html'], '<!doctype html><h1>One</h1>');
      assert.equal(site.contents['styles.css'], 'h1{color:red}');
      list = await versions();
      assert.match(list[0].summary, /^Restored index\.html from /);

      // Pins survive pruning past 15; unpinned old versions don't. Pins are capped.
      const pinRes = await fetch(`${srv.baseUrl}/api/site/versions/${cssVersion.versionId}/pin`, { method: 'POST', headers: owner, body: JSON.stringify({ pinned: true }) });
      assert.equal(pinRes.status, 200);
      const unpinnedOld = list[list.length - 1].versionId;
      for (let i = 0; i < 16; i += 1) assert.equal((await put('notes.txt', `edit ${i}`)).status, 200);
      list = await versions();
      assert.ok(list.some((x) => x.versionId === cssVersion.versionId && x.pinned));
      assert.ok(!list.some((x) => x.versionId === unpinnedOld));
      assert.equal(list.filter((x) => !x.pinned).length, 15);
      // The pinned version's files are still there to restore.
      assert.equal((await fetch(`${srv.baseUrl}/api/site/versions/${cssVersion.versionId}/file?path=styles.css`, { headers: { Cookie: ownerCookie } })).status, 200);
      const unpinnable = list.filter((x) => !x.pinned).slice(0, 10);
      for (const x of unpinnable.slice(0, 9)) {
        assert.equal((await fetch(`${srv.baseUrl}/api/site/versions/${x.versionId}/pin`, { method: 'POST', headers: owner, body: '{"pinned":true}' })).status, 200);
      }
      const overCap = await fetch(`${srv.baseUrl}/api/site/versions/${unpinnable[9].versionId}/pin`, { method: 'POST', headers: owner, body: '{"pinned":true}' });
      assert.equal(overCap.status, 409);
      assert.match((await overCap.json()).error, /up to 10/);

      // An agent's changes are recorded under its token label; agents can't pass themselves off as the AI.
      const tok = await (await fetch(`${srv.baseUrl}/api/agent/tokens`, { method: 'POST', headers: owner, body: JSON.stringify({ label: 'Cursor IDE', ttlDays: 7 }) })).json();
      const agentPut = await fetch(`${srv.baseUrl}/api/site/file`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${tok.token}`, ...JSON_HEADERS },
        body: JSON.stringify({ path: 'agent.txt', content: 'hi', via: 'ai', model: 'fake' })
      });
      assert.equal(agentPut.status, 200);
      assert.deepEqual((await versions())[0].actor, { kind: 'agent', name: 'Cursor IDE' });
    } finally {
      await srv.close();
    }
  });
});

test('PUT /api/site/file: optional baseSha saves only over the file that was read; without it nothing changes', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({ localDataDir: dir });
    try {
      const url = `${srv.baseUrl}/api/site/file`;
      const put = (body) => fetch(url, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ path: 'about.html', ...body }) });
      const read = async () => {
        const res = await fetch(`${url}?path=about.html`);
        return { text: await res.text(), sha: res.headers.get('x-content-sha256') };
      };
      assert.equal((await put({ content: 'a'.repeat(3), baseSha: 'nonsense' })).status, 400);
      assert.equal((await put({ content: 'one', baseSha: null })).status, 200, 'null: the file must not exist yet');
      assert.equal((await put({ content: 'other', baseSha: null })).status, 409);
      const first = await read();
      assert.match(first.sha, /^[0-9a-f]{64}$/);
      assert.equal((await put({ content: 'two', baseSha: first.sha })).status, 200);
      const stale = await put({ content: 'three', baseSha: first.sha });
      assert.equal(stale.status, 409);
      assert.equal((await stale.json()).code, 'file_changed');
      assert.equal((await read()).text, 'two');
      // Two saves from the same starting point at once: one wins, one is told.
      const { sha } = await read();
      const both = await Promise.all([put({ content: 'x', baseSha: sha }), put({ content: 'y', baseSha: sha })]);
      assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
      assert.equal((await put({ content: 'always' })).status, 200, 'callers that send no baseSha always save');
      assert.equal((await read()).text, 'always');
    } finally {
      await srv.close();
    }
  });
});

test('PUT /api/site/files: several files in one version, or none of them', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({ localDataDir: dir, designSystem: 'carbon', designEnforcement: 'enforce' });
    try {
      const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
      const put = (files, extra) => fetch(`${srv.baseUrl}/api/site/files`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ files, ...extra }) });
      const read = async (p) => { const r = await fetch(`${srv.baseUrl}/api/site/file?path=${p}`); return r.ok ? r.text() : null; };
      const versions = async () => (await (await fetch(`${srv.baseUrl}/api/site/versions`)).json()).versions;
      for (const bad of [undefined, [], [{ path: 'a.txt' }], [{ path: '', content: 'x' }], [{ path: 'a.txt', content: 'x', baseSha: 'no' }], [{ path: 'a.txt', content: 'x' }, { path: './a.txt', content: 'y' }], [{ path: 'index.html', content: null }]]) {
        assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
      }
      const before = (await versions()).length;
      const saved = await put([{ path: 'a.txt', content: 'one', baseSha: null }, { path: 'team/b.txt', content: 'two', baseSha: null }], { summary: 'Both', via: 'ai', model: 'm' });
      assert.equal(saved.status, 200);
      const list = await versions();
      assert.deepEqual([list.length, list[0].summary, list[0].actor], [before + 1, 'Both', { kind: 'ai', name: 'm' }]);
      // One of them changed: neither is saved.
      const stale = await put([{ path: 'a.txt', content: 'new', baseSha: sha('one') }, { path: 'team/b.txt', content: 'new', baseSha: sha('old') }]);
      assert.deepEqual([stale.status, (await stale.json()).code], [409, 'file_changed']);
      // One page fails the Carbon check: nothing is saved.
      const refused = await put([{ path: 'a.txt', content: 'new' }, { path: 'bad.html', content: '<!doctype html><html lang="en"><head><title>x</title></head><body><button>x</button></body></html>' }]);
      assert.equal(refused.status, 422);
      assert.ok((await refused.json()).designReport.errors > 0);
      assert.deepEqual([await read('a.txt'), await read('team/b.txt'), await read('bad.html')], ['one', 'two', null]);
      // Deleted, with another change.
      assert.equal((await put([{ path: 'a.txt', content: null, baseSha: sha('one') }, { path: 'team/b.txt', content: 'three', baseSha: sha('two') }])).status, 200);
      assert.deepEqual([await read('a.txt'), await read('team/b.txt'), (await versions()).length], [null, 'three', before + 2]);
    } finally {
      await srv.close();
    }
  });
});

test('watsonx.ai /api/vibe with a shared part: only that piece is sent and counted, and a broken answer changes nothing', async () => {
  await withTempDir(async (dir) => {
    const crPath = path.join(dir, 'cr-token');
    await fs.writeFile(crPath, 'mock-cr-jwt', 'utf8');
    const asked = [];
    let reply;
    const start = (extra = {}) => startTestServer({
      localDataDir: dir, trustedProfileId: 'Profile-wx', crTokenPath: crPath, watsonxEnabled: true, watsonxMock: false,
      watsonxUrl: 'https://us-south.ml.cloud.ibm.com', watsonxProjectId: 'wx-proj-123', watsonxMonthlyTokenLimit: 300000, ...extra
    }, {
      fetchImpl: async (url, init) => {
        if (url === 'https://iam.cloud.ibm.com/identity/token') return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
        const { messages } = JSON.parse(init.body);
        asked.push(messages);
        return new Response(JSON.stringify({ choices: [{ message: { content: reply(messages) } }] })); // no usage: the app's own estimate counts
      }
    });
    const nav = '<nav>\n  <a href="index.html" aria-current="page">Home</a>\n  <script>menu("long script")</script>\n</nav>';
    const page = `<!doctype html><html lang="en"><head><title>Home</title></head><body>\n${nav}\n<main>${'<p>Long page text.</p>\n'.repeat(400)}</main></body></html>`;
    const at = page.indexOf(nav);
    const part = { kind: 'menu', from: at, to: at + nav.length, pages: 5, sitePages: [{ path: 'index.html', title: 'Home' }, { path: 'pricing.html', title: 'Pricing\nplans' }] };
    const srv = await start();
    const vibe = (body, of = srv) => fetch(`${of.baseUrl}/api/vibe`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ prompt: 'Add Pricing to the menu', filePath: 'index.html', fileContent: page, part, ...body }) });
    const used = async () => (await (await fetch(`${srv.baseUrl}/api/posture`)).json()).watsonx.usage.totalTokens;
    const piece = (m) => /```\n([\s\S]*?)\n```/.exec(m[1].content)[1];
    try {
      const link = '<a href="pricing.html">Pricing</a>\n';
      reply = (m) => `Added Pricing.\n\`\`\`html\n${piece(m).replace('</nav>', `${link}</nav>`)}\n\`\`\``;
      const res = await (await vibe({})).json();
      assert.equal(res.code, nav.replace('</nav>', `${link}</nav>`), 'the whole piece, with its script');
      assert.equal(res.summary, 'Added Pricing.');
      const sent = asked[0].map((m) => m.content).join('\n');
      assert.doesNotMatch(sent, /Long page text|long script/);
      assert.match(sent, /menu \(<nav>\) that 5 of its pages share[\s\S]*Pages on this site: index\.html \(Home\), pricing\.html \(Pricing plans\)[\s\S]*Requested change: Add Pricing/);
      const small = await used();
      assert.equal(small, res.usage.totalTokens);
      assert.ok(small < 900, `${small} tokens`);
      reply = (m) => `Added.\n\`\`\`html\n${piece(m)}<!-- x -->\n\`\`\``;
      assert.equal((await vibe({ part: undefined })).status, 200);
      assert.ok(await used() - small > 5 * small, 'a whole page costs many times as much');

      // Without a code fence, and with words around it.
      reply = (m) => `Added Pricing.\n${piece(m).replace('</nav>', `${link}</nav>`)}\nAnything else?`;
      assert.equal((await (await vibe({})).json()).code, nav.replace('</nav>', `${link}</nav>`));
      for (const [why, answer] of Object.entries({
        'not closed': (m) => piece(m).replace('</nav>', ''),
        'script gone': (m) => piece(m).replace(/<script.*?<\/script>/, ''),
        'a whole page': (m) => `<!doctype html><html><body>${piece(m)}</body></html>`,
        'unbalanced': (m) => piece(m).replace('</a>', ''),
        'a script added': (m) => piece(m).replace('</nav>', '<script src="https://cdn.example/x.js"></script></nav>'),
        'a made-up stand-in': (m) => piece(m).replace('</nav>', '<img src="data:keep-9" alt=""></nav>')
      })) {
        reply = (m) => `Done.\n\`\`\`html\n${answer(m)}\n\`\`\``;
        const broken = await vibe({});
        assert.equal(broken.status, 502, why);
        assert.match((await broken.json()).error, /menu that .* can't be used: .*Nothing was changed/, why);
      }
      for (const bad of [{ ...part, from: 0 }, { ...part, to: 5 }, { ...part, kind: 'toString' }, {}]) assert.equal((await vibe({ part: bad })).status, 400, JSON.stringify(bad));
    } finally {
      await srv.close();
    }

    // Carbon: the piece is checked in its page, and only its own errors are sent back for repair.
    const carbon = await start({ designSystem: 'carbon', designEnforcement: 'enforce', localDataDir: path.join(dir, 'carbon') });
    try {
      const html = (await (await fetch(`${carbon.baseUrl}/api/carbon/templates/shell-dashboard`)).json()).html.replace('<h1', '<button>old trouble</button><h1');
      const header = /<cds-header-nav [\s\S]*?<\/cds-header-nav>/.exec(html)[0];
      const from = html.indexOf(header);
      const item = (tag) => `<${tag} href="pricing">Pricing</${tag}>`;
      asked.length = 0;
      reply = (m) => `Added.\n\`\`\`html\n${header.replace('</cds-header-nav>', `${item(m.length > 2 ? 'cds-header-nav-item' : 'cds-header-nav-thing')}</cds-header-nav>`)}\n\`\`\``;
      const res = await (await vibe({ fileContent: html, part: { ...part, from, to: from + header.length } }, carbon)).json();
      assert.deepEqual([asked.length, res.carbon.repaired, res.designReport.errors], [2, true, 0]);
      assert.match(res.code, /<cds-header-nav-item href="pricing">/);
      assert.match(asked[1][3].content, /line 5: .*cds-header-nav-thing/, 'counted from the start of the piece');
      assert.doesNotMatch(asked[1][3].content, /<button>/);
      assert.doesNotMatch(asked[0].map((m) => m.content).join(''), /old trouble/);
      // "Fix the errors" when they are elsewhere in the page: nothing is sent, and no tokens go.
      const usage = async () => (await (await fetch(`${carbon.baseUrl}/api/posture`)).json()).watsonx.usage.totalTokens;
      const before = await usage();
      const elsewhere = await vibe({ prompt: 'Fix the errors', fileContent: html, part: { ...part, from, to: from + header.length }, problems: [{ severity: 'error', line: 40, message: 'old trouble' }] }, carbon);
      assert.equal(elsewhere.status, 422);
      assert.match((await elsewhere.json()).error, /aren't in the menu, so nothing was sent/);
      assert.deepEqual([asked.length, await usage()], [2, before]);
    } finally {
      await carbon.close();
    }
  });
});

test('a save with baseSha that is refused never goes live, also when two instances save at once (Object Storage)', async () => {
  const objects = new Map();
  const etagOf = (buf) => `"${crypto.createHash('md5').update(buf).digest('hex')}"`;
  let before = async () => {}; // runs just ahead of a write
  const puts = [];
  const cos = async (url, init) => {
    const u = new URL(url);
    const key = decodeURIComponent(u.pathname).replace(/^\/bucket\/?/, '');
    if (init.method === 'GET' && !key) {
      const keys = [...objects.keys()].filter((k) => k.startsWith(u.searchParams.get('prefix')));
      return new Response(`<R>${keys.map((k) => `<Key>${k}</Key>`).join('')}</R>`);
    }
    if (init.method === 'GET') return objects.has(key) ? new Response(objects.get(key), { headers: { ETag: etagOf(objects.get(key)) } }) : new Response('', { status: 404 });
    if (init.method === 'DELETE') { objects.delete(key); return new Response(null, { status: 204 }); }
    await before(key);
    const now = objects.get(key);
    const match = init.headers['If-Match'];
    puts.push({ key, match, none: init.headers['If-None-Match'] });
    if ((match && (!now || etagOf(now) !== match)) || (init.headers['If-None-Match'] && now)) return new Response('', { status: 412 });
    objects.set(key, Buffer.from(init.body));
    return new Response('', { headers: { ETag: etagOf(objects.get(key)) } });
  };
  const instance = () => createStorage({ storageMode: 'cos', cosBucket: 'bucket', cosEndpoint: 'https://cos.example', initialHtml: '' }, { iamClient: { getAccessToken: async () => 't' }, fetchImpl: cos });
  const [a, b] = [instance(), instance()];
  const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
  const live = (p) => objects.get(`live/${p}`)?.toString() ?? null;
  const once = (key, act) => { before = async (k) => { if (k === key) { before = async () => {}; await act(); } }; };
  const refused = (p) => assert.rejects(p, (err) => err.statusCode === 409);
  await a.updateSingleFile('about.html', 'one');
  await a.updateSingleFile('styles.css', 'css');

  // Alone: only the one live file is written, and only over what was read.
  puts.length = 0;
  await a.updateSingleFile('about.html', 'two', '', { baseSha: sha('one') });
  assert.equal(live('about.html'), 'two');
  assert.deepEqual(puts.filter((p) => p.key.startsWith('live/')), [{ key: 'live/about.html', match: etagOf(Buffer.from('one')), none: undefined }]);

  // The other instance saves the same file just ahead of this one's commit.
  once('_meta/manifest.json', () => b.updateSingleFile('about.html', 'theirs'));
  await refused(a.updateSingleFile('about.html', 'mine', '', { baseSha: sha('two') }));
  assert.equal(live('about.html'), 'theirs');

  // The other instance saves another file just ahead of the commit: nothing of this one goes live.
  once('_meta/manifest.json', () => b.updateSingleFile('styles.css', 'their css', '', { baseSha: sha('css') }));
  await refused(a.updateSingleFile('about.html', 'mine', '', { baseSha: sha('theirs') }));
  assert.deepEqual([live('about.html'), live('styles.css')], ['theirs', 'their css']);
  once('_meta/manifest.json', () => b.updateSingleFile('styles.css', 'css 3', '', { baseSha: sha('their css') }));
  await refused(a.updateSingleFile('new.html', 'mine', '', { baseSha: null }));
  assert.equal(live('new.html'), null);

  // Several files: one is refused, so none goes live.
  puts.length = 0;
  const both = (css) => a.updateFiles([{ path: 'about.html', content: 'mine', baseSha: sha('theirs') }, { path: 'styles.css', content: 'mine', baseSha: sha(css) }], '');
  once('_meta/manifest.json', () => b.updateSingleFile('styles.css', 'css 4', '', { baseSha: sha('css 3') }));
  await refused(both('css 3'));
  assert.deepEqual(puts.filter((p) => p.key.startsWith('live/')).map((p) => p.key), ['live/styles.css'], 'only theirs was written');
  assert.deepEqual([live('about.html'), live('styles.css')], ['theirs', 'css 4']);
  once('_meta/manifest.json', () => b.updateSingleFile('other.css', 'x', '', { baseSha: null }));
  await refused(both('css 4'));
  assert.deepEqual([live('about.html'), live('styles.css')], ['theirs', 'css 4']);
  await b.deleteSingleFile('other.css');

  // A deleted file whose object stayed behind: what can be read can be saved over.
  objects.set('live/old.html', Buffer.from('left over'));
  await a.updateSingleFile('old.html', 'new', '', { baseSha: sha('left over') });
  assert.equal(live('old.html'), 'new');

  // The other instance saves once this one is committed, while it goes live: both are in History, the last one is live.
  once('live/about.html', () => b.updateSingleFile('about.html', 'after'));
  const first = await a.updateSingleFile('about.html', 'before', '', { baseSha: sha('theirs') });
  assert.equal(live('about.html'), 'after');
  assert.deepEqual((await a.listVersions()).slice(0, 2).map((v) => v.versionId === first.versionId), [false, true]);

  // Without baseSha too, only what changed is written, and only over what was there.
  puts.length = 0;
  await a.updateSingleFile('about.html', 'always');
  assert.deepEqual(puts.filter((p) => p.key.startsWith('live/')).map((p) => [p.key, p.match]), [['live/about.html', etagOf(Buffer.from('after'))]]);
});

test('a save of several files that storage breaks off at any step changes nothing or is finished, and the next save is safe', async (t) => {
  t.mock.method(console, 'error', () => {}); // the failures are made up
  const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
  const etagOf = (buf) => `"${crypto.createHash('md5').update(buf).digest('hex')}"`;
  const config = { storageMode: 'local', localDataDir: '', initialHtml: '' };
  const start = { 'about.html': 'about 1', 'team/index.html': 'team 1', 'gone.html': 'gone 1' };
  const next = { 'about.html': 'about 2 styles.css', 'team/index.html': 'team 2 styles.css', 'styles.css': 'css', 'gone.html': null };

  /** `fail(op, key, n)`: '' to go through, 'before' to fail, 'after' to do it and lose the answer. n counts writes since `arm`. */
  async function run({ guarded, fail, restart }) {
    const objects = new Map();
    let armed = null;
    let n = 0;
    const step = async (op, key, act) => {
      const how = armed && op !== 'read' ? armed(op, key, (n += 1)) : armed ? armed(op, key, n) : '';
      if (how === 'before') throw new Error(`no ${op} ${key}`);
      const out = await act();
      if (how === 'after') throw new Error(`lost ${op} ${key}`);
      return out;
    };
    const backend = {
      getObject: async (k) => (await backend.getObjectWithEtag(k))?.body ?? null,
      getObjectWithEtag: (k) => step('read', k, async () => (objects.has(k) ? { body: objects.get(k), etag: etagOf(objects.get(k)) } : null)),
      putObject: (k, body, _type, { ifMatch, ifNoneMatch } = {}) => step('put', k, async () => {
        const now = objects.get(k);
        if ((ifMatch && (!now || etagOf(now) !== ifMatch)) || (ifNoneMatch && now)) throw Object.assign(new Error('conflict'), { statusCode: 409 });
        objects.set(k, Buffer.from(body));
        return { etag: etagOf(objects.get(k)) };
      }),
      deleteObject: (k) => step('delete', k, async () => { objects.delete(k); }),
      listKeys: (prefix) => step('read', prefix, async () => [...objects.keys()].filter((k) => k.startsWith(prefix)).sort())
    };
    let storage = createStorage(config, { backend });
    await storage.updateFiles(Object.entries(start).map(([path, content]) => ({ path, content })), 'Start');
    armed = fail;
    const list = Object.entries(next).map(([path, content]) => ({ path, content, ...(guarded ? { baseSha: start[path] ? sha(start[path]) : null } : {}) }));
    const error = await storage.updateFiles(list, 'Change').then(() => null, (err) => err);
    const writes = n;
    armed = null;
    if (restart) storage = createStorage(config, { backend });
    const live = async () => Object.fromEntries(await Promise.all(['about.html', 'team/index.html', 'gone.html', 'styles.css'].map(async (p) => [p, (await storage.getLiveFile(p))?.toString() ?? null])));
    const shown = await live();
    await storage.updateSingleFile('other.html', 'other', '', { baseSha: null });
    return { error, writes, shown, later: await live(), objects, storage };
  }
  const old = { ...start, 'styles.css': null };
  const is = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

  const { writes } = await run({ guarded: true, fail: () => '' });
  assert.ok(writes > 10, `${writes} writes`);
  let unchanged = 0;
  let finished = 0;
  for (const guarded of [true, false]) for (const restart of [false, true]) for (let at = 1; at <= writes; at += 1) {
    for (const [why, fail] of Object.entries({
      once: (op, _, n) => (op !== 'read' && n === at ? 'before' : ''),
      'answer lost': (op, _, n) => (op !== 'read' && n === at ? 'after' : ''),
      'storage gone from then on': (op, _, n) => (n >= at ? 'before' : ''),
      'answer lost, then storage gone': (op, _, n) => (n > at || (n === at && op === 'read') ? 'before' : n === at ? 'after' : '')
    })) {
      const name = `write ${at}, ${why}${guarded ? '' : ', no baseSha'}${restart ? ', restarted' : ''}`;
      const { error, shown, later, objects, storage } = await run({ guarded, fail, restart });
      const now = is(later, next);
      assert.ok(now || is(later, old), `${name}: all or none ${JSON.stringify(later)}`);
      assert.deepEqual(shown, later, `${name}: the next save changes nothing else`);
      if (!error) assert.ok(now, `${name}: said to be saved`);
      now ? (finished += 1) : (unchanged += 1);
      // What's live is the current version, and every file it names is the one in History.
      const manifest = await storage.getManifest();
      for (const f of manifest.files) assert.equal(sha(objects.get(`live/${f.path}`)), f.sha, `${name}: ${f.path}`);
      assert.equal([...objects.keys()].filter((k) => k.startsWith('live/')).length, manifest.files.length, `${name}: nothing left over`);
      assert.equal(JSON.parse(objects.get('_meta/live.json')).versionId, manifest.versionId, name);
      if (error?.code === 'saved_not_live') assert.ok(now, `${name}: said to be a new version`);
      const versions = await storage.listVersions();
      assert.equal(versions[0].versionId, manifest.versionId, name);
      assert.equal(versions.some((v) => v.summary === 'Change'), now, `${name}: in History only if it's live`);
    }
  }
  assert.ok(unchanged && finished);
});

test('IAM Trusted Profile CR-token exchange: caching, deduped refresh, startup retry', async () => {
  await withTempDir(async (dir) => {
    const crPath = path.join(dir, 'cr-token');
    await fs.writeFile(crPath, 'mock-code-engine-cr-jwt', 'utf8');

    let iamCalls = 0;
    const mockFetch = async (url, init) => {
      iamCalls += 1;
      assert.equal(url, 'https://iam.cloud.ibm.com/identity/token');
      assert.match(init.body, /grant_type=urn%3Aibm%3Aparams%3Aoauth%3Agrant-type%3Acr-token/);
      assert.match(init.body, /cr_token=mock-code-engine-cr-jwt/);
      assert.match(init.body, /profile_id=Profile-123/);
      await new Promise((r) => setTimeout(r, 10));
      return new Response(JSON.stringify({ access_token: 'iam-bearer-abc', expires_in: 3600 }), { status: 200 });
    };
    const cfg = { iamUrl: 'https://iam.cloud.ibm.com', trustedProfileId: 'Profile-123', crTokenPath: crPath, iamApiKey: '' };

    const iam = createIamClient(cfg, { fetchImpl: mockFetch, now: () => 1_700_000_000_000 });
    assert.equal(await iam.isTrustedProfileReady(), true);
    const tokens = await Promise.all([1, 2, 3, 4, 5].map(() => iam.getAccessToken()));
    assert.deepEqual(new Set(tokens), new Set(['iam-bearer-abc']));
    assert.equal(await iam.getAccessToken(), 'iam-bearer-abc');
    assert.equal(iamCalls, 1);
    assert.equal(iam.getAuthMethod(), 'trusted-profile-cr-token');

    // Trusted-profile link not ready yet: first exchanges fail, then succeed (retry with backoff)
    let attempts = 0;
    const sleeps = [];
    const flaky = async () => {
      attempts += 1;
      if (attempts < 3) return new Response('{"errorMessage":"profile link missing"}', { status: 400 });
      return new Response(JSON.stringify({ access_token: 'late-token', expires_in: 3600 }), { status: 200 });
    };
    const origError = console.error;
    console.error = () => {};
    try {
      const iam2 = createIamClient(cfg, { fetchImpl: flaky, sleep: async (ms) => sleeps.push(ms) });
      assert.equal(await iam2.getAccessToken(), 'late-token');
      assert.equal(attempts, 3);
      assert.deepEqual(sleeps, [1000, 2000]);

      // Gives up after ~30 s with a plain-English, non-leaky error
      const iam3 = createIamClient(cfg, {
        fetchImpl: async () => new Response('secret-iam-body', { status: 400 }),
        sleep: async () => {}
      });
      await assert.rejects(iam3.getAccessToken(), (err) => err.statusCode === 503 && !/secret-iam-body/.test(err.message));
    } finally {
      console.error = origError;
    }
  });
});

test('model replies: prose and an unclosed fence never end up in the page; cut-off replies are detected', () => {
  const page = '<!doctype html><html><body><h1>New</h1></body></html>';
  const current = '<!doctype html><html><body><h1>Old</h1></body></html>';

  // Closed fence
  const closed = extractCodeFromReply(`Here you go:\n\`\`\`html\n${page}\n\`\`\`\nDone.`, current);
  assert.equal(closed.code, page);
  assert.match(closed.summary, /Here you go/);

  // The live bug: prose, an opening fence, a complete page, and no closing fence
  const unclosed = extractCodeFromReply(`Here is the updated HTML file with a sticky header: \`\`\`html\n${page}`, current);
  assert.equal(unclosed.code, page);
  assert.doesNotMatch(unclosed.code, /Here is|```/);
  assert.match(unclosed.summary, /sticky header/);

  // Prose in front of a bare document
  const bare = extractCodeFromReply(`Updated the heading.\n${page}`, current);
  assert.equal(bare.code, page);
  assert.equal(bare.summary, 'Updated the heading.');

  // No code at all: the file is left alone
  assert.equal(extractCodeFromReply('I cannot do that.', current).code, current);
  // A label some models put in front of what they did isn't shown.
  const says = (said) => extractCodeFromReply(`${said}\n\`\`\`html\n${page}\n\`\`\``, current).summary;
  assert.equal(says('Here is a brief 1-sentence summary of the change: The headline has been changed to "Hello".'), 'The headline has been changed to "Hello".');
  for (const label of ['Summary:', '**Summary:**', '**Summary of changes**:', 'Here’s a short summary of the changes:\n\n', 'One-sentence summary:']) assert.equal(says(`${label} made it blue.`), 'Made it blue.', label);
  assert.equal(says('The summary: rewritten to be shorter.'), 'The summary: rewritten to be shorter.', 'about a summary on the page');
  assert.equal(says('Summary: index.html has a footer.'), 'index.html has a footer.', 'file names keep their case');
  assert.equal(says('Here is a brief summary of the change:'), 'Applied the watsonx.ai code update.', 'nothing but the label');
  for (const kept of ['Added a summary: three bullets above the fold.', 'Summary cards now stack on phones.']) assert.equal(says(kept), kept);

  // Truncation
  assert.equal(looksTruncated(page, current, 'length'), true);
  assert.equal(looksTruncated('<!doctype html><html><body><h1>Cut', current, 'stop'), true);
  assert.equal(looksTruncated(page, current, 'stop'), false);
  assert.equal(looksTruncated('h1{color:red}', 'body{}', 'stop'), false);
});

test('AI reference files: text only, at most 5 and 60 KB together, names and fences neutralised', () => {
  assert.deepEqual(normalizeAttachments(undefined), []);
  const refs = normalizeAttachments([{ name: 'brand\n.md', content: 'Use ```blue``` everywhere' }]);
  assert.equal(refs[0].name, 'brand.md');
  assert.doesNotMatch(refs[0].content, /```/);
  assert.throws(() => normalizeAttachments('x'), /list/);
  assert.throws(() => normalizeAttachments([{ name: 'a.png' }]), /text content/);
  assert.throws(() => normalizeAttachments(Array.from({ length: 6 }, () => ({ name: 'a.txt', content: 'a' }))), /at most 5/);
  assert.throws(() => normalizeAttachments([{ name: 'big.txt', content: 'x'.repeat(MAX_REFERENCE_BYTES + 1) }]), /too large/);
});

test('watsonx.ai: a reply cut off at the output limit is continued and joined; endless replies are refused', async () => {
  assert.equal(joinContinuation('<section><p>Hello wor', '```html\n<section><p>Hello world</p>'), '<section><p>Hello world</p>');
  assert.equal(joinContinuation('abc', 'def'), 'abcdef');
  await withTempDir(async (dir) => {
    const crPath = path.join(dir, 'cr-token');
    await fs.writeFile(crPath, 'mock-cr-jwt', 'utf8');
    const parts = [];
    let mode = 'finishes';
    const page1 = '<!doctype html>\n<html><body>\n<h1>Carbon dark landing</h1>\n<section class="features">';
    const page2 = '\n<div>Feature</div>\n</section>\n</body></html>\n```';
    const mockFetch = async (url, init) => {
      if (url === 'https://iam.cloud.ibm.com/identity/token') {
        return new Response(JSON.stringify({ access_token: 'wx-iam-token', expires_in: 3600 }), { status: 200 });
      }
      if (url.startsWith('https://us-south.ml.cloud.ibm.com/ml/v1/text/chat')) {
        const body = JSON.parse(init.body);
        parts.push(body.messages.length);
        const cont = body.messages.length > 2;
        const finished = mode === 'finishes' && cont;
        const content = !cont ? `New landing page:\n\`\`\`html\n${page1}` : mode === 'finishes' ? page2 : '\n<div>more</div>';
        return new Response(
          JSON.stringify({ choices: [{ message: { content }, finish_reason: finished ? 'stop' : 'length' }], usage: { prompt_tokens: 10, completion_tokens: 10 } }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };
    const origError = console.error;
    console.error = () => {};
    const srv = await startTestServer(
      {
        localDataDir: dir,
        trustedProfileId: 'Profile-wx',
        crTokenPath: crPath,
        watsonxEnabled: true,
        watsonxMock: false,
        watsonxUrl: 'https://us-south.ml.cloud.ibm.com',
        watsonxProjectId: 'wx-proj-123',
        watsonxMonthlyTokenLimit: 100000
      },
      { fetchImpl: mockFetch }
    );
    const vibe = (body) => fetch(`${srv.baseUrl}/api/vibe`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
    const current = '<!doctype html>\n<html><body><h1>Old</h1></body></html>';
    try {
      const ok = await vibe({ prompt: 'Carbon dark landing', filePath: 'index.html', fileContent: current });
      assert.equal(ok.status, 200);
      const data = await ok.json();
      assert.equal(data.code, `${page1}${page2.replace(/\n```$/, '')}`);
      assert.deepEqual(parts, [2, 4]);

      mode = 'never';
      parts.length = 0;
      const cut = await vibe({ prompt: 'Carbon dark landing', filePath: 'index.html', fileContent: current });
      assert.equal(cut.status, 502);
      assert.match((await cut.json()).error, /after 3 tries/);
      assert.deepEqual(parts, [2, 4, 4]);
    } finally {
      console.error = origError;
      await srv.close();
    }
  });
});

test('watsonx.ai: a withdrawn model (404) switches once to the best model the region offers, and stays switched', async () => {
  await withTempDir(async (dir) => {
    const crPath = path.join(dir, 'cr-token');
    await fs.writeFile(crPath, 'mock-cr-jwt', 'utf8');
    const chatModels = [];
    let specCalls = 0;
    const mockFetch = async (url, init) => {
      if (url === 'https://iam.cloud.ibm.com/identity/token') {
        return new Response(JSON.stringify({ access_token: 'wx-iam-token', expires_in: 3600 }), { status: 200 });
      }
      if (url.startsWith('https://jp-tok.ml.cloud.ibm.com/ml/v1/foundation_model_specs')) {
        specCalls += 1;
        assert.match(url, /filters=function_text_chat/);
        return new Response(JSON.stringify({ resources: [{ model_id: 'meta-llama/llama-3-3-70b-instruct' }, { model_id: 'other/model' }] }), { status: 200 });
      }
      if (url.startsWith('https://jp-tok.ml.cloud.ibm.com/ml/v1/text/chat')) {
        const { model_id: model } = JSON.parse(init.body);
        chatModels.push(model);
        if (model === 'ibm/granite-4-h-small') {
          return new Response('{"errors":[{"code":"model_not_supported"}]}', { status: 404 });
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '```html\n<h1>Hi</h1>\n```' } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };
    const origError = console.error;
    console.error = () => {};
    const srv = await startTestServer(
      {
        localDataDir: dir,
        trustedProfileId: 'Profile-wx',
        crTokenPath: crPath,
        watsonxEnabled: true,
        watsonxMock: false,
        watsonxUrl: 'https://jp-tok.ml.cloud.ibm.com',
        watsonxProjectId: 'wx-proj-123',
        watsonxModelId: 'ibm/granite-3-3-8b-instruct', // an old deployment's setting: no longer supported
        watsonxMonthlyTokenLimit: 100000
      },
      { fetchImpl: mockFetch }
    );
    const vibe = (body) => fetch(`${srv.baseUrl}/api/vibe`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
    try {
      const first = await vibe({ prompt: 'Say hi', filePath: 'index.html', fileContent: '<h1>Old</h1>' });
      assert.equal(first.status, 200);
      const data = await first.json();
      assert.equal(data.modelId, 'meta-llama/llama-3-3-70b-instruct');
      assert.deepEqual(chatModels, ['ibm/granite-4-h-small', 'meta-llama/llama-3-3-70b-instruct']);

      const second = await vibe({ prompt: 'Say hi again', filePath: 'index.html', fileContent: '<h1>Hi</h1>' });
      assert.equal(second.status, 200);
      assert.deepEqual(chatModels.slice(2), ['meta-llama/llama-3-3-70b-instruct']);
      assert.equal(specCalls, 1);
    } finally {
      console.error = origError;
      await srv.close();
    }
  });
});

test('watsonx.ai /api/vibe: Granite extraction, budget pre-check, max_tokens cap, size limit', async () => {
  await withTempDir(async (dir) => {
    const crPath = path.join(dir, 'cr-token');
    await fs.writeFile(crPath, 'mock-cr-jwt', 'utf8');
    const seenMaxTokens = [];

    const mockFetch = async (url, init) => {
      if (url === 'https://iam.cloud.ibm.com/identity/token') {
        return new Response(JSON.stringify({ access_token: 'wx-iam-token', expires_in: 3600 }), { status: 200 });
      }
      if (url.startsWith('https://us-south.ml.cloud.ibm.com/ml/v1/text/chat')) {
        const body = JSON.parse(init.body);
        assert.equal(body.model_id, 'ibm/granite-4-h-small');
        assert.equal(body.project_id, 'wx-proj-123');
        assert.equal(init.headers.Authorization, 'Bearer wx-iam-token');
        seenMaxTokens.push(body.parameters.max_tokens);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Updated heading color.\n```html\n<!doctype html><html><body><h1>Vibe Updated</h1></body></html>\n```' } }],
            usage: { prompt_tokens: 120, completion_tokens: 80 }
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const srv = await startTestServer(
      {
        localDataDir: dir,
        trustedProfileId: 'Profile-wx',
        crTokenPath: crPath,
        watsonxEnabled: true,
        watsonxMock: false,
        watsonxUrl: 'https://us-south.ml.cloud.ibm.com',
        watsonxProjectId: 'wx-proj-123',
        watsonxMonthlyTokenLimit: 700,
        projectId: 'proj-abc-999',
        projectEnvironment: 'staging'
      },
      { fetchImpl: mockFetch }
    );

    const vibe = (body) =>
      fetch(`${srv.baseUrl}/api/vibe`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });

    try {
      const vibe1 = await vibe({ prompt: 'Make it say Vibe Updated', filePath: 'index.html', fileContent: '<h1>Old</h1>', modelId: 'ibm/granite-4-h-small' });
      assert.equal(vibe1.status, 200);
      const data1 = await vibe1.json();
      assert.equal(data1.mocked, false);
      assert.match(data1.code, /Vibe Updated/);
      assert.equal(data1.usage.totalTokens, 200);

      assert.equal((await vibe({ prompt: 'Another edit', filePath: 'index.html', fileContent: '<h1>Old</h1>' })).status, 200);

      // 300 tokens left: not enough for the input estimate plus a useful answer -> refused up front
      const vibe3 = await vibe({ prompt: 'Over quota', filePath: 'index.html', fileContent: '<h1>Old</h1>' });
      assert.equal(vibe3.status, 429);
      assert.match((await vibe3.json()).error, /allowance/);
      assert.equal(seenMaxTokens.length, 2);
      assert.ok(seenMaxTokens.every((n) => n <= 8192 && n <= 700));

      const tooBig = await vibe({ prompt: 'x', filePath: 'index.html', fileContent: 'a'.repeat(201 * 1024) });
      assert.equal(tooBig.status, 400);
      assert.match((await tooBig.json()).error, /too large/);

      const posture = await (await fetch(`${srv.baseUrl}/api/posture`)).json();
      assert.equal(posture.security.trustedProfileTokenMounted, true);
      assert.equal(posture.security.shareMode, 'link');
      assert.equal(posture.watsonx.usage.totalTokens, 400);
      assert.equal(posture.managementPlane.consoleUrl, 'https://cloud.ibm.com/projects/proj-abc-999');
    } finally {
      await srv.close();
    }

    const off = await startTestServer({ localDataDir: dir, watsonxEnabled: false });
    try {
      const res = await fetch(`${off.baseUrl}/api/vibe`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ prompt: 'hi', fileContent: '' })
      });
      assert.equal(res.status, 400);
      const { error } = await res.json();
      assert.match(error, /turned off/);
      assert.doesNotMatch(error, /WATSONX|[A-Z]{3,}_[A-Z]{3,}/);
    } finally {
      await off.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Sharing
// ---------------------------------------------------------------------------

test('share tokens: create, verify, tamper, revoke, expiry, preview, private mode', async () => {
  let clock = 1_800_000_000_000;
  const storage = memoryShareStorage();
  const share = createShareManager({ sessionSecret: 's3cret', shareMode: 'link' }, { storage, now: () => clock });
  const bases = { siteBase: 'https://site.example', studioBase: 'https://studio.example' };

  const link = await share.createLink({ label: 'Demo', ttlDays: 1 }, bases);
  assert.match(link.url, /^https:\/\/site\.example\/s\/evs_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}\/$/);
  const token = link.url.split('/s/')[1].replace(/\/$/, '');
  assert.ok(await share.resolveToken(token));
  // Deterministic re-derivation
  assert.equal((await share.listLinks(bases))[0].url, link.url);
  // Stored record never contains the token
  assert.doesNotMatch(JSON.stringify(await storage.getShareLinks()), /evs_/);

  // Tamper with payload -> rejected
  const [payloadB64, sig] = token.slice(4).split('.');
  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  const forged = `evs_${Buffer.from(JSON.stringify({ ...payload, exp: payload.exp + 1e9 })).toString('base64url')}.${sig}`;
  assert.equal(await share.resolveToken(forged), null);
  assert.equal(await share.resolveToken('evs_garbage'), null);

  // Revibe gating
  assert.equal(await share.resolveToken(token, { requireRevibe: true }), null);
  const revibe = await share.createLink({ label: 'Remix me', revibe: true }, bases);
  assert.match(revibe.url, /^https:\/\/studio\.example\/revibe\/evs_/);
  const revibeToken = revibe.url.split('/revibe/')[1];
  assert.ok(await share.resolveToken(revibeToken, { requireRevibe: true }));

  // Validation
  await assert.rejects(share.createLink({ ttlDays: 3 }, bases), (e) => e.statusCode === 400);
  const longLabel = await share.createLink({ label: 'x'.repeat(200) }, bases);
  assert.equal(longLabel.label.length, 64);

  // Revoke
  await share.revokeLink(link.id);
  assert.equal(await share.resolveToken(token), null);
  await assert.rejects(share.revokeLink('nope'), (e) => e.statusCode === 404);

  // Expiry
  clock += 2 * 24 * 60 * 60 * 1000;
  assert.equal(await share.resolveToken(revibeToken, { requireRevibe: true }) !== null, true, '7-day link still valid');
  clock += 8 * 24 * 60 * 60 * 1000;
  share.invalidateCache();
  assert.equal(await share.resolveToken(revibeToken), null);

  // Preview tokens: 2 h, never revibe, not recorded
  const preview = share.createPreviewToken();
  assert.ok(await share.resolveToken(preview));
  assert.equal(await share.resolveToken(preview, { requireRevibe: true }), null);
  assert.equal(await share.resolveToken(preview, { kinds: ['link'] }), null);
  clock += 2 * 60 * 60 * 1000 + 1;
  assert.equal(await share.resolveToken(preview), null);

  // Max 20 active links
  for (let i = 0; i < 20; i += 1) await share.createLink({ label: `l${i}` }, bases).catch(() => {});
  await assert.rejects(share.createLink({}, bases), (e) => e.statusCode === 400 && /20 active/.test(e.message));

  // Private mode: no link creation, existing links stop working, preview still works
  const priv = createShareManager({ sessionSecret: 's3cret', shareMode: 'private' }, { storage, now: () => clock });
  await assert.rejects(priv.createLink({}, bases), (e) => e.statusCode === 403 && /share_mode/.test(e.message));
  const live = (await share.listLinks(bases)).find((l) => l.active);
  assert.equal(await priv.resolveToken(live.url.split('/s/')[1].replace(/\/$/, '')), null);
  assert.ok(await priv.resolveToken(priv.createPreviewToken()));
});

test('share API (owner only), single-origin /s/ serving, revibe page + public API + bundle.zip', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({
      localDataDir: dir,
      bootstrapToken: 'share-boot',
      sessionSecret: 'share-secret',
      adminEmail: 'owner@example.com'
    });
    try {
      const cookie = await bootstrapLogin(srv.baseUrl, 'share-boot');
      const owner = { Cookie: cookie, ...JSON_HEADERS };
      await fetch(`${srv.baseUrl}/api/site/upload`, {
        method: 'POST',
        headers: owner,
        body: JSON.stringify({
          fileName: 'site.zip',
          dataBase64: createZip({
            'index.html': '<h1>Shared home</h1>',
            'about.html': '<h1>Shared about</h1>',
            'logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47])
          }).toString('base64')
        })
      });

      // Bare /site/ needs the owner in link mode
      const anonSite = await fetch(`${srv.baseUrl}/site/`, { redirect: 'manual' });
      assert.equal(anonSite.status, 302);
      assert.equal(anonSite.headers.get('location'), '/studio');

      const overview = await (await fetch(`${srv.baseUrl}/api/share`, { headers: owner })).json();
      assert.equal(overview.mode, 'link');
      assert.equal(overview.publicSiteUrl, null);
      assert.match(overview.previewUrl, /\/s\/evs_/);
      assert.deepEqual(overview.links, []);

      const siteInfo = await (await fetch(`${srv.baseUrl}/api/site`, { headers: owner })).json();
      assert.match(siteInfo.siteUrl, new RegExp(`^${srv.baseUrl}/s/evs_`));
      const previewPage = await fetch(siteInfo.siteUrl);
      assert.equal(previewPage.status, 200);
      assert.match(previewPage.headers.get('content-security-policy'), /sandbox allow-scripts/);

      const created = await fetch(`${srv.baseUrl}/api/share/links`, {
        method: 'POST',
        headers: owner,
        body: JSON.stringify({ label: 'For Sam', ttlDays: 7 })
      });
      assert.equal(created.status, 201);
      const { link } = await created.json();
      assert.equal(link.revibe, false);
      assert.match(link.url, new RegExp(`^${srv.baseUrl}/s/evs_.+/$`));

      const shared = await fetch(link.url);
      assert.equal(shared.status, 200);
      assert.equal(shared.headers.get('x-robots-tag'), 'noindex, nofollow');
      assert.equal(shared.headers.get('referrer-policy'), 'no-referrer');
      assert.match(shared.headers.get('content-security-policy'), /sandbox allow-scripts allow-forms allow-popups allow-modals/);
      assert.equal(shared.headers.get('set-cookie'), null);
      assert.match(await shared.text(), /Shared home/);
      assert.match(await (await fetch(`${link.url}about`)).text(), /Shared about/);
      const noSlash = await fetch(link.url.replace(/\/$/, ''), { redirect: 'manual' });
      assert.equal(noSlash.status, 302);

      // Revibe link
      const rv = await (
        await fetch(`${srv.baseUrl}/api/share/links`, {
          method: 'POST',
          headers: owner,
          body: JSON.stringify({ label: 'Remix', revibe: true, ttlDays: 30 })
        })
      ).json();
      assert.match(rv.link.url, new RegExp(`^${srv.baseUrl}/revibe/evs_`));
      const rvToken = rv.link.url.split('/revibe/')[1];

      const rvPage = await fetch(rv.link.url);
      assert.equal(rvPage.status, 200);
      assert.match(rvPage.headers.get('content-type'), /text\/html/);
      assert.match(rvPage.headers.get('content-security-policy'), /script-src 'self'/);
      assert.equal(rvPage.headers.get('referrer-policy'), 'no-referrer');
      assert.equal((await fetch(`${srv.baseUrl}/revibe.js`)).status, 200);

      const api = await fetch(`${srv.baseUrl}/api/public/revibe/${rvToken}`);
      assert.equal(api.status, 200);
      const data = await api.json();
      assert.equal(data.label, 'Remix');
      assert.ok(data.updatedAt);
      assert.equal(data.siteUrl, `${srv.baseUrl}/s/${rvToken}/`);
      assert.deepEqual(data.files.map((f) => f.path).sort(), ['about.html', 'index.html', 'logo.png']);
      assert.equal(data.files.find((f) => f.path === 'logo.png').editable, false);
      assert.equal(data.contents['index.html'], '<h1>Shared home</h1>');
      assert.equal(data.contents['logo.png'], undefined);
      assert.equal((await fetch(data.siteUrl)).status, 200);

      const zipRes = await fetch(`${srv.baseUrl}/api/public/revibe/${rvToken}/bundle.zip`);
      assert.equal(zipRes.status, 200);
      assert.match(zipRes.headers.get('content-disposition'), /attachment; filename="revibe-[A-Za-z0-9_-]+\.zip"/);
      const unzipped = extractZip(Buffer.from(await zipRes.arrayBuffer()));
      assert.equal(unzipped.get('about.html').toString('utf8'), '<h1>Shared about</h1>');

      // A plain site link is not a revibe link
      const siteToken = link.url.split('/s/')[1].replace(/\/$/, '');
      assert.equal((await fetch(`${srv.baseUrl}/api/public/revibe/${siteToken}`)).status, 404);
      assert.equal((await fetch(`${srv.baseUrl}/revibe/${siteToken}`)).status, 404);

      // Agent bearer tokens get 403 on every /api/share* route
      const tok = await (
        await fetch(`${srv.baseUrl}/api/agent/tokens`, { method: 'POST', headers: owner, body: JSON.stringify({ ttlDays: 7 }) })
      ).json();
      const bearer = { Authorization: `Bearer ${tok.token}`, ...JSON_HEADERS };
      assert.equal((await fetch(`${srv.baseUrl}/api/share`, { headers: bearer })).status, 403);
      assert.equal((await fetch(`${srv.baseUrl}/api/share/preview`, { headers: bearer })).status, 403);
      assert.equal(
        (await fetch(`${srv.baseUrl}/api/share/links`, { method: 'POST', headers: bearer, body: '{}' })).status,
        403
      );
      assert.equal(
        (await fetch(`${srv.baseUrl}/api/share/links/${link.id}`, { method: 'DELETE', headers: bearer })).status,
        403
      );

      // Revoke -> link and revibe stop working
      const listed = await (await fetch(`${srv.baseUrl}/api/share`, { headers: owner })).json();
      assert.equal(listed.links.length, 2);
      for (const l of listed.links) {
        const del = await fetch(`${srv.baseUrl}/api/share/links/${l.id}`, { method: 'DELETE', headers: owner });
        assert.equal(del.status, 200);
      }
      assert.equal((await fetch(link.url)).status, 404);
      assert.equal((await fetch(`${srv.baseUrl}/api/public/revibe/${rvToken}`)).status, 404);
      const after = await (await fetch(`${srv.baseUrl}/api/share`, { headers: owner })).json();
      assert.ok(after.links.every((l) => l.revokedAt && !l.active));
    } finally {
      await srv.close();
    }
  });
});

test('APP_ROLE=site serves /s/<token>/ from its own origin, refuses bare / in link mode, no cookies or APIs', async () => {
  await withTempDir(async (dir) => {
    const publicDir = path.join(dir, 'public');
    await fs.mkdir(path.join(publicDir, '_carbon', 'v1'), { recursive: true });
    await fs.writeFile(path.join(publicDir, '_carbon', 'v1', 'carbon.js'), 'export const carbon = 1;');
    const dataDir = path.join(dir, 'data');
    // The site app gets SHARE_SECRET only; SESSION_SECRET (owner session cookies) stays in the studio.
    const common = { localDataDir: dataDir, shareSecret: 'share-only-secret', bootstrapToken: 'site-boot', adminEmail: 'o@example.com' };
    const studioOnly = { sessionSecret: 'studio-session-secret' };

    const site = await startTestServer({ ...common, appRole: 'site', shareMode: 'link', publicDir, studioOrigin: 'https://studio.example' });
    const studio = await startTestServer({ ...common, ...studioOnly, appRole: 'studio', shareMode: 'link', siteOrigin: site.baseUrl });
    try {
      assert.equal(site.config.sessionSecret, '');
      // Unpublished site -> friendly 404, never a crash or a seed (site role is read-only)
      const early = await fetch(`${site.baseUrl}/s/${site.share.createPreviewToken()}/`);
      assert.equal(early.status, 404);
      assert.match(await early.text(), /hasn(?:'|&#39;|&#x27;)t been published yet/);
      await assert.rejects(fs.access(path.join(dataDir, '_meta/manifest.json')));

      const cookie = await bootstrapLogin(studio.baseUrl, 'site-boot');
      const owner = { Cookie: cookie, ...JSON_HEADERS };
      await fetch(`${studio.baseUrl}/api/site/upload`, {
        method: 'POST',
        headers: owner,
        body: JSON.stringify({
          fileName: 'b.zip',
          dataBase64: createZip({ 'index.html': '<h1>Site role home</h1>', 'about.html': '<h1>Site about</h1>' }).toString('base64')
        })
      });

      // Studio points the owner at the site origin
      const studioPage = await fetch(`${studio.baseUrl}/studio`, { headers: { Cookie: cookie } });
      assert.match(studioPage.headers.get('content-security-policy'), new RegExp(`frame-src 'self' blob: ${site.baseUrl}`));
      const info = await (await fetch(`${studio.baseUrl}/api/site`, { headers: owner })).json();
      assert.match(info.siteUrl, new RegExp(`^${site.baseUrl}/s/evs_`));
      assert.equal(info.siteOrigin, site.baseUrl);
      const studioSite = await fetch(`${studio.baseUrl}/site/about`, { headers: { Cookie: cookie }, redirect: 'manual' });
      assert.equal(studioSite.status, 302);
      assert.match(studioSite.headers.get('location'), new RegExp(`^${site.baseUrl}/s/evs_[^/]+/about$`));
      const anonStudioSite = await fetch(`${studio.baseUrl}/site/`, { redirect: 'manual' });
      assert.equal(anonStudioSite.headers.get('location'), '/studio');
      const posture = await (await fetch(`${studio.baseUrl}/api/posture`, { headers: owner })).json();
      assert.equal(posture.security.siteOrigin, site.baseUrl);
      assert.equal(posture.security.publicHostedSite, false);

      // Owner preview on the site origin
      const preview = await fetch(info.siteUrl);
      assert.equal(preview.status, 200);
      assert.match(await preview.text(), /Site role home/);
      const csp = preview.headers.get('content-security-policy');
      assert.doesNotMatch(csp, /sandbox/);
      assert.match(csp, /frame-ancestors 'self' https:\/\/studio\.example/);

      // Share link created in the studio works on the site origin
      const { link } = await (
        await fetch(`${studio.baseUrl}/api/share/links`, { method: 'POST', headers: owner, body: JSON.stringify({ label: 'x' }) })
      ).json();
      assert.ok(link.url.startsWith(`${site.baseUrl}/s/`));
      const shared = await fetch(link.url, { headers: { Cookie: cookie } });
      assert.equal(shared.status, 200);
      assert.equal(shared.headers.get('set-cookie'), null);
      assert.equal(shared.headers.get('x-robots-tag'), 'noindex, nofollow');
      assert.equal(shared.headers.get('referrer-policy'), 'no-referrer');
      assert.match(await (await fetch(`${link.url}about`)).text(), /Site about/);

      // Studio /s/ redirects to the site origin when SITE_ORIGIN is set
      const viaStudio = await fetch(`${studio.baseUrl}${new URL(link.url).pathname}`, { redirect: 'manual' });
      assert.equal(viaStudio.status, 302);
      assert.equal(viaStudio.headers.get('location'), link.url);

      // Bare paths are refused in link mode; no APIs, no auth, no writes on the site role
      assert.equal((await fetch(`${site.baseUrl}/`)).status, 404);
      assert.equal((await fetch(`${site.baseUrl}/index.html`)).status, 404);
      assert.equal((await fetch(`${site.baseUrl}/api/site`, { headers: { Cookie: cookie } })).status, 404);
      assert.equal((await fetch(`${site.baseUrl}/studio`)).status, 404);
      assert.equal((await fetch(`${site.baseUrl}/auth/login`)).status, 404);
      assert.equal((await fetch(`${site.baseUrl}/api/site/file`, { method: 'PUT', headers: owner, body: '{}' })).status, 405);
      assert.equal((await fetch(`${site.baseUrl}/s/evs_bogus.token/`)).status, 404);
      assert.match(await (await fetch(`${site.baseUrl}/robots.txt`)).text(), /Disallow: \//);
      assert.equal((await fetch(`${site.baseUrl}/healthz`)).status, 200);

      // Vendored Carbon assets
      const carbon = await fetch(`${site.baseUrl}/_carbon/v1/carbon.js`);
      assert.equal(carbon.status, 200);
      assert.match(carbon.headers.get('cache-control'), /max-age=\d{6,}/);
      assert.equal(carbon.headers.get('access-control-allow-origin'), '*');
      assert.equal((await fetch(`${site.baseUrl}/_carbon/../data/_meta/manifest.json`)).status, 404);
      assert.equal((await fetch(`${site.baseUrl}/_carbon/%2e%2e/x.js`)).status, 404);

      // Revoked within the cache window on the studio; site app picks it up after its cache expires
      await fetch(`${studio.baseUrl}/api/share/links/${link.id}`, { method: 'DELETE', headers: owner });
      site.share.invalidateCache();
      assert.equal((await fetch(link.url)).status, 404);
    } finally {
      await studio.close();
      await site.close();
    }

    // Public mode: bare site served at /
    const pubSite = await startTestServer({ ...common, appRole: 'site', shareMode: 'public', publicDir });
    try {
      const home = await fetch(`${pubSite.baseUrl}/`);
      assert.equal(home.status, 200);
      assert.match(await home.text(), /Site role home/);
      assert.match(await (await fetch(`${pubSite.baseUrl}/about`)).text(), /Site about/);
      assert.equal(home.headers.get('x-robots-tag'), null);
    } finally {
      await pubSite.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Agents: guidance, tokens, MCP
// ---------------------------------------------------------------------------

test('revoked agent token stays revoked even with concurrent lastUsedAt updates', async () => {
  await withTempDir(async (dir) => {
    const storage = createStorage({ storageMode: 'local', localDataDir: dir });
    const auth = createAuthManager({ storageMode: 'local', appRole: 'studio', bootstrapToken: 'x', port: 1, publicBaseUrl: '' }, { storage });
    const { token, record } = await auth.createAgentToken({ label: 'race', ttlDays: 7 });
    const req = { headers: { authorization: `Bearer ${token}` }, socket: { remoteAddress: '10.0.0.1' } };

    // Simulate the old resurrection race: a usage write that started before the revoke
    const staleTokens = await storage.getAgentTokens();
    await Promise.all([auth.authenticateRequest(req), auth.revokeAgentToken(record.id)]);
    await storage.touchAgentTokenUsage(record.id, new Date().toISOString());
    assert.ok(staleTokens.length === 1);

    assert.equal(await auth.authenticateRequest(req), null);
    const stored = JSON.parse(await fs.readFile(path.join(dir, '_meta/agent-tokens.json'), 'utf8'));
    assert.ok(stored[0].revokedAt);
    const usage = JSON.parse(await fs.readFile(path.join(dir, '_meta/agent-token-usage.json'), 'utf8'));
    assert.ok(usage[record.id]);
    const listed = await auth.listAgentTokens();
    assert.equal(listed[0].active, false);
    assert.ok(listed[0].lastUsedAt);
  });
});

test('AI agent guidance, opt-in Bearer tokens, MCP tools + batches, least-privilege 403s, instant revocation', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({
      localDataDir: dir,
      bootstrapToken: 'boot-secret-agent-test-42',
      sessionSecret: 'session-secret-agent-test-xyz',
      adminEmail: 'owner@example.com',
      cosBucket: 'evibes-test-bucket',
      projectId: 'proj-mcp-123'
    });

    try {
      const llmsRes = await fetch(`${srv.baseUrl}/llms.txt`);
      assert.equal(llmsRes.status, 200);
      assert.match(llmsRes.headers.get('content-type'), /text\/markdown/);
      const llmsText = await llmsRes.text();
      assert.match(llmsText, /\/api\/mcp/);
      assert.match(llmsText, /write_file/);
      assert.match(llmsText, new RegExp(`${MAX_ZIP_FILES} files`));
      assert.match(llmsText, /\.xml/);
      assert.match(llmsText, /Share mode: link/);
      assert.doesNotMatch(llmsText, /boot-secret-agent-test-42/);
      assert.doesNotMatch(llmsText, /session-secret-agent-test-xyz/);

      assert.equal((await fetch(`${srv.baseUrl}/api/agent-guide`)).status, 401);
      assert.equal(
        (
          await fetch(`${srv.baseUrl}/api/mcp`, {
            method: 'POST',
            headers: JSON_HEADERS,
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })
          })
        ).status,
        401
      );

      const ownerCookie = await bootstrapLogin(srv.baseUrl, 'boot-secret-agent-test-42');

      const guideMdRes = await fetch(`${srv.baseUrl}/api/agent-guide?download=1`, { headers: { Cookie: ownerCookie } });
      assert.equal(guideMdRes.status, 200);
      assert.match(guideMdRes.headers.get('content-disposition'), /AGENTS\.md/);
      const guideMd = await guideMdRes.text();
      assert.match(guideMd, /evibes-test-bucket/);
      assert.match(guideMd, /proj-mcp-123/);

      const guideJson = await (await fetch(`${srv.baseUrl}/api/agent-guide?format=json`, { headers: { Cookie: ownerCookie } })).json();
      assert.equal(guideJson.mcpUrl, `${srv.baseUrl}/api/mcp`);
      assert.equal(guideJson.mcpConfig.mcpServers['enterprise-vibes'].type, 'streamable-http');
      assert.match(guideJson.bobSkillMarkdown, /^---\nname: enterprise-vibes-clubhouse/m);
      assert.equal(guideJson.shareMode, 'link');

      const bobSkillRes = await fetch(`${srv.baseUrl}/api/agent-guide?format=bob-skill&download=1`, { headers: { Cookie: ownerCookie } });
      assert.match(bobSkillRes.headers.get('content-disposition'), /SKILL\.md/);
      assert.match(await bobSkillRes.text(), /IBM Bob/);

      const bobMcpRes = await fetch(`${srv.baseUrl}/api/agent-guide?format=bob-mcp&download=1`, { headers: { Cookie: ownerCookie } });
      assert.match(bobMcpRes.headers.get('content-disposition'), /mcp\.json/);
      assert.equal((await bobMcpRes.json()).mcpServers['enterprise-vibes'].type, 'streamable-http');

      const createTokRes = await fetch(`${srv.baseUrl}/api/agent/tokens`, {
        method: 'POST',
        headers: { Cookie: ownerCookie, ...JSON_HEADERS },
        body: JSON.stringify({ label: 'Cursor IDE', ttlDays: 7 })
      });
      assert.equal(createTokRes.status, 201);
      const created = await createTokRes.json();
      assert.ok(created.token.startsWith('ev_agent_'));
      assert.equal(created.record.label, 'Cursor IDE');
      assert.equal(created.record.active, true);
      assert.equal(created.record.hash, undefined);

      const storedMetaRaw = await fs.readFile(path.join(dir, '_meta/agent-tokens.json'), 'utf8');
      assert.doesNotMatch(storedMetaRaw, new RegExp(created.token));
      const storedMeta = JSON.parse(storedMetaRaw);
      assert.equal(storedMeta.length, 1);
      assert.match(storedMeta[0].hash, /^[a-f0-9]{64}$/);

      const postureOwner = await (await fetch(`${srv.baseUrl}/api/posture`, { headers: { Cookie: ownerCookie } })).json();
      assert.equal(postureOwner.security.agentTokensActiveCount, 1);
      assert.equal(postureOwner.security.mcpEndpointEnabled, true);

      const bearerHeaders = { Authorization: `Bearer ${created.token}`, ...JSON_HEADERS };
      const mcp = async (body) =>
        (await fetch(`${srv.baseUrl}/api/mcp`, { method: 'POST', headers: bearerHeaders, body: JSON.stringify(body) })).json();

      assert.equal((await fetch(`${srv.baseUrl}/api/site`, { headers: bearerHeaders })).status, 200);

      const mcpInit = await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize' });
      assert.equal(mcpInit.result.serverInfo.name, 'enterprise-vibes');
      assert.equal(mcpInit.result.serverInfo.version, PKG.version);

      const mcpGetRes = await fetch(`${srv.baseUrl}/api/mcp`, { headers: bearerHeaders });
      assert.equal(mcpGetRes.status, 405);
      assert.equal(mcpGetRes.headers.get('allow'), 'POST');

      const iconRes = await fetch(`${srv.baseUrl}/icon.svg`);
      assert.equal(iconRes.status, 200);
      assert.match(iconRes.headers.get('content-type'), /image\/svg\+xml/);

      const mcpList = await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      assert.equal(mcpList.result.tools.length, 14);

      // JSON-RPC batch (with a notification that yields no response)
      const batch = await mcp([
        { jsonrpc: '2.0', id: 'a', method: 'ping' },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 'b', method: 'tools/list' }
      ]);
      assert.ok(Array.isArray(batch));
      assert.deepEqual(batch.map((r) => r.id), ['a', 'b']);
      const notifyOnly = await fetch(`${srv.baseUrl}/api/mcp`, {
        method: 'POST',
        headers: bearerHeaders,
        body: JSON.stringify([{ jsonrpc: '2.0', method: 'notifications/initialized' }])
      });
      assert.equal(notifyOnly.status, 202);

      const mcpWrite = await mcp({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'write_file',
          arguments: {
            path: 'index.html',
            content: '<!doctype html><html><body><h1>Published via MCP</h1></body></html>',
            summary: 'MCP publish v1'
          }
        }
      });
      assert.ok(!mcpWrite.result.isError);
      const writeInfo = JSON.parse(mcpWrite.result.content[0].text);
      assert.match(writeInfo.siteUrl, /\/s\/evs_/);
      assert.match(await (await fetch(writeInfo.siteUrl)).text(), /Published via MCP/);
      assert.match(await (await fetch(`${srv.baseUrl}/site/`, { headers: { Cookie: ownerCookie } })).text(), /Published via MCP/);

      const mcpRead = await mcp({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'read_file', arguments: { path: 'index.html' } } });
      assert.match(mcpRead.result.content[0].text, /Published via MCP/);

      const mcpBad = await mcp({ jsonrpc: '2.0', id: 41, method: 'tools/call', params: { name: 'delete_file', arguments: { path: 'index.html' } } });
      assert.equal(mcpBad.result.isError, true);
      assert.match(mcpBad.result.content[0].text, /Cannot delete entry file/);

      const mcpFiles = await mcp({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'list_files', arguments: {} } });
      assert.match(mcpFiles.result.content[0].text, /index\.html/);

      const mcpVersions = await mcp({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'list_versions', arguments: {} } });
      assert.match(mcpVersions.result.content[0].text, /MCP publish v1/);

      // Privilege separation
      const agentMintAttempt = await fetch(`${srv.baseUrl}/api/agent/tokens`, {
        method: 'POST',
        headers: bearerHeaders,
        body: JSON.stringify({ label: 'Escalation', ttlDays: 7 })
      });
      assert.equal(agentMintAttempt.status, 403);
      assert.equal(
        (await fetch(`${srv.baseUrl}/api/agent/tokens/${created.record.id}`, { method: 'DELETE', headers: bearerHeaders })).status,
        403
      );
      assert.equal(
        (
          await fetch(`${srv.baseUrl}/api/vibe`, {
            method: 'POST',
            headers: bearerHeaders,
            body: JSON.stringify({ prompt: 'Hello', filePath: 'index.html', fileContent: '<h1>Hi</h1>' })
          })
        ).status,
        403
      );

      // Owner revokes token -> immediate 401 for Bearer calls
      const revokeRes = await fetch(`${srv.baseUrl}/api/agent/tokens/${created.record.id}`, {
        method: 'DELETE',
        headers: { Cookie: ownerCookie }
      });
      assert.equal(revokeRes.status, 200);
      assert.equal((await fetch(`${srv.baseUrl}/api/site`, { headers: bearerHeaders })).status, 401);
      const afterRevoke = await fetch(`${srv.baseUrl}/api/mcp`, {
        method: 'POST',
        headers: bearerHeaders,
        body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' })
      });
      assert.equal(afterRevoke.status, 401);
    } finally {
      await srv.close();
    }
  });
});

// ---------------------------------------------------------------------------
// First-run owner claim
// ---------------------------------------------------------------------------

test('first-run owner claim: launch-link session claims once, creates App ID user, password shown once', async () => {
  await withTempDir(async (dir) => {
    const crPath = path.join(dir, 'cr-token');
    await fs.writeFile(crPath, 'cr', 'utf8');
    const issuer = 'https://us-south.appid.test/oauth/v4/tenant-123';
    let signUpMode = 'forbidden';
    const signUps = [];
    const fetchImpl = async (url, init) => {
      if (url === 'https://iam.cloud.ibm.com/identity/token') {
        return new Response(JSON.stringify({ access_token: 'iam-tok', expires_in: 3600 }), { status: 200 });
      }
      if (url.startsWith('https://us-south.appid.test/management/v4/tenant-123/cloud_directory/sign_up')) {
        signUps.push({ url, init });
        if (signUpMode === 'forbidden') return new Response('{"error":"secret detail"}', { status: 403 });
        return new Response(JSON.stringify({ id: 'cd-user-1' }), { status: 201 });
      }
      throw new Error(`unexpected ${url}`);
    };
    const base = {
      localDataDir: dir,
      sessionSecret: 'claim-secret',
      bootstrapToken: 'claim-boot',
      adminEmail: '',
      appIdOauthServerUrl: issuer,
      appIdClientId: 'cid',
      appIdClientSecret: 'csecret',
      appIdManagementUrl: 'https://us-south.appid.test',
      appIdTenantId: 'tenant-123',
      trustedProfileId: 'Profile-1',
      crTokenPath: crPath,
      iamUrl: 'https://iam.cloud.ibm.com'
    };
    const srv = await startTestServer(base, { fetchImpl });
    const origError = console.error;
    console.error = () => {};
    try {
      // No owner yet: App ID login is refused with a pointer to the launch link
      const login = await fetch(`${srv.baseUrl}/auth/login`, { redirect: 'manual' });
      assert.equal(login.status, 503);
      assert.match(await login.text(), /studio_launch_url/);

      const cookie = await bootstrapLogin(srv.baseUrl, 'claim-boot');
      const owner = { Cookie: cookie, ...JSON_HEADERS };
      assert.deepEqual(await (await fetch(`${srv.baseUrl}/api/owner`, { headers: owner })).json(), { email: null, claimable: true });

      // Agent tokens may not claim
      const tok = await (
        await fetch(`${srv.baseUrl}/api/agent/tokens`, { method: 'POST', headers: owner, body: JSON.stringify({ ttlDays: 7 }) })
      ).json();
      const agentClaim = await fetch(`${srv.baseUrl}/api/owner/claim`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok.token}`, ...JSON_HEADERS },
        body: JSON.stringify({ email: 'agent@example.com' })
      });
      assert.equal(agentClaim.status, 403);
      const agentView = await (await fetch(`${srv.baseUrl}/api/owner`, { headers: { Authorization: `Bearer ${tok.token}` } })).json();
      assert.equal(agentView.claimable, false);

      const claim = (email, headers = owner) =>
        fetch(`${srv.baseUrl}/api/owner/claim`, { method: 'POST', headers, body: JSON.stringify({ email }) });

      assert.equal((await claim('not-an-email')).status, 400);
      assert.equal((await claim('owner@example.com', { ...owner, Origin: 'https://evil.example' })).status, 403);

      // App ID refuses: nothing saved, still claimable, no detail leaked
      const refused = await claim('owner@example.com');
      assert.equal(refused.status, 502);
      const refusedBody = await refused.json();
      assert.match(refusedBody.error, /Nothing was saved/);
      assert.doesNotMatch(refusedBody.error, /secret detail/);
      assert.equal((await (await fetch(`${srv.baseUrl}/api/owner`, { headers: owner })).json()).claimable, true);

      signUpMode = 'ok';
      const ok = await claim('Owner@Example.com');
      assert.equal(ok.status, 200);
      const result = await ok.json();
      assert.equal(result.email, 'owner@example.com');
      assert.equal(result.appIdUserCreated, true);
      assert.match(result.password, /^.{20}$/);
      assert.match(result.password, /[A-Z]/);
      assert.match(result.password, /[a-z]/);
      assert.match(result.password, /[0-9]/);
      assert.match(result.message, /only once/);

      const call = signUps.at(-1);
      assert.equal(call.url, 'https://us-south.appid.test/management/v4/tenant-123/cloud_directory/sign_up?shouldCreateProfile=true');
      assert.equal(call.init.method, 'POST');
      assert.equal(call.init.headers.Authorization, 'Bearer iam-tok');
      const sent = JSON.parse(call.init.body);
      assert.deepEqual(sent.emails, [{ value: 'owner@example.com', primary: true }]);
      assert.equal(sent.password, result.password);
      // mgmt.createNewUser: status defaults to PENDING (unverified email), so the claim sends CONFIRMED
      assert.equal(sent.status, 'CONFIRMED');
      assert.equal('active' in sent, false);

      const stored = JSON.parse(await fs.readFile(path.join(dir, '_meta/owner.json'), 'utf8'));
      assert.equal(stored.email, 'owner@example.com');
      assert.doesNotMatch(JSON.stringify(stored), new RegExp(result.password.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

      // Claimed: second claim refused, status reflects owner, App ID login now starts
      assert.equal((await claim('other@example.com')).status, 409);
      assert.deepEqual(await (await fetch(`${srv.baseUrl}/api/owner`, { headers: owner })).json(), {
        email: 'owner@example.com',
        claimable: false
      });
      const login2 = await fetch(`${srv.baseUrl}/auth/login`, { redirect: 'manual' });
      assert.equal(login2.status, 302);
      assert.ok(login2.headers.get('location').startsWith(`${issuer}/authorization`));
      const posture = await (await fetch(`${srv.baseUrl}/api/posture`, { headers: owner })).json();
      assert.equal(posture.security.singleUserLocked, true);
    } finally {
      console.error = origError;
      await srv.close();
    }
  });
});

test('set-password email: only ever emails the owner, same answer every time, same-origin and rate-limited', async () => {
  await withTempDir(async (dir) => {
    const crPath = path.join(dir, 'cr-token');
    await fs.writeFile(crPath, 'cr', 'utf8');
    const forgot = [];
    let appIdStatus = 200;
    const fetchImpl = async (url, init) => {
      if (url === 'https://iam.cloud.ibm.com/identity/token') {
        return new Response(JSON.stringify({ access_token: 'iam-tok', expires_in: 3600 }), { status: 200 });
      }
      if (url === 'https://us-south.appid.test/management/v4/tenant-123/cloud_directory/forgot_password') {
        forgot.push(init);
        return new Response(appIdStatus === 200 ? '{"success":true,"uuid":"u1"}' : 'nope', { status: appIdStatus });
      }
      throw new Error(`unexpected ${url}`);
    };
    const base = {
      localDataDir: dir,
      sessionSecret: 'pw-secret',
      adminEmail: 'owner@example.com',
      appIdOauthServerUrl: 'https://us-south.appid.test/oauth/v4/tenant-123',
      appIdClientId: 'cid',
      appIdClientSecret: 'csecret',
      appIdManagementUrl: 'https://us-south.appid.test',
      appIdTenantId: 'tenant-123',
      trustedProfileId: 'Profile-1',
      crTokenPath: crPath,
      iamUrl: 'https://iam.cloud.ibm.com'
    };
    const origError = console.error;
    console.error = () => {};
    const post = (srv, body = '', headers = {}) =>
      fetch(`${srv.baseUrl}/auth/password-email`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: srv.baseUrl, ...headers },
        body
      });
    const srv = await startTestServer(base, { fetchImpl });
    try {
      const status = await (await fetch(`${srv.baseUrl}/api/auth/status`)).json();
      assert.equal(status.ownerSignin, 'both');
      assert.equal(status.passwordEmail, true);

      // A caller-supplied address is ignored: App ID is only ever asked to email the owner of record.
      const first = await post(srv, new URLSearchParams({ user: 'attacker@evil.example', email: 'attacker@evil.example' }).toString());
      assert.equal(first.status, 200);
      const answer = await first.text();
      assert.match(answer, /Check your email/);
      assert.equal(forgot.length, 1);
      assert.equal(forgot[0].method, 'POST');
      assert.equal(forgot[0].headers.Authorization, 'Bearer iam-tok');
      assert.match(forgot[0].headers['Content-Type'], /x-www-form-urlencoded/);
      assert.equal(forgot[0].body, 'user=owner%40example.com');

      // Rate-limited, with the same answer
      const second = await post(srv);
      assert.equal(second.status, 200);
      assert.equal(await second.text(), answer);
      assert.equal(forgot.length, 1);

      // Cross-site posts are refused and send nothing
      const cross = await post(srv, '', { Origin: 'https://evil.example' });
      assert.equal(cross.status, 403);
      const crossNull = await post(srv, '', { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' });
      assert.equal(crossNull.status, 403);
      assert.equal(forgot.length, 1);
      assert.equal((await fetch(`${srv.baseUrl}/auth/password-email`)).status, 404);
    } finally {
      await srv.close();
    }

    // App ID failures and owner_signin = "google" give the same answer
    appIdStatus = 403;
    const failing = await startTestServer(base, { fetchImpl });
    const googleOnly = await startTestServer({ ...base, ownerSignin: 'google' }, { fetchImpl });
    const noOwner = await startTestServer({ ...base, adminEmail: '' }, { fetchImpl });
    try {
      const before = forgot.length;
      const failed = await post(failing);
      assert.equal(failed.status, 200);
      assert.match(await failed.text(), /Check your email/);
      assert.equal(forgot.length, before + 1);

      const g = await post(googleOnly);
      assert.equal(g.status, 200);
      assert.match(await g.text(), /Check your email/);
      assert.equal((await (await fetch(`${googleOnly.baseUrl}/api/auth/status`)).json()).passwordEmail, false);

      const n = await post(noOwner);
      assert.equal(n.status, 200);
      assert.match(await n.text(), /Check your email/);
      assert.equal(forgot.length, before + 1);
    } finally {
      console.error = origError;
      await failing.close();
      await googleOnly.close();
      await noOwner.close();
    }
  });
});

test('set-password page: App ID reset context checked server-side, password set, uuid never exposed', async () => {
  await withTempDir(async (dir) => {
    const crPath = path.join(dir, 'cr-token');
    await fs.writeFile(crPath, 'cr', 'utf8');
    const changes = [];
    const confirms = [];
    let changeStatus = 200;
    const MGMT = 'https://us-south.appid.test/management/v4/tenant-123';
    const fetchImpl = async (url, init) => {
      if (url === 'https://iam.cloud.ibm.com/identity/token') {
        return new Response(JSON.stringify({ access_token: 'iam-tok', expires_in: 3600 }), { status: 200 });
      }
      if (url === `${MGMT}/cloud_directory/forgot_password/confirmation_result`) {
        const { context } = JSON.parse(init.body);
        confirms.push(context);
        if (context === 'good-context-123') return new Response('{"success":true,"uuid":"secret-uuid-9"}', { status: 200 });
        return new Response('{"error":"expired"}', { status: 400 });
      }
      if (url === `${MGMT}/cloud_directory/change_password?language=en`) {
        changes.push({ headers: init.headers, body: JSON.parse(init.body) });
        if (changeStatus === 400) return new Response('{"detail":"Password does not meet the policy"}', { status: 400 });
        return new Response('{"id":"secret-uuid-9"}', { status: 200 });
      }
      throw new Error(`unexpected ${url}`);
    };
    const origError = console.error;
    console.error = () => {};
    const srv = await startTestServer(
      {
        localDataDir: dir,
        sessionSecret: 'sp-secret',
        adminEmail: 'owner@example.com',
        appIdOauthServerUrl: 'https://us-south.appid.test/oauth/v4/tenant-123',
        appIdClientId: 'cid',
        appIdClientSecret: 'csecret',
        appIdManagementUrl: 'https://us-south.appid.test',
        appIdTenantId: 'tenant-123',
        trustedProfileId: 'Profile-1',
        crTokenPath: crPath,
        iamUrl: 'https://iam.cloud.ibm.com'
      },
      { fetchImpl }
    );
    const post = (fields, headers = {}) =>
      fetch(`${srv.baseUrl}/auth/set-password`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: srv.baseUrl, ...headers },
        body: new URLSearchParams(fields).toString()
      });
    try {
      // Valid link: a form that carries the context, never the user's uuid, and leaks nothing via Referer
      const page = await fetch(`${srv.baseUrl}/auth/set-password?context=good-context-123`);
      assert.equal(page.status, 200);
      assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
      assert.match(page.headers.get('cache-control'), /no-store/);
      const html = await page.text();
      assert.match(html, /Set your password/);
      assert.match(html, /name="context" value="good-context-123"/);
      assert.match(html, /autocomplete="new-password"/);
      assert.doesNotMatch(html, /secret-uuid-9/);

      // Expired or unknown link, and junk contexts never reach App ID
      const expired = await fetch(`${srv.baseUrl}/auth/set-password?context=old-context-456`);
      assert.equal(expired.status, 400);
      assert.match(await expired.text(), /expired/);
      const before = confirms.length;
      assert.equal((await fetch(`${srv.baseUrl}/auth/set-password?context=%3Cscript%3E`)).status, 400);
      assert.equal((await fetch(`${srv.baseUrl}/auth/set-password`)).status, 400);
      assert.equal(confirms.length, before);

      // Mismatch, too short, cross-site: nothing changed
      assert.equal((await post({ context: 'good-context-123', password: 'longenough1', confirm: 'different11' })).status, 400);
      assert.equal((await post({ context: 'good-context-123', password: 'short', confirm: 'short' })).status, 400);
      assert.equal((await post({ context: 'good-context-123', password: 'longenough1', confirm: 'longenough1' }, { Origin: 'https://evil.example' })).status, 403);
      assert.equal(changes.length, 0);

      // App ID's password policy refusal is shown, and the form stays usable
      changeStatus = 400;
      const refused = await post({ context: 'good-context-123', password: 'longenough1', confirm: 'longenough1' });
      assert.equal(refused.status, 400);
      const refusedHtml = await refused.text();
      assert.match(refusedHtml, /did not accept that password: Password does not meet the policy/);
      assert.match(refusedHtml, /name="context" value="good-context-123"/);

      // Success: the context is rechecked, App ID gets the uuid it gave us, and the page leads to sign-in
      changeStatus = 200;
      const ok = await post({ context: 'good-context-123', password: 'correct horse battery', confirm: 'correct horse battery' });
      assert.equal(ok.status, 200);
      const okHtml = await ok.text();
      assert.match(okHtml, /Password set/);
      assert.match(okHtml, /href="\/auth\/login"/);
      const last = changes[changes.length - 1];
      assert.deepEqual(last.body, { uuid: 'secret-uuid-9', newPassword: 'correct horse battery' });
      assert.equal(last.headers.Authorization, 'Bearer iam-tok');

      // Expired context on submit: no password change
      const n = changes.length;
      assert.equal((await post({ context: 'old-context-456', password: 'longenough1', confirm: 'longenough1' })).status, 400);
      assert.equal(changes.length, n);
    } finally {
      console.error = origError;
      await srv.close();
    }
  });
});

test('set-password submissions are rate-limited and refused when password sign-in is off', async () => {
  let clock = 5_000_000;
  const calls = [];
  const make = (ownerSignin) =>
    createOwnerManager(
      { appIdManagementUrl: 'https://us-south.appid.test', appIdTenantId: 't1', ownerSignin },
      {
        auth: { getOwnerEmail: async () => 'owner@example.com' },
        iamClient: { getAccessToken: async () => 'tok' },
        fetchImpl: async (url) => {
          calls.push(url);
          if (url.endsWith('/confirmation_result')) return new Response('{"success":true,"uuid":"u1"}', { status: 200 });
          return new Response('{}', { status: 200 });
        },
        now: () => clock
      }
    );
  const mgr = make('both');
  for (let i = 0; i < SET_PASSWORD_MAX_ATTEMPTS; i += 1) {
    assert.equal((await mgr.setPasswordWithContext('ctx-abcdefgh', 'longenough1')).ok, true);
  }
  assert.equal((await mgr.setPasswordWithContext('ctx-abcdefgh', 'longenough1')).reason, 'rate-limited');
  clock += 10 * 60 * 1000;
  assert.equal((await mgr.setPasswordWithContext('ctx-abcdefgh', 'longenough1')).ok, true);

  const google = make('google');
  const n = calls.length;
  assert.equal((await google.checkResetContext('ctx-abcdefgh')).reason, 'disabled');
  assert.equal((await google.setPasswordWithContext('ctx-abcdefgh', 'longenough1')).reason, 'disabled');
  assert.equal(calls.length, n);
});

test('set-password email rate limit: one per interval, a daily cap, v1 placeholder never emailed', async () => {
  let clock = 1_000_000;
  const calls = [];
  let ownerEmail = 'owner@example.com';
  const make = () =>
    createOwnerManager(
      { appIdManagementUrl: 'https://us-south.appid.test', appIdTenantId: 't1', ownerSignin: 'both' },
      {
        auth: { getOwnerEmail: async () => ownerEmail },
        iamClient: { getAccessToken: async () => 'tok' },
        fetchImpl: async (url, init) => {
          calls.push({ url, body: init.body });
          return new Response('{}', { status: 200 });
        },
        now: () => clock
      }
    );
  const mgr = make();
  assert.deepEqual(await mgr.sendPasswordEmail(), { sent: true });
  assert.equal(calls[0].url, 'https://us-south.appid.test/management/v4/t1/cloud_directory/forgot_password');
  assert.equal((await mgr.sendPasswordEmail()).reason, 'rate-limited');
  // Concurrent requests cannot slip past the limit
  clock += PASSWORD_EMAIL_MIN_INTERVAL_MS;
  const both = await Promise.all([mgr.sendPasswordEmail(), mgr.sendPasswordEmail()]);
  assert.equal(both.filter((r) => r.sent).length, 1);
  for (let i = 2; i < PASSWORD_EMAIL_MAX_PER_DAY; i += 1) {
    clock += PASSWORD_EMAIL_MIN_INTERVAL_MS;
    assert.equal((await mgr.sendPasswordEmail()).sent, true);
  }
  clock += PASSWORD_EMAIL_MIN_INTERVAL_MS;
  assert.equal((await mgr.sendPasswordEmail()).reason, 'rate-limited');
  assert.equal(calls.length, PASSWORD_EMAIL_MAX_PER_DAY);
  clock += 24 * 60 * 60 * 1000;
  assert.equal((await mgr.sendPasswordEmail()).sent, true);

  ownerEmail = 'owner@enterprise-vibes.local';
  const placeholder = make();
  assert.equal((await placeholder.sendPasswordEmail()).reason, 'no-owner');
  assert.equal(calls.length, PASSWORD_EMAIL_MAX_PER_DAY + 1);
});

test('owner claim without App ID management URL stores the email; ADMIN_EMAIL disables claiming', async () => {
  await withTempDir(async (dir) => {
    const common = {
      sessionSecret: 's',
      bootstrapToken: 'b',
      appIdOauthServerUrl: 'https://appid.test/oauth/v4/t',
      appIdClientId: 'c',
      appIdClientSecret: 'x',
      appIdManagementUrl: '',
      appIdTenantId: ''
    };
    const srv = await startTestServer({ ...common, localDataDir: path.join(dir, 'a'), adminEmail: '' });
    try {
      const cookie = await bootstrapLogin(srv.baseUrl, 'b');
      const res = await fetch(`${srv.baseUrl}/api/owner/claim`, {
        method: 'POST',
        headers: { Cookie: cookie, ...JSON_HEADERS },
        body: JSON.stringify({ email: 'me@example.com' })
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.password, null);
      assert.equal(body.appIdUserCreated, false);
      assert.match(body.message, /manually/);
    } finally {
      await srv.close();
    }

    const fixed = await startTestServer({ ...common, localDataDir: path.join(dir, 'b'), adminEmail: 'boss@example.com' });
    try {
      const cookie = await bootstrapLogin(fixed.baseUrl, 'b');
      const status = await (await fetch(`${fixed.baseUrl}/api/owner`, { headers: { Cookie: cookie } })).json();
      assert.deepEqual(status, { email: 'boss@example.com', claimable: false });
      const res = await fetch(`${fixed.baseUrl}/api/owner/claim`, {
        method: 'POST',
        headers: { Cookie: cookie, ...JSON_HEADERS },
        body: JSON.stringify({ email: 'me@example.com' })
      });
      assert.equal(res.status, 409);
    } finally {
      await fixed.close();
    }
  });
});

test("only the owner's preview frame tells the studio which page it shows; files, share links and the public site stay as they are", async () => {
  // Where the script goes: first in <head>, and never in front of the doctype.
  const put = (html) => withScript(Buffer.from(html, 'latin1'), '<x>').toString('latin1');
  for (const [html, want] of [
    ['<!doctype html>\n<html lang="en">\n<head>\n<title>é</title>', '<!doctype html>\n<html lang="en">\n<head><x>\n<title>é</title>'],
    ['\xef\xbb\xbf<!-- <head> --><!DOCTYPE html><HTML data-a="1>2"><HEAD data-b=\'>\'>', '\xef\xbb\xbf<!-- <head> --><!DOCTYPE html><HTML data-a="1>2"><HEAD data-b=\'>\'><x>'],
    ['<!doctype html><html><body>Hi<header>', '<!doctype html><html><x><body>Hi<header>'],
    ['<!doctype html><header>Hi</header>', '<!doctype html><x><header>Hi</header>'],
    ['Hello', '<x>Hello'],
    ['', '<x>'],
    ['\xff\xfe<\0h\0', '\xff\xfe<\0h\0']
  ]) assert.equal(put(html), want, html);

  await withTempDir(async (dir) => {
    const publicDir = new URL('../public/', import.meta.url).pathname;
    const common = { localDataDir: dir, shareSecret: 'k', publicDir };
    const studio = await startTestServer({ ...common });
    const site = await startTestServer({ ...common, appRole: 'site', shareMode: 'public', siteCspMode: 'strict', studioOrigin: 'https://studio.example' });
    const page = '<!doctype html><html lang="en"><head><title>About</title></head><body>About</body></html>';
    try {
      for (const [p, content] of [['a&b.html', page], ['team/index.html', page], ['notes.txt', '<head>']]) {
        assert.equal((await fetch(`${studio.baseUrl}/api/site/file`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ path: p, content }) })).status, 200);
      }
      const frame = { 'Sec-Fetch-Dest': 'iframe' };
      for (const [where, srv, csp] of [['one address', studio, /sandbox allow-scripts/], ['its own address', site, /script-src 'self';.*frame-ancestors 'self' https:\/\/studio\.example/]]) {
        const port = Number(new URL(srv.baseUrl).port);
        const get = async (p, headers) => { const r = await rawGet(port, p, headers); return { ...r, text: r.body.toString() }; };
        const owner = srv.share.createPreviewToken();
        const script = `/s/${owner}/_ev/preview-page.js`;
        const tag = (p) => `<head><script src="${script}" data-page="${p}"></script><title>`;
        const about = await get(`/s/${owner}/a&b`, frame);
        assert.equal(about.text, page.replace('<head><title>', tag('a&amp;b.html')), where);
        assert.match(about.headers['content-security-policy'], csp, 'the policy is the same as ever');
        assert.equal((await get(`/s/${owner}/a&b`)).headers['content-security-policy'], about.headers['content-security-policy']);
        assert.ok((await get(`/s/${owner}/team/`, frame)).text.includes(tag('team/index.html')));
        const js = await get(script);
        assert.equal(js.status, 200);
        assert.match(js.headers['content-type'], /javascript/);
        // Everything else is served as it is in the file.
        assert.equal((await get(`/s/${owner}/a&b`)).text, page, 'Launch: its own tab');
        assert.equal((await get(`/s/${owner}/notes.txt`, frame)).text, '<head>');
        const agent = srv.share.createPreviewToken({ agent: true });
        assert.equal((await get(`/s/${agent}/a&b`, frame)).text, page, "an agent's preview");
        assert.equal((await get(`/s/${agent}/_ev/preview-page.js`)).status, 404);
      }
      const { link } = await (await fetch(`${studio.baseUrl}/api/share/links`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ label: 'x', ttlDays: 7 }) })).json();
      const shared = new URL(link.url);
      for (const p of ['a&b', '_ev/preview-page.js']) {
        const r = await rawGet(Number(shared.port), `${shared.pathname}${p}`, frame);
        assert.deepEqual([r.status, p === 'a&b' ? r.body.toString() : page], [p === 'a&b' ? 200 : 404, page], `a share link: ${p}`);
      }
      const open = await rawGet(Number(new URL(site.baseUrl).port), '/a&b', frame);
      assert.equal(open.body.toString(), page, 'the public site');
      assert.equal((await rawGet(Number(new URL(site.baseUrl).port), '/_ev/preview-page.js')).status, 404);
      assert.equal(await (await fetch(`${studio.baseUrl}/api/site/file?path=${encodeURIComponent('a&b.html')}`)).text(), page);
    } finally {
      await Promise.all([studio.close(), site.close()]);
    }
  });
});

/** GET without automatic decompression (fetch would hide Content-Encoding). */
function rawGet(port, pathName, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: pathName, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

test('gzip: text studio, /_carbon and hosted files >= 1 KB are gzipped when accepted, with Vary; others untouched', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({ localDataDir: dir, shareMode: 'public', sessionSecret: 'gzip-test-secret' });
    try {
      const gz = { 'Accept-Encoding': 'gzip, deflate, br' };
      const publicDir = srv.config.publicDir;

      // Studio static asset: gzipped bytes decode to the file on disk.
      const studioJs = await fs.readFile(path.join(publicDir, 'studio.js'));
      const js = await rawGet(srv.port, '/studio.js', gz);
      assert.equal(js.status, 200);
      assert.equal(js.headers['content-encoding'], 'gzip');
      assert.equal(js.headers.vary, 'Accept-Encoding');
      assert.equal(Number(js.headers['content-length']), js.body.length);
      assert.ok(js.body.length < studioJs.length);
      assert.deepEqual(zlib.gunzipSync(js.body), studioJs);
      assert.match(js.headers['content-type'], /javascript/);

      // No Accept-Encoding, identity, or gzip;q=0 -> plain bytes, still Vary.
      for (const headers of [{}, { 'Accept-Encoding': 'identity' }, { 'Accept-Encoding': 'gzip;q=0, *' }]) {
        const plain = await rawGet(srv.port, '/studio.js', headers);
        assert.equal(plain.headers['content-encoding'], undefined, JSON.stringify(headers));
        assert.equal(plain.headers.vary, 'Accept-Encoding');
        assert.deepEqual(plain.body, studioJs);
      }

      // /_carbon: gzipped once and served from the in-memory cache on repeat requests (same bytes).
      const carbonPath = `/_carbon/${CARBON_VERSION}/carbon.css`;
      const carbonCss = await fs.readFile(path.join(publicDir, '_carbon', CARBON_VERSION, 'carbon.css'));
      const c1 = await rawGet(srv.port, carbonPath, gz);
      const c2 = await rawGet(srv.port, carbonPath, gz);
      assert.equal(c1.headers['content-encoding'], 'gzip');
      assert.equal(c1.headers.vary, 'Accept-Encoding');
      assert.match(c1.headers['cache-control'], /max-age=604800/);
      assert.equal(c1.headers['access-control-allow-origin'], '*');
      assert.deepEqual(c1.body, c2.body);
      assert.deepEqual(zlib.gunzipSync(c1.body), carbonCss);

      // Binary types are never compressed and get no Vary.
      const font = await rawGet(srv.port, `/_carbon/${CARBON_VERSION}/fonts/IBMPlexSans-Regular-Latin1.woff2`, gz);
      assert.equal(font.status, 200);
      assert.equal(font.headers['content-encoding'], undefined);
      assert.equal(font.headers.vary, undefined);

      // Hosted site: large HTML is gzipped, files under 1 KB are sent as-is.
      const bigHtml = `<!doctype html><html lang="en"><body>${'<p>Hello hosted gzip</p>'.repeat(200)}</body></html>`;
      await srv.storage.updateSingleFile('big.html', bigHtml, 'gzip test');
      await srv.storage.updateSingleFile('small.txt', 'tiny', 'gzip test');
      const big = await rawGet(srv.port, '/site/big.html', gz);
      assert.equal(big.status, 200);
      assert.equal(big.headers['content-encoding'], 'gzip');
      assert.equal(big.headers.vary, 'Accept-Encoding');
      assert.equal(zlib.gunzipSync(big.body).toString('utf8'), bigHtml);
      assert.ok(big.headers['content-security-policy'], 'site CSP is kept');
      const small = await rawGet(srv.port, '/site/small.txt', gz);
      assert.equal(small.status, 200);
      assert.equal(small.headers['content-encoding'], undefined);
      assert.equal(small.headers.vary, undefined);
      assert.equal(small.body.toString('utf8'), 'tiny');

      // JSON API responses are never compressed.
      const health = await rawGet(srv.port, '/healthz', gz);
      assert.equal(health.headers['content-encoding'], undefined);
    } finally {
      await srv.close();
    }
  });
});

// ---------------------------------------------------------------------------
// v2.0.0 pre-release review fixes
// ---------------------------------------------------------------------------

test('launch link: a rotated BOOTSTRAP_TOKEN re-arms it; the consumed marker stores a token hash, not the token', async () => {
  await withTempDir(async (dir) => {
    const storage = createStorage({ storageMode: 'local', localDataDir: dir, appRole: 'studio' });
    const auth = (token, extra = {}) =>
      createAuthManager({ storageMode: 'local', appRole: 'studio', bootstrapToken: token, bootstrapTokenIssuedAt: new Date().toISOString(), sessionSecret: 's', ...extra }, { storage });

    const first = auth('first-launch-token-aaaaaaaaaaaaaaaaaaaaaa');
    assert.equal((await first.handleBootstrap('first-launch-token-aaaaaaaaaaaaaaaaaaaaaa')).ok, true);
    const replay = await first.handleBootstrap('first-launch-token-aaaaaaaaaaaaaaaaaaaaaa');
    assert.equal(replay.ok, false);
    assert.equal(replay.code, 'used');
    const marker = JSON.parse(await fs.readFile(path.join(dir, '_meta/bootstrap.json'), 'utf8'));
    assert.equal(marker.tokenHash, crypto.createHash('sha256').update('first-launch-token-aaaaaaaaaaaaaaaaaaaaaa').digest('hex'));
    assert.doesNotMatch(JSON.stringify(marker), /first-launch-token/);

    // rotate_bootstrap_token -> new BOOTSTRAP_TOKEN: usable exactly once, and the old token stays invalid
    const rotated = auth('second-launch-token-bbbbbbbbbbbbbbbbbbbbb', { bootstrapTokenRotated: true });
    assert.equal(await rotated.isBootstrapConsumed(), false);
    assert.equal((await rotated.checkBootstrapToken('first-launch-token-aaaaaaaaaaaaaaaaaaaaaa')).code, 'invalid');
    assert.equal((await rotated.handleBootstrap('second-launch-token-bbbbbbbbbbbbbbbbbbbbb')).ok, true);
    assert.equal((await rotated.handleBootstrap('second-launch-token-bbbbbbbbbbbbbbbbbbbbb')).code, 'used');
  });

  await withTempDir(async (dir) => {
    // A v1 marker has no token hash: it still blocks the same token, until the token is rotated.
    await fs.mkdir(path.join(dir, '_meta'), { recursive: true });
    await fs.writeFile(path.join(dir, '_meta/bootstrap.json'), JSON.stringify({ consumed: true, consumedAt: '2026-01-01T00:00:00Z', actor: 'v1' }));
    const storage = createStorage({ storageMode: 'local', localDataDir: dir, appRole: 'studio' });
    const v1Token = 'v1-launch-token-cccccccccccccccccccccccc';
    const notRotated = createAuthManager({ storageMode: 'local', appRole: 'studio', bootstrapToken: v1Token, sessionSecret: 's' }, { storage });
    assert.equal((await notRotated.handleBootstrap(v1Token)).code, 'used');
    assert.equal(await notRotated.isBootstrapConsumed(), true);

    const newToken = 'v2-launch-token-dddddddddddddddddddddddd';
    const rotated = createAuthManager(
      { storageMode: 'local', appRole: 'studio', bootstrapToken: newToken, bootstrapTokenIssuedAt: new Date().toISOString(), sessionSecret: 's', bootstrapTokenRotated: true },
      { storage }
    );
    const ok = await rotated.handleBootstrap(newToken);
    assert.equal(ok.ok, true);
    assert.equal(ok.session.method, 'bootstrap-launch-url');
    assert.equal((await rotated.handleBootstrap(newToken)).code, 'used');
    // Storage callers that pass no hash still see a consumed link
    assert.equal(await storage.isBootstrapConsumed(), true);
  });
});

test('launchLinkExpired: 7 days from the issue time by the server clock, failing closed on a missing or invalid time', () => {
  const issued = '2026-12-15T10:00:00Z';
  const at = (iso) => Date.parse(iso);
  assert.equal(launchLinkExpired(issued, at('2026-12-15T10:00:00Z')), false);
  assert.equal(launchLinkExpired(issued, at('2026-12-22T09:59:59Z')), false);
  assert.equal(launchLinkExpired(issued, at('2026-12-22T10:00:00Z')), true);
  assert.equal(launchLinkExpired('2026-12-15T11:00:00+01:00', at('2026-12-22T09:59:59Z')), false);
  // A little clock skew is fine; a time further ahead would stretch the 7 days, so it's refused.
  assert.equal(launchLinkExpired(issued, at('2026-12-15T09:30:00Z')), false);
  assert.equal(launchLinkExpired(issued, at('2026-12-15T08:59:59Z')), true);
  for (const bad of ['', undefined, null, 'soon', '2026-12-15', '1765792800000', '2026-13-45T10:00:00Z', 'null']) {
    assert.equal(launchLinkExpired(bad, at(issued)), true, String(bad));
  }
});

test('launch link expiry: friendly page, not consumed, signed-in visitors go in, and rotation brings the owner back', async () => {
  await withTempDir(async (dir) => {
    const common = { localDataDir: dir, sessionSecret: 'sess', bootstrapToken: 'expiring-token' }; // pragma: allowlist secret
    const daysAgo = (d) => new Date(Date.now() - d * 24 * 60 * 60 * 1000).toISOString();
    const post = (srv, token, headers = {}) => fetch(`${srv.baseUrl}/auth/bootstrap`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: srv.baseUrl, ...headers },
      body: new URLSearchParams({ token }).toString()
    });

    // Expired, and a missing or invalid issue time (fail closed): no session from GET or POST, whatever the client's clock says.
    for (const [bootstrapTokenIssuedAt, adminEmail] of [[daysAgo(7.01), 'o@example.com'], ['', 'o@example.com'], ['not-a-time', '']]) {
      const srv = await startTestServer({ ...common, adminEmail, bootstrapTokenIssuedAt });
      try {
        const page = await fetch(`${srv.baseUrl}/auth/bootstrap?token=expiring-token`, { headers: { Date: daysAgo(6) } });
        assert.equal(page.status, 403);
        const html = await page.text();
        assert.match(html, /This launch link has expired/);
        assert.match(html, /rotate_bootstrap_token/);
        assert.match(html, /href="\/studio"/);
        if (adminEmail) assert.match(html, /Email me a link to set my password/);
        else assert.match(html, /Sign-in was never set up/);
        const res = await post(srv, 'expiring-token', { Date: daysAgo(6) });
        assert.equal(res.status, 403);
        assert.equal(res.headers.get('set-cookie'), null);
        assert.equal(await srv.auth.isBootstrapConsumed(), false);
        // A wrong token still learns nothing about expiry.
        assert.equal((await fetch(`${srv.baseUrl}/auth/bootstrap?token=other`)).status, 401);
      } finally {
        await srv.close();
      }
    }

    // Unused for 6.9 days: still works, once.
    let cookie;
    const valid = await startTestServer({ ...common, adminEmail: 'o@example.com', bootstrapTokenIssuedAt: daysAgo(6.9) });
    try {
      cookie = await bootstrapLogin(valid.baseUrl, 'expiring-token');
      assert.equal((await post(valid, 'expiring-token')).status, 403);
    } finally {
      await valid.close();
    }

    // Rotated, then expired unused: someone still signed in goes straight in, anyone else sees the page.
    const expired = await startTestServer({ ...common, bootstrapToken: 'rotated-1', adminEmail: 'o@example.com', bootstrapTokenIssuedAt: daysAgo(8) }); // pragma: allowlist secret
    try {
      const go = await fetch(`${expired.baseUrl}/auth/bootstrap?token=rotated-1`, { redirect: 'manual', headers: { Cookie: cookie } });
      assert.equal(go.status, 302);
      assert.equal(go.headers.get('location'), '/studio');
      const posted = await post(expired, 'rotated-1', { Cookie: cookie });
      assert.equal(posted.status, 303);
      assert.equal(posted.headers.get('location'), '/studio');
      assert.equal((await fetch(`${expired.baseUrl}/auth/bootstrap?token=rotated-1`, { redirect: 'manual' })).status, 403);
    } finally {
      await expired.close();
    }

    // Rotated again and deployed: a new token with a new issue time works.
    const rotated = await startTestServer({ ...common, bootstrapToken: 'rotated-2', bootstrapTokenRotated: true, adminEmail: 'o@example.com', bootstrapTokenIssuedAt: daysAgo(0) }); // pragma: allowlist secret
    try {
      assert.ok(await bootstrapLogin(rotated.baseUrl, 'rotated-2'));
      assert.equal((await fetch(`${rotated.baseUrl}/auth/bootstrap?token=rotated-1`)).status, 401);
    } finally {
      await rotated.close();
    }
  });
});

test('launch link: the confirm page left open past the deadline no longer signs in', async () => {
  await withTempDir(async (dir) => {
    const storage = createStorage({ storageMode: 'local', localDataDir: dir, appRole: 'studio' });
    let clock = Date.parse('2026-12-22T09:59:00Z');
    const auth = createAuthManager(
      { storageMode: 'local', appRole: 'studio', bootstrapToken: 't', bootstrapTokenIssuedAt: '2026-12-15T10:00:00Z', sessionSecret: 's' }, // pragma: allowlist secret
      { storage, now: () => clock }
    );
    assert.equal((await auth.checkBootstrapToken('t')).ok, true);
    clock += 60 * 1000;
    const late = await auth.handleBootstrap('t');
    assert.deepEqual([late.ok, late.code, late.status], [false, 'expired', 403]);
    assert.equal(await auth.isBootstrapConsumed(), false);
  });
});

test('launch link re-armed by rotation lets an owner-less upgraded studio claim sign-in', async () => {
  await withTempDir(async (dir) => {
    await fs.mkdir(path.join(dir, '_meta'), { recursive: true });
    await fs.writeFile(path.join(dir, '_meta/bootstrap.json'), JSON.stringify({ consumed: true, actor: 'owner@enterprise-vibes.local' }));
    const common = { localDataDir: dir, sessionSecret: 'sess', adminEmail: '', appIdManagementUrl: '', appIdTenantId: '' };

    const before = await startTestServer({ ...common, bootstrapToken: 'v1-token' });
    try {
      const used = await fetch(`${before.baseUrl}/auth/bootstrap?token=v1-token`);
      assert.equal(used.status, 403);
      assert.match(await used.text(), /rotate_bootstrap_token/);
    } finally {
      await before.close();
    }

    const after = await startTestServer({ ...common, bootstrapToken: 'rotated-token', bootstrapTokenRotated: true });
    try {
      const cookie = await bootstrapLogin(after.baseUrl, 'rotated-token');
      const res = await fetch(`${after.baseUrl}/api/owner/claim`, {
        method: 'POST',
        headers: { Cookie: cookie, ...JSON_HEADERS },
        body: JSON.stringify({ email: 'owner@enterprise-vibes.local' })
      });
      assert.equal(res.status, 200);
      assert.equal((await res.json()).email, 'owner@enterprise-vibes.local');
      const posture = await (await fetch(`${after.baseUrl}/api/posture`, { headers: { Cookie: cookie } })).json();
      assert.equal(posture.security.bootstrapOneTimeUsed, true);
    } finally {
      await after.close();
    }
  });
});

test('share tokens use SHARE_SECRET (SESSION_SECRET only as a fallback); revocations reach the site within 5 s', async () => {
  assert.equal(SHARE_CACHE_MS, 5_000);
  const storage = memoryShareStorage();
  const studio = createShareManager({ shareSecret: 'share-key', sessionSecret: 'session-key', shareMode: 'link' }, { storage });
  const siteApp = createShareManager({ shareSecret: 'share-key', shareMode: 'link' }, { storage });
  const sessionKeyed = createShareManager({ sessionSecret: 'session-key', shareMode: 'link' }, { storage });
  const preview = studio.createPreviewToken();
  assert.ok(siteApp.decodeToken(preview));
  assert.equal(sessionKeyed.decodeToken(preview), null);
  // Local development: no SHARE_SECRET, SESSION_SECRET signs share tokens
  const devA = createShareManager({ sessionSecret: 'dev-key', shareMode: 'link' }, { storage });
  const devB = createShareManager({ sessionSecret: 'dev-key', shareMode: 'link' }, { storage });
  assert.ok(devB.decodeToken(devA.createPreviewToken()));

  let clock = Date.now();
  const timed = createShareManager({ shareSecret: 'k', shareMode: 'link' }, { storage, now: () => clock });
  const bases = { siteBase: 'https://site.example', studioBase: 'https://studio.example' };
  const link = await timed.createLink({ label: 'cache' }, bases);
  const siteView = createShareManager({ shareSecret: 'k', shareMode: 'link' }, { storage, now: () => clock });
  const token = new URL(link.siteUrl).pathname.split('/')[2];
  assert.ok(await siteView.resolveToken(token));
  await timed.revokeLink(link.id);
  clock += 4_000;
  assert.ok(await siteView.resolveToken(token), 'still cached inside the window');
  clock += 1_500;
  assert.equal(await siteView.resolveToken(token), null);
});

test('site app: friendly page before the first publish; framing limited to self when the studio origin is unknown', async () => {
  await withTempDir(async (dir) => {
    const origError = console.error;
    console.error = () => {};
    // storageMode 'cos' without a bucket uses the local backend, but the app behaves as deployed.
    const cosLike = await startTestServer({ localDataDir: dir, appRole: 'site', shareMode: 'public', storageMode: 'cos', shareSecret: 'k' });
    const localDev = await startTestServer({ localDataDir: dir, appRole: 'site', shareMode: 'public', storageMode: 'local', shareSecret: 'k' });
    try {
      const home = await fetch(`${cosLike.baseUrl}/`);
      assert.equal(home.status, 404);
      assert.match(home.headers.get('content-type'), /text\/html/);
      assert.match(await home.text(), /been published yet/);
      await assert.rejects(fs.access(path.join(dir, '_meta/manifest.json')));

      // Studio seeding (what the studio does on boot) publishes the starter page
      const studioStorage = createStorage({ storageMode: 'local', localDataDir: dir, appRole: 'studio' });
      let failures = 0;
      const flaky = {
        ensureInitialized: async () => {
          if (failures < 2) {
            failures += 1;
            throw new Error('trusted profile not linked yet');
          }
          return studioStorage.ensureInitialized();
        }
      };
      const errors = [];
      assert.equal(await seedWorkspaceOnBoot(flaky, { attempts: 3, delayMs: 0, sleep: async () => {}, onError: (e, n) => errors.push(n) }), true);
      assert.deepEqual(errors, [1, 2]);
      assert.equal(await seedWorkspaceOnBoot({ ensureInitialized: async () => { throw new Error('x'); } }, { attempts: 2, sleep: async () => {} }), false);

      const seeded = await fetch(`${cosLike.baseUrl}/`);
      assert.equal(seeded.status, 200);
      const csp = seeded.headers.get('content-security-policy');
      assert.match(csp, /frame-ancestors 'self';/);
      assert.doesNotMatch(csp, /frame-ancestors \*/);
      // A missing file after publishing is a plain 404, not the "not published" page
      const missing = await fetch(`${cosLike.baseUrl}/nope.css`);
      assert.equal(missing.status, 404);
      assert.doesNotMatch(await missing.text(), /published/);

      assert.match((await fetch(`${localDev.baseUrl}/`)).headers.get('content-security-policy'), /frame-ancestors \*;/);
    } finally {
      console.error = origError;
      await cosLike.close();
      await localDev.close();
    }
  });
});
