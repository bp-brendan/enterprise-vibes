import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

// App ID settings for a signed-in deployment (no real App ID is called: these tests stop before the token exchange).
const APPID_ENV = {
  ...PROD_ENV,
  APPID_OAUTH_SERVER_URL: 'https://appid.example/oauth/v4/tenant',
  APPID_CLIENT_ID: 'client-id',
  APPID_CLIENT_SECRET: 'client-secret' // pragma: allowlist secret
};

const get = (srv, path, headers = {}) => fetch(`${srv.baseUrl}${path}`, { redirect: 'manual', headers });

test('an expired sign-in starts a fresh one once, then shows a page with a way back in (no loop)', async () => {
  const srv = await startServer(APPID_ENV, { iamService: fakeIamService() });
  try {
    // The sign-in tab sat open past 10 minutes: no state cookie any more.
    let res = await get(srv, '/auth/callback?code=abc&state=old-state');
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/auth/login?retry=1');
    assert.match(res.headers.get('set-cookie'), /tc_oidc=;/, 'the stale state cookie is cleared');

    // The retry's sign-in marks its state, so App ID hands back a state the callback recognises as the retry.
    res = await get(srv, '/auth/login?retry=1');
    assert.equal(res.status, 302);
    const state = new URL(res.headers.get('location')).searchParams.get('state');
    assert.ok(state.endsWith('~r'), state);
    const plain = new URL((await get(srv, '/auth/login')).headers.get('location')).searchParams.get('state');
    assert.ok(!plain.endsWith('~r'), 'a normal sign-in is not marked');

    // If that retry also comes back without its cookie (cookies blocked), stop with a friendly page, not a redirect.
    res = await get(srv, `/auth/callback?code=abc&state=${encodeURIComponent(state)}`);
    assert.equal(res.status, 400);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assert.match(html, /Your sign-in timed out/);
    assert.match(html, /<a class="btn" href="\/auth\/login">Sign in again<\/a>/);
    assert.match(html, /name="viewport"/);
    assert.doesNotMatch(html, /<script/i);
  } finally {
    await srv.close();
  }
});

test('a stale callback keeps a safe return-to; a reloaded callback after signing in just goes in', async () => {
  const srv = await startServer(APPID_ENV, { iamService: fakeIamService() });
  try {
    // A sign-in started from the MCP consent page, then a callback for another (older) attempt.
    const back = '/oauth/authorize?client_id=tcc_x&state=1';
    const login = await get(srv, `/auth/login?return=${encodeURIComponent(back)}`);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    let res = await get(srv, '/auth/callback?code=abc&state=some-other-attempt', { Cookie: cookie });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), `/auth/login?retry=1&return=${encodeURIComponent(back)}`);

    // A sign-in from an open page ends on the page that closes its tab; nothing else of ours, and nowhere else.
    for (const [asked, kept] of [['/auth/signed-in', '/auth/signed-in'], ['/auth/signed-in?x=//evil.example', ''], ['//evil.example', ''], ['/api/projects', '']]) {
      const c = (await get(srv, `/auth/login?return=${encodeURIComponent(asked)}`)).headers.get('set-cookie').split(';')[0];
      const r = await get(srv, '/auth/callback?code=abc&state=some-other-attempt', { Cookie: c });
      assert.equal(r.headers.get('location'), `/auth/login?retry=1${kept ? `&return=${encodeURIComponent(kept)}` : ''}`, asked);
    }

    // Already signed in (the callback URL reloaded after a sign-in that worked): straight in, no new sign-in.
    res = await get(srv, '/auth/callback?code=abc&state=used-state', { Cookie: srv.cookieFor('admin@corp.example', 'admin') });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/');
  } finally {
    await srv.close();
  }
});

test('other callback failures keep their plain answers', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    // No App ID configured: 503 text, no redirect.
    const res = await get(srv, '/auth/callback?code=abc&state=x');
    assert.equal(res.status, 503);
    assert.match(res.headers.get('content-type'), /text\/plain/);
  } finally {
    await srv.close();
  }
});
