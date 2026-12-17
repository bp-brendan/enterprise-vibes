import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createApp } from '../src/server.js';
import { HANDS_OUT, NEEDS_LESS, needsFresh } from '../src/session-policy.js';
import { createSiteAuth } from '../src/site-auth.js';
import { CACHE_MS, createSessionGuard, sharedRead } from '../src/sessionGuard.js';
import { heldOpen } from './helpers/held.js';
import { STUDIO, browser, listen } from './helpers/studio.js';

const SITE = 'https://site.example.com';
const OWNER = 'owner@example.com';
const srcDir = new URL('../src/', import.meta.url);
const source = (file) => fs.readFile(new URL(file, srcDir), 'utf8');

// ---------- the guard by itself ----------

function world({ passkeys = false, revocable = false, needs } = {}) {
  const w = { at: 1_000_000_000, epoch: 0, revoked: [], doc: { accounts: [{ passkeys: [{ recordId: 'pk_a' }] }] }, reads: 0, broken: false };
  const storage = {
    async getSessionEpoch() {
      w.reads += 1;
      if (w.broken) throw new Error('down');
      return w.epoch;
    },
    async bumpSessionEpoch({ from } = {}) {
      if (from !== undefined && from !== w.epoch) return null;
      return (w.epoch += 1);
    },
    getPasskeys: async () => structuredClone(w.doc),
    ...(revocable ? { getRevokedSessions: async () => [...w.revoked], revokeSession: async (sid, exp) => { w.revoked.push({ sid, exp }); } } : {})
  };
  w.copy = (more = {}) => createSessionGuard({
    secret: 's', storage, cookieName: () => 'c', now: () => w.at, passkeyAccount: passkeys ? (doc) => doc.accounts[0] : null, ...(needs ? { needsFresh: needs } : {}), ...more
  });
  return w;
}
const ask = (value, method = 'GET', url = '/') => ({ method, url, headers: { cookie: `c=${value}` } });

test('guard: looking may lag behind for 30 seconds, changing anything never does', async () => {
  const w = world();
  const [here, there] = [w.copy(), w.copy()];
  const cookie = here.issue(await here.begin(), { email: 'a' });
  assert.equal((await here.check(ask(cookie))).email, 'a');
  await there.endAll();
  assert.ok(await here.check(ask(cookie)), 'remembered');
  assert.equal(await there.check(ask(cookie)), null, 'the copy that ended it knows');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'ANYTHING']) {
    const copy = w.copy();
    w.epoch = 0;
    assert.ok(await copy.check(ask(cookie)));
    w.epoch = 1;
    assert.ok(await copy.check(ask(cookie)));
    assert.equal(await copy.check(ask(cookie, method)), null, method);
  }
  const late = w.copy();
  w.epoch = 0;
  assert.ok(await late.check(ask(cookie)));
  w.epoch = 1;
  w.at += CACHE_MS;
  assert.equal(await late.check(ask(cookie)), null);
});

test('guard: what a session hands out has its own epoch, so it ends with it', async () => {
  const w = world();
  const guard = w.copy();
  const start = await guard.begin();
  const session = await guard.checkFresh(ask(guard.issue(start, { email: 'a' })));
  w.epoch = 5; // signed out by another copy, right after the check
  assert.deepEqual(guard.stamp(session), { e: 0 });
  assert.equal(await guard.stampHolds(guard.stamp(session), { fresh: true }), false);
  assert.equal(await guard.checkFresh(ask(guard.issue(session, { email: 'a' }))), null);
  assert.equal(await guard.checkFresh(ask(guard.issue(start, { email: 'a' }))), null, 'a sign-in that began before it');
  assert.equal(await guard.endOthers(session), null, 'it can not renew itself');
  assert.equal(w.epoch, 5);
  for (const bad of [undefined, null, {}, { e: '5' }, { u: 'x' }]) assert.equal(await guard.stampHolds(bad), false);

  const remembered = await guard.check(ask(guard.issue({ ep: 5 }, { email: 'a' })));
  assert.throws(() => guard.stamp(remembered), /checkFresh/);
  await assert.rejects(guard.endOthers(remembered), /checkFresh/);
  assert.throws(() => guard.stamp({ ep: 5 }), /checkFresh/);
  assert.throws(() => guard.sign('session', {}), /issue/);
});

test('guard: ending the others keeps this one, with the time it had left', async () => {
  const w = world();
  const guard = w.copy();
  const mine = guard.issue(await guard.begin(), { email: 'a' });
  const other = guard.issue(await guard.begin(), { email: 'b' });
  w.at += 60 * 60 * 1000;
  const renewed = await guard.endOthers(await guard.checkFresh(ask(mine)));
  assert.equal(renewed.maxAgeMs, 11 * 60 * 60 * 1000);
  assert.equal((await guard.checkFresh(ask(renewed.value))).email, 'a');
  assert.deepEqual([await guard.checkFresh(ask(mine)), await guard.checkFresh(ask(other))], [null, null]);
  w.at += renewed.maxAgeMs + 1;
  assert.equal(await guard.checkFresh(ask(renewed.value)), null, 'renewing never makes it last longer');
});

