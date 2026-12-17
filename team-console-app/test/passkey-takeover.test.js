import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

import { loadConfig } from '../src/config.js';
import { createIamService } from '../src/services/ibmIam.js';
import { PROD_ENV, fakeIamService, startServer } from './helpers.js';
import { ADMIN, MEMBER, accessGroups, browser, createAuthenticator, firstAdmin, heldOpen, invited, workplane } from './passkey-helpers.js';

// What someone could do with a role, a copied cookie or a link they are about to lose. Most run on two copies of
// Workplane (`a` and `b`) that share storage: what one copy just did must count at the other at once.

const OTHER = 'second-admin@corp.example';
const roles = { [ADMIN]: 'admin', [OTHER]: 'admin', [MEMBER]: 'user' };
const post = (who, path, body) => who.json(path, { method: 'POST', body });
const link = async (who, email) => {
  const made = await post(who, '/api/team/sign-in-link', { email });
  assert.equal(made.status, 201, made.error);
  return made.url.split('#invite=')[1];
};
const reset = (who, email, more = {}) => post(who, '/api/team/reset-sign-in', { email, ...more });
const remove = (who, email) => who.json(`/api/team/members/IBMid-${email}`, { method: 'DELETE' });
const twin = (who, srv) => { const c = browser(srv); for (const [k, v] of who.jar) c.jar.set(k, v); return c; };

/** Two copies, and two Admins who are signed in. `meanwhile(srv, act)`: `act` happens just before the next save at `srv`. */
const pair = (fn, t, options = {}) => workplane(async ({ srv: a, again, ...rest }) => {
  const b = await again();
  const admin = await firstAdmin(a);
  const other = await invited(admin, OTHER, b);
  const meanwhile = (srv, act) => {
    const { updatePasskeys } = srv.store;
    srv.store.updatePasskeys = async (mutator) => {
      srv.store.updatePasskeys = updatePasskeys;
      await act();
      return updatePasskeys(mutator);
    };
  };
  await fn({ a, b, again, admin, other, meanwhile, people: async () => (await a.store.getPasskeys()).accounts.map((x) => x.email).sort(), ...rest });
}, { t, groups: accessGroups({ ...roles }), ...options });

test('an Admin can’t become another Admin with an invite: whoever has a passkey needs Reset sign-in first', async (t) => {
  await pair(async ({ a, admin, other }) => {
    for (const email of [ADMIN, ` ${ADMIN.toUpperCase()}`]) {
      const tried = await post(other, '/api/team/sign-in-link', { email });
      assert.deepEqual([tried.status, tried.code, 'url' in tried], [409, 'has_passkey', false]);
      assert.match(tried.error, /Reset sign-in first/);
    }
    // A link from before they had a passkey doesn't work next to it either.
    const early = await link(admin, MEMBER);
    await a.store.updatePasskeys((doc) => { doc.invites.find((i) => i.email === MEMBER).email = OTHER; return doc; });
    for (const tried of [await browser(a).post('link', { invite: early }), await browser(a).create({ invite: early })]) assert.deepEqual([tried.status, tried.code], [403, 'invite_gone']);
    // Reset, then invite: their own session is over the moment it starts, so it can't happen next to them.
    assert.equal((await reset(admin, OTHER)).status, 200);
    assert.equal(await other.me(), 401);
    assert.equal((await invited(admin, OTHER)).made.status, 200);
  }, t);
});

test('a passkey made with the launch link ends an invite waiting for the same person', async (t) => {
  await workplane(async ({ srv, again, clock }) => {
    const admin = await firstAdmin(srv);
    const waiting = await link(admin, OTHER);
    const next = await again({ BOOTSTRAP_TOKEN: 'another-launch-token', BOOTSTRAP_TOKEN_ISSUED_AT: new Date(clock.at).toISOString(), ADMIN_EMAILS: `${ADMIN},${OTHER}` });
    assert.equal((await browser(next).create({ launch: 'another-launch-token', email: OTHER })).status, 200);
    assert.deepEqual((await srv.store.getPasskeys()).invites, []);
    assert.equal((await browser(srv).post('link', { invite: waiting })).code, 'invite_gone');
  }, { t, groups: accessGroups({ ...roles }) });
});

for (const [how, end] of Object.entries({
  removed: ({ admin }) => remove(admin, OTHER),
  demoted: ({ admin }) => admin.json(`/api/team/members/IBMid-${OTHER}`, { method: 'PATCH', body: { role: 'user' } }),
  reset: ({ admin }) => reset(admin, OTHER),
  'demoted in IBM Cloud itself': async ({ groups }) => { groups.roles.set(OTHER, 'user'); return { status: 200 }; }
})) {
  test(`invite links stop working when the Admin who made them is ${how}, also one being used at that moment`, async (t) => {
    await pair(async (w) => {
      const { a, b, other, people } = w;
      w.groups.roles.set('new@corp.example', 'user');
      const unused = await link(other, MEMBER);
      const inUse = await link(other, 'new@corp.example');
      const guest = browser(b);
      const start = await guest.post('register/start', { invite: inUse });
      assert.equal(start.status, 200);
      const answer = createAuthenticator().create(start.options, 'https://workplane.example.com');
      assert.equal((await end(w)).status, 200);
      const finished = await guest.post('register/finish', { invite: inUse, credential: answer });
      assert.deepEqual([finished.status, finished.code], [403, 'invite_gone']);
      const late = await browser(a).create({ invite: unused });
      assert.deepEqual([late.status, late.code], [403, 'invite_gone']);
      assert.equal((await people()).includes(MEMBER), false);
      assert.deepEqual((await a.store.getPasskeys()).invites, []);
    }, t);
  });
}

test('an invite link is for whoever an Admin still is while it’s saved, and waits when IBM Cloud can’t say', async (t) => {
  await pair(async ({ a, b, admin, other, groups, meanwhile, people }) => {
    const invite = await link(other, MEMBER);
    groups.down = Object.assign(new Error('IAM said 503'), { statusCode: 502, upstream: { status: 503 } });
    const unsure = await browser(b).create({ invite });
    assert.equal(unsure.status, 503);
    assert.equal((await people()).includes(MEMBER), false);
    groups.down = null;
    meanwhile(b, () => remove(admin, OTHER));
    assert.equal((await browser(b).create({ invite })).code, 'invite_gone');
    // The passkey an Admin made a link with, removed as lost: its links go with it, the Admin's role notwithstanding.
    assert.equal((await admin.create()).status, 200);
    const waiting = await link(admin, MEMBER);
    const spare = (await admin.json('/api/me/passkeys')).passkeys.find((p) => !p.current);
    const { device } = admin;
    await a.store.updatePasskeys((doc) => { for (const i of doc.invites) i.pk = spare.id; return doc; });
    const gone = await admin.json(`/api/me/passkeys/${spare.id}`, { method: 'DELETE' });
    assert.deepEqual([gone.status, gone.links, gone.signedOut], [200, 1, false]);
    assert.equal((await browser(a).post('link', { invite: waiting })).code, 'invite_gone');
    assert.equal((await admin.signIn(device)).status, 200);
  }, t);
});

