import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { loadConfig } from '../src/config.js';
import { createApp } from '../src/server.js';
import { createAuthenticator } from './helpers/authenticator.js';

const STUDIO = 'https://studio.example.com';
const LAUNCH = 'launch-token-for-tests';
const COLLEAGUE = 'blake@example.com';
const SITE_HOST = 'site.example.com';

async function listen(app) {
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  return {
    ...app,
    baseUrl: `http://127.0.0.1:${app.server.address().port}`,
    close: () => new Promise((resolve) => {
      app.server.closeAllConnections?.();
      app.server.close(resolve);
    })
  };
}

/** A browser: keeps cookies, sends the studio's Origin, and holds passkeys. */
function browser(srv, origin = STUDIO) {
  const jar = new Map();
  const b = {
    jar,
    srv,
    async fetch(pathname, { method = 'GET', body, headers = {} } = {}) {
      const res = await fetch(`${b.srv.baseUrl}${pathname}`, {
        method,
        redirect: 'manual',
        headers: {
          ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
          ...(method === 'GET' ? {} : { Origin: origin }),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...headers
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
      for (const c of res.headers.getSetCookie()) {
        const [, k, v] = c.match(/^([^=]+)=([^;]*)/);
        if (v && !/Max-Age=0/.test(c)) jar.set(k, v);
        else jar.delete(k);
      }
      return res;
    },
    async post(action, body = {}) {
      const res = await b.fetch(`/api/auth/passkey/${action}`, { method: 'POST', body });
      return { status: res.status, res, ...(await res.json()) };
    },
    async create(proof = {}, { device = createAuthenticator(), tweak = {}, name } = {}) {
      const start = await b.post('register/start', proof);
      if (start.status !== 200) return { ...start, device };
      const credential = device.create(start.options, STUDIO, tweak);
      return { device, start, credential, ...(await b.post('register/finish', { ...proof, credential, name })) };
    },
    async signIn(device, { site, tweak = {} } = {}) {
      const start = await b.post('signin/start', site ? { site } : {});
      if (start.status !== 200) return start;
      const credential = device.get(start.options, STUDIO, tweak);
      return { start, credential, ...(await b.post('signin/finish', { credential })) };
    },
    signedIn: async () => (await (await b.fetch('/api/auth/status')).json()).authenticated
  };
  return b;
}

async function studio(fn, { config = {}, deps = {}, t } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evibes-passkeys-'));
  const clock = { at: Date.now(), now: () => clock.at };
  const lines = [];
  if (t) for (const level of ['log', 'error', 'warn']) t.mock.method(console, level, (...args) => lines.push(args.join(' ')));
  const common = { storageMode: 'local', localDataDir: dir, signinMethod: 'passkey', shareSecret: 'share-secret', sessionSecret: 'session-secret', usersCacheMs: 0, passkeysCacheMs: 0, ...config };
  const open = [];
  const start = async (more = {}, moreDeps = {}) => {
    const srv = await listen(createApp({
      ...common, appRole: 'studio', publicBaseUrl: STUDIO, siteOrigin: `https://${SITE_HOST}`, bootstrapToken: LAUNCH, bootstrapTokenIssuedAt: new Date(clock.at).toISOString(), bootstrapTokenRotated: true, ...more
    }, { now: clock.now, ...deps, ...moreDeps }));
    open.push(srv);
    return srv;
  };
  const site = async () => {
    const srv = await listen(createApp({ ...common, sessionSecret: '', appRole: 'site', publicBaseUrl: `https://${SITE_HOST}`, studioOrigin: STUDIO }, deps));
    open.push(srv);
    return srv;
  };
  const srv = await start();
  try {
    return await fn({ srv, dir, clock, lines, start, site, stored: async () => JSON.parse(await fs.readFile(path.join(dir, '_meta/passkeys.json'), 'utf8').catch(() => 'null')) });
  } finally {
    for (const s of open) await s.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const TOOLS = { adminEmail: 'owner@example.com', shareMode: 'users', colleagueAccess: 'invite' };
const inviteOf = (url) => url.split('#invite=')[1];
const audits = (lines) => lines.filter((l) => l.includes('"audit"')).map((l) => JSON.parse(l)).map((l) => [l.action, l.detail?.reason]);

test('SIGNIN_METHOD: app-id unless passkey is asked for, and app-id has none of the passkey routes', async () => {
  for (const v of [undefined, '', 'app-id', 'nonsense']) assert.equal(loadConfig({ SIGNIN_METHOD: v }).signinMethod, 'app-id');
  assert.equal(loadConfig({ SIGNIN_METHOD: ' Passkey ' }).signinMethod, 'passkey');
  assert.equal(loadConfig({ CE_APP: 'studio', CE_SUBDOMAIN: 'abc', CE_DOMAIN: 'us-south.codeengine.appdomain.cloud' }).selfOrigin, 'https://studio.abc.us-south.codeengine.appdomain.cloud');
  await studio(async ({ srv, stored }) => {
    const b = browser(srv);
    assert.equal((await b.fetch('/api/auth/passkey/signin/start', { method: 'POST', body: {} })).status, 401);
    assert.equal((await b.fetch('/auth/passkey')).status, 404);
    const status = await (await b.fetch('/api/auth/status')).json();
    assert.deepEqual([status.signinMethod, status.passkeys], [undefined, undefined]);
    const res = await b.fetch('/auth/bootstrap', { method: 'POST', body: undefined, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    assert.notEqual(res.status, 404);
    assert.equal(await stored(), null);
  }, { config: { signinMethod: 'app-id' } });
});

test('owner: the launch link creates a passkey and a session, works once, and only looking at it changes nothing', async (t) => {
  await studio(async ({ srv, lines, stored }) => {
    const b = browser(srv);
    // Link previews, the redirect and a closed prompt don't use it up.
    for (let i = 0; i < 3; i += 1) {
      const res = await b.fetch(`/auth/bootstrap?token=${LAUNCH}`);
      assert.deepEqual([res.status, res.headers.get('location')], [302, `/auth/passkey#launch=${LAUNCH}`]);
    }
    assert.equal((await b.fetch('/auth/bootstrap', { method: 'POST', body: {} })).status, 404);
    assert.equal(await b.signedIn(), false);
    assert.equal((await b.post('link', { launch: LAUNCH })).for, 'launch');
    assert.equal((await b.post('register/start', { launch: LAUNCH })).status, 200);
    assert.equal(await stored(), null);
    assert.equal((await b.post('register/start', {})).code, 'no_link', 'nothing without a link');
    assert.equal((await b.post('link', { launch: 'wrong' })).code, 'launch_invalid');

    const made = await b.create({ launch: LAUNCH }, { name: ' My‮ laptop\n' });
    assert.deepEqual([made.status, made.next], [200, '/studio']);
    const session = made.res.headers.getSetCookie().find((c) => c.startsWith('__Host-ev_session='));
    assert.match(session, /; Path=\/; HttpOnly; SameSite=Lax; .*Secure/);
    assert.doesNotMatch(session, /Domain/);
    assert.match(made.start.res.headers.getSetCookie()[0], /^__Host-ev_passkey=.*; Path=\/; HttpOnly; SameSite=Strict; Max-Age=300; Secure$/);
    assert.equal(await b.signedIn(), true);
    assert.equal((await b.fetch('/api/site')).status, 200);

    const doc = await stored();
    const [passkey] = doc.accounts[0].passkeys;
    assert.deepEqual(Object.keys(passkey).sort(), ['alg', 'counter', 'createdAt', 'id', 'lastUsedAt', 'name', 'publicKey', 'recordId', 'rpId', 'transports']);
    assert.deepEqual([passkey.name, passkey.rpId], ['My laptop', 'studio.example.com']);

    const again = await browser(srv).create({ launch: LAUNCH });
    assert.deepEqual([again.status, again.code], [403, 'launch_used']);
    assert.equal((await browser(srv).fetch(`/auth/bootstrap?token=${LAUNCH}`)).status, 403);
    assert.equal((await b.fetch(`/auth/bootstrap?token=${LAUNCH}`)).headers.get('location'), '/studio', 'the owner, signed in');

    // The secret part of nothing is stored or logged.
    const all = JSON.stringify(doc) + lines.join('\n');
    for (const secret of [LAUNCH, made.start.options.challenge, made.credential.response.attestationObject, made.credential.response.clientDataJSON]) assert.equal(all.includes(secret), false);
    assert.deepEqual(audits(lines).map(([a]) => a), ['passkey-added']);

    await b.fetch('/auth/logout', { method: 'POST' });
    assert.equal(await b.signedIn(), false);
    assert.equal((await b.signIn(made.device)).status, 200);
    assert.equal(await b.signedIn(), true);
  }, { t });
});

test('registration: wrong origin, other purpose, replay, another link or account are refused, and the link still works', async (t) => {
  await studio(async ({ srv, stored, clock }) => {
    const b = browser(srv);
    for (const [tweak, code] of [[{ clientData: { origin: 'https://evil.example' } }, 'not_created'], [{ rpId: 'example.com' }, 'not_created'], [{ flags: 0x41 }, 'not_created'], [{ rk: false }, 'not_created'], [{ clientData: { challenge: 'x' } }, 'not_created']]) {
      const r = await b.create({ launch: LAUNCH }, { tweak });
      assert.deepEqual([r.status, r.code], [400, code]);
    }
    const device = createAuthenticator();
    // A failed answer uses its request up.
    const start = await b.post('register/start', { launch: LAUNCH });
    const ceremony = b.jar.get('__Host-ev_passkey');
    assert.equal((await b.post('register/finish', { launch: LAUNCH, credential: device.create(start.options, STUDIO, { flags: 0x41 }) })).code, 'not_created');
    b.jar.set('__Host-ev_passkey', ceremony);
    assert.equal((await b.post('register/finish', { launch: LAUNCH, credential: device.create(start.options, STUDIO) })).code, 'start_again');
    // A sign-in request can't be used to register, and a late answer is too late.
    await b.post('signin/start');
    assert.equal((await b.post('register/finish', { launch: LAUNCH, credential: device.create(start.options, STUDIO) })).code, 'start_again');
    const late = await b.post('register/start', { launch: LAUNCH });
    clock.at += 5 * 60 * 1000 + 1;
    assert.equal((await b.post('register/finish', { launch: LAUNCH, credential: device.create(late.options, STUDIO) })).code, 'start_again');
    // Without the cookie, or with a changed one.
    const other = await b.post('register/start', { launch: LAUNCH });
    b.jar.set('__Host-ev_passkey', `${b.jar.get('__Host-ev_passkey').slice(0, -2)}xx`);
    assert.equal((await b.post('register/finish', { launch: LAUNCH, credential: device.create(other.options, STUDIO) })).code, 'start_again');
    assert.equal(await stored(), null, 'nothing was saved');
    assert.equal((await b.create({ launch: LAUNCH })).status, 200, 'and the link still works');
  }, { t });
});

test('launch link: expired after 7 days; a new one brings back an owner who lost every device', async (t) => {
  await studio(async ({ srv, clock, start, stored }) => {
    clock.at += 7 * 24 * 60 * 60 * 1000 + 1;
    assert.equal((await browser(srv).create({ launch: LAUNCH })).code, 'launch_expired');
    clock.at -= 2;
    const old = browser(srv);
    const made = await old.create({ launch: LAUNCH });
    assert.equal(made.status, 200);
    await srv.close();
    const next = await start({ bootstrapToken: 'a-new-launch-token', bootstrapTokenIssuedAt: new Date(clock.at).toISOString() });
    const b = browser(next);
    assert.equal((await b.create({ launch: LAUNCH })).code, 'launch_invalid');
    const back = await b.create({ launch: 'a-new-launch-token' });
    assert.equal(back.status, 200);
    const doc = await stored();
    assert.deepEqual([doc.accounts.length, doc.accounts[0].passkeys.length], [1, 2]);
  }, { t });
});

test('sign-in: every refusal is the same answer, and says why only in the log', async (t) => {
  await studio(async ({ srv, lines, stored }) => {
    const b = browser(srv);
    const { device } = await b.create({ launch: LAUNCH });
    const answers = [];
    const tries = [
      ['unknown_credential', createAuthenticator(), {}],
      ['wrong_origin', device, { clientData: { origin: `https://${SITE_HOST}` } }],
      ['wrong_rp_id', device, { rpId: SITE_HOST }],
      ['wrong_challenge', device, { clientData: { challenge: 'A'.repeat(43) } }],
      ['wrong_type', device, { clientData: { type: 'webauthn.create' } }],
      ['user_not_verified', device, { flags: 0x01 }],
      ['wrong_user', device, { userHandle: crypto.randomBytes(32).toString('base64url') }],
      ['bad_signature', device, { sig: crypto.randomBytes(70) }],
      ['counter_not_advanced', device, { counter: 1 }]
    ];
    for (const [reason, who, tweak] of tries) {
      who.userHandle ??= device.userHandle;
      const c = browser(srv);
      const r = await c.signIn(who, { tweak });
      answers.push(JSON.stringify([r.status, r.error, r.code]));
      assert.equal(await c.signedIn(), false);
      assert.deepEqual(audits(lines).at(-1), ['sign-in-refused', reason]);
    }
    assert.equal(new Set(answers).size, 1);
    assert.equal(JSON.parse(answers[0])[0], 401);

    // A correct answer works once.
    const c = browser(srv);
    const start = await c.post('signin/start');
    const ceremony = c.jar.get('__Host-ev_passkey');
    const credential = device.get(start.options, STUDIO);
    assert.equal((await c.post('signin/finish', { credential })).status, 200);
    c.jar.clear();
    c.jar.set('__Host-ev_passkey', ceremony);
    assert.equal((await c.post('signin/finish', { credential })).code, 'start_again');
    assert.equal(await c.signedIn(), false);
    assert.equal((await stored()).accounts[0].passkeys[0].counter, device.counter);
  }, { t });
});

test('sign-in and links: other sites, forms and floods are refused', async (t) => {
  await studio(async ({ srv, clock }) => {
    const evil = browser(srv, 'https://evil.example');
    assert.equal((await evil.post('signin/start')).status, 403);
    const b = browser(srv);
    const form = await b.fetch('/api/auth/passkey/signin/start', { method: 'POST', headers: { 'Content-Type': 'text/plain' } });
    assert.equal(form.status, 415);
    assert.equal((await b.fetch('/api/auth/passkey/signin/start')).status, 405);
    assert.equal((await b.fetch('/api/auth/passkey/signin/finish', { method: 'POST', body: { credential: 'x'.repeat(40_000) } })).status, 413);
    let last;
    for (let i = 0; i < 70; i += 1) last = await b.post('signin/start');
    assert.equal(last.status, 429);
    assert.ok(Number(last.res.headers.get('retry-after')) > 0);
    clock.at += 61_000;
    assert.equal((await b.post('signin/start')).status, 200);
  }, { t });
});

test('pages: no-store, no-referrer, no frames, nothing inline; App ID pages are off', async (t) => {
  await studio(async ({ srv }) => {
    const b = browser(srv);
    for (const p of ['/auth/passkey', '/auth/login', '/studio']) {
      const res = await b.fetch(p);
      const html = await res.text();
      assert.equal(res.status, 200, p);
      assert.deepEqual([res.headers.get('cache-control'), res.headers.get('referrer-policy'), res.headers.get('x-frame-options')], ['no-store', 'no-referrer', 'DENY'], p);
      const csp = res.headers.get('content-security-policy');
      assert.match(csp, /default-src 'none'; script-src 'self'; style-src 'self';.*frame-ancestors 'none'/);
      assert.doesNotMatch(csp, /unsafe|\*/);
      assert.doesNotMatch(html, /<script(?![^>]*src=)|\son\w+=|style=/i);
      assert.match(html, /An independent product by Best Practice\. Not affiliated with or endorsed by IBM\./);
      assert.match(html, /passkey \(Face ID, Touch ID, security key or device PIN\)/);
      assert.match(html, /rotate_bootstrap_token/);
      assert.doesNotMatch(html, /App ID/);
    }
    for (const p of ['/auth/callback?code=x&state=y', '/auth/password-email', '/auth/set-password?context=x']) assert.equal((await b.fetch(p)).status, 404, p);
    assert.equal((await b.fetch('/passkey.js')).status, 200);
    const status = await (await b.fetch('/api/auth/status')).json();
    assert.deepEqual([status.signinMethod, status.passkeys.state, status.passkeys.origin], ['passkey', 'none', STUDIO]);
  }, { t });
});

test('owner: adds, renames and removes passkeys; removing one ends the other sessions, and the last one stays', async (t) => {
  await studio(async ({ srv, clock, lines }) => {
    const laptop = browser(srv);
    const first = await laptop.create({ launch: LAUNCH }, { name: 'Laptop' });
    const second = await laptop.create({}, { name: 'Phone' });
    assert.equal(second.status, 200);
    const list = async (b = laptop) => (await (await b.fetch('/api/passkeys')).json()).passkeys;
    const [a, p] = await list();
    assert.deepEqual([a.name, a.current, p.name, p.current], ['Laptop', true, 'Phone', false]);
    assert.equal(JSON.stringify(await list()).includes(first.device.id), false, 'no credential ids');

    // More than 10 minutes after signing in: confirm first.
    clock.at += 10 * 60 * 1000 + 1;
    assert.deepEqual([(await laptop.create()).code], ['confirm']);
    assert.equal((await laptop.signIn(first.device)).status, 200);
    assert.equal((await laptop.create()).status, 200);
    const third = (await list())[2];

    const rename = await laptop.fetch(`/api/passkeys/${p.id}`, { method: 'PATCH', body: { name: ' <b>Phone 2</b> ' } });
    assert.deepEqual(await rename.json(), { ok: true, name: '<b>Phone 2</b>' });
    assert.equal((await laptop.fetch(`/api/passkeys/${p.id}`, { method: 'PATCH', body: { name: ' ' } })).status, 400);

    const phone = browser(srv);
    assert.equal((await phone.signIn(second.device)).status, 200);
    const laptopSession = laptop.jar.get('__Host-ev_session');
    assert.equal((await laptop.fetch(`/api/passkeys/${third.id}`, { method: 'DELETE' })).status, 200);
    assert.notEqual(laptop.jar.get('__Host-ev_session'), laptopSession);
    assert.deepEqual([await laptop.signedIn(), await phone.signedIn()], [true, false], 'other sessions end');
    laptop.jar.set('__Host-ev_session', laptopSession);
    assert.equal(await laptop.signedIn(), false, 'also the cookie this browser had before');
    await laptop.signIn(first.device);

    await phone.signIn(second.device);
    assert.equal((await laptop.fetch(`/api/passkeys/${p.id}`, { method: 'DELETE' })).status, 200);
    assert.equal(await phone.signedIn(), false);
    assert.equal((await phone.signIn(second.device)).status, 401, 'a removed passkey');
    assert.deepEqual(audits(lines).at(-1), ['sign-in-refused', 'unknown_credential']);
    const only = await laptop.fetch(`/api/passkeys/${a.id}`, { method: 'DELETE' });
    assert.deepEqual([only.status, (await only.json()).code], [409, 'last_passkey']);

    // Removing the one this browser signed in with signs it out too.
    await laptop.create();
    const own = await (await laptop.fetch(`/api/passkeys/${a.id}`, { method: 'DELETE' })).json();
    assert.deepEqual([own.signedOut, await laptop.signedIn()], [true, false]);

    const anyone = browser(srv);
    for (const [url, o] of [['/api/passkeys', {}], [`/api/passkeys/${a.id}`, { method: 'DELETE' }]]) assert.equal((await anyone.fetch(url, o)).status, 401);
  }, { t });
});

test('owner: at most 10 passkeys, but a new launch link always gets in; the same device is not added twice', async (t) => {
  await studio(async ({ srv, start, clock, stored }) => {
    const b = browser(srv);
    const first = await b.create({ launch: LAUNCH });
    const twice = await b.create({}, { device: first.device });
    assert.deepEqual([twice.status, twice.code], [409, 'already_here']);
    for (let i = 0; i < 9; i += 1) { clock.at += 1000; assert.equal((await b.create()).status, 200); }
    assert.equal((await b.create()).code, 'too_many');
    await srv.close();
    const next = browser(await start({ bootstrapToken: 'second', bootstrapTokenIssuedAt: new Date(clock.at).toISOString() }));
    assert.equal((await next.create({ launch: 'second' })).status, 200);
    const ids = (await stored()).accounts[0].passkeys.map((p) => p.id);
    assert.deepEqual([ids.length, ids.includes(first.device.id)], [10, false], 'the one unused for longest made room');
  }, { t });
});

test('agents, forged and App ID sessions can not manage passkeys or sign in', async (t) => {
  await studio(async ({ srv }) => {
    const b = browser(srv);
    await b.create({ launch: LAUNCH });
    const created = await (await b.fetch('/api/agent/tokens', { method: 'POST', body: { label: 'Agent', expiresInDays: 7 } })).json();
    const headers = { Authorization: `Bearer ${created.token}` };
    const agent = browser(srv);
    assert.equal((await agent.fetch('/api/site', { headers })).status, 200, JSON.stringify(Object.keys(created)));
    assert.equal((await agent.fetch('/api/passkeys', { headers })).status, 403);
    const add = await agent.fetch('/api/auth/passkey/register/start', { method: 'POST', body: {}, headers });
    assert.deepEqual([add.status, (await add.json()).code], [403, 'no_link']);
    // A correctly signed session that no passkey stands behind.
    const sign = (payload) => {
      const other = srv.auth.buildSessionCookieHeader(payload, true);
      return other.match(/=([^;]+)/)[1];
    };
    for (const payload of [{ email: 'owner@example.com', method: 'appid-oidc', ep: 0 }, { method: 'passkey', pk: 'pk_gone', at: 0, ep: 0 }, { method: 'passkey', ep: 0 }]) {
      const c = browser(srv);
      c.jar.set('__Host-ev_session', sign(payload));
      assert.equal(await c.signedIn(), false, JSON.stringify(payload));
    }
    const c = browser(srv);
    c.jar.set('ev_session', b.jar.get('__Host-ev_session'));
    assert.equal(await c.signedIn(), false, 'only the __Host- cookie counts on HTTPS');
  }, { t });
});

/** Follows the hosted site's sign-in to the studio, as a browser does. Returns { h, ret } and the site's browser. */
async function toolsSignIn(site, b = browser(site, `https://${SITE_HOST}`)) {
  const login = await b.fetch('/_auth/login?return=/tools.html');
  const url = new URL(login.headers.get('location'));
  assert.equal(url.origin, STUDIO);
  return { b, path: `${url.pathname}${url.search}`, site: { h: url.searchParams.get('h'), ret: url.searchParams.get('return') } };
}
const redeem = async (b, next) => b.fetch(new URL(next).pathname + new URL(next).search);

test('colleagues: an invite link gives a passkey and the tools, never the studio; removing them ends it', async (t) => {
  await studio(async ({ srv, site: startSite, stored, lines }) => {
    const site = await startSite();
    const owner = browser(srv);
    const own = await owner.create({ launch: LAUNCH });
    await owner.fetch('/api/site/file', { method: 'PUT', body: { path: 'index.html', content: '<!doctype html><title>Tools</title>' } });
    const invited = await (await owner.fetch('/api/users', { method: 'POST', body: { email: 'Blake@example.com' } })).json();
    assert.match(invited.inviteUrl, /^https:\/\/studio\.example\.com\/auth\/passkey#invite=[\w-]{43}$/);
    const invite = inviteOf(invited.inviteUrl);

    const blake = browser(srv);
    const link = await blake.post('link', { invite });
    assert.deepEqual([link.for, link.email, link.hasPasskey], ['invite', COLLEAGUE, false]);
    const made = await blake.create({ invite });
    assert.deepEqual([made.status, made.role], [200, 'user']);
    assert.deepEqual([...blake.jar.keys()], ['__Host-ev_passkey_done'], 'no studio session');
    assert.equal(await blake.signedIn(), false);
    assert.equal((await blake.fetch('/api/site')).status, 401);

    // Straight on to the tools, once, without a second prompt.
    const first = await toolsSignIn(site);
    const go = await blake.fetch(first.path);
    assert.equal(go.status, 302);
    assert.equal((await redeem(first.b, go.headers.get('location'))).status, 303);
    const opens = async (b) => (await b.fetch('/index.html')).status === 200;
    assert.equal(await opens(first.b), true);
    assert.equal(blake.jar.size, 0);

    // Later: sign in with the passkey on the studio's page, for the tools.
    const second = await toolsSignIn(site);
    assert.match(await (await blake.fetch(second.path)).text(), /id="pkBtn"/);
    const signed = await blake.signIn(made.device, { site: second.site });
    assert.equal(signed.status, 200);
    assert.equal(blake.jar.size, 0, 'no session on the studio');
    assert.equal((await redeem(browser(site), signed.next)).status, 400, 'a ticket for another browser');
    assert.equal((await redeem(second.b, signed.next)).headers.get('location'), '/tools.html');
    assert.equal(await opens(second.b), true);

    // At the studio itself: refused, with the way to the tools.
    const wrong = await blake.signIn(made.device);
    assert.deepEqual([wrong.status, wrong.code], [403, 'not_owner']);
    assert.equal(await blake.signedIn(), false);
    assert.equal((await blake.create()).code, 'no_link', 'a colleague can not add passkeys without a link');

    // The owner's own sign-in for the tools gives no studio session either, and ends with a removed passkey.
    const third = await toolsSignIn(site);
    const fresh = browser(srv);
    const asOwner = await fresh.signIn(own.device, { site: third.site });
    assert.deepEqual([asOwner.status, fresh.jar.size], [200, 0]);
    await redeem(third.b, asOwner.next);
    assert.equal(await opens(third.b), true);

    const people = await (await owner.fetch('/api/users')).json();
    assert.deepEqual([people.signinMethod, people.users[0].passkeys, people.users[0].status], ['passkey', 1, 'active']);
    assert.equal(JSON.stringify(people).includes('person_'), false);

    assert.equal((await owner.fetch(`/api/users?email=${COLLEAGUE}`, { method: 'DELETE' })).status, 200);
    assert.deepEqual([await opens(first.b), await opens(second.b)], [false, false]);
    assert.equal((await blake.signIn(made.device, { site: second.site })).status, 401);
    assert.equal((await stored()).accounts.length, 1);
    // Invited again: the old passkey and the old tool session stay dead.
    await owner.fetch('/api/users', { method: 'POST', body: { email: COLLEAGUE } });
    assert.equal(await opens(second.b), false);
    assert.equal((await blake.signIn(made.device, { site: second.site })).status, 401);

    await owner.create();
    const [firstKey] = (await (await owner.fetch('/api/passkeys')).json()).passkeys;
    await owner.fetch(`/api/passkeys/${firstKey.id}`, { method: 'DELETE' });
    // The site app looks the session record up at most every 30 seconds.
    const later = await startSite();
    third.b.srv = later;
    assert.equal(await opens(third.b), false);
    assert.equal(lines.join('\n').includes(invite), false);
    assert.deepEqual([...new Set(audits(lines).map(([a]) => a))].sort(), ['invite-created', 'invite-used', 'passkey-added', 'passkey-removed', 'passkey-sign-in', 'person-removed', 'sign-in-refused']);
  }, { config: TOOLS, t });
});

test('invite links: replaced, expired, used and made-up ones get the same answer; a cancelled prompt keeps the link', async (t) => {
  await studio(async ({ srv, clock, stored }) => {
    const owner = browser(srv);
    await owner.create({ launch: LAUNCH });
    const ask = async (url, body) => (await owner.fetch(url, { method: 'POST', body })).json();
    assert.match((await ask('/api/users', { email: 'owner@example.com' })).error, /your own email/);
    const one = inviteOf((await ask('/api/users', { email: COLLEAGUE })).inviteUrl);
    assert.match((await ask('/api/users', { email: COLLEAGUE })).error, /already invited/);
    const two = inviteOf((await ask('/api/users/resend', { email: COLLEAGUE })).inviteUrl);
    const text = JSON.stringify(await stored());
    assert.equal(text.includes(one) || text.includes(two), false, 'only the hash is kept');
    const b = browser(srv);
    const answers = [await b.post('link', { invite: one }), await b.post('link', { invite: 'A'.repeat(43) }), await b.post('link', { invite: 'x' }), await b.post('link', {})];
    assert.equal((await b.post('register/start', { invite: two })).status, 200); // and then the prompt is closed
    assert.equal((await b.create({ invite: two }, { tweak: { flags: 0x41 } })).code, 'not_created');
    assert.equal((await b.create({ invite: two })).status, 200);
    answers.push(await b.post('link', { invite: two }), await b.create({ invite: two }));
    const three = inviteOf((await ask('/api/users/resend', { email: COLLEAGUE })).inviteUrl);
    // An answer for one link can't be handed in with another.
    const start = await b.post('register/start', { invite: three });
    assert.equal((await b.post('register/finish', { launch: LAUNCH, credential: createAuthenticator().create(start.options, STUDIO) })).status, 403);
    clock.at += 7 * 24 * 60 * 60 * 1000 + 1;
    answers.push(await b.post('link', { invite: three }));
    assert.deepEqual([...new Set(answers.map((a) => `${a.status} ${a.code} ${a.error}`))].length, 1);
    assert.deepEqual([answers[0].status, answers[0].code], [403, 'invite_gone']);
  }, { config: TOOLS, t });
});

test('without an owner email: it is asked for before inviting, and can not be a colleague\'s', async (t) => {
  await studio(async ({ srv }) => {
    const owner = browser(srv);
    await owner.create({ launch: LAUNCH });
    const post = async (url, email) => (await owner.fetch(url, { method: 'POST', body: { email } }));
    assert.equal((await post('/api/users', COLLEAGUE)).status, 409);
    const status = await (await owner.fetch('/api/owner')).json();
    assert.deepEqual([status.claimable, status.signinMethod], [true, 'passkey']);
    const claim = await post('/api/owner/claim', 'avery@example.com');
    const body = await claim.json();
    assert.equal(claim.status, 200, JSON.stringify(body));
    assert.deepEqual([body.password, body.appIdUserCreated], [null, false]);
    assert.match(body.message, /passkey/);
    assert.equal(await owner.signedIn(), true, 'the session goes on');
    assert.equal((await post('/api/users', COLLEAGUE)).status, 201);
  }, { config: { ...TOOLS, adminEmail: '' }, t });
});

test('storage trouble: nobody gets in and nothing is said about who exists', async (t) => {
  await studio(async ({ srv, dir }) => {
    const b = browser(srv);
    const { device } = await b.create({ launch: LAUNCH });
    const file = path.join(dir, '_meta/passkeys.json');
    const good = await fs.readFile(file);
    for (const bad of ['{"accounts":', '{}', '{"version":1,"accounts":[]}', 'null']) {
      await fs.writeFile(file, bad);
      const c = browser(srv);
      const r = await c.signIn(device);
      assert.equal(r.status, 503, bad);
      assert.equal(c.jar.has('__Host-ev_session'), false);
      assert.equal((await b.fetch('/api/site')).status, 503, 'a session that can not be checked');
      assert.equal((await c.post('link', { launch: LAUNCH })).status, 503);
      assert.equal(await fs.readFile(file, 'utf8'), bad, 'never overwritten');
    }
    await fs.writeFile(file, good);
    assert.equal((await b.fetch('/api/site')).status, 200);
  }, { t });
});

test('a changed address: old passkeys stop working, and the page says so', async (t) => {
  await studio(async ({ srv, start }) => {
    await browser(srv).create({ launch: LAUNCH });
    const moved = await start({ publicBaseUrl: 'https://new.example.com' });
    const status = await (await fetch(`${moved.baseUrl}/api/auth/status`)).json();
    assert.deepEqual([status.passkeys.state, status.passkeys.origin], ['moved', 'https://new.example.com']);
    // Never from a request header when the address is known.
    const spoofed = await (await fetch(`${srv.baseUrl}/api/auth/status`, { headers: { 'X-Forwarded-Host': 'evil.example' } })).json();
    assert.equal(spoofed.passkeys.origin, STUDIO);
  }, { t });
});

test('two instances (Object Storage): one link lets one person in, and an answer works once', async (t) => {
  const objects = new Map();
  const etagOf = (buf) => `"${crypto.createHash('md5').update(buf).digest('hex')}"`;
  let hold = null; // makes writers of passkeys.json wait for each other, so that both have read the same version
  const cos = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname !== 'cos.example') throw new Error(`unexpected fetch ${u.origin}`);
    const key = decodeURIComponent(u.pathname).replace(/^\/bucket\/?/, '');
    if (init.method === 'GET' && !key) return new Response(`<R>${[...objects.keys()].filter((k) => k.startsWith(u.searchParams.get('prefix'))).map((k) => `<Key>${k}</Key>`).join('')}</R>`);
    if (init.method === 'GET') return objects.has(key) ? new Response(objects.get(key), { headers: { ETag: etagOf(objects.get(key)) } }) : new Response('', { status: 404 });
    if (init.method === 'DELETE') { objects.delete(key); return new Response(null, { status: 204 }); }
    if (key === '_meta/passkeys.json' && hold) await hold();
    const now = objects.get(key);
    const match = init.headers['If-Match'];
    if ((match && (!now || etagOf(now) !== match)) || (init.headers['If-None-Match'] && now)) return new Response('', { status: 412 });
    objects.set(key, Buffer.from(init.body));
    return new Response('', { headers: { ETag: etagOf(objects.get(key)) } });
  };
  const together = (n) => {
    let waiting = [];
    let open = false;
    return () => new Promise((resolve) => {
      if (open) return resolve();
      waiting.push(resolve);
      if (waiting.length === n) { open = true; waiting.forEach((r) => r()); waiting = []; }
      return undefined;
    });
  };
  const deps = { fetchImpl: cos, iamClient: { getAccessToken: async () => 't', isTrustedProfileReady: async () => true, getAuthMethod: () => 'trusted-profile' } };
  await studio(async ({ srv, start }) => {
    const two = await start();
    const race = async (proof) => {
      const people = [browser(srv), browser(two)];
      const ready = await Promise.all(people.map(async (b) => {
        const s = await b.post('register/start', proof);
        return { ...proof, credential: createAuthenticator().create(s.options, STUDIO) };
      }));
      hold = together(2);
      const done = await Promise.all(people.map((b, i) => b.post('register/finish', ready[i])));
      hold = null;
      return { people, done };
    };
    const launch = await race({ launch: LAUNCH });
    assert.deepEqual(launch.done.map((d) => d.status).sort(), [200, 403]);
    assert.equal(launch.done.find((d) => d.status === 403).code, 'launch_used');
    const owner = launch.people[launch.done.findIndex((d) => d.status === 200)];
    assert.deepEqual((await Promise.all(launch.people.map((b) => b.signedIn()))).sort(), [false, true]);

    const invited = await (await owner.fetch('/api/users', { method: 'POST', body: { email: COLLEAGUE } })).json();
    const invite = await race({ invite: inviteOf(invited.inviteUrl) });
    assert.deepEqual(invite.done.map((d) => [d.status, d.code]).sort(), [[200, undefined], [403, 'invite_gone']]);
    const doc = JSON.parse(objects.get('_meta/passkeys.json').toString());
    assert.deepEqual(doc.accounts.map((a) => a.passkeys.length), [1, 1]);

    // The same answer at both instances at once: synced passkeys don't count, so only the request id tells.
    const added = await owner.create({}, { device: createAuthenticator({ counts: false }) });
    assert.equal(added.status, 200);
    const b = browser(srv);
    const s = await b.post('signin/start');
    const credential = added.device.get(s.options, STUDIO);
    const copy = browser(two);
    copy.jar.set('__Host-ev_passkey', b.jar.get('__Host-ev_passkey'));
    hold = together(2);
    const answers = await Promise.all([b, copy].map((x) => x.post('signin/finish', { credential })));
    hold = null;
    assert.deepEqual(answers.map((a) => a.status).sort(), [200, 400]);

    // A bucket that can't check conditions: refused, not saved anyway.
    hold = async () => { throw new Error('storage is gone'); };
    assert.equal((await browser(srv).signIn(added.device)).status, 503);
    hold = null;
  }, { config: { ...TOOLS, storageMode: 'cos', cosBucket: 'bucket', cosEndpoint: 'https://cos.example' }, deps, t });
});

test('the site app never reads passkeys, and refuses a tool session from before passkeys', async (t) => {
  await studio(async ({ srv, site: startSite }) => {
    const site = await startSite();
    await srv.storage.updateSingleFile('index.html', '<!doctype html><title>Tools</title>');
    await assert.rejects(site.storage.getPasskeys());
    await assert.rejects(site.storage.updatePasskeys((d) => d));
    assert.equal((await fetch(`${site.baseUrl}/auth/passkey`, { redirect: 'manual' })).headers.get('location'), '/_auth/login?return=%2Fauth%2Fpasskey', 'a page like any other there');
    assert.notEqual((await fetch(`${site.baseUrl}/api/auth/passkey/signin/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 200);
    // Signed with the right secret, but by an App ID studio: no binding.
    const { createSiteAuth } = await import('../src/site-auth.js');
    const siteAuth = createSiteAuth({ ...site.config });
    const cookie = siteAuth.buildSessionCookie({ email: 'owner@example.com', role: 'owner' }, true).split(';')[0];
    const bound = siteAuth.buildSessionCookie({ email: 'owner@example.com', role: 'owner', bound: { e: 0 } }, true).split(';')[0];
    const opens = async (c) => (await fetch(`${site.baseUrl}/index.html`, { headers: { Cookie: c }, redirect: 'manual' })).status === 200;
    assert.deepEqual([await opens(cookie), await opens(bound)], [false, true]);
  }, { config: TOOLS, t });
});

test('posture and the agent guide say how people sign in', async (t) => {
  await studio(async ({ srv }) => {
    const b = browser(srv);
    await b.create({ launch: LAUNCH });
    const posture = await (await b.fetch('/api/posture')).json();
    const s = posture.security;
    assert.deepEqual([s.signinMethod, s.ownerPasskeys, s.passkeyHostname, s.userVerification, s.singleUserLocked], ['passkey', 1, 'studio.example.com', 'required', true]);
    const guide = await (await b.fetch('/api/agent-guide')).text();
    assert.match(guide, /passkey/);
    assert.doesNotMatch(guide, /sign in with App ID/);
  }, { config: TOOLS, t });
});