test('guard: a session this copy has not heard of yet gets one more look; a made-up or ended one gets none', async () => {
  const w = world({ passkeys: true, revocable: true });
  const guard = w.copy();
  const claims = (pk, more = {}) => ({ method: 'passkey', pk, sid: `s-${pk}`, at: w.at, ...more });
  assert.ok(await guard.check(ask(guard.issue(await guard.begin(), claims('pk_a')))));
  // Another copy: a new epoch and a new passkey.
  w.epoch = 1;
  w.doc.accounts[0].passkeys.push({ recordId: 'pk_b' });
  w.at += 1000;
  assert.ok(await guard.check(ask(guard.issue({ ep: 1 }, claims('pk_b')))), 'not "signed out" for 30 seconds');
  w.doc.accounts[0].passkeys.push({ recordId: 'pk_c' });
  assert.ok(await guard.check(ask(guard.issue({ ep: 1 }, claims('pk_c')))));

  w.reads = 0;
  const old = guard.issue({ ep: 0 }, claims('pk_a'));
  const removed = guard.issue({ ep: 1 }, claims('pk_gone', { at: w.at - 10 * 60 * 1000 }));
  const forged = `${old.split('.')[0]}.${'A'.repeat(43)}`;
  for (const value of [old, removed, forged, '', 'a.b.c', '%', `${old}.x`]) {
    for (let i = 0; i < 20; i += 1) assert.equal(await guard.check(ask(value)), null);
  }
  for (let i = 0; i < 20; i += 1) assert.equal(await guard.check(ask(forged, 'POST')), null);
  assert.equal(w.reads, 0);
});

test('guard: signing out ends one session everywhere; a removed passkey ends all of its sessions', async () => {
  const w = world({ passkeys: true, revocable: true });
  const [here, there] = [w.copy(), w.copy()];
  const claims = (sid) => ({ method: 'passkey', pk: 'pk_a', sid, at: w.at });
  const start = await here.begin();
  const [one, two] = [here.issue(start, claims('1')), here.issue(start, claims('2'))];
  assert.ok(await here.check(ask(one)));
  assert.equal(await there.endOne(ask(one, 'POST')), true);
  assert.deepEqual([await here.checkFresh(ask(one)), Boolean(await here.checkFresh(ask(two)))], [null, true]);
  w.doc.accounts[0].passkeys = [];
  assert.equal(await here.checkFresh(ask(two)), null);
  w.doc.accounts[0] = { gen: 1, passkeys: [{ recordId: 'pk_a' }] };
  assert.equal(await here.checkFresh(ask(two)), null, 'made before the account was reset');
  assert.equal(await there.endOne(ask('x', 'POST')), false);

  // A stamp says the same about the session it came from, and renewing changes only what it's told to.
  w.doc.accounts[0] = { gen: 2, passkeys: [{ recordId: 'pk_a' }] };
  const session = await here.checkFresh(ask(here.issue(start, { ...claims('3'), gen: 2 })));
  const stamp = here.stamp(session);
  assert.deepEqual(stamp, { e: 0, sid: '3', pk: 'pk_a', gen: 2 });
  assert.equal(await there.stampHolds(stamp, { fresh: true }), true);
  w.doc.accounts[0].gen = 3;
  assert.equal(await there.stampHolds(stamp, { fresh: true }), false);
  const renewed = await there.checkFresh(ask(here.renew(session, { gen: 3 }).value));
  assert.deepEqual([renewed.sid, renewed.gen, renewed.exp], ['3', 3, session.exp]);
  await there.endOne(ask(here.renew(session, { gen: 3 }).value, 'POST'));
  assert.equal(await here.stampHolds({ ...stamp, gen: 3 }, { fresh: true }), false);
  assert.equal(await here.stampHolds({ e: 0 }, { fresh: true }), true);
});

test('guard: only a passkey session where passkeys are used, and only another kind where they are not', async () => {
  const w = world({ passkeys: true });
  const [withPasskeys, without] = [w.copy(), w.copy({ passkeyAccount: null })];
  const passkey = withPasskeys.issue({ ep: 0 }, { method: 'passkey', pk: 'pk_a', at: w.at });
  const appId = withPasskeys.issue({ ep: 0 }, { method: 'appid-oidc' });
  assert.deepEqual((await Promise.all([withPasskeys.check(ask(passkey)), withPasskeys.check(ask(appId)), without.check(ask(passkey)), without.check(ask(appId))])).map(Boolean), [true, false, false, true]);
});

