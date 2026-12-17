import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { CROSS_ORIGIN_ROUTES, originAllowed } from '../src/requestOrigin.js';
import { PROD_ENV, fakeIamService, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const SIBLING = 'https://other-app.abc123.us-south.codeengine.appdomain.cloud';
const source = await fs.readFile(new URL('../src/server.js', import.meta.url), 'utf8');

async function signedInServer() {
  const srv = await startServer(
    { ...PROD_ENV, ADMIN_EMAILS: ADMIN, BOOTSTRAP_TOKEN: 'launch-o', BOOTSTRAP_TOKEN_ISSUED_AT: new Date().toISOString() }, // pragma: allowlist secret
    { iamService: fakeIamService() }
  );
  const res = await fetch(`${srv.baseUrl}/launch`, { method: 'POST', redirect: 'manual', headers: { Origin: srv.baseUrl }, body: new URLSearchParams({ token: 'launch-o' }) });
  return { srv, cookie: res.headers.get('set-cookie').split(';')[0] };
}

/** Every "pathname === '/x' && method === 'POST'" in server.js, some routes with an id in the path, and one no route knows. */
function changingRoutes() {
  const found = [...source.matchAll(/pathname === '([^']+)' && method === '(POST|PUT|PATCH|DELETE)'/g)].map((m) => [m[2], m[1]]);
  return [
    ...found,
    ['POST', '/api/projects/p1/deploy'],
    ['POST', '/api/agent-requests/r1/approve'],
    ['POST', '/api/mcp-tokens/t1/regenerate'],
    ['DELETE', '/api/mcp-tokens/t1'],
    ['POST', '/api/added-tomorrow']
  ].filter(([, p]) => !CROSS_ORIGIN_ROUTES.has(p) && !p.startsWith('/oauth/'));
}

test("a signed-in Admin's browser can't be used by another site, on any changing route", async () => {
  const { srv, cookie } = await signedInServer();
  try {
    const routes = changingRoutes();
    assert.ok(routes.length >= 30, `found ${routes.length} routes`);
    for (const [method, path] of routes) {
      for (const headers of [
        { Origin: SIBLING, 'Sec-Fetch-Site': 'same-site', 'Content-Type': 'text/plain; application/json' },
        { Origin: SIBLING, 'Content-Type': 'application/json' },
        { Origin: 'null', 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'application/json' },
        { 'Sec-Fetch-Site': 'same-site', 'Content-Type': 'application/json' }
      ]) {
        const res = await fetch(srv.baseUrl + path, { method, headers: { Cookie: cookie, ...headers }, body: '{}' });
        assert.equal(res.status, 403, `${method} ${path} ${JSON.stringify(headers)}`);
        assert.match((await res.json()).error, /own page/);
      }
    }
  } finally {
    await srv.close();
  }
});

test("Workplane's own pages and tools that aren't browsers still work; the body must really be JSON", async () => {
  const { srv, cookie } = await signedInServer();
  try {
    for (const headers of [{ Origin: srv.baseUrl, 'Sec-Fetch-Site': 'same-origin' }, {}]) {
      const saved = await fetch(`${srv.baseUrl}/api/me/app-prefs`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json', ...headers }, body: '{}' });
      assert.equal(saved.status, 200, JSON.stringify(headers));
    }
    const notJson = await fetch(`${srv.baseUrl}/api/url-preview`, { method: 'POST', headers: { Cookie: cookie, Origin: srv.baseUrl, 'Content-Type': 'text/plain; application/json' }, body: '{"url":"https://example.com"}' });
    assert.equal(notJson.status, 415);
  } finally {
    await srv.close();
  }
});

test('the exceptions stay few, with a reason each, and each still guards itself', async () => {
  assert.deepEqual([...CROSS_ORIGIN_ROUTES.keys()], ['/mcp', '/hooks/github', '/launch']);
  for (const why of CROSS_ORIGIN_ROUTES.values()) assert.ok(why.length > 10);
  const { srv, cookie } = await signedInServer();
  try {
    const post = (path) => fetch(srv.baseUrl + path, { method: 'POST', headers: { Cookie: cookie, Origin: SIBLING, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal((await post('/mcp')).status, 403);
    for (const extra of [{}, { 'X-API-Key': 'junk' }]) { // pragma: allowlist secret
      const sameSite = await fetch(`${srv.baseUrl}/mcp`, { method: 'POST', headers: { Cookie: cookie, 'Sec-Fetch-Site': 'same-site', 'Content-Type': 'application/json', ...extra }, body: '{}' });
      assert.equal(sameSite.status, 403);
    }
    assert.equal((await post('/launch')).status, 403);
    assert.ok([401, 503].includes((await post('/hooks/github')).status));
  } finally {
    await srv.close();
  }
});

test('a second address of the same Workplane works; a page that only claims it does not', () => {
  const req = (headers, method = 'POST') => ({ method, headers });
  const base = 'https://workplane.example';
  assert.equal(originAllowed(req({ origin: 'https://direct.example', host: 'direct.example', 'sec-fetch-site': 'same-origin' }), '/api/x', base), true);
  assert.equal(originAllowed(req({ origin: SIBLING, host: 'direct.example' }), '/api/x', base), false);
  assert.equal(originAllowed(req({ origin: 'https://direct.example', host: 'direct.example', 'sec-fetch-site': 'same-site' }), '/api/x', base), false);
  assert.equal(originAllowed(req({ origin: SIBLING }, 'GET'), '/api/x', base), true);
});

test('only requestOrigin.js decides where a request came from', async () => {
  for (const file of ['server.js', 'oauth.js', 'auth.js', 'mcp.js', 'passkeys.js', 'signInPage.js', 'sessionGuard.js', 'request.js']) {
    const text = await fs.readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /sec-fetch-site/i, file);
  }
});
