// Manage team → Sign-in (public/passkeyPanel.js signInAccessPanel) and the route it uses for several invite links.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.js';
import { ADMIN, MEMBER, accessGroups, browser, firstAdmin, invited, workplane } from './passkey-helpers.js';

const doc = installDom();
const { accessLine, accessPeople, inviteLinksText, signInAccessPanel } = await import('../public/passkeyPanel.js');
const tick = () => new Promise((r) => setTimeout(r, 10));
const mount = (node) => {
  const root = doc.createElement('div');
  root.appendChild(node);
  doc.body.appendChild(root);
  return root;
};
const buttons = (root, text) => [...root.querySelectorAll('button')].filter((b) => b.textContent === text);

const TEAM = {
  members: [
    { email: 'Ada@Corp.example', name: 'Ada Admin', role: 'admin' },
    { email: 'bo@corp.example', name: 'Bo Builder', role: 'user' },
    { email: 'cy@corp.example', name: 'Cy Coder', role: 'user' },
    { email: 'pending@corp.example', name: 'Pat', role: 'user', pending: true }
  ],
  signInAdmins: ['root@corp.example', 'ada@corp.example'],
  signIn: [
    { email: 'ada@corp.example', passkeys: 2, lastUsedAt: '2026-12-10T09:00:00Z', inviteExpiresAt: null },
    { email: 'bo@corp.example', passkeys: 0, lastUsedAt: null, inviteExpiresAt: '2026-12-20T00:00:00Z' },
    { email: 'stranger@else.example', passkeys: 1, lastUsedAt: null, inviteExpiresAt: null }
  ]
};

test('who can sign in: the access groups and admin_emails, not enrolled first, with passkeys, last use and waiting links', () => {
  const people = accessPeople(TEAM, 'ada@corp.example');
  assert.deepEqual(people.map((p) => [p.email, p.state, p.role]), [
    ['cy@corp.example', 'none', 'user'],
    ['root@corp.example', 'none', 'admin'],
    ['bo@corp.example', 'invited', 'user'],
    ['ada@corp.example', 'enrolled', 'admin']
  ], 'pending invitations and people outside the team are not listed; admin_emails are, once');
  assert.equal(people.at(-1).self, true);
  assert.match(accessLine(people.at(-1)), /^2 passkeys · last used /);
  assert.match(accessLine(people[2]), /^Invite link waiting, works until /);
  assert.equal(accessLine(people[0]), 'Not enrolled: no passkey and no invite link');
  assert.equal(inviteLinksText([{ email: 'cy@corp.example', url: 'https://w.example/auth/passkey#invite=x' }, { email: 'root@corp.example', url: 'https://w.example/auth/passkey#invite=y' }], people),
    'Cy Coder <cy@corp.example>: https://w.example/auth/passkey#invite=x\nroot@corp.example: https://w.example/auth/passkey#invite=y');
});