test('guard: a recent sign-in is one of the last 10 minutes; trouble reading storage is never "signed in"', async () => {
  const w = world({ passkeys: true });
  const guard = w.copy({ unreadable: () => Object.assign(new Error('outage'), { statusCode: 503 }) });
  const cookie = guard.issue(await guard.begin(), { method: 'passkey', pk: 'pk_a', at: w.at });
  assert.ok(await guard.checkFresh(ask(cookie), { recent: true }));
  w.at += 10 * 60 * 1000;
  await assert.rejects(guard.checkFresh(ask(cookie), { recent: true }), (e) => e.code === 'confirm' && e.statusCode === 403);
  for (const at of [undefined, 'x', w.at + 120_000]) assert.throws(() => guard.requireRecent({ at }), /Confirm/);
  w.broken = true;
  await assert.rejects(guard.checkFresh(ask(cookie)), { statusCode: 503 });
  await assert.rejects(guard.begin(), { statusCode: 503 });
  w.at += CACHE_MS;
  await assert.rejects(guard.check(ask(cookie)), { statusCode: 503 }, 'nor what it remembers from longer ago');
});

test('sharedRead: a burst costs two reads, and nobody gets an answer from before they asked', async () => {
  let value = 0;
  let reads = 0;
  const gates = [];
  const read = sharedRead(async () => {
    reads += 1;
    const seen = value;
    await new Promise((resolve) => gates.push(resolve));
    return seen;
  });
  const first = read();
  value = 1;
  const later = Array.from({ length: 50 }, () => read());
  gates.shift()();
  assert.equal(await first, 0);
  while (!gates.length) await new Promise((r) => setImmediate(r));
  gates.shift()();
  assert.deepEqual([...new Set(await Promise.all(later))], [1]);
  assert.equal(reads, 2);
});

// ---------- nothing goes around it ----------

