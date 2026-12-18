import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { loadConfig } from '../src/config.js';
import { CROSS_ORIGIN_ROUTES } from '../src/requestOrigin.js';
import { PROD_ENV, fakeIamService, startServer } from './helpers.js';
import { ADMIN, HOME, LAUNCH, MEMBER, accessGroups, browser, createAuthenticator, firstAdmin, invited, workplane } from './passkey-helpers.js';

const stored = async (srv) => JSON.parse(await fs.readFile(path.join(srv.dir, '_meta/passkeys.json'), 'utf8').catch(() => 'null'));
const secretOf = (url) => url.split('#invite=')[1];
const audits = (lines) => lines.filter((l) => l.includes('"audit"')).map((l) => JSON.parse(l));
const down = () => Object.assign(new Error('IAM said 503'), { statusCode: 502, upstream: { status: 503 } });
const PUBLIC_ROUTES = ['link', 'register/start', 'register/finish', 'signin/start', 'signin/finish'];

test('SIGNIN_METHOD: app-id unless passkey is asked for, and app-id has none of the passkey routes', async () => {
  for (const [env, on] of [[{}, false], [{ SIGNIN_METHOD: 'app-id' }, false], [{ SIGNIN_METHOD: 'passkey' }, true], [{ SIGNIN_METHOD: 'passkey', DEMO_MODE: 'true' }, false]]) {
    assert.equal(loadConfig({ ...PROD_ENV, ...env }).passkeyMode, on, JSON.stringify(env));
  }
  const srv = await startServer({ ...PROD_ENV }, { iamService: fakeIamService() });
  try {
    const cookie = srv.cookieFor(ADMIN, 'admin');
    for (const p of PUBLIC_ROUTES) assert.equal((await fetch(`${srv.baseUrl}/auth/passkey/${p}`, { method: 'POST', body: '{}' })).status, 405, p);
    for (const [method, p] of [['GET', '/auth/passkey'], ['GET', '/auth/passkey/status'], ['GET', '/api/me/passkeys'], ['DELETE', '/api/me/passkeys/pk_x'], ['POST', '/api/team/sign-in-link'], ['POST', '/api/team/reset-sign-in']]) {
      assert.equal((await fetch(`${srv.baseUrl}${p}`, { method, headers: { cookie } })).status, 404, p);
    }
    assert.equal((await fetch(`${srv.baseUrl}/auth/login`, { redirect: 'manual' })).status, 503, 'App ID, not set up in this test');
    const [me, team] = await Promise.all(['/api/me', '/api/team'].map(async (p) => (await fetch(`${srv.baseUrl}${p}`, { headers: { cookie } })).json()));
    assert.deepEqual(['signinMethod' in me, 'signIn' in team], [false, false]);
  } finally {
    await srv.close();
  }
});

test('launch link: makes the Admin named in admin_emails, once, and only looking at it changes nothing', async (t) => {
  await workplane(async ({ srv, lines }) => {
    const admin = browser(srv);
    const opened = await admin.fetch(`/launch?token=${LAUNCH}`);
    assert.deepEqual([opened.status, opened.headers.get('location')], [302, `/auth/passkey#launch=${LAUNCH}`]);
    for (let i = 0; i < 3; i += 1) {
      const link = await admin.post('link', { launch: LAUNCH });
      assert.deepEqual([link.status, link.for, link.email, link.choices, link.hasPasskey], [200, 'launch', ADMIN, [ADMIN], false]);
    }
    assert.equal(await stored(srv), null);
    assert.equal((await admin.fetch('/launch', { method: 'POST', form: { token: LAUNCH } })).status, 404, 'the link never signs anyone in by itself');
    assert.equal(await admin.me(), 401);

    const made = await admin.create({ launch: LAUNCH, email: ADMIN }, { name: 'My Mac' });
    assert.deepEqual([made.status, made.signedIn], [200, true]);
    const cookie = made.res.headers.getSetCookie().find((c) => c.includes('tc_session'));
    assert.match(cookie, /^__Host-tc_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200; Secure$/);
    assert.equal(await admin.me(), `admin ${ADMIN}`);
    const me = await admin.json('/api/me');
    assert.deepEqual([me.signinMethod, me.user.method], ['passkey', 'passkey']);

    const doc = await stored(srv);
    assert.deepEqual(Object.keys(doc.accounts[0].passkeys[0]).sort(), ['alg', 'backupEligible', 'counter', 'createdAt', 'id', 'lastUsedAt', 'name', 'publicKey', 'recordId', 'rpId', 'transports']);
    assert.deepEqual([doc.accounts.length, doc.accounts[0].email, doc.launchUsed.length], [1, ADMIN, 1]);
    for (const action of ['link', 'register/start']) {
      const again = await browser(srv).post(action, { launch: LAUNCH, email: ADMIN });
      assert.deepEqual([again.status, again.code], [403, 'launch_used']);
    }
    for (const [bad, status] of [['nope', 401], ['', 401], [{}, 401]]) assert.equal((await browser(srv).post('link', { launch: bad })).status, status);
    const everything = `${JSON.stringify(doc)} ${lines.join(' ')}`;
    for (const secret of [LAUNCH, made.start.options.challenge, made.credential.response.attestationObject]) assert.equal(everything.includes(secret), false);

    // Back with the passkey, in another browser.
    const phone = browser(srv);
    const done = await phone.signIn(made.device);
    assert.deepEqual([done.status, done.next, await phone.me()], [200, '/', `admin ${ADMIN}`]);
  }, { t });
});