test('the panel: each row has the People controls, yourself none; one button makes links for everyone not enrolled, after asking', async () => {
  const calls = [];
  const rows = [];
  let refreshed = null;
  const links = new Map();
  const api = async (url, opts) => {
    calls.push([url, JSON.parse(opts.body)]);
    return { links: [{ email: 'cy@corp.example', url: 'https://w.example/auth/passkey#invite=x', expiresAt: '2026-12-24T00:00:00Z' }], failed: [{ email: 'root@corp.example', error: 'IBM Cloud says no.' }] };
  };
  const panel = signInAccessPanel({
    api,
    team: TEAM,
    selfEmail: 'ada@corp.example',
    links,
    rowFor: (email) => {
      rows.push(email);
      return { buttons: [doc.createElement('button')], box: doc.createElement('div') };
    },
    refresh: async (made) => { refreshed = made; }
  });
  const root = mount(panel.element);
  assert.deepEqual(rows.sort(), ['bo@corp.example', 'cy@corp.example', 'root@corp.example']);
  assert.match(root.textContent, /4 people can sign in: 1 with a passkey, 1 with an invite link waiting, 2 not enrolled\./);
  assert.match(root.textContent, /Ada Admin \(you\)/);
  assert.equal(root.querySelectorAll('li').length, 4);
  const bulk = buttons(root, 'Create invite links for everyone without a passkey (3)')[0];
  bulk.click();
  assert.equal(calls.length, 0, 'the first click only asks');
  assert.equal(bulk.getAttribute('aria-expanded'), 'true');
  assert.match(root.textContent, /Links already waiting for 1 person stop|link already waiting for 1 person stops/);
  buttons(root, 'Create 3 links')[0].click();
  await tick();
  assert.deepEqual(calls, [['/api/team/sign-in-links', { emails: ['cy@corp.example', 'root@corp.example', 'bo@corp.example'] }]]);
  assert.equal(links.get('cy@corp.example').url, 'https://w.example/auth/passkey#invite=x');
  assert.equal(refreshed.made.length, 1);
  panel.showAll(refreshed.made, refreshed.failed);
  assert.match(root.textContent, /1 invite link ready/);
  assert.match(root.textContent, /Cy Coder <cy@corp\.example>: https:\/\/w\.example\/auth\/passkey#invite=x/);
  assert.match(root.textContent, /root@corp\.example: IBM Cloud says no\./);
  assert.equal(buttons(root, 'Copy all invite links').length > 0 || root.querySelectorAll('[aria-label="Copy all invite links"]').length > 0, true);
});

test('the panel: a filter, and nothing to do when everyone is enrolled', () => {
  const panel = signInAccessPanel({ api: async () => ({}), team: TEAM, selfEmail: '', links: new Map(), rowFor: () => ({ buttons: [], box: null }), refresh: async () => {}, filter: 'not enrolled' });
  const root = mount(panel.element);
  assert.deepEqual([...root.querySelectorAll('li')].map((li) => li.getAttribute('data-access-email')), ['cy@corp.example', 'root@corp.example']);
  const all = { members: [{ email: 'ada@corp.example', name: 'Ada', role: 'admin' }], signIn: [{ email: 'ada@corp.example', passkeys: 1 }] };
  const done = mount(signInAccessPanel({ api: async () => ({}), team: all, selfEmail: '', links: new Map(), rowFor: () => ({ buttons: [], box: null }), refresh: async () => {} }).element);
  assert.equal(done.querySelectorAll('button').length, 0);
});

test('POST /api/team/sign-in-links: Admins with a recent sign-in, the same rules as one link, and what could not be made is said', async (t) => {
  const groups = accessGroups({ [ADMIN]: 'admin', [MEMBER]: 'user', 'new@corp.example': 'user', 'later@corp.example': 'user' });
  await workplane(async ({ srv, clock, lines }) => {
    const admin = await firstAdmin(srv);
    const member = await invited(admin, MEMBER);
    const made = await admin.json('/api/team/sign-in-links', { method: 'POST', body: { emails: ['new@corp.example', 'NEW@corp.example ', MEMBER, ADMIN, 'not-an-address'] } });
    assert.equal(made.status, 201);
    assert.deepEqual(made.links.map((l) => [l.email, l.inTeam]), [['new@corp.example', true]]);
    assert.match(made.links[0].url, /\/auth\/passkey#invite=[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(made.failed.map((f) => [f.email, f.code]), [[MEMBER, 'has_passkey'], [ADMIN, 'yourself'], ['not-an-address', 'email']]);
    // The link works, exactly as one made in People.
    const used = await browser(srv).create({ invite: made.links[0].url.split('#invite=')[1] });
    assert.deepEqual([used.status, used.signedIn], [200, true]);
    const team = await admin.json('/api/team');
    assert.ok(team.signInAdmins.includes(ADMIN));
    const row = team.signIn.find((p) => p.email === 'new@corp.example');
    assert.deepEqual([row.passkeys, typeof row.lastUsedAt], [1, 'string']);
    assert.ok(lines.some((l) => l.includes('"signin-link"')), 'each link is in Activity, as one made in People');
    // Members can't; too many at once or none is refused; an old sign-in must be confirmed first.
    assert.equal((await member.json('/api/team/sign-in-links', { method: 'POST', body: { emails: ['later@corp.example'] } })).status, 403);
    assert.equal((await admin.json('/api/team/sign-in-links', { method: 'POST', body: { emails: [] } })).status, 400);
    assert.equal((await admin.json('/api/team/sign-in-links', { method: 'POST', body: { emails: Array.from({ length: 51 }, (_, i) => `p${i}@corp.example`) } })).status, 400);
    clock.at += 11 * 60 * 1000;
    const stale = await admin.json('/api/team/sign-in-links', { method: 'POST', body: { emails: ['later@corp.example'] } });
    assert.deepEqual([stale.status, stale.code], [403, 'confirm']);
    // From another site: refused before the route.
    assert.equal((await browser(srv, 'https://evil.example').json('/api/team/sign-in-links', { method: 'POST', body: { emails: ['later@corp.example'] } })).status, 403);
  }, { t, groups });
});