test('a request held open while its sender is removed is refused once it arrives', async (t) => {
  await pair(async ({ a, b, admin, other, people }) => {
    const key = await other.json('/api/mcp-tokens', { method: 'POST', body: { label: 'before', ttlDays: 7 } });
    assert.equal(key.status, 201);
    const [id] = (await other.json('/api/me/passkeys')).passkeys.map((p) => p.id);
    const held = [];
    for (const [method, path, body] of [
      ['POST', '/api/team/sign-in-link', { email: MEMBER }],
      ['POST', '/api/team/reset-sign-in', { email: ADMIN }],
      ['POST', '/api/mcp-tokens', { label: 'after', ttlDays: 90 }],
      ['POST', '/auth/passkey/register/start', {}],
      ['PATCH', `/api/me/passkeys/${id}`, { name: 'mine' }],
      ['DELETE', `/api/team/members/IBMid-${ADMIN}`, {}]
    ]) held.push([`${method} ${path}`, await heldOpen(other, path, { method, body })]);
    assert.equal((await remove(admin, OTHER)).status, 200);
    for (const [what, request] of held) assert.ok([401, 403].includes((await request.finish()).status), what);
    assert.deepEqual(await people(), [ADMIN]);
    assert.deepEqual((await a.store.getPasskeys()).invites, []);
    assert.deepEqual((await b.auth.listMcpTokens()).filter((k) => k.active), []);
  }, t);
});

test('whoever makes a change is checked again as it is saved', async (t) => {
  await pair(async ({ a, b, admin, other, meanwhile, people }) => {
    const [id] = (await other.json('/api/me/passkeys')).passkeys.map((p) => p.id);
    const start = await other.post('register/start');
    const credential = createAuthenticator().create(start.options, 'https://workplane.example.com');
    const acts = {
      'invite link': () => post(other, '/api/team/sign-in-link', { email: MEMBER }),
      reset: () => reset(other, ADMIN),
      remove: () => remove(other, ADMIN),
      rename: () => other.json(`/api/me/passkeys/${id}`, { method: 'PATCH', body: { name: 'mine' } }),
      add: () => other.post('register/finish', { credential }),
      'remove a passkey': () => other.json(`/api/me/passkeys/${id}`, { method: 'DELETE' }),
      'put a notice away': () => post(other, '/api/me/sign-in-notices/seen', { ids: ['n_x'] })
    };
    const before = await a.store.getPasskeys();
    for (const [what, act] of Object.entries(acts)) {
      meanwhile(b, () => reset(admin, OTHER));
      const tried = await act();
      assert.deepEqual([tried.status, tried.code], [401, 'signed_out'], what);
      assert.deepEqual([await people(), (await a.store.getPasskeys()).invites], [[ADMIN], []], what);
      await a.store.updatePasskeys(() => structuredClone(before)); // everyone back, for the next one
    }
  }, t);
});

test('a copied cookie: of two passkey removals at once only one goes through, and the other session is over', async (t) => {
  await pair(async ({ a, b, other, meanwhile }) => {
    for (let i = 0; i < 2; i += 1) assert.equal((await other.create()).status, 200);
    const [own, ...spare] = (await other.json('/api/me/passkeys')).passkeys;
    assert.equal(own.current, true);
    const thief = twin(other, b);
    const mine = twin(other, a);
    let first;
    meanwhile(b, async () => { first = await mine.json(`/api/me/passkeys/${spare[0].id}`, { method: 'DELETE' }); });
    const second = await thief.json(`/api/me/passkeys/${spare[1].id}`, { method: 'DELETE' });
    assert.deepEqual([first.status, second.status, second.code], [200, 401, 'signed_out']);
    assert.equal(await mine.me(), `admin ${OTHER}`);
    assert.deepEqual([await thief.me(), (await thief.create()).code], [401, 'no_link']);
    assert.equal((await thief.json('/api/me/avatar', { method: 'PUT', body: { avatarDataUrl: '' } })).status, 401);
    assert.deepEqual((await a.store.getPasskeys()).accounts.find((x) => x.email === OTHER).passkeys.length, 2);
  }, t);
});

test('two Admins resetting or removing each other at once: one of them stays', async (t) => {
  for (const act of [reset, remove]) {
    await pair(async ({ a, admin, other, meanwhile, people }) => {
      let first;
      meanwhile(other.srv, async () => { first = await act(admin, OTHER); });
      const second = await act(other, ADMIN);
      assert.deepEqual([first.status, second.status], [200, 401]);
      assert.deepEqual([await people(), await admin.me()], [[ADMIN], `admin ${ADMIN}`]);
      // And with nothing arranged, whichever comes first.
      const back = await invited(admin, act === reset ? OTHER : MEMBER, other.srv);
      assert.equal(back.made.status, 200);
      const both = await Promise.all([act(admin, back.made ? (act === reset ? OTHER : MEMBER) : ''), act(back, ADMIN)]);
      assert.ok(both.some((r) => r.status === 200) && (await a.store.getPasskeys()).accounts.length === 1, both.map((r) => r.status).join());
    }, t);
  }
});

test('nobody removes themselves, and only Admins who have a passkey count as Admins who are left', async (t) => {
  await pair(async ({ admin, other, groups, people }) => {
    for (const who of [admin, other]) {
      const self = await remove(who, who === admin ? ADMIN : OTHER);
      assert.deepEqual([self.status, /can’t remove yourself/.test(self.error)], [409, true]);
    }
    // Every other Admin is only a name: they never made a passkey.
    groups.roles.set('never-came@corp.example', 'admin');
    assert.equal((await remove(admin, OTHER)).status, 200);
    const demoteSelf = () => admin.json(`/api/team/members/IBMid-${ADMIN}`, { method: 'PATCH', body: { role: 'user' } });
    assert.equal((await demoteSelf()).status, 409);
    assert.deepEqual(await people(), [ADMIN]);
  }, t);
  // Not in admin_emails: an Admin by access group alone, with the only passkey of any Admin.
  await pair(async ({ again, other }) => {
    const later = await again({ ADMIN_EMAILS: 'someone-else@corp.example' });
    const me = twin(other, later);
    assert.equal(await me.me(), `admin ${OTHER}`);
    assert.equal((await remove(me, ADMIN)).status, 200);
    const step = await me.json(`/api/team/members/IBMid-${OTHER}`, { method: 'PATCH', body: { role: 'user' } });
    assert.deepEqual([step.status, /at least one other Admin who has a passkey/.test(step.error)], [409, true]);
  }, t);
});