test('only sessionGuard.js reads the epoch or signs a session', async () => {
  const files = (await fs.readdir(srcDir, { recursive: true })).filter((f) => f.endsWith('.js'));
  const uses = async (re) => {
    const out = [];
    for (const f of files) if (re.test((await source(f)).replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, ''))) out.push(f);
    return out.sort();
  };
  assert.deepEqual(await uses(/(get|bump)SessionEpoch|session-epoch\.json|[gG]etRevokedSessions|revokeSession\b/), ['sessionGuard.js', 'storage.js']);
  // Signing with a secret of the app. Each of the others signs something that isn't a studio session:
  assert.deepEqual(await uses(/createHmac\(/), [
    'deploy.js', // checks GitHub's signature
    'sessionGuard.js',
    'share.js', // share and preview links; a preview carries sessionGuard.stamp()
    'site-auth.js' // the ticket and cookie for the tools, with a secret that can't sign a studio session; carries the stamp
  ]);
  assert.deepEqual(await uses(/\bguard\.issue\(/), ['auth.js']);
  // secret-box.js derives a key of its own from it (HKDF), to encrypt the webhook secret for deploy.js.
  assert.deepEqual(await uses(/SESSION_SECRET|sessionSecret/), ['auth.js', 'config.js', 'deploy.js', 'secret-box.js', 'server.js', 'share.js', 'site-auth.js']);
});

/** Every route that isn't a read, from the source: { method, path }. `left`: lines it couldn't place. */
async function routesInSource() {
  const lines = (await source('server.js')).split('\n');
  // Lines that name the method somewhere else than next to the path.
  const elsewhere = [
    [/^if \(id && method === '(PATCH|DELETE)'/, () => ['/api/passkeys/pk_x']],
    [/^if \(second === '_query'|^if \(method !== 'POST'\) return sendJson\(res, 405, \{ error: 'Use POST' \}, \{ \.\.\.headers/, () => [['POST', '/_data/notes/_query']]],
    [/^if \(method !== 'POST'\) return sendJson\(res, 405, \{ error: 'Use POST' \}, \{ Allow/, (near) => [...near.matchAll(/if \(action === '([a-z/]+)'\)/g)].map((m) => ['POST', `/api/auth/passkey/${m[1]}`])],
    [/^if \(method !== 'POST'\) return sendJson\(res, 405, \{ ok: false/, () => [['POST', '/api/hooks/github']]],
    [/^if \(passkeyMode && \(\['\/auth\/callback'/, () => [['POST', '/auth/bootstrap']]],
    [/^if \(principal\.agent && mutating|^if \((mutating && )?method !== 'DELETE'/, () => []]
  ];
  const alone = /^if \(method === '\w+'( \|\| method === '\w+')?\)/; // inside a block for one path
  const routes = [];
  const left = [];
  let block = '';
  lines.forEach((raw, i) => {
    const line = raw.trim();
    const own = line.match(/pathname === '([^']+)'/);
    if (own) block = own[1];
    if (!/method [!=]== '(POST|PUT|PATCH|DELETE)'/.test(line)) return;
    const methods = [...line.matchAll(/method === '(POST|PUT|PATCH|DELETE)'/g)].map((m) => m[1]);
    const special = elsewhere.find(([re]) => re.test(line));
    if (special) {
      for (const r of special[1](lines.slice(i, i + 90).join('\n'))) routes.push(Array.isArray(r) ? r : [methods[0], r]);
      return;
    }
    const matcher = line.match(/^if \((\w+) && /)?.[1];
    if (own) for (const m of methods) routes.push([m, own[1]]);
    else if (matcher) {
      const re = lines.slice(0, i).reverse().find((l) => l.includes(`const ${matcher} = pathname.match(`))?.match(/match\(\/\^(.+)\$\/\)/)?.[1];
      if (!re) left.push(line);
      else for (const m of methods) routes.push([m, sample(re)]);
    } else if (alone.test(line) && lines.slice(i - 25, i).some((l) => l.includes('const collection = m[1]') || l.includes("if (second === '_query')"))) {
      for (const m of methods) routes.push([m, m === 'POST' ? '/_data/notes' : '/_data/notes/abc']);
    } else if (alone.test(line) && block) for (const m of methods) routes.push([m, block]);
    else left.push(line);
  });
  return { routes: routes.map(([method, p]) => ({ method, path: p })), left };
}

/** A path the route's pattern accepts. */
function sample(re) {
  const p = re.replace(/\\\//g, '/').replace(/\((?:\[[^\]]+\]|\\w|[^()])+\)/g, 'x1').replace(/\[[^\]]+\][+*]?(\{[^}]+\})?/g, 'x1');
  assert.match(p, new RegExp(`^${re}$`), `no sample for ${re}`);
  return p;
}

test('every route that changes something is checked against storage, or is on the short list with a reason', async () => {
  const { routes, left } = await routesInSource();
  assert.deepEqual(left, [], "a route in a shape this test doesn't know: teach it, so that the route is covered");
  assert.ok(routes.length > 40, `${routes.length} routes`);
  const listed = new Set();
  for (const { method, path: p } of routes) {
    const rule = NEEDS_LESS.find((r) => r.method === method && r.path.test(p));
    assert.equal(needsFresh(method, p), !rule, `${method} ${p}`);
    if (rule) listed.add(rule);
  }
  assert.equal(listed.size, NEEDS_LESS.length, 'nothing on the list that is not a route any more');
  for (const r of NEEDS_LESS) assert.ok(r.why.length > 20, String(r.path));
  for (const p of ['/api/something-new', '/auth/new', '/new']) for (const m of ['POST', 'PUT', 'DELETE', 'PURGE']) assert.equal(needsFresh(m, p), true);
  assert.deepEqual(['/api/posture', '/api/site/versions', '/studio', '/api/auth/status'].map((p) => needsFresh('GET', p)), [false, false, false, false]);
  assert.ok(HANDS_OUT.length < 5);
});

// ---------- two copies of the studio, one of them behind ----------

const MODES = ['passkey', 'app-id'];

/** A studio running twice on the same storage, with a site. `stale()`: a browser whose session ended, at a copy that doesn't know. */
async function pair(signinMethod, fn, t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evibes-guard-'));
  for (const level of ['log', 'error', 'warn']) t.mock.method(console, level, () => {});
  const common = { storageMode: 'local', localDataDir: dir, signinMethod, shareSecret: 'share', adminEmail: OWNER, shareMode: 'users', colleagueAccess: 'invite', dataEnabled: true }; // pragma: allowlist secret
  const open = [];
  const start = async (more) => {
    const srv = await listen(createApp({ ...common, ...more }));
    open.push(srv);
    return srv;
  };
  const studio = { appRole: 'studio', sessionSecret: 'session', publicBaseUrl: STUDIO, siteOrigin: SITE, bootstrapToken: 'launch', bootstrapTokenIssuedAt: new Date().toISOString() }; // pragma: allowlist secret
  const cookieName = signinMethod === 'passkey' ? '__Host-ev_session' : 'ev_session';
  try {
    const [a, b] = [await start(studio), await start(studio)];
    if (signinMethod === 'passkey') {
      const record = (n) => ({ recordId: `pk_${n}`, id: n, rpId: 'studio.example.com', name: n, createdAt: 'x', lastUsedAt: 'x', counter: 0 });
      await a.storage.updatePasskeys((doc) => { doc.accounts.push({ handle: Buffer.alloc(32, 1).toString('base64url'), role: 'owner', passkeys: [record('x'), record('y')] }); return doc; });
    }
    await a.storage.updateSingleFile('index.html', '<!doctype html><title>Tools</title>');
    await a.storage.updateDataRules(() => ({ notes: { access: 'users-write' } }));
    const signIn = async (srv) => {
      const who = browser(srv);
      const { ep } = await srv.auth.guard.begin();
      const payload = signinMethod === 'passkey' ? { method: 'passkey', pk: 'pk_x', at: Date.now(), ep } : { email: OWNER, method: 'appid-oidc', ep };
      who.jar.set(cookieName, srv.auth.buildSessionCookieHeader(payload, true).match(/=([^;]+)/)[1]);
      assert.equal(await who.signedIn(), true);
      return who;
    };
    const stale = async () => {
      const who = await signIn(a);
      const elsewhere = browser(b);
      elsewhere.jar.set(cookieName, who.jar.get(cookieName));
      assert.equal((await elsewhere.fetch('/auth/logout', { method: 'POST' })).status, 200);
      assert.equal(await who.signedIn(), true, 'this copy remembers the session');
      return who;
    };
    await fn({ a, b, dir, start, signIn, stale, cookieName, site: () => start({ appRole: 'site', publicBaseUrl: SITE, studioOrigin: STUDIO }) });
  } finally {
    for (const s of open) await s.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function snapshot(dir) {
  const out = {};
  for (const f of await fs.readdir(dir, { recursive: true, withFileTypes: true })) {
    if (f.isFile()) out[path.join(f.parentPath, f.name)] = await fs.readFile(path.join(f.parentPath, f.name), 'utf8');
  }
  return out;
}

const HANDED_OUT = /ev[a-z]*_[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}|ev_(agent|deploy)_[A-Za-z0-9_-]{20,}|#invite=|"excludeCredentials"/;

for (const mode of MODES) {
  // `sending`: the headers arrive while the session is good, and the body after it was signed out.
  for (const sending of [false, true]) test(`${mode}: a session signed out at another copy${sending ? ' while it was sending a request' : ''} changes nothing and is handed nothing, on every route`, async (t) => {
    const { routes } = await routesInSource();
    await pair(mode, async ({ a, b, dir, signIn, stale, cookieName }) => {
      const studioRoutes = routes.filter((r) => !r.path.startsWith('/_'));
      const reads = ['/auth/login', `/auth/login?for=site&h=${'A'.repeat(43)}&return=/`, '/site/', '/api/site', '/api/share', '/api/share/preview', '/api/agent-guide?format=json'];
      for (const { method, path: p } of [...studioRoutes, ...reads.map((r) => ({ method: 'GET', path: r }))]) {
        if (sending && method === 'GET') continue;
        const body = { email: 'x@example.com', label: 'x', path: 'x.html', content: 'x', confirm: true };
        let before;
        let res;
        let answer;
        if (sending) {
          const who = await signIn(a);
          const held = await heldOpen(who, p, { method, body });
          const elsewhere = browser(b);
          elsewhere.jar.set(cookieName, who.jar.get(cookieName));
          assert.equal((await elsewhere.fetch('/auth/logout', { method: 'POST' })).status, 200);
          before = await snapshot(dir);
          res = await held.finish();
          answer = `${res.text} ${res.headers.location} ${res.headers['set-cookie']}`;
        } else {
          const who = await stale();
          before = await snapshot(dir);
          res = await who.fetch(p, { method, ...(method === 'GET' ? {} : { body }) });
          answer = `${await res.text()} ${res.headers.get('location')} ${res.headers.get('set-cookie')}`;
        }
        const what = `${method} ${p} -> ${res.status}`;
        assert.deepEqual(await snapshot(dir), before, what);
        assert.doesNotMatch(answer, HANDED_OUT, what);
        assert.doesNotMatch(answer, /ev_session=[^;]/, what);
        if (p.startsWith('/api/') && !NEEDS_LESS.some((r) => r.method === method && r.path.test(p)) && !p.startsWith('/api/auth/')) assert.equal(res.status, 401, what);
      }
    }, t);
  });

  test(`${mode}: a ticket, the tools and a preview end with the session they came from`, async (t) => {
    await pair(mode, async ({ a, b, signIn, site: startSite }) => {
      const site = await startSite();
      const tools = browser(site, SITE);
      const owner = await signIn(a);
      const enter = async () => {
        const login = new URL((await tools.fetch('/_auth/login?return=/')).headers.get('location'));
        return new URL((await owner.fetch(`${login.pathname}${login.search}`)).headers.get('location'));
      };
      const preview = new URL((await (await owner.fetch('/api/share/preview')).json()).url).pathname;
      const used = await enter();
      assert.equal((await tools.fetch(`${used.pathname}${used.search}`)).status, 303);
      const add = (who, at = '') => who.fetch(`${at}/_data/notes`, { method: 'POST', body: { n: 1 } });
      assert.equal((await add(tools)).status, 201);
      const guest = browser(site, SITE);
      assert.equal((await add(guest, preview.replace(/\/$/, ''))).status, 201);
      const unused = await enter(); // issued before the sign-out, used after it

      const elsewhere = browser(b);
      for (const [k, v] of owner.jar) elsewhere.jar.set(k, v);
      await elsewhere.fetch('/auth/logout', { method: 'POST' });
      assert.equal((await tools.fetch('/')).status, 200, 'the site remembers it, for looking');
      assert.equal((await add(guest, preview.replace(/\/$/, ''))).status, 404);
      assert.equal((await add(tools)).status, 401);
      tools.jar.delete('ev_site_user');
      assert.equal((await tools.fetch(`${unused.pathname}${unused.search}`)).status, 400);
      assert.equal(tools.jar.has('ev_site_user'), false);
    }, t);
  });
}

test('an address the session check and the router could read differently is refused, and does not count as an exception', async (t) => {
  // Without its dots, the route that makes agent tokens; as sent, the address of a data query.
  const disguised = '/_data/\\..\\..\\api\\agent\\tokens#/_query';
  assert.equal(new URL(`http://localhost${disguised}`).pathname, '/api/agent/tokens');
  for (const p of [disguised, '/_data/../api/agent/tokens/_query', '/_data/No_Such/_query', '/s/x/_data/notes/_query', '/_data/notes/_query/x']) assert.equal(needsFresh('POST', p), true, p);
  assert.equal(needsFresh('POST', `/s/evs_${'a'.repeat(40)}.${'b'.repeat(43)}/_data/notes/_query`), false);
  await pair('app-id', async ({ dir, stale }) => {
    for (const p of [disguised, disguised.replace('#', '%23'), '/_data/x/..%5c../_query#', '/api/agent/tokens#/_data/notes/_query', '/_data/../api/agent/tokens']) {
      const who = await stale();
      const before = await snapshot(dir);
      const held = await heldOpen(who, p, { body: { label: 'mine' } });
      const res = await held.finish();
      assert.ok(res.status >= 400, `${p} -> ${res.status}`);
      if (/[\\#]/.test(p)) assert.equal(res.status, 400, p);
      assert.doesNotMatch(res.text, HANDED_OUT, p);
      assert.deepEqual(await snapshot(dir), before, p);
    }
  }, t);
});

test('tools: a colleague who was removed saves nothing more, also where the list is remembered', async (t) => {
  await pair('app-id', async ({ a, site: startSite }) => {
    const site = await startSite();
    await a.storage.updateUsers((list) => [...list, { email: 'blake@example.com', status: 'active' }]);
    const tools = browser(site, SITE);
    tools.jar.set('ev_site_user', createSiteAuth(site.config).buildSessionCookie({ email: 'blake@example.com', role: 'user' }, true).match(/=([^;]+)/)[1]);
    const add = () => tools.fetch('/_data/notes', { method: 'POST', body: { n: 1 } });
    assert.equal((await add()).status, 201);
    await a.storage.updateUsers(() => []);
    assert.equal((await tools.fetch('/_data/notes')).status, 200, 'remembered, for looking');
    assert.equal((await add()).status, 401);
  }, t);
});

/** `act` happens just before the next save of the passkey file at `srv`. */
function meanwhile(srv, act) {
  const { updatePasskeys } = srv.storage;
  srv.storage.updatePasskeys = async (mutator) => {
    srv.storage.updatePasskeys = updatePasskeys;
    await act();
    return updatePasskeys(mutator);
  };
}
const twin = (who, srv) => { const c = browser(srv); for (const [k, v] of who.jar) c.jar.set(k, v); return c; };

test('passkey: a copied cookie: of two removals at once only one goes through, and the other session is over', async (t) => {
  await pair('passkey', async ({ a, b, signIn }) => {
    await a.storage.updatePasskeys((doc) => { const [{ passkeys }] = doc.accounts; passkeys.push({ ...passkeys[0], recordId: 'pk_z', id: 'z' }); return doc; });
    const mine = await signIn(a);
    const thief = twin(mine, b);
    let first;
    meanwhile(b, async () => { first = await mine.fetch('/api/passkeys/pk_y', { method: 'DELETE' }); });
    const second = await thief.fetch('/api/passkeys/pk_z', { method: 'DELETE' });
    assert.deepEqual([first.status, second.status, (await second.json()).code], [200, 401, 'signed_out']);
    assert.deepEqual([await mine.signedIn(), (await thief.fetch('/api/agent/tokens', { method: 'POST', body: { label: 'x' } })).status], [true, 401]);
    assert.deepEqual((await a.storage.getPasskeys()).accounts[0].passkeys.map((p) => p.recordId), ['pk_x', 'pk_z']);
  }, t);
});

test('passkey: whoever makes a change is checked again as it is saved', async (t) => {
  await pair('passkey', async ({ a, b, signIn }) => {
    const before = await a.storage.getPasskeys();
    const thief = await signIn(b);
    const { options } = await thief.post('register/start');
    const { createAuthenticator } = await import('./helpers/authenticator.js');
    const credential = createAuthenticator().create(options, STUDIO);
    for (const [what, act] of Object.entries({
      rename: () => thief.fetch('/api/passkeys/pk_y', { method: 'PATCH', body: { name: 'mine' } }),
      invite: () => thief.fetch('/api/users', { method: 'POST', body: { email: 'blake@example.com' } }),
      add: () => thief.post('register/finish', { credential }).then(({ res, status, code }) => ({ status, res, json: async () => ({ code }) }))
    })) {
      // The passkey this session came from is removed at the other copy.
      meanwhile(b, () => a.storage.updatePasskeys((doc) => { const [owner] = doc.accounts; owner.passkeys = owner.passkeys.filter((p) => p.recordId !== 'pk_x'); owner.gen = 1; return doc; }));
      const tried = await act();
      assert.equal(tried.status, 401, what);
      const doc = await a.storage.getPasskeys();
      assert.deepEqual([doc.accounts.length, doc.accounts[0].passkeys.map((p) => p.name), doc.invites], [1, ['y'], []], what);
      await a.storage.updatePasskeys(() => structuredClone(before));
    }
  }, t);
});

test('passkey: an invite link ends with the passkey it was made with, also while it is being used', async (t) => {
  await pair('passkey', async ({ a, b, signIn }) => {
    const { createAuthenticator } = await import('./helpers/authenticator.js');
    const thief = await signIn(b); // signed in with pk_x, the device that was lost
    const invite = async (email) => (await (await thief.fetch('/api/users', { method: 'POST', body: { email } })).json()).inviteUrl.split('#invite=')[1];
    const [used, unused] = [await invite('used@example.com'), await invite('unused@example.com')];
    const guest = browser(b);
    const { options } = await guest.post('register/start', { invite: used });
    const credential = createAuthenticator().create(options, STUDIO);
    const owner = browser(a);
    const { ep } = await a.auth.guard.begin();
    owner.jar.set('__Host-ev_session', a.auth.buildSessionCookieHeader({ method: 'passkey', pk: 'pk_y', at: Date.now(), ep }, true).match(/=([^;]+)/)[1]);
    meanwhile(b, async () => {
      const gone = await (await owner.fetch('/api/passkeys/pk_x', { method: 'DELETE' })).json();
      assert.deepEqual(gone, { ok: true, signedOut: false, links: 2 });
    });
    assert.equal((await guest.post('register/finish', { invite: used, credential })).code, 'invite_gone');
    assert.equal((await browser(a).create({ invite: unused })).code, 'invite_gone');
    assert.equal((await a.storage.getPasskeys()).accounts.length, 1);
  }, t);
});

test('passkey: an old session gets no new passkey and can not renew itself; a new one is known at every copy', async (t) => {
  await pair('passkey', async ({ a, b, signIn, stale, cookieName }) => {
    const who = await stale();
    assert.deepEqual([(await who.create()).code, (await who.post('register/finish', { credential: {} })).status], ['no_link', 400]);
    const before = who.jar.get(cookieName);
    assert.equal((await who.fetch('/api/passkeys/pk_y', { method: 'DELETE' })).status, 401);
    assert.equal(who.jar.get(cookieName), before);

    // Signed in at the other copy a moment ago, here for the first time: no "signed out" on the way.
    const fresh = await signIn(b);
    const made = await fresh.create();
    assert.equal(made.status, 200);
    assert.equal((await fresh.signIn(made.device)).status, 200);
    const here = browser(a);
    here.jar.set(cookieName, fresh.jar.get(cookieName));
    assert.equal(await here.signedIn(), true);

    // Removing: a recent sign-in, and the other copies' sessions end.
    const { id } = (await (await here.fetch('/api/passkeys')).json()).passkeys.find((p) => p.name === 'y');
    const old = browser(a);
    old.jar.set(cookieName, a.auth.buildSessionCookieHeader({ method: 'passkey', pk: 'pk_x', at: Date.now() - 11 * 60 * 1000, ep: (await a.auth.guard.begin()).ep }, true).match(/=([^;]+)/)[1]);
    const refused = await old.fetch(`/api/passkeys/${id}`, { method: 'DELETE' });
    assert.deepEqual([refused.status, (await refused.json()).code], [403, 'confirm']);
    assert.equal((await here.fetch(`/api/passkeys/${id}`, { method: 'DELETE' })).status, 200);
    assert.deepEqual([await here.signedIn(), (await old.fetch('/api/share/preview')).status], [true, 401]);
  }, t);
});

test('passkey: signed out everywhere while someone signs in: what they get is over too', async (t) => {
  await pair('passkey', async ({ a, b, site: startSite }) => {
    const site = await startSite();
    const update = a.storage.updatePasskeys;
    const meanwhile = async (act) => {
      a.storage.updatePasskeys = async (...args) => { await b.storage.bumpSessionEpoch(); return update(...args); };
      try { return await act(); } finally { a.storage.updatePasskeys = update; }
    };
    const who = browser(a);
    const made = await meanwhile(() => who.create({ launch: 'launch' }));
    assert.deepEqual([made.status, (await who.fetch('/api/site')).status], [200, 401]);
    assert.equal((await who.signIn(made.device)).status, 200);
    assert.equal((await who.fetch('/api/site')).status, 200);
    assert.equal((await meanwhile(() => who.signIn(made.device))).status, 200);
    assert.equal((await who.fetch('/api/site')).status, 401);

    const tools = browser(site, SITE);
    const enter = async (signIn) => {
      const login = new URL((await tools.fetch('/_auth/login?return=/')).headers.get('location'));
      const done = await signIn({ h: login.searchParams.get('h'), ret: '/' });
      assert.equal(done.status, 200);
      const ticket = new URL(done.next);
      return (await tools.fetch(`${ticket.pathname}${ticket.search}`)).status;
    };
    assert.equal(await enter((to) => browser(a).signIn(made.device, { site: to })), 303);
    assert.equal(await enter((to) => meanwhile(() => browser(a).signIn(made.device, { site: to }))), 400);
  }, t);
});

test('passkey: a damaged epoch file lets nobody in, where read as 0 it would bring old sessions back', async (t) => {
  await pair('passkey', async ({ a, dir, signIn }) => {
    const who = await signIn(a);
    const [cookie] = who.jar;
    const file = path.join(dir, '_meta/session-epoch.json');
    for (const bad of ['', '{', 'null', '{}', '{"epoch":"1"}', '{"epoch":-1}', '[]']) {
      await fs.writeFile(file, bad);
      assert.equal((await who.fetch('/api/share/preview')).status, 503, bad);
      assert.equal((await who.post('signin/finish', { credential: {} })).status, 503, bad);
      assert.equal((await who.fetch('/auth/logout', { method: 'POST' })).status, 503, bad);
      assert.equal(await fs.readFile(file, 'utf8'), bad, 'never overwritten');
      who.jar.set(...cookie);
    }
  }, t);
});

test('passkey: an unreadable PUBLIC_BASE_URL never means "whatever address the request names"', async (t) => {
  await pair('passkey', async ({ start }) => {
    const common = { appRole: 'studio', sessionSecret: 's', bootstrapToken: 'launch', bootstrapTokenIssuedAt: new Date().toISOString(), siteOrigin: SITE };
    const spoof = { 'X-Forwarded-Host': 'evil.example', 'X-Forwarded-Proto': 'https' };
    for (const publicBaseUrl of ['studio.example.com', 'https://', 'javascript:alert(1)', 'http//x']) {
      const srv = await start({ ...common, publicBaseUrl, selfOrigin: '' });
      const lost = browser(srv, srv.baseUrl);
      assert.equal((await (await lost.fetch('/api/auth/status', { headers: spoof })).json()).passkeys.supportedHere, false, publicBaseUrl);
      assert.equal((await lost.post('signin/start')).code, 'no_passkeys_here', publicBaseUrl);
      assert.equal((await lost.post('register/start', { launch: 'launch' })).code, 'no_passkeys_here', publicBaseUrl);
      const own = browser(await start({ ...common, publicBaseUrl, selfOrigin: 'https://app.code-engine.example' }), 'https://app.code-engine.example');
      assert.equal((await (await own.fetch('/api/auth/status', { headers: spoof })).json()).passkeys.origin, 'https://app.code-engine.example');
    }
  }, t);
});

test('anonymous visitors: nobody can use up the limit of someone else by naming their address', async (t) => {
  await pair('app-id', async ({ a, start }) => {
    await a.storage.updateDataRules(() => ({ inbox: { access: 'submit-only' } }));
    const site = await start({ appRole: 'site', publicBaseUrl: SITE, studioOrigin: STUDIO, shareMode: 'public' });
    const send = (xff) => browser(site, SITE).fetch('/_data/inbox', { method: 'POST', body: { n: 1 }, headers: { 'X-Forwarded-For': xff } });
    // The platform adds the caller's real address after whatever the caller sent.
    for (let i = 0; i < 11; i += 1) await send('203.0.113.9, 198.51.100.66');
    assert.equal((await send('203.0.113.9, 198.51.100.66')).status, 429);
    assert.equal((await send('203.0.113.9')).status, 201);
  }, t);
});