test('launch link: several Admins choose who they are; nobody else and nobody at all is refused', async (t) => {
  const second = 'kim@corp.example';
  await workplane(async ({ srv, again }) => {
    const kim = browser(srv);
    const link = await kim.post('link', { launch: LAUNCH });
    assert.deepEqual([link.status, link.email, link.choices], [200, '', [ADMIN, second]]);
    assert.equal((await kim.create({ launch: LAUNCH })).code, 'choose');
    for (const email of [MEMBER, 'mallory@corp.example', `${ADMIN},${second}`]) assert.equal((await kim.create({ launch: LAUNCH, email })).code, 'not_admin');
    // The answer to "I'm Kim" can't be saved for someone else.
    const start = await kim.post('register/start', { launch: LAUNCH, email: second });
    const credential = createAuthenticator().create(start.options, HOME);
    assert.equal((await kim.post('register/finish', { launch: LAUNCH, email: ADMIN, credential })).code, 'start_again');
    assert.equal(await stored(srv), null);
    assert.equal((await kim.create({ launch: LAUNCH, email: second.toUpperCase() })).status, 200);
    assert.equal(await kim.me(), `admin ${second}`);

    const nobody = await again({ ADMIN_EMAILS: '', BOOTSTRAP_TOKEN: 'another-launch-token' });
    const none = await browser(nobody).post('link', { launch: 'another-launch-token' });
    assert.deepEqual([none.status, none.code], [409, 'no_admin']);
    assert.match(none.error, /admin_emails/);
  }, { t, env: { ADMIN_EMAILS: `${ADMIN},${second}` } });
});

test('launch link: expired after 7 days, or used before passkeys were turned on; a new one brings an Admin back', async (t) => {
  await workplane(async ({ srv, clock, again }) => {
    const admin = await firstAdmin(srv);
    const rotated = await again({ BOOTSTRAP_TOKEN: 'rotated-launch-token' });
    clock.at += 7 * 24 * 3600 * 1000;
    assert.equal((await browser(rotated).post('link', { launch: 'rotated-launch-token' })).code, 'launch_expired');
    const fresh = await again({ BOOTSTRAP_TOKEN: 'newest-launch-token', BOOTSTRAP_TOKEN_ISSUED_AT: new Date(clock.at).toISOString() });
    const back = browser(fresh);
    assert.equal((await back.post('link', { launch: 'newest-launch-token' })).hasPasskey, true);
    assert.equal((await back.create({ launch: 'newest-launch-token' })).status, 200);
    assert.equal((await stored(srv)).accounts[0].passkeys.length, 2);
    assert.equal((await browser(srv).signIn(admin.device)).status, 200, 'the first passkey still works');
    await srv.store.consumeBootstrap('x', (await import('node:crypto')).createHash('sha256').update('app-id-launch-token').digest('hex'));
    const usedBefore = await again({ BOOTSTRAP_TOKEN: 'app-id-launch-token', BOOTSTRAP_TOKEN_ISSUED_AT: new Date(clock.at).toISOString() });
    assert.equal((await browser(usedBefore).post('link', { launch: 'app-id-launch-token' })).code, 'launch_used');
  }, { t });
});