test('App ID sign-in: nobody removes themselves either, and removing someone leaves no passkeys for later', async () => {
  const groups = accessGroups({ ...roles });
  const srv = await startServer({ ...PROD_ENV, ADMIN_EMAILS: ADMIN }, { iamService: groups.iam });
  try {
    await srv.store.updatePasskeys((doc) => {
      doc.accounts.push({ handle: 'h', email: MEMBER, gen: 0, passkeys: [] }, { handle: 'i', email: OTHER, gen: 0, passkeys: [] });
      doc.invites.push({ hash: 'x', email: 'y@corp.example', by: MEMBER, createdAt: 'x', expiresAt: '2999-01-01T00:00:00Z' });
      return doc;
    });
    const call = (email) => fetch(`${srv.baseUrl}/api/team/members/IBMid-${email}`, { method: 'DELETE', headers: { cookie: srv.cookieFor(OTHER, 'admin'), Origin: srv.baseUrl } });
    assert.equal((await call(OTHER)).status, 409);
    assert.equal((await call(MEMBER)).status, 200);
    const doc = await srv.store.getPasskeys();
    assert.deepEqual([doc.accounts.map((a) => a.email), doc.invites], [[OTHER], []]);
  } finally {
    await srv.close();
  }
});

test('Reset sign-in revokes that person’s agent keys too, unless the Admin keeps them', async (t) => {
  await pair(async ({ a, admin, people }) => {
    const key = (ownerEmail) => a.auth.createMcpToken({ label: 'k', ttlDays: 30, ownerEmail, ownerName: 'x', ownerRole: 'user', access: 'read' });
    const works = async ({ token }) => (await fetch(`${a.baseUrl}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).status === 200;
    const [one, two, mine] = [await key(OTHER), await key(OTHER), await key(ADMIN)];
    const kept = await reset(admin, OTHER, { keepAgentKeys: true });
    assert.deepEqual([kept.status, kept.revoked, kept.agentKeys, await works(one)], [200, 0, 2, true]);
    for (const no of ['true', 1, false]) {
      const again = await reset(admin, OTHER, { keepAgentKeys: no });
      assert.equal(again.agentKeys, 0, String(no));
    }
    assert.deepEqual([await works(one), await works(two), await works(mine)], [false, false, true]);
    const [entry] = (await admin.json('/api/activity')).entries.filter((e) => / revoked/.test(e.detail));
    assert.equal(entry.detail, `Reset sign-in for ${OTHER}: 0 passkeys removed, sessions ended, 2 agent keys revoked`);
    assert.deepEqual(await people(), [ADMIN]);
  }, t);
});

test('Activity names the person and the Admin who invited them', async (t) => {
  await pair(async ({ admin }) => {
    const added = (await admin.json('/api/activity')).entries.filter((e) => e.action === 'passkey-add');
    assert.deepEqual(added.map((e) => [e.actor, e.actorEmail, e.detail]), [
      ['second-admin', OTHER, `Added the passkey "Passkey" for ${OTHER} with the invite link from ${ADMIN}`],
      ['admin', ADMIN, `Added the passkey "Passkey" for ${ADMIN} with the launch link`]
    ]);
    const { activityHeadline } = await import('../public/activityText.js');
    assert.equal(activityHeadline(added[0]), added[0].detail, 'the heading keeps both names');
  }, t);
});

test('the person is told: a reset and an invite, at their next sign-in and in their profile, until each passkey says so', async (t) => {
  await pair(async ({ a, b, admin, other, clock }) => {
    const notices = async (who) => (await who.json('/api/me/sign-in-notices')).notices.map((n) => `${n.kind} ${n.by}`);
    assert.deepEqual(await notices(other), [], 'not about the link they just used themselves');
    // An Admin takes over: reset, invite, used by the Admin. Then the person gets back in with another Admin's help.
    await reset(admin, OTHER);
    const impostor = await invited(admin, OTHER, a);
    assert.equal(await impostor.me(), `admin ${OTHER}`);
    const { notices: seen } = await impostor.json('/api/me/sign-in-notices');
    assert.equal((await post(impostor, '/api/me/sign-in-notices/seen', { ids: seen.map((n) => n.id) })).status, 200);
    assert.deepEqual(await notices(impostor), []);
    await reset(admin, OTHER);
    const back = await invited(admin, OTHER, b);
    assert.deepEqual(await notices(back), [`reset ${ADMIN}`, `invite ${ADMIN}`, `reset ${ADMIN}`, `invite ${ADMIN}`].slice(0, 4), 'what the impostor put away is still there');
    const listed = (await back.json('/api/me/passkeys')).notices;
    assert.equal(listed.length, 5);
    assert.deepEqual(Object.keys(listed[0]).sort(), ['at', 'by', 'byName', 'id', 'kind']);
    clock.at += 5 * 60_000;
    assert.equal((await back.signIn(back.device)).status, 200);
    assert.equal((await notices(back)).length, 5, 'at the next sign-in also the link they used');
    const all = (await back.json('/api/me/sign-in-notices')).notices.map((n) => n.id);
    // Somebody else's can't be put away, and nobody else sees them.
    assert.equal((await post(admin, '/api/me/sign-in-notices/seen', { ids: all })).status, 200);
    assert.deepEqual([await notices(admin), (await notices(back)).length], [[], 5]);
    await post(back, '/api/me/sign-in-notices/seen', { ids: all });
    assert.deepEqual([await notices(back), (await back.json('/api/me/passkeys')).notices.length], [[], 5]);
    assert.equal((await browser(a).fetch('/api/me/sign-in-notices')).status, 401);
    assert.equal((await post(back, '/api/me/sign-in-notices/seen', { ids: 'x' })).status, 200);
  }, t);
});

test('someone who left the team in IBM Cloud itself: passkeys and invites go when they’re refused, and don’t come back with them', async (t) => {
  const down = Object.assign(new Error('IAM said 503'), { statusCode: 502, upstream: { status: 503 } });
  for (const way of ['session', 'sign-in', 'invite link']) {
    await pair(async ({ b, admin, groups, clock, people }) => {
      const invite = way === 'invite link' ? await link(admin, MEMBER) : '';
      const user = invite ? browser(b) : await invited(admin, MEMBER, b);
      const tryIt = () => ({ session: () => user.me(), 'sign-in': () => user.signIn(user.device), 'invite link': () => user.post('link', { invite }) })[way]();
      const left = async () => { const doc = await b.store.getPasskeys(); return !doc.accounts.some((x) => x.email === MEMBER) && !doc.invites.length; };
      // Not on an outage, nor on an answer that isn't certain.
      groups.down = down;
      clock.at += 16 * 60_000;
      await tryIt();
      assert.equal(await left(), false, `${way}: outage`);
      groups.down = null;
      groups.roles.delete(MEMBER);
      groups.unsure = true;
      await tryIt();
      assert.equal(await left(), false, `${way}: not certain`);
      groups.unsure = false;
      // One answer is not enough, nor a second one right after it. Being in the team in between starts it over.
      const later = async (minutes) => { clock.at += minutes * 60_000; await tryIt(); return left(); };
      assert.equal(await later(1.1), false, `${way}: one answer`);
      assert.equal(await later(3), false, `${way}: a second one too soon`);
      groups.roles.set(MEMBER, 'user');
      const { code, status } = await tryIt();
      assert.ok(invite || way === 'session' || status === 200, code);
      groups.roles.delete(MEMBER);
      assert.equal(await later(3), false, `${way}: they were back`);
      if (way !== 'session') assert.equal(await later(25 * 60), false, `${way}: the last answer was long ago`); // a session is over by then
      assert.equal(await later(5), true, way);
      groups.roles.set(MEMBER, 'user');
      const after = invite ? await user.create({ invite }) : await user.signIn(user.device);
      assert.equal(after.code, invite ? 'invite_gone' : 'refused');
      assert.equal(await user.me(), 401);
      assert.deepEqual(await people(), [ADMIN, OTHER].sort());
    }, t);
  }
});

test('IBM Cloud: someone left only when both groups are read in full and every member has an address', async () => {
  const config = { ...loadConfig({ ...PROD_ENV, ADMIN_EMAILS: ADMIN }), accountId: 'a' };
  const world = { users: [['IBMid-1', MEMBER]], admins: [['IBMid-2', OTHER]], account: null };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const iam = createIamService(config, {
    iamClient: { isConfigured: () => true, getAccessToken: async () => 't' },
    fetchImpl: async (url) => {
      if (url.includes('/users?')) return world.account === 'down' ? json({}, 503) : json({ resources: [...world.users, ...world.admins].filter(([, e]) => e !== world.account).map(([iam_id, email]) => ({ iam_id, email })) });
      const list = url.includes(encodeURIComponent(config.adminsAccessGroupId)) ? world.admins : world.users;
      if (world.group === 'down') return json({}, 500);
      return json({ limit: 100, offset: 0, total_count: list.length, members: list.map(([iam_id]) => ({ iam_id, type: 'user' })), ...world.answer });
    }
  });
  const gone = async (email) => {
    const answer = await iam.isNotInTeam(email);
    if (email === 'left@corp.example' && !('account' in world && world.account)) assert.equal(await iam.isNotAdmin(email), answer, 'the Admins group is read as strictly');
    return answer;
  };
  assert.deepEqual([await iam.isNotAdmin(MEMBER), await iam.isNotAdmin(OTHER), await iam.isNotAdmin(ADMIN)], [true, false, false]);
  assert.deepEqual([await gone(MEMBER), await gone(OTHER), await gone(ADMIN), await gone(''), await gone('left@corp.example')], [false, false, false, false, true]);
  world.account = OTHER; // a member nobody can put an address to
  assert.equal(await gone('left@corp.example'), false);
  world.account = 'down';
  await assert.rejects(gone('left@corp.example'));
  world.account = null;
  world.users = Array.from({ length: 100 }, (_, i) => [`IBMid-x${i}`, `p${i}@corp.example`]);
  world.answer = { total_count: 101 };
  assert.equal(await gone('left@corp.example'), false, 'there is more than one page');
  world.users = [['IBMid-1', MEMBER]];
  for (const answer of [{ members: undefined }, { members: null }, { members: {} }, { members: [] }, { total_count: undefined }, { total_count: '1' }, { total_count: 2 }, { next: { href: 'https://iam.example/next' } }]) {
    world.answer = answer;
    assert.equal(await gone('left@corp.example'), false, JSON.stringify(answer));
  }
  world.answer = {};
  assert.equal(await gone('left@corp.example'), true);
  world.users = [];
  world.group = 'down';
  await assert.rejects(gone('left@corp.example'));
});

test('signing everyone out while IBM Cloud is slow to answer: no invite link comes out of it', async (t) => {
  await pair(async ({ a, b, admin, other, groups }) => {
    const { resolveMembership } = groups.iam;
    let answer;
    const asked = new Promise((resolve) => {
      groups.iam.resolveMembership = async (email) => {
        if (email !== MEMBER) return resolveMembership(email);
        resolve();
        await new Promise((go) => { answer = go; });
        return resolveMembership(email);
      };
    });
    const held = post(other, '/api/team/sign-in-link', { email: MEMBER });
    await asked;
    assert.equal((await post(twin(admin, a), '/api/sessions/sign-out-all', {})).status, 200);
    answer();
    const tried = await held;
    assert.deepEqual([tried.status, tried.code, 'url' in tried], [401, 'signed_out', false]);
    assert.deepEqual((await b.store.getPasskeys()).invites, []);
  }, t);
});

test('while IBM Cloud is slow to say whether an Admin still is one, nobody else waits to save', async (t) => {
  await pair(async ({ b, admin, other, groups, people }) => {
    const invite = await link(other, MEMBER);
    const { resolveMembership } = groups.iam;
    const waiting = [];
    let stuck = false;
    const guest = browser(b);
    const start = await guest.post('register/start', { invite });
    const credential = createAuthenticator().create(start.options, 'https://workplane.example.com');
    groups.iam.resolveMembership = async (email) => {
      if (email === OTHER && stuck) await new Promise((go) => waiting.push(go));
      return resolveMembership(email);
    };
    stuck = true;
    const finishing = guest.post('register/finish', { invite, credential });
    while (!waiting.length) await new Promise((resolve) => setTimeout(resolve, 5));
    const saved = await Promise.race([b.store.appendAudit({ action: 'x', actor: 'x', detail: 'x' }).then(() => 'saved'), new Promise((resolve) => setTimeout(resolve, 1500, 'stuck'))]);
    // What it was asked about changed meanwhile: the answer is for a link that isn't there any more.
    const reset = await post(twin(admin, b), '/api/team/sign-in-link', { email: MEMBER });
    stuck = false;
    for (const go of waiting) go();
    const finished = await finishing;
    assert.equal(saved, 'saved');
    assert.equal(reset.status, 201);
    assert.deepEqual([finished.status, finished.code, (await people()).includes(MEMBER)], [403, 'invite_gone', false]);
  }, t);
});

test('an invite for someone who isn’t in the team yet can’t be used, by anyone, until they are', async (t) => {
  await pair(async ({ a, b, admin, other, groups, people }) => {
    const hire = 'future-hire@corp.example';
    const invite = await link(other, hire);
    for (const tried of [await browser(a).post('link', { invite }), await browser(b).create({ invite })]) {
      assert.deepEqual([tried.status, tried.code], [403, 'not_in_team_yet']);
      assert.match(tried.error, /open this link again/);
    }
    assert.equal((await people()).includes(hire), false);
    groups.roles.set(hire, 'user');
    const who = browser(b);
    assert.equal((await who.create({ invite })).signedIn, true, 'the same link, once they are');
    const next = 'next-hire@corp.example';
    const dropped = await link(other, next);
    assert.equal((await remove(admin, OTHER)).status, 200);
    groups.roles.set(next, 'user');
    assert.equal((await browser(a).create({ invite: dropped })).code, 'invite_gone');
  }, t);
});

for (const [how, end] of Object.entries({
  removed: (admin, body) => admin.json(`/api/team/members/IBMid-${OTHER}`, { method: 'DELETE', body }),
  demoted: (admin, body) => admin.json(`/api/team/members/IBMid-${OTHER}`, { method: 'PATCH', body: { role: 'user', ...body } })
})) {
  test(`what an Admin got into through invites they made for others ends when they are ${how}`, async (t) => {
    const ASLEEP = 'never-came@corp.example';
    const LATER = 'later@corp.example';
    const start = () => ({ t, groups: accessGroups({ ...roles, [ASLEEP]: 'admin', [LATER]: 'user' }) });
    const setUp = async ({ a, other }) => {
      const asAsleep = await invited(other, ASLEEP, a); // the Admin opens their own link for an Admin without a passkey
      const viaAsleep = await invited(asAsleep, LATER, a); // and from there one for someone else
      assert.equal(await asAsleep.me(), `admin ${ASLEEP}`);
      return { asAsleep, viaAsleep };
    };
    await pair(async (w) => {
      const { admin, clock, people } = w;
      const { asAsleep, viaAsleep } = await setUp(w);
      const listed = (await admin.json('/api/team')).signIn.find((p) => p.email === OTHER);
      assert.deepEqual(listed.invited, [{ email: ASLEEP, by: OTHER }, { email: LATER, by: ASLEEP }]);
      const key = await asAsleep.json('/api/mcp-tokens', { method: 'POST', body: { label: 'k', ttlDays: 7 } });
      assert.equal(key.status, 201);
      clock.at += 11 * 60_000; // ending other people's sign-in takes a recent one
      const late = await end(admin);
      assert.deepEqual([late.status, late.code], [403, 'confirm']);
      assert.equal(w.groups.roles.get(OTHER), 'admin', 'nothing was done');
      assert.equal((await admin.signIn(admin.device)).status, 200);
      const done = await end(admin);
      assert.deepEqual([done.status, done.reset], [200, [ASLEEP, LATER]]);
      assert.deepEqual([await asAsleep.me(), await viaAsleep.me()], [401, 401]);
      assert.deepEqual(await people(), how === 'removed' ? [ADMIN] : [ADMIN, OTHER].sort());
      assert.deepEqual((await w.a.auth.listMcpTokens()).filter((k) => k.active), []);
    }, t, start());
    // The Admin knows one of them: that one stays, and isn't asked about again.
    await pair(async (w) => {
      const { asAsleep, viaAsleep } = await setUp(w);
      const done = await end(w.admin, { keepSignIn: [LATER.toUpperCase()] });
      assert.deepEqual([done.status, done.reset], [200, [ASLEEP]]);
      assert.deepEqual([await asAsleep.me(), await viaAsleep.me()], [401, `user ${LATER}`]);
      const { signIn } = await w.admin.json('/api/team');
      assert.deepEqual(signIn.find((p) => p.email === LATER).invitedBy, { email: ADMIN, name: 'admin', admin: true, vouched: true });
    }, t, start());
  });
}

test('an Admin who left in IBM Cloud itself: Manage team says whose passkeys came from them', async (t) => {
  await pair(async ({ admin, other, groups, a }) => {
    await invited(other, MEMBER, a);
    const by = async () => (await admin.json('/api/team')).signIn.find((p) => p.email === MEMBER).invitedBy;
    assert.deepEqual(await by(), { email: OTHER, name: 'second-admin', admin: true });
    groups.roles.delete(OTHER);
    assert.equal((await by()).admin, false);
  }, t);
});

const ASLEEP = 'never-came@corp.example';
const LATER = 'later@corp.example';
const change = (who, email, body = { role: 'user' }) => who.json(`/api/team/members/IBMid-${email}`, { method: 'PATCH', body });
const withAsleep = (t) => ({ t, groups: accessGroups({ ...roles, [ASLEEP]: 'admin', [LATER]: 'user' }) });
/** Runs `act` while IBM Cloud is changing someone's role, then makes the change, or fails it. */
const duringRoleChange = (groups, act, { fails = false } = {}) => {
  const { setMemberRole } = groups.iam;
  groups.iam.setMemberRole = async (...args) => {
    groups.iam.setMemberRole = setMemberRole;
    await act();
    if (fails) throw Object.assign(new Error('IAM said 502'), { statusCode: 502 });
    return setMemberRole(...args);
  };
};

for (const [saved, strip] of Object.entries({
  'saved now': () => {},
  'saved before accounts kept the whole chain': (doc) => { for (const a of doc.accounts) delete a.invitedBy?.chain; return doc; }
})) {
  test(`resetting someone in the middle doesn’t hide whom an Admin let in behind them (${saved})`, async (t) => {
    await pair(async ({ a, admin, other, people }) => {
      const asAsleep = await invited(other, ASLEEP, a);
      const viaAsleep = await invited(asAsleep, LATER, a);
      const deepest = await invited(asAsleep, MEMBER, a);
      await a.store.updatePasskeys((doc) => strip(doc) || null);
      assert.equal((await reset(other, ASLEEP)).status, 200);
      assert.equal(await viaAsleep.me(), `user ${LATER}`);
      const { signIn } = await admin.json('/api/team');
      assert.deepEqual(signIn.find((p) => p.email === OTHER).invited, [{ email: LATER, by: ASLEEP }, { email: MEMBER, by: ASLEEP }]);
      const done = await remove(admin, OTHER);
      assert.deepEqual([done.status, done.reset], [200, [LATER, MEMBER]]);
      assert.deepEqual([await viaAsleep.me(), await deepest.me()], [401, 401]);
      assert.deepEqual(await people(), [ADMIN]);
    }, t, withAsleep(t));
  });
}

test('a launch link next to a passkey someone else made, or resetting that someone first, doesn’t hide where it came from', async (t) => {
  await pair(async ({ a, again, admin, other, clock, people }) => {
    const asAsleep = await invited(other, ASLEEP, a);
    // The real person comes in with a launch link: the passkey the other Admin made is still there too.
    const next = await again({ BOOTSTRAP_TOKEN: 'another-launch-token', BOOTSTRAP_TOKEN_ISSUED_AT: new Date(clock.at).toISOString(), ADMIN_EMAILS: `${ADMIN},${ASLEEP}` });
    assert.equal((await browser(next).create({ launch: 'another-launch-token', email: ASLEEP })).status, 200);
    assert.equal(await asAsleep.me(), `admin ${ASLEEP}`);
    // Resetting the Admin first takes their account away, and still says whom they let in.
    assert.equal((await reset(admin, OTHER)).status, 200);
    const { signIn } = await admin.json('/api/team');
    assert.deepEqual(signIn.find((p) => p.email === OTHER)?.invited, [{ email: ASLEEP, by: OTHER }]);
    assert.deepEqual((await remove(admin, OTHER)).reset, [ASLEEP]);
    assert.equal(await asAsleep.me(), 401);
    assert.deepEqual(await people(), [ADMIN]);
  }, t, withAsleep(t));
});

test('while IBM Cloud is taking the Admin role away, they can’t get in as someone else', async (t) => {
  await pair(async ({ a, b, admin, other, groups, people }) => {
    const early = await link(other, MEMBER);
    const asAsleep = await invited(other, ASLEEP, a);
    const known = await invited(other, LATER, a);
    groups.roles.set('new@corp.example', 'user');
    const tried = {};
    duringRoleChange(groups, async () => {
      tried.link = await post(twin(other, b), '/api/team/sign-in-link', { email: 'new@corp.example' });
      tried.behind = await post(twin(asAsleep, b), '/api/team/sign-in-link', { email: 'new@corp.example' });
      tried.use = await browser(b).create({ invite: early });
      // The one the Admin vouches for, taken over in the same moment; and the Admin who is doing this, thrown out.
      tried.takeOver = await reset(twin(asAsleep, b), LATER);
      tried.again = await post(twin(asAsleep, b), '/api/team/sign-in-link', { email: LATER });
      tried.back = await remove(twin(other, b), ADMIN);
      tried.out = await reset(twin(asAsleep, b), ADMIN);
    });
    const done = await change(admin, OTHER, { role: 'user', keepSignIn: [LATER] });
    for (const what of ['link', 'behind', 'use', 'again', 'back']) assert.deepEqual([what, tried[what].status, tried[what].code], [what, 409, 'role_changing']);
    assert.equal(done.status, 200);
    assert.ok(done.reset.includes(ASLEEP));
    assert.deepEqual([await asAsleep.me(), await known.me()], [401, 401]);
    assert.equal((await people()).some((p) => [ASLEEP, MEMBER, LATER, 'new@corp.example'].includes(p)), false);
    assert.equal((await browser(b).create({ invite: early })).code, 'invite_gone');
    assert.deepEqual((await a.store.getPasskeys()).invites, []);
  }, t, withAsleep(t));
});

for (const [how, act, fail] of [
  ['role change', (admin) => change(admin, OTHER), (groups) => duringRoleChange(groups, async () => {}, { fails: true })],
  ['removal', (admin) => remove(admin, OTHER), (groups) => {
    const { removeMember } = groups.iam;
    groups.iam.removeMember = async () => { groups.iam.removeMember = removeMember; throw Object.assign(new Error('IAM said 502'), { statusCode: 502 }); };
  }]
]) {
  test(`a ${how} IBM Cloud refuses leaves the people they invited as they were`, async (t) => {
    await pair(async ({ a, b, admin, other, groups, people }) => {
      const asAsleep = await invited(other, ASLEEP, a);
      const key = await asAsleep.json('/api/mcp-tokens', { method: 'POST', body: { label: 'k', ttlDays: 7 } });
      assert.equal(key.status, 201);
      fail(groups);
      assert.ok((await act(admin)).status >= 500);
      assert.equal(await asAsleep.me(), `admin ${ASLEEP}`);
      assert.equal((await a.auth.listMcpTokens()).filter((k) => k.active).length, 1);
      // Nobody is stopped from inviting any more, and a second try works.
      assert.equal((await invited(twin(asAsleep, b), LATER, b)).made.status, 200);
      const done = await act(admin);
      assert.deepEqual([done.status, done.reset], [200, [ASLEEP, LATER]]);
      assert.equal((await people()).includes(ASLEEP), false);
    }, t, withAsleep(t));
  });
}

test('an Admin who lost the role in IBM Cloud itself: Admins are told once, and choose whose sign-in to reset', async (t) => {
  const sent = [];
  const told = { notifierOptions: { transport: async (url, body) => { sent.push(body); return { status: 200, headers: {} }; }, sleep: async () => {} } };
  await pair(async ({ a, b, admin, other, groups, clock, people }) => {
    const asAsleep = await invited(other, ASLEEP, a);
    const viaAsleep = await invited(asAsleep, LATER, b);
    const deepest = await invited(asAsleep, MEMBER, a);
    const former = async (who = admin) => (await who.json('/api/me/sign-in-notices')).former;
    const messages = async () => {
      for (const s of [a, b]) await s.notifier?.idle();
      await new Promise((resolve) => setTimeout(resolve, 50));
      return sent.filter((m) => /Admin any more/.test(m));
    };
    assert.deepEqual(await former(), []);
    groups.down = Object.assign(new Error('IAM said 503'), { statusCode: 502, upstream: { status: 503 } });
    await other.me();
    groups.down = null;
    assert.deepEqual(await former(), [], 'no answer isn’t one');
    groups.roles.set(OTHER, 'user');
    assert.equal(await other.me(), `user ${OTHER}`); // found when they use Workplane
    assert.deepEqual(await former(twin(admin, b)), [{ email: OTHER, people: 3 }]);
    await other.me();
    const said = await messages();
    assert.equal(said.length, 1, 'once');
    assert.equal(/@corp|second-admin|never-came|passkey|invite/.test(said[0]), false, 'a channel members read gets no names');
    // Nothing was done to anyone, and it's for Admins: not for a member, and not about what only concerns the reader.
    assert.deepEqual([await asAsleep.me(), await viaAsleep.me(), await deepest.me()], [`admin ${ASLEEP}`, `user ${LATER}`, `user ${MEMBER}`]);
    assert.equal('former' in (await viaAsleep.json('/api/me/sign-in-notices')), false);
    assert.equal((await former(asAsleep))[0].people, 2);
    const team = (await admin.json('/api/team')).signIn;
    assert.equal(team.find((p) => p.email === OTHER).former, true);
    assert.equal(team.some((p) => p.email !== OTHER && p.former), false);
    assert.equal(team.find((p) => p.email === LATER).invitedBy.via, OTHER);
    assert.equal(team.find((p) => p.email === ASLEEP).invitedBy.via, undefined);
    // Only an Admin with a recent sign-in, and not while signed out elsewhere.
    for (const who of [viaAsleep, browser(a)]) assert.ok([401, 403].includes((await post(who, '/api/team/reset-invited', { email: OTHER })).status));
    clock.at += 11 * 60_000;
    assert.equal((await post(admin, '/api/team/reset-invited', { email: OTHER })).code, 'confirm');
    await admin.signIn(admin.device);
    assert.equal((await post(admin, '/api/team/reset-invited', { email: ADMIN })).code, 'yourself');
    const done = await post(admin, '/api/team/reset-invited', { email: OTHER, keepSignIn: [LATER] });
    assert.deepEqual([done.status, done.reset], [200, [ASLEEP, MEMBER]]);
    assert.deepEqual([await asAsleep.me(), await viaAsleep.me(), await deepest.me()], [401, `user ${LATER}`, 401]);
    assert.deepEqual(await former(), []);
    assert.deepEqual(await people(), [ADMIN, LATER, OTHER].sort());
    assert.equal((await messages()).length, 1);
  }, t, { ...withAsleep(t), env: { SLACK_WEBHOOK_URL: 'https://hooks.slack.com/services/T0/B0/x' }, overrides: told });
});

test('an Admin who lost the role and never comes back is found by the hourly check, and forgotten once they are one again', async (t) => {
  await pair(async ({ a, admin, other, groups, clock }) => {
    await invited(other, MEMBER, a);
    const former = async () => (await admin.json('/api/me/sign-in-notices')).former;
    assert.deepEqual(await former(), []);
    groups.roles.delete(OTHER);
    assert.deepEqual(await former(), [], 'asked less than an hour ago');
    clock.at += 61 * 60_000;
    assert.deepEqual(await former(), [{ email: OTHER, people: 1 }]);
    groups.roles.set(OTHER, 'admin');
    clock.at += 61 * 60_000;
    assert.deepEqual(await former(), []);
    groups.unsure = true; // half an answer
    groups.roles.delete(OTHER);
    clock.at += 61 * 60_000;
    assert.deepEqual(await former(), []);
  }, t);
});

test('an Admin whose own way in goes back to the one they take the role from: the other Admins see that', async (t) => {
  await pair(async ({ a, admin, other }) => {
    const asAsleep = await invited(other, ASLEEP, a);
    const done = await change(asAsleep, OTHER);
    assert.deepEqual([done.status, done.reset, await asAsleep.me()], [200, undefined, `admin ${ASLEEP}`]);
    const former = async (who) => (await who.json('/api/me/sign-in-notices')).former;
    assert.deepEqual([await former(asAsleep), await former(admin)], [[], [{ email: OTHER, people: 1 }]]);
  }, t, withAsleep(t));
});

test('vouching never hides whom someone goes back to, and only counts from an Admin outside it', async (t) => {
  const chains = async (a) => Object.fromEntries((await a.store.getPasskeys()).accounts.map((x) => [x.email, x.invitedBy?.chain || []]));
  // The Admin role taken away in IBM Cloud, in Manage team, or the whole person: the same rules.
  const ways = {
    'lost the role in IBM Cloud': async (who, body, groups) => { groups.roles.set(OTHER, 'user'); return post(who, '/api/team/reset-invited', { email: OTHER, ...body }); },
    'made a user': (who, body) => change(who, OTHER, { role: 'user', ...body }),
    removed: (who, body) => who.json(`/api/team/members/IBMid-${OTHER}`, { method: 'DELETE', body })
  };
  for (const [how, end] of Object.entries(ways)) {
    await pair(async ({ a, admin, other, groups }) => {
      const fake = await invited(other, ASLEEP, a);
      const second = await invited(fake, LATER, a);
      // About an Admin who still is one: nobody can be vouched for, so nothing comes loose.
      for (const who of [other, fake]) {
        for (const email of [ADMIN, OTHER, ASLEEP]) {
          const tried = await post(who, '/api/team/reset-invited', { email, keepSignIn: [ASLEEP, LATER] });
          assert.ok([['still_admin', 409], ['yourself', 409]].some(([code, status]) => tried.code === code && tried.status === status), `${email} ${tried.code}`);
        }
      }
      // A fake account can't vouch for another one, nor an Admin for who they let in as they go.
      const before = await chains(a);
      const inside = await end(fake, { keepSignIn: [LATER] }, groups);
      assert.deepEqual([inside.status, inside.code], [409, 'cant_vouch'], how);
      assert.match(inside.error, /ask another Admin/);
      if (how !== 'lost the role in IBM Cloud') assert.equal(groups.roles.get(OTHER), 'admin', 'nothing was done');
      if (how === 'made a user') assert.equal((await end(other, { keepSignIn: [ASLEEP] }, groups)).code, 'cant_vouch');
      assert.deepEqual(await chains(a), before);
      // From outside it counts, and whoever was in between stays on record.
      const done = await end(admin, { keepSignIn: [ASLEEP, LATER] }, groups);
      assert.equal(done.status, 200, done.error);
      assert.deepEqual([await fake.me(), await second.me()], [`admin ${ASLEEP}`, `user ${LATER}`]);
      const after = await chains(a);
      assert.deepEqual([after[ASLEEP], after[LATER]], [[ADMIN], [ADMIN, ASLEEP]]);
      assert.deepEqual((await remove(admin, ASLEEP)).reset, [LATER], 'the one in between still counts');
    }, t, withAsleep(t));
  }
  // Half an answer from IBM Cloud isn't enough.
  await pair(async ({ a, admin, other, groups }) => {
    await invited(other, MEMBER, a);
    groups.roles.set(OTHER, 'user');
    groups.unsure = true;
    const unsure = await post(admin, '/api/team/reset-invited', { email: OTHER });
    assert.deepEqual([unsure.status, unsure.code], [503, 'unsure']);
    groups.unsure = false;
    assert.deepEqual((await post(admin, '/api/team/reset-invited', { email: OTHER })).reset, [MEMBER]);
  }, t);
});

test('whatever happens in between: once someone is gone, nobody who goes back to them gets in unless an Admin outside that vouched', async (t) => {
  const emails = [ADMIN, ...Array.from({ length: 6 }, (_, i) => `p${i}@corp.example`)];
  const counts = {};
  const tally = (what) => { counts[what] = (counts[what] || 0) + 1; };
  for (let seed = 1; seed <= 40; seed += 1) {
    let x = seed * 2654435761 >>> 0;
    const random = (n) => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x % n; };
    const pick = (list) => list[random(list.length)];
    await workplane(async ({ srv, again, groups, clock }) => {
      const copies = [srv, await again()];
      // What should be true, kept apart from what Workplane stores: who each sign-in goes back to.
      const live = new Map([[ADMIN, { who: await firstAdmin(srv), back: new Set() }]]);
      const over = [];
      const steps = [];
      const isAdmin = (email) => email === ADMIN || groups.roles.get(email) === 'admin';
      const end = (email) => { if (live.has(email)) over.push(live.get(email).who); live.delete(email); };
      for (let step = 0; step < 60; step += 1) {
        const actors = [...live.keys()].filter(isAdmin);
        const me = pick(actors);
        const { who, back } = live.get(me);
        who.srv = pick(copies);
        const target = pick(emails.filter((e) => e !== me));
        const kind = pick([...Array(12).fill('invite'), 'reset', 'promote', 'promote', 'promote', 'demote', 'demote', 'remove', 'lose', 'vouch', 'vouch']);
        steps.push(`${me} ${kind} ${target}`);
        const trail = `seed ${seed}: ${steps.join(', ')}`;
        if (kind === 'invite') {
          if (!groups.roles.has(target)) groups.roles.set(target, pick(['admin', 'admin', 'user']));
          const made = await post(who, '/api/team/sign-in-link', { email: target });
          assert.equal(made.status, live.has(target) ? 409 : 201, trail);
          if (made.status !== 201) continue;
          const guest = browser(pick(copies));
          assert.equal((await guest.create({ invite: made.url.split('#invite=')[1] })).status, 200, trail);
          live.set(target, { who: guest, back: new Set([me, ...back]) });
        } else if (kind === 'reset') {
          assert.equal((await reset(who, target)).status, 200, trail);
          end(target);
        } else if (kind === 'promote') {
          if (groups.roles.has(target)) assert.equal((await change(who, target, { role: 'admin' })).status, 200, trail);
        } else if (kind === 'lose') {
          if (target !== ADMIN && groups.roles.has(target)) groups.roles.set(target, 'user');
        } else {
          const reached = [...live].filter(([email, p]) => email !== me && email !== target && p.back.has(target)).map(([email]) => email);
          const keep = reached.filter(() => random(2));
          const body = { keepSignIn: keep };
          if (kind !== 'vouch' && !groups.roles.has(target)) continue;
          if (kind === 'vouch' && target !== ADMIN && random(3)) groups.roles.set(target, 'user');
          const done = kind === 'vouch' ? await post(who, '/api/team/reset-invited', { email: target, ...body })
            : kind === 'demote' ? await change(who, target, { role: 'user', ...body })
              : await who.json(`/api/team/members/IBMid-${target}`, { method: 'DELETE', body });
          if (kind === 'vouch' && isAdmin(target)) assert.deepEqual([done.status, done.code], [409, 'still_admin'], trail);
          else if (kind !== 'vouch' && !done.code && done.status === 409) tally('guarded'); // set by admin_emails, or the last Admin
          else if (keep.length && back.has(target)) assert.deepEqual([done.status, done.code], [409, 'cant_vouch'], trail);
          else {
            assert.equal(done.status, 200, `${done.error} ${trail}`);
            tally(`${kind}${keep.length ? ' keeping' : ''}`);
            for (const email of reached) {
              if (!keep.includes(email)) { end(email); continue; }
              const p = live.get(email);
              p.back.delete(target);
              for (const e of [me, ...back]) p.back.add(e);
            }
            if (kind === 'remove') end(target);
            // Only whoever did it can still go back to them, and the other Admins are told.
            const left = [...live].filter(([email, p]) => email !== target && p.back.has(target)).map(([email]) => email);
            assert.deepEqual(left, back.has(target) ? [me] : [], trail);
            assert.equal(((await srv.store.getPasskeys()).former || []).some((f) => f.email === target), left.length > 0, trail);
          }
          if (done.status === 409) tally(done.code || 'guarded');
        }
        const { accounts } = await srv.store.getPasskeys();
        assert.deepEqual(accounts.map((a) => a.email).sort(), [...live.keys()].sort(), trail);
        for (const a of accounts) {
          const missing = [...live.get(a.email).back].filter((e) => e !== a.email && !a.invitedBy?.chain.includes(e));
          assert.deepEqual(missing, [], `${a.email} goes back to them too. ${trail}`);
        }
      }
      clock.at += 31_000; // what a copy may remember for viewing
      for (const at of copies) {
        for (const who of over) assert.equal(await twin(who, at).me(), 401, `seed ${seed}: ${steps.join(', ')}`);
        for (const [email, { who }] of live) assert.equal(await twin(who, at).me(), `${isAdmin(email) ? 'admin' : 'user'} ${email}`);
      }
    }, { t, groups: accessGroups({ [ADMIN]: 'admin' }) });
  }
  for (const what of ['demote', 'demote keeping', 'remove', 'remove keeping', 'vouch', 'vouch keeping', 'still_admin', 'cant_vouch']) assert.ok(counts[what] > 4, `${what}: ${JSON.stringify(counts)}`);
});

test('whom someone goes back to is written in one place only', async () => {
  const dir = new URL('../src/', import.meta.url);
  const files = (await fs.readdir(dir, { recursive: true })).filter((f) => f.endsWith('.js'));
  const code = async (f) => (await fs.readFile(new URL(f, dir), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  const using = async (re) => { const out = []; for (const f of files) if (re.test(await code(f))) out.push(f); return out; };
  assert.deepEqual(await using(/invitedBy/), ['inviteChain.js']);
  assert.deepEqual(await using(/\bupdatePasskeys\b/), ['passkeys.js', 'store.js']);
  const chain = await code('inviteChain.js');
  assert.deepEqual(chain.match(/invitedBy\??\.?\w*\s*(=(?![=>])|\?\?=|\|\|=)|delete |Object\.(assign|defineProperty)|\[['"`]invitedBy/g), ['invitedBy =']);
});
