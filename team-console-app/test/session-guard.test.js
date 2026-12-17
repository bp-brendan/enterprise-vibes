import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { mutatingRoutesFromSource } from '../src/agentActions.js';
import { HANDS_OUT, NEEDS_LESS, needsFresh } from '../src/session-policy.js';
import { CACHE_MS } from '../src/sessionGuard.js';
import { ADMIN, MEMBER, browser, firstAdmin, heldOpen, invited, workplane } from './passkey-helpers.js';

// sessionGuard.js itself is tested in app/test/session-guard.test.js (the file is the same one). Here: that Workplane
// uses it for every session decision, on every route.

const srcDir = new URL('../src/', import.meta.url);
const source = (file) => fs.readFile(new URL(file, srcDir), 'utf8');

test('only sessionGuard.js reads the epoch or the signed-out list, or signs a session', async () => {
  const files = (await fs.readdir(srcDir, { recursive: true })).filter((f) => f.endsWith('.js'));
  const uses = async (re) => {
    const out = [];
    for (const f of files) if (re.test((await source(f)).replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, ''))) out.push(f);
    return out.sort();
  };
  assert.deepEqual(await uses(/(get|bump)SessionEpoch|session-epoch\.json|[gG]etRevokedSessions|revokeSession\b/), ['sessionGuard.js', 'store.js']);
  // Signing with a secret of the app. Each of the others signs something that isn't a session:
  assert.deepEqual(await uses(/createHmac\(/), [
    'ephemeral.js', // who owns a project, in a tag
    'repo/sync.js', // GitHub's signature
    'safeWebhook.js', // notifications to a webhook
    'services/aiProvider.js', // a fingerprint of the external AI key
    'sessionGuard.js',
    'stayAwake.js' // the app's own request to itself
  ]);
  assert.deepEqual(await uses(/\bguard\.issue\(/), ['auth.js']);
  assert.deepEqual(await uses(/SESSION_SECRET|sessionSecret/), ['auth.js', 'config.js', 'notifySecrets.js', 'projectOwners.js', 'server.js', 'services/aiProvider.js']);
});

/** Every route that isn't a read, from the source: { method, path }. `left`: lines it couldn't place. */
async function routesInSource() {
  const server = await source('server.js');
  const parts = [server, await source('cards/routes.js'), await source('oauth.js')];
  const routes = new Map();
  const add = (method, p) => routes.set(`${method} ${p}`, { method, path: p.replace(/:id/g, 'x1') });
  for (const src of parts) {
    for (const r of mutatingRoutesFromSource(src)) add(...r.split(' '));
    for (const m of src.matchAll(/\b(?:p|pathname) === '([^']+)' && method === '(POST|PUT|PATCH|DELETE)'/g)) add(m[2], m[1]);
  }
  // Lines that name the method somewhere else than right after the path.
  for (const m of server.matchAll(/case '([a-z/]+)': \{/g)) add('POST', `/auth/passkey/${m[1]}`);
  const elsewhere = new Map([
    ["if (method !== 'POST') return sendText(res, 405, 'Method Not Allowed');", []], // /auth/passkey/*, above
    ["if (pathname === AWAKE_PATH && method === 'POST') {", ['POST /internal/awake']],
    ["if (method !== 'POST' && method !== 'DELETE') {", ['POST /mcp', 'DELETE /mcp']],
    ["if (method === 'DELETE') {", []], // /mcp
    ["if (method !== 'POST') {", ['POST /hooks/github']],
    ["if (pathname === '/launch' && (method === 'GET' || method === 'POST')) {", ['POST /launch']],
    ["if (method === 'POST' && !fromOwnPage(req, auth.getBaseUrl(req))) {", []],
    ["if (method === 'POST') return sendRedirect(res, '/', [auth.buildSessionCookieHeader(result.session, isHttps)]);", []],
    ["if (passkeyMode && (pathname === '/auth/callback' || (pathname === '/launch' && method === 'POST'))) {", []]
  ]);
  const left = [];
  for (const raw of parts.join('\n').split('\n')) {
    const line = raw.trim();
    if (!/method [!=]== '(POST|PUT|PATCH|DELETE)'/.test(line)) continue;
    if (elsewhere.has(line)) for (const r of elsewhere.get(line)) add(...r.split(' '));
    else if (!/(\b(p|pathname) === '[^']+'|\b\w+Match) && method === '(POST|PUT|PATCH|DELETE)'/.test(line)) left.push(line);
  }
  return { routes: [...routes.values()], left };
}

test('every route that changes something is checked against storage, or is on the short list with a reason', async () => {
  const { routes, left } = await routesInSource();
  assert.deepEqual(left, [], "a route in a shape this test doesn't know: teach it, so that the route is covered");
  assert.ok(routes.length > 80, `${routes.length} routes`);
  const listed = new Set();
  for (const { method, path: p } of routes) {
    const rule = NEEDS_LESS.find((r) => r.method === method && r.path.test(p));
    assert.equal(needsFresh(method, p), !rule, `${method} ${p}`);
    if (rule) listed.add(rule);
  }
  assert.equal(listed.size, NEEDS_LESS.length, 'nothing on the list that is not a route any more');
  for (const r of NEEDS_LESS) assert.ok(r.why.length > 20, String(r.path));
  for (const p of ['/api/something-new', '/auth/new', '/new']) for (const m of ['POST', 'PUT', 'DELETE', 'PURGE']) assert.equal(needsFresh(m, p), true);
  assert.deepEqual(['/api/me', '/api/team', '/', '/auth/login', '/oauth/authorize'].map((p) => needsFresh('GET', p)), [false, false, false, false, true]);
  assert.ok(HANDS_OUT.length < 5);
});

// ---------- two copies of Workplane, one of them behind ----------

const APP_ID = { SIGNIN_METHOD: 'app-id' };

/** Workplane twice on the same storage. `stale()`: an Admin whose session ended, at a copy that doesn't know yet. */
async function pair(mode, fn, t) {
  await workplane(async ({ srv: a, again, clock, groups }) => {
    const b = await again();
    const name = mode === 'passkey' ? '__Host-tc_session' : 'tc_session';
    const first = mode === 'passkey' ? await firstAdmin(a) : null;
    let n = 0;
    const signIn = async (srv, email = ADMIN, role = 'admin') => {
      const who = browser(srv);
      if (mode === 'passkey') {
        assert.equal(email, ADMIN);
        assert.equal((await who.signIn(first.device)).status, 200);
      } else {
        n += 1;
        const { ep } = await srv.auth.guard.begin();
        who.jar.set(name, srv.auth.buildSessionCookieHeader({ email, name: 'A', initials: 'A', role, method: 'appid-oidc', ep, sid: `sid-${n}` }, true).match(/=([^;]+)/)[1]);
      }
      assert.equal(await who.me(), `${role} ${email}`);
      return who;
    };
    const copyOf = (who, srv) => {
      const other = browser(srv);
      for (const [k, v] of who.jar) other.jar.set(k, v);
      return other;
    };
    const stale = async (how = 'logout') => {
      const who = await signIn(a);
      const elsewhere = how === 'logout' ? copyOf(who, b) : await signIn(b);
      const path = how === 'logout' ? '/auth/logout' : '/api/sessions/sign-out-all';
      assert.equal((await elsewhere.fetch(path, { method: 'POST' })).status, 200);
      assert.equal(await who.me(), `admin ${ADMIN}`, 'this copy remembers the session');
      return who;
    };
    await fn({ a, b, signIn, stale, copyOf, clock, groups, name });
  }, { t, env: mode === 'passkey' ? {} : APP_ID });
}

async function snapshot(dir) {
  const out = {};
  for (const f of await fs.readdir(dir, { recursive: true, withFileTypes: true })) {
    if (f.isFile()) out[path.join(f.parentPath, f.name)] = await fs.readFile(path.join(f.parentPath, f.name), 'utf8');
  }
  return out;
}

const HANDED_OUT = /tc_mcp_[A-Za-z0-9_-]{20,}|#invite=|"excludeCredentials"|name="request" value=|[?&]code=/;

for (const mode of ['passkey', 'app-id']) {
  // 'while sending': the headers arrive while the session is good, and the body after it ended.
  for (const how of ['logout', 'sign-out-all', 'while sending']) {
    test(`${mode}: a session ended at another copy (${how}) changes nothing and is handed nothing, on every route`, async (t) => {
      const { routes } = await routesInSource();
      await pair(mode, async ({ a, b, signIn, copyOf, stale }) => {
        const client = await (await browser(a).fetch('/oauth/register', { method: 'POST', body: { client_name: 'x', redirect_uris: ['http://127.0.0.1:4/cb'] } })).json();
        const authorize = `/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: 'http://127.0.0.1:4/cb', code_challenge: 'A'.repeat(43), code_challenge_method: 'S256', state: 's' })}`;
        for (const { method, path: p } of [...routes, { method: 'GET', path: authorize }]) {
          // These carry no session; the launch link and registration are meant to work for anyone.
          if (NEEDS_LESS.some((r) => r.method === method && r.path.test(p))) continue;
          if (how === 'while sending' && method === 'GET') continue;
          const body = { email: 'x@example.com', label: 'x', title: 'x', markdown: 'x', name: 'x', url: 'https://example.com', token: 'x', iamId: 'x', role: 'admin' };
          let before;
          let res;
          let answer;
          if (how === 'while sending') {
            const who = await signIn(a);
            const held = await heldOpen(who, p, { method, body });
            assert.equal((await copyOf(who, b).fetch('/auth/logout', { method: 'POST' })).status, 200);
            before = await snapshot(a.dir);
            res = await held.finish();
            answer = `${res.text} ${res.headers.location} ${res.headers['set-cookie']}`;
          } else {
            const who = await stale(how);
            before = await snapshot(a.dir);
            res = await who.fetch(p, { method, ...(method === 'GET' ? {} : { body }) });
            answer = `${await res.text()} ${res.headers.get('location')} ${res.headers.get('set-cookie')}`;
          }
          const what = `${method} ${p} -> ${res.status}`;
          if (p === '/auth/logout') assert.equal(res.status, 200, what); // ending it again is fine
          else assert.deepEqual(await snapshot(a.dir), before, what);
          assert.doesNotMatch(answer, HANDED_OUT, what);
          assert.doesNotMatch(answer, /tc_session=[^;]/, what);
          if (p.startsWith('/api/') && p !== '/api/demo/role') assert.equal(res.status, 401, what);
        }
      }, t);
    });
  }

  test(`${mode}: an agent's one-time code ends with the session that allowed it`, async (t) => {
    await pair(mode, async ({ b, signIn, copyOf }) => {
      const redirect = 'http://127.0.0.1:33418/callback';
      const verifier = crypto.randomBytes(32).toString('base64url');
      const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
      const connect = async (who, before = async () => {}) => {
        const client = await who.json('/oauth/register', { method: 'POST', body: { client_name: 'Agent', redirect_uris: [redirect] } });
        const ask = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 's', scope: 'mcp:read' });
        const page = await who.fetch(`/oauth/authorize?${ask}`);
        assert.equal(page.status, 200);
        const request = (await page.text()).match(/name="request" value="([^"]+)"/)[1];
        const allowed = await who.fetch('/oauth/authorize', { method: 'POST', form: { request, decision: 'allow' } });
        assert.equal(allowed.status, 302);
        const code = new URL(allowed.headers.get('location')).searchParams.get('code');
        await before();
        const res = await browser(who.srv).fetch('/oauth/token', { method: 'POST', form: { grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: client.client_id, code_verifier: verifier } });
        return { status: res.status, ...(await res.json()) };
      };
      const who = await signIn(b);
      const good = await connect(who);
      assert.equal(good.status, 200);
      const call = (token) => fetch(`${b.baseUrl}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) });
      assert.equal((await call(good.access_token)).status, 200);
      const ended = await connect(who, async () => { await copyOf(who, b).fetch('/auth/logout', { method: 'POST' }); });
      assert.deepEqual([ended.status, ended.error], [400, 'invalid_grant']);
      assert.equal((await call(good.access_token)).status, 200, 'signing out ends the session, not the agents connected before');
    }, t);
  });

  test(`${mode}: signing everyone out ends every session, and nobody is signed out by another copy being behind`, async (t) => {
    await pair(mode, async ({ a, b, signIn, copyOf, clock }) => {
      const admin = await signIn(a);
      const other = await signIn(b);
      assert.equal((await admin.fetch('/api/sessions/sign-out-all', { method: 'POST' })).status, 200);
      assert.equal(await admin.me(), 401);
      if (mode === 'passkey') clock.at += CACHE_MS;
      else t.mock.method(Date, 'now', () => clock.at + CACHE_MS + 5000);
      assert.equal(await other.me(), 401, 'within 30 seconds elsewhere');
      // A new epoch that copy b hasn't heard of: it looks again instead of saying signed out.
      const back = await signIn(a);
      assert.equal(await copyOf(back, b).me(), `admin ${ADMIN}`);
    }, t);
  });
}

test('OAuth: a body that is too large is said to be that', async (t) => {
  await pair('app-id', async ({ a }) => {
    for (const size of [100_000, 1_500_000, 2_500_000]) {
      const res = await browser(a).fetch('/oauth/register', { method: 'POST', body: { client_name: 'x'.repeat(size) } });
      assert.deepEqual([res.status, (await res.json()).error], [413, 'invalid_client_metadata'], String(size));
    }
  }, t);
});

test('an address the session check and the router could read differently is refused', async (t) => {
  await pair('app-id', async ({ a, signIn }) => {
    const admin = await signIn(a);
    for (const p of ['/api\\mcp-tokens', '/api/mcp-tokens#/mcp', '/hooks/github/..\\..\\api\\mcp-tokens']) {
      const res = await (await heldOpen(admin, p, { body: { label: 'mine' } })).finish();
      assert.equal(res.status, 400, p);
    }
    assert.deepEqual(await a.store.getMcpTokens(), []);
  }, t);
});

test('passkey: an old session gets no new passkey, link or reset and can not renew itself', async (t) => {
  await pair('passkey', async ({ a, stale, name }) => {
    const before = JSON.stringify((await a.store.getPasskeys()).accounts.map((x) => x.passkeys.length));
    for (const how of ['logout', 'sign-out-all']) {
      const who = await stale(how);
      const cookie = who.jar.get(name);
      const { id } = (await who.json('/api/me/passkeys')).passkeys[0];
      assert.equal((await who.create()).code, 'no_link');
      assert.equal((await who.fetch(`/api/me/passkeys/${id}`, { method: 'DELETE' })).status, 401);
      for (const p of ['sign-in-link', 'reset-sign-in']) assert.equal((await who.fetch(`/api/team/${p}`, { method: 'POST', body: { email: MEMBER } })).status, 401);
      assert.equal(who.jar.get(name), cookie);
    }
    assert.equal(JSON.stringify((await a.store.getPasskeys()).accounts.map((x) => x.passkeys.length)), before);
  }, t);
});

test('passkey: signed out everywhere while someone signs in: what they get is over too', async (t) => {
  await workplane(async ({ srv, again }) => {
    const b = await again();
    const update = srv.store.updatePasskeys;
    const meanwhile = async (act) => {
      srv.store.updatePasskeys = async (...args) => { await b.store.bumpSessionEpoch(); return update(...args); };
      try { return await act(); } finally { srv.store.updatePasskeys = update; }
    };
    const who = browser(srv);
    const made = await meanwhile(() => who.create({ launch: 'launch-token-for-tests' }));
    assert.deepEqual([made.status, await who.me()], [200, 401]);
    assert.deepEqual([(await who.signIn(made.device)).status, await who.me()], [200, `admin ${ADMIN}`]);
    assert.deepEqual([(await meanwhile(() => who.signIn(made.device))).status, await who.me()], [200, 401]);
  }, { t });
});

test('passkey: a reset or a removed passkey at one copy stops changes at the other at once, and looking within 30 seconds', async (t) => {
  await workplane(async ({ srv, again, clock }) => {
    const b = await again();
    const admin = await firstAdmin(srv);
    const user = await invited(admin, MEMBER, b);
    assert.equal(await user.me(), `user ${MEMBER}`);
    const save = () => user.fetch('/api/me/avatar', { method: 'PUT', body: { avatarDataUrl: '' } });
    assert.equal((await save()).status, 200);
    assert.equal((await admin.fetch('/api/team/reset-sign-in', { method: 'POST', body: { email: MEMBER } })).status, 200);
    assert.equal(await user.me(), `user ${MEMBER}`, 'copy b remembers it, for looking');
    assert.equal((await save()).status, 401);
    clock.at += CACHE_MS;
    assert.equal(await user.me(), 401);
  }, { t });
});

test('two copies (conditional writes): one link lets one person in, and an answer works once', async (t) => {
  await workplane(async ({ srv, again }) => {
    const b = await again();
    const race = await Promise.all([srv, b].map((s) => browser(s).create({ launch: 'launch-token-for-tests' })));
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 403]);
    const won = race.find((r) => r.status === 200);
    const here = browser(srv);
    const start = await here.post('signin/start');
    const credential = won.device.get(start.options, 'https://workplane.example.com');
    const there = browser(b);
    for (const [k, v] of here.jar) there.jar.set(k, v);
    const twice = await Promise.all([here, there].map((w) => w.post('signin/finish', { credential })));
    assert.equal(twice.filter((r) => r.status === 200).length, 1, twice.map((r) => r.code).join());
  }, { t });
});