test('invite links: for one person, once, and the role is whatever the access groups say', async (t) => {
  await workplane(async ({ srv, groups, clock }) => {
    const admin = await firstAdmin(srv);
    const link = await admin.json('/api/team/sign-in-link', { method: 'POST', body: { email: ` ${MEMBER.toUpperCase()} ` } });
    assert.deepEqual([link.status, link.email, link.inTeam], [201, MEMBER, true]);
    assert.match(link.url, /^https:\/\/workplane\.example\.com\/auth\/passkey#invite=[A-Za-z0-9_-]{43}$/);
    assert.equal(Date.parse(link.expiresAt), clock.at + 7 * 24 * 3600 * 1000);
    const secret = secretOf(link.url);
    assert.equal(JSON.stringify(await stored(srv)).includes(secret), false, 'only its hash is stored');

    const user = browser(srv);
    const look = await user.post('link', { invite: secret });
    assert.deepEqual([look.for, look.email], ['invite', MEMBER]);
    const made = await user.create({ invite: secret });
    assert.deepEqual([made.status, made.signedIn, await user.me()], [200, true, `user ${MEMBER}`]);
    assert.equal((await browser(srv).create({ invite: secret })).code, 'invite_gone');

    // The access groups decide on every request, whatever the session said when it began.
    groups.roles.set(MEMBER, 'admin');
    assert.equal(await user.me(), `admin ${MEMBER}`);
    groups.roles.delete(MEMBER);
    assert.equal(await user.me(), 401);
    const refused = await user.signIn(made.device);
    assert.deepEqual([refused.status, refused.code], [403, 'not_in_team']);
    clock.at += 5 * 60 * 1000;
    assert.equal((await user.signIn(made.device)).status, 403); // IBM Cloud says so twice: the passkey goes
    assert.equal(refused.res.headers.getSetCookie().some((c) => c.includes('tc_session')), false);
    groups.roles.set(MEMBER, 'user'); // added again: a new link, not the old passkey
    assert.equal((await user.signIn(made.device)).status, 401);

    // Replaced, expired and made-up links all get the same answer.
    const first = secretOf((await admin.json('/api/team/sign-in-link', { method: 'POST', body: { email: MEMBER } })).url);
    const next = secretOf((await admin.json('/api/team/sign-in-link', { method: 'POST', body: { email: MEMBER } })).url);
    const says = async (invite) => { const r = await browser(srv).post('link', { invite }); return `${r.status} ${r.code} ${r.error}`; };
    const gone = await says('A'.repeat(43));
    assert.equal(await says(first), gone);
    assert.equal((await browser(srv).post('link', { invite: next })).hasPasskey, false);
    clock.at += 7 * 24 * 3600 * 1000;
    for (const bad of [next, '', null, {}, 'short', secret]) assert.equal(await says(bad), gone);
  }, { t });
});

test('an invite link gives no access by itself: the Admin hears it, and the link waits for the team', async (t) => {
  const email = 'new@corp.example';
  await workplane(async ({ srv, groups }) => {
    const admin = await firstAdmin(srv);
    const link = await admin.json('/api/team/sign-in-link', { method: 'POST', body: { email } });
    assert.deepEqual([link.status, link.inTeam], [201, false]);
    const who = browser(srv);
    const made = await who.create({ invite: secretOf(link.url) });
    assert.deepEqual([made.status, made.signedIn, made.code, await who.me()], [403, undefined, 'not_in_team_yet', 401]);
    assert.deepEqual((await stored(srv)).accounts.map((a) => a.email), [ADMIN]);
    assert.equal([...who.jar.keys()].some((k) => k.includes('tc_session')), false);
    groups.roles.set(email, 'user');
    assert.deepEqual([(await who.create({ invite: secretOf(link.url) })).status, await who.me()], [200, `user ${email}`]);

    groups.down = down();
    const unsure = await admin.json('/api/team/sign-in-link', { method: 'POST', body: { email: 'other@corp.example' } });
    assert.deepEqual([unsure.status, unsure.inTeam], [201, null]);
    const other = await browser(srv).create({ invite: secretOf(unsure.url) });
    assert.deepEqual([other.status, other.signedIn], [503, undefined]);
  }, { t });
});

test('only Admins make invite links and reset sign-in: not members, agents, App ID sessions or a role from before', async (t) => {
  await workplane(async ({ srv, groups, clock }) => {
    const admin = await firstAdmin(srv);
    const user = await invited(admin, MEMBER);
    const who = async () => (await stored(srv)).accounts.map((a) => [a.email, a.gen, a.passkeys.map((p) => p.id)]);
    const before = await who();
    const key = await srv.auth.createMcpToken({ label: 'k', ttlDays: 7, ownerEmail: ADMIN, ownerName: 'A', ownerRole: 'admin', access: 'read' });
    const agent = browser(srv);
    const asAgent = (o) => ({ ...o, headers: { Authorization: `Bearer ${key.token}` } });
    for (const p of ['/api/team/sign-in-link', '/api/team/reset-sign-in']) {
      const call = { method: 'POST', body: { email: ADMIN } };
      assert.equal((await user.fetch(p, call)).status, 403, p);
      assert.equal((await browser(srv).fetch(p, call)).status, 401, p);
      assert.equal((await agent.fetch(p, asAgent(call))).status, 403, p);
    }
    assert.equal((await agent.fetch('/api/me/passkeys', asAgent({}))).status, 403);
    assert.equal((await agent.fetch('/auth/passkey/register/start', asAgent({ method: 'POST', body: {} }))).status, 403);
    assert.equal((await agent.fetch('/auth/passkey/signin/start', asAgent({ method: 'POST', body: { confirm: true } }))).status, 401);
    // Signed by us, but not by a passkey sign-in: no session here.
    for (const method of ['appid-oidc', 'bootstrap-launch-url', undefined]) {
      const other = browser(srv);
      other.jar.set('__Host-tc_session', srv.auth.buildSessionCookieHeader({ email: ADMIN, role: 'admin', method, ep: 0 }, true).match(/=([^;]+)/)[1]);
      assert.equal(await other.me(), 401, String(method));
    }
    // An Admin who isn't one any more, and one whose role IAM can't confirm.
    groups.roles.set(MEMBER, 'admin');
    await user.signIn(user.device);
    assert.equal((await user.json('/api/team/sign-in-link', { method: 'POST', body: { email: 'x@corp.example' } })).status, 201);
    groups.down = down();
    assert.equal(await user.me(), `admin ${MEMBER}`, 'the grace window, for looking');
    assert.equal((await user.fetch('/api/team/reset-sign-in', { method: 'POST', body: { email: ADMIN } })).status, 503);
    groups.down = null;
    groups.roles.set(MEMBER, 'user');
    assert.equal((await user.fetch('/api/team/sign-in-link', { method: 'POST', body: { email: 'y@corp.example' } })).status, 403);
    assert.deepEqual(await who(), before);

    // Their own address, no address, and a sign-in from more than 10 minutes ago.
    for (const [p, email, code] of [['sign-in-link', ADMIN, 'yourself'], ['reset-sign-in', ADMIN.toUpperCase(), 'yourself'], ['sign-in-link', 'nobody', 'email'], ['reset-sign-in', '', 'email'], ['sign-in-link', 'a@b.example\nX: y', 'email']]) {
      assert.equal((await admin.json(`/api/team/${p}`, { method: 'POST', body: { email } })).code, code, `${p} ${email}`);
    }
    clock.at += 10 * 60 * 1000;
    for (const p of ['sign-in-link', 'reset-sign-in']) assert.equal((await admin.json(`/api/team/${p}`, { method: 'POST', body: { email: MEMBER } })).code, 'confirm');
    assert.equal((await admin.signIn(user.device, { ask: { confirm: true } })).code, 'other_person');
    assert.equal((await admin.signIn(admin.device, { ask: { confirm: true } })).status, 200);
    assert.equal((await admin.json('/api/team/sign-in-link', { method: 'POST', body: { email: 'z@corp.example' } })).status, 201);
  }, { t });
});

test('reset sign-in: passkeys, sessions and a waiting link are gone; being removed from the team does the same', async (t) => {
  await workplane(async ({ srv, groups }) => {
    const admin = await firstAdmin(srv);
    const user = await invited(admin, MEMBER);
    const elsewhere = browser(srv);
    await elsewhere.signIn(user.device);
    await srv.auth.createMcpToken({ label: 'k', ttlDays: 7, ownerEmail: MEMBER, ownerName: 'U', ownerRole: 'user', access: 'read' });
    const waiting = secretOf((await admin.json('/api/team/sign-in-link', { method: 'POST', body: { email: 'new@corp.example' } })).url);
    const { signIn } = await admin.json('/api/team');
    assert.equal(signIn.find((p) => p.email === MEMBER).passkeys, 1);
    assert.ok(Date.parse(signIn.find((p) => p.email === 'new@corp.example').inviteExpiresAt) > Date.now());
    assert.equal((await admin.json('/api/team/reset-sign-in', { method: 'POST', body: { email: 'new@corp.example' } })).removed, 0);
    const done = await admin.json('/api/team/reset-sign-in', { method: 'POST', body: { email: MEMBER } });
    assert.deepEqual([done.status, done.removed, done.revoked, done.agentKeys], [200, 1, 1, 0]);
    assert.deepEqual([await user.me(), await elsewhere.me(), await admin.me()], [401, 401, `admin ${ADMIN}`]);
    assert.deepEqual([(await user.signIn(user.device)).code, (await browser(srv).post('link', { invite: waiting })).code], ['refused', 'invite_gone']);
    assert.equal((await admin.json('/api/team')).signIn.some((p) => p.email === MEMBER), false);
    assert.equal((await admin.json('/api/team/reset-sign-in', { method: 'POST', body: { email: 'nobody@corp.example' } })).removed, 0);

    // A new link starts over, and removing them from the team takes it away again.
    const back = await invited(admin, MEMBER);
    assert.equal(await back.me(), `user ${MEMBER}`);
    assert.equal((await admin.fetch(`/api/team/members/IBMid-${MEMBER}`, { method: 'DELETE' })).status, 200);
    groups.roles.set(MEMBER, 'user'); // added again later
    assert.deepEqual([await back.me(), (await back.signIn(back.device)).code], [401, 'refused']);
  }, { t });
});

test('your passkeys: add, rename and remove with a recent sign-in; never the last one, and never someone else\'s', async (t) => {
  await workplane(async ({ srv, clock }) => {
    const admin = await firstAdmin(srv);
    const user = await invited(admin, MEMBER);
    const second = await user.create({}, { name: '  Phone  \u0007 <b>one</b> ' });
    assert.deepEqual([second.status, second.signedIn], [200, true]);
    const mine = async (who = user) => (await who.json('/api/me/passkeys')).passkeys;
    const list = await mine();
    assert.deepEqual(list.map((p) => [p.name, p.current, p.worksHere]), [['Passkey', true, true], ['Phone <b>one</b>', false, true]]);
    assert.equal(JSON.stringify(list).includes(second.device.id), false, 'never the passkey\'s own id or key');
    const [a, b] = list;
    const [theirs] = await mine(admin);
    const act = (who, method, id, body) => who.json(`/api/me/passkeys/${id}`, { method, body });
    assert.deepEqual([(await act(user, 'PATCH', b.id, { name: 'Phone' })).name, (await act(user, 'PATCH', b.id, { name: ' ' })).code], ['Phone', 'name']);
    for (const method of ['PATCH', 'DELETE']) for (const id of [theirs.id, 'pk_x', '%2e%2e']) assert.equal((await act(user, method, id, { name: 'x' })).status, 404);

    const phone = browser(srv);
    await phone.signIn(second.device);
    clock.at += 10 * 60 * 1000;
    assert.deepEqual([(await act(user, 'DELETE', b.id)).code, (await user.create()).code], ['confirm', 'confirm']);
    assert.equal((await user.signIn(user.device, { ask: { confirm: true } })).status, 200);
    const removed = await act(user, 'DELETE', b.id);
    assert.deepEqual([removed.status, removed.signedOut, await user.me(), await phone.me(), (await phone.signIn(second.device)).code], [200, false, `user ${MEMBER}`, 401, 'refused']);
    assert.equal((await act(user, 'DELETE', a.id)).code, 'last_passkey');

    // Removing the one this browser signed in with ends this session too.
    await user.create();
    assert.equal((await act(user, 'DELETE', a.id)).signedOut, true);
    assert.deepEqual([await user.me(), await admin.me()], [401, `admin ${ADMIN}`]);
  }, { t });
});

test('sign-in: every refusal is the same answer, and says why only in the log', async (t) => {
  await workplane(async ({ srv, lines }) => {
    const admin = await firstAdmin(srv);
    const user = await invited(admin, MEMBER);
    const other = createAuthenticator();
    other.userHandle = 'x';
    const answers = new Set();
    const refuse = async (device, options) => {
      const r = await browser(srv).signIn(device, options);
      answers.add(`${r.status} ${r.code} ${r.error}`);
    };
    await refuse(other);
    await refuse(user.device, { tweak: { clientData: { origin: 'https://evil.example' } } });
    await refuse(user.device, { tweak: { userHandle: admin.device.userHandle } });
    await refuse(user.device, { tweak: { flags: 0x01 } });
    await refuse(user.device, { tweak: { counter: 1 } });
    assert.equal(answers.size, 1);
    assert.match([...answers][0], /^401 refused /);
    const reasons = audits(lines).filter((l) => l.action === 'sign-in-refused').map((l) => l.detail.reason);
    assert.equal(reasons.length, 5);
    assert.equal(new Set(reasons).size >= 4, true, reasons.join());

    // One request, one answer; and only the pages sign-in may go on to.
    const ok = await user.signIn(user.device, { ask: { return: '/oauth/authorize?client_id=x' } });
    assert.equal(ok.next, '/oauth/authorize?client_id=x');
    assert.equal((await user.post('signin/finish', { credential: ok.credential })).code, 'start_again');
    for (const bad of ['https://evil.example/', '//evil.example', '/api/me', 5]) assert.equal((await user.signIn(user.device, { ask: { return: bad } })).next, '/');
  }, { t });
});

test('a flood of made-up links, passkeys and launch links keeps nobody out', async (t) => {
  await workplane(async ({ srv }) => {
    const admin = await firstAdmin(srv);
    const statuses = new Set();
    const hit = async (action, body) => {
      const res = await browser(srv).fetch(`/auth/passkey/${action}`, { method: 'POST', body, headers: { 'X-Forwarded-For': '203.0.113.9' } });
      await res.text();
      statuses.add(res.status);
    };
    // 40 at a time: a test machine queues at most 128 new connections.
    for (let i = 0; i < 20; i += 1) {
      await Promise.all(Array.from({ length: 40 }, (_, n) => hit(...[['signin/start', {}], ['link', { invite: 'B'.repeat(43) }], ['link', { launch: 'x' }], ['signin/finish', { credential: { id: 'x' } }]][n % 4])));
    }
    assert.deepEqual([...statuses].sort(), [200, 400, 401, 403]);
    assert.equal((await admin.signIn(admin.device)).status, 200);
  }, { t });
});

test('the page: no-store, no-referrer, no frames, the team\'s look by hash and nothing else inline; App ID pages are off', async (t) => {
  await workplane(async ({ srv }) => {
    const admin = await firstAdmin(srv);
    const saved = await admin.json('/api/login-ui', { method: 'PUT', body: { tabTitle: 'Atlas "Team" <b>', footnote: 'Ask <i>Kim</i> for help', headerColor: '#ffd43b' } });
    assert.deepEqual([saved.status, saved.sync.synced, saved.sync.mode], [200, true, 'own']);
    for (const p of ['/auth/login', '/auth/passkey', '/auth/login?return=/auth/signed-in']) {
      const res = await browser(srv).fetch(p);
      const html = await res.text();
      const csp = res.headers.get('content-security-policy');
      assert.deepEqual([res.status, res.headers.get('cache-control'), res.headers.get('referrer-policy'), res.headers.get('x-frame-options')], [200, 'no-store', 'no-referrer', 'DENY']);
      assert.match(csp, /default-src 'none'; script-src 'self'; style-src 'self' 'sha256-[A-Za-z0-9+/=]{44}';.*frame-ancestors 'none'/);
      assert.doesNotMatch(csp, /unsafe/);
      assert.match(html, /Atlas &quot;Team&quot; &lt;b&gt;/);
      assert.match(html, /Ask &lt;i&gt;Kim/);
      assert.match(html, /--si-bar:#ffd43b;--si-on-bar:#161616/i);
      assert.match(html, /An independent product by Best Practice\. Not affiliated with or endorsed by IBM\./);
      assert.doesNotMatch(html, /\son\w+=|<script(?! type="module" src="\/signIn\.js")/);
    }
    for (const f of ['/signIn.js', '/signIn.css', '/passkeys.js']) assert.equal((await browser(srv).fetch(f)).status, 200, f);
    assert.equal((await browser(srv).fetch('/auth/callback?code=x&state=y')).status, 404);
    const home = await browser(srv).fetch('/');
    assert.deepEqual([home.status, home.headers.get('location')], [302, '/auth/login']);
    const status = await browser(srv).json('/auth/passkey/status');
    assert.deepEqual([status.origin, status.supportedHere, status.state, Object.keys(status).length], [HOME, true, 'ready', 5]); // + status and res, from the helper
  }, { t });
});

test('sign-in trouble: IBM Cloud or storage being down is said to be that, and lets nobody in', async (t) => {
  await workplane(async ({ srv, groups }) => {
    const admin = await firstAdmin(srv);
    const user = await invited(admin, MEMBER);
    groups.down = down();
    const refused = await browser(srv).signIn(user.device);
    assert.deepEqual([refused.status, refused.outage], [503, true]);
    assert.equal(await user.me(), `user ${MEMBER}`, 'someone already in keeps the role last verified, for 15 minutes');
    assert.equal((await browser(srv).signIn(admin.device)).status, 200, 'admin_emails needs no IAM');
    groups.down = null;
    for (const [file, bad] of [['passkeys.json', '{'], ['passkeys.json', '{"accounts":[]}'], ['session-epoch.json', '{"epoch":"1"}'], ['session-epoch.json', ''], ['revoked-sessions.json', 'null']]) {
      const at = path.join(srv.dir, '_meta', file);
      const good = await fs.readFile(at, 'utf8').catch(() => null);
      await fs.writeFile(at, bad);
      const who = browser(srv);
      for (const [k, v] of admin.jar) who.jar.set(k, v);
      assert.equal((await who.fetch('/api/me/avatar', { method: 'PUT', body: { avatarDataUrl: '' } })).status, 503, `${file} ${bad}`);
      if (file !== 'revoked-sessions.json') assert.equal((await browser(srv).signIn(admin.device)).status, 503, `${file} ${bad}`);
      assert.equal(await fs.readFile(at, 'utf8'), bad, 'left as it is for someone to look at');
      if (good === null) await fs.rm(at);
      else await fs.writeFile(at, good);
    }
    assert.equal((await admin.fetch('/api/me/avatar', { method: 'PUT', body: { avatarDataUrl: '' } })).status, 200);
  }, { t });
});

test('the address comes from the deployment, never from the request; a bad one means nobody signs in', async (t) => {
  const groups = accessGroups();
  await workplane(async ({ srv }) => {
    const r = await browser(srv, srv.baseUrl).create({ launch: LAUNCH });
    assert.deepEqual([r.status, r.code], [400, 'no_passkeys_here']);
    const status = await browser(srv).json('/auth/passkey/status', { headers: { 'X-Forwarded-Host': 'evil.example', 'X-Forwarded-Proto': 'https' } });
    assert.deepEqual([status.origin, status.supportedHere], ['', false]);
  }, { t, groups, env: { PUBLIC_BASE_URL: 'workplane dot example' } });
  await workplane(async ({ srv }) => {
    const start = await browser(srv, 'https://wp.abc.us-south.codeengine.appdomain.cloud').post('register/start', { launch: LAUNCH });
    assert.equal(start.options.rp.id, 'wp.abc.us-south.codeengine.appdomain.cloud');
  }, { env: { PUBLIC_BASE_URL: 'javascript:alert(1)', CE_APP: 'wp', CE_SUBDOMAIN: 'abc', CE_DOMAIN: 'us-south.codeengine.appdomain.cloud' }, groups });
});

test('Activity: Admins see links, resets and passkeys; members, agents, Ask, the docs and the repo never do', async (t) => {
  await workplane(async ({ srv, lines }) => {
    const admin = await firstAdmin(srv);
    const user = await invited(admin, MEMBER);
    await user.create({}, { name: 'Spare key' });
    const spare = (await user.json('/api/me/passkeys')).passkeys.find((p) => p.name === 'Spare key');
    await user.fetch(`/api/me/passkeys/${spare.id}`, { method: 'DELETE' });
    const gone = 'gone@corp.example';
    const url = (await admin.json('/api/team/sign-in-link', { method: 'POST', body: { email: gone } })).url;
    await admin.fetch('/api/team/reset-sign-in', { method: 'POST', body: { email: gone } });
    const mine = (await admin.json('/api/activity')).entries.map((e) => `${e.action} | ${e.actorEmail} | ${e.detail}`);
    assert.deepEqual(mine.slice(0, 7), [
      `signin-reset | ${ADMIN} | Reset sign-in for ${gone}: 0 passkeys removed, sessions ended`,
      `signin-link | ${ADMIN} | Created an invite link for ${gone}`,
      `passkey-remove | ${MEMBER} | Removed the passkey "Spare key"; their other sessions ended`,
      `passkey-add | ${MEMBER} | Added the passkey "Spare key" in their profile`,
      `passkey-add | ${MEMBER} | Added the passkey "Passkey" for ${MEMBER} with the invite link from ${ADMIN}`,
      `signin-link | ${ADMIN} | Created an invite link for ${MEMBER}`,
      `passkey-add | ${ADMIN} | Added the passkey "Passkey" for ${ADMIN} with the launch link`
    ]);
    const doc = await stored(srv);
    const key = (owner, role) => srv.auth.createMcpToken({ label: role, ttlDays: 7, ownerEmail: owner, ownerName: role, ownerRole: role, access: 'read' });
    const read = async (token) => {
      const call = async (name, args = {}) => (await fetch(`${srv.baseUrl}/mcp`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
      })).text();
      const docs = await Promise.all(['/AGENTS.md', '/WORKSPACE.md'].map(async (p) => (await fetch(`${srv.baseUrl}${p}`, { headers: { Authorization: `Bearer ${token}` } })).text()));
      return [await call('get_recent_activity', { limit: 50 }), await call('list_config_history'), ...docs].join('\n');
    };
    const places = {
      'an Admin\'s agent': await read((await key(ADMIN, 'admin')).token),
      'a member\'s agent': await read((await key(MEMBER, 'user')).token),
      'the member': JSON.stringify([await user.json('/api/activity'), await user.json('/api/team'), await user.json('/api/me'), await user.json('/api/config'), await user.json('/api/me/seen')]),
      'the Admin\'s docs': await (await admin.fetch('/api/docs/WORKSPACE.md')).text(),
      'catch me up': JSON.stringify(await admin.json('/api/me/seen')),
      'the repo view': JSON.stringify(await admin.json('/api/repo')),
      'config history': JSON.stringify(await srv.store.getAuditLog(200))
    };
    const secret = [doc.accounts[0].handle, doc.accounts[0].passkeys[0].recordId, doc.accounts[0].passkeys[0].publicKey, secretOf(url), 'Spare key', 'invite link', 'signin-', 'passkey-', gone];
    for (const [where, text] of Object.entries(places)) for (const s of secret) assert.equal(text.includes(s), false, `${s} in ${where}`);
    assert.equal(lines.join(' ').includes(secretOf(url)), false);
    assert.equal(JSON.stringify(await admin.json('/api/team')).includes(doc.accounts[0].handle), false, 'Admins see counts, not ids or keys');
  }, { t });
});

test('another site can’t use any passkey, invite link or reset route, signed in or not', async (t) => {
  await workplane(async ({ srv }) => {
    const admin = await firstAdmin(srv);
    const user = await invited(admin, MEMBER);
    const [{ id }] = (await admin.json('/api/me/passkeys')).passkeys;
    const before = JSON.stringify(await stored(srv));
    const SIBLING = 'https://other-app.abc123.us-south.codeengine.appdomain.cloud';
    const routes = [
      ...['link', 'register/start', 'register/finish', 'signin/start', 'signin/finish'].map((a) => ['POST', `/auth/passkey/${a}`]),
      ['PATCH', `/api/me/passkeys/${id}`, { name: 'Taken' }],
      ['DELETE', `/api/me/passkeys/${id}`],
      ['POST', '/api/team/sign-in-link', { email: MEMBER }],
      ['POST', '/api/team/reset-sign-in', { email: MEMBER }]
    ];
    for (const who of [admin, browser(srv)]) for (const [method, path, body = {}] of routes) {
      for (const headers of [{ Origin: SIBLING }, { Origin: SIBLING, 'Sec-Fetch-Site': 'same-site' }, { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' }]) {
        const res = await who.json(path, { method, body, headers });
        assert.equal(res.status, 403, `${method} ${path}`);
        assert.match(res.error, /own page/, `${method} ${path}: refused before its handler`);
        assert.deepEqual(res.res.headers.getSetCookie(), []);
      }
      if (method === 'DELETE') continue;
      const plain = await who.fetch(path, { method, body, headers: { 'Content-Type': 'text/plain; application/json' } });
      assert.ok([401, 415].includes(plain.status), `${method} ${path} as plain text: ${plain.status}`);
    }
    assert.equal(JSON.stringify(await stored(srv)), before);
    assert.equal(await user.me(), `user ${MEMBER}`);
    for (const [, path] of routes) assert.equal(CROSS_ORIGIN_ROUTES.has(path), false);
  }, { t });
});
