import test from 'node:test';
import assert from 'node:assert/strict';
import { EXPIRES_TAG, parseExpiry } from '../src/ephemeral.js';
import { PROD_ENV, addResourceGroupInput, fakeGithub, fakeIamService, loadRepoFixture, repoEnv, startServer } from './helpers.js';

const HOUR = 60 * 60 * 1000;
const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';

/** A real session cookie (with its own session id), as sign-in issues it. */
function sessionCookie(srv, email, role = 'user') {
  return srv.auth
    .buildSessionCookieHeader({ email, name: email.split('@')[0], initials: 'TC', role, method: 'appid-oidc', sid: `sid-${email}-${Math.random()}`, ep: 0 }, false)
    .split(';')[0];
}

function caller(srv) {
  return async (cookie, method, path, body, headers = {}) => {
    const res = await fetch(`${srv.baseUrl}${path}`, {
      method,
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: res.status, data, headers: res.headers };
  };
}

test('Log out ends only the caller’s session, needs a session and refuses cross-site requests', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  const call = caller(srv);
  try {
    const mine = sessionCookie(srv, USER);
    const theirs = sessionCookie(srv, ADMIN, 'admin');
    assert.equal((await call(null, 'POST', '/auth/logout')).status, 401, 'no session, nothing to sign out');
    assert.equal((await call(mine, 'POST', '/auth/logout', undefined, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await call(mine, 'POST', '/auth/logout', undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await call(mine, 'GET', '/api/me')).status, 200, 'a refused sign-out changes nothing');

    const out = await call(mine, 'POST', '/auth/logout', undefined, { 'Sec-Fetch-Site': 'same-origin' });
    assert.equal(out.status, 200);
    assert.match(out.headers.get('set-cookie'), /tc_session=;.*Max-Age=0/);
    assert.equal((await call(mine, 'GET', '/api/me')).status, 401, 'the signed-out cookie no longer works, even if replayed');
    assert.equal((await call(theirs, 'GET', '/api/me')).status, 200, 'everyone else stays signed in');
  } finally {
    await srv.close();
  }
});

test('Sign everyone out is Admin-only, ends every session and is audited', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  const call = caller(srv);
  try {
    const user = sessionCookie(srv, USER);
    const admin = sessionCookie(srv, ADMIN, 'admin');
    assert.equal((await call(user, 'POST', '/api/sessions/sign-out-all')).status, 403);
    assert.equal((await call(admin, 'POST', '/api/sessions/sign-out-all', undefined, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await call(admin, 'POST', '/api/sessions/sign-out-all')).status, 200);
    assert.equal((await call(user, 'GET', '/api/me')).status, 401);
    assert.equal((await call(admin, 'GET', '/api/me')).status, 401);
    const log = await srv.store.getAuditLog(10);
    assert.ok(log.some((e) => e.action === 'sign-out-all' && e.actorEmail === ADMIN));
  } finally {
    await srv.close();
  }
});

test('outside demo mode, sign-in fails closed without a users access group (admin_emails Admins still get in)', async () => {
  const { USERS_ACCESS_GROUP_ID: _omit, ...env } = PROD_ENV;
  const srv = await startServer({ ...env, ADMIN_EMAILS: 'boss@corp.example' }, { iamService: fakeIamService({ resolveMembership: async () => 'user' }) });
  const call = caller(srv);
  try {
    assert.equal((await call(sessionCookie(srv, USER), 'GET', '/api/me')).status, 401, 'not everyone becomes a Member');
    const boss = await call(sessionCookie(srv, 'boss@corp.example'), 'GET', '/api/me');
    assert.equal(boss.status, 200);
    assert.equal(boss.data.user.role, 'admin');
  } finally {
    await srv.close();
  }
});

function fakeProjects() {
  const projects = [];
  const tagCalls = [];
  return {
    projects,
    tagCalls,
    listProjects: async () => projects,
    createProject: async (body) => {
      const p = { id: `p-${projects.length + 1}`, crn: `crn:p-${projects.length + 1}`, name: body.name, region: 'us-south', tags: [], outputs: [], created: body };
      projects.push(p);
      return p;
    },
    attachTags: async (id, tags) => {
      tagCalls.push(['attach', id, tags]);
      projects.find((p) => p.id === id).tags.push(...tags);
    },
    detachTags: async () => {},
    stickyResources: async () => []
  };
}

test('projects start only from team catalog items, the timer policy always applies and every creation is audited', async () => {
  const projectsService = fakeProjects();
  const srv = await startServer({ ...PROD_ENV, EPHEMERAL_TEARDOWN_MODE: 'on' }, { iamService: fakeIamService(), projectsService });
  const call = caller(srv);
  const admin = srv.cookieFor(ADMIN, 'admin');
  const user = srv.cookieFor(USER, 'user');
  try {
    // Not in the team catalog: refused for everyone, Admins included.
    for (const who of [admin, user]) {
      const res = await call(who, 'POST', '/api/projects', { name: 'rogue', catalogId: 'ibm-cloud-public', offeringId: 'gc-anything' });
      assert.equal(res.status, 400);
      assert.match(res.data.error, /team catalog/);
    }
    assert.equal((await call(user, 'POST', '/api/projects', { name: 'no-template' })).status, 400);
    assert.equal(projectsService.projects.length, 0);

    assert.equal((await call(admin, 'POST', '/api/catalog/team-das', { id: 'da-vpc-landing-zone', name: 'deploy-arch-ibm-slz-vpc', label: 'VPC Landing Zone' })).status, 201);
    await addResourceGroupInput(srv.store, 'da-vpc-landing-zone');
    assert.equal((await call(user, 'POST', '/api/projects', { name: 'wrong-cat', catalogId: 'other-catalog', offeringId: 'da-vpc-landing-zone' })).status, 400);
    assert.equal((await call(user, 'POST', '/api/projects', { name: 'wrong-flavor', offeringId: 'da-vpc-landing-zone', flavorName: 'Nope' })).status, 400);

    // No timer on this template: created, audited, and only the catalog's own identifiers reach IBM Cloud.
    let res = await call(user, 'POST', '/api/projects', { name: 'plain', offeringId: 'da-vpc-landing-zone', catalogId: 'ibm-cloud-curated' });
    assert.equal(res.status, 201);
    assert.equal(projectsService.projects[0].created.catalogId, 'ibm-cloud-curated');
    assert.equal(projectsService.tagCalls.length, 0);
    let log = await srv.store.getAuditLog(20);
    const plain = log.find((e) => e.action === 'project-create');
    assert.ok(plain, 'audited without a timer');
    assert.equal(plain.actorEmail, USER);
    assert.equal(plain.kind, 'member');
    assert.match(plain.detail, /plain from VPC Landing Zone .*no self-destruct timer/);

    // Timer-eligible template with Never not allowed: no choice and a Never choice both get a timer.
    await call(admin, 'PATCH', '/api/catalog/team-das/da-vpc-landing-zone', { ephemeral: true });
    await call(admin, 'PUT', '/api/config', { ephemeral: { defaultTtlHours: 24, maxTtlHours: 72, allowNever: false, maxActivePerUser: 0 } });
    res = await call(user, 'POST', '/api/projects', { name: 'no-choice', offeringId: 'da-vpc-landing-zone' });
    assert.equal(res.status, 201);
    res = await call(user, 'POST', '/api/projects', { name: 'sneaky-never', offeringId: 'da-vpc-landing-zone', selfDestruct: { choice: 'never' } });
    assert.equal(res.status, 201);
    assert.equal(projectsService.tagCalls.length, 2, 'both projects carry a timer');
    for (const [, , tags] of projectsService.tagCalls) {
      const expires = tags.find((t) => t.startsWith(`${EXPIRES_TAG}:`));
      const hours = (parseExpiry(expires.split(':').slice(1).join(':')).getTime() - Date.now()) / HOUR;
      assert.ok(hours > 23.9 && hours <= 24.1, 'the team default');
    }
    log = await srv.store.getAuditLog(20);
    assert.equal(log.filter((e) => e.action === 'project-create').length, 3);
    assert.ok(log.some((e) => e.action === 'project-create' && /sneaky-never.*24-hour self-destruct timer/.test(e.detail)));
  } finally {
    await srv.close();
  }
});

test('an Activity rollback opens a pull request when rollbacks are governed', async () => {
  const github = fakeGithub({ files: await loadRepoFixture('valid') });
  const srv = await startServer(repoEnv(), { iamService: fakeIamService(), githubFetch: github.fetch, repoSyncDelayMs: 0 });
  const call = caller(srv);
  const admin = srv.cookieFor(ADMIN, 'admin');
  try {
    await srv.repoSync.importNow();
    const titleBefore = (await call(admin, 'GET', '/api/config')).data.title;
    assert.equal((await call(admin, 'PUT', '/api/config', { title: 'Renamed Team' })).status, 200);
    await srv.repoSync.whenIdle();
    const act = await call(admin, 'GET', '/api/activity');
    assert.equal(act.data.rollbackGoverned, true);
    const snap = act.data.entries.find((e) => e.snapshotId);
    const pullsBefore = github.pulls.length;
    const rb = await call(admin, 'POST', '/api/activity/rollback', { snapshotId: snap.snapshotId });
    assert.equal(rb.status, 202);
    assert.equal(rb.data.restored, false);
    assert.ok(rb.data.pendingReview?.number);
    assert.equal(github.pulls.length, pullsBefore + 1);
    const prConsole = JSON.parse(github.filesAt(github.branches.get(github.pulls.at(-1).head)).get('workplane/console.json'));
    assert.equal(prConsole.title, titleBefore, 'the PR restores the old title');
    assert.equal((await call(admin, 'GET', '/api/config')).data.title, 'Renamed Team', 'nothing changes until it merges');
  } finally {
    await srv.close();
  }
});

test('Team notes: Admins can keep editing to themselves, the fleet policy can lock that, and governed notes are Admin-only like pins', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  const call = caller(srv);
  const admin = srv.cookieFor(ADMIN, 'admin');
  const user = srv.cookieFor(USER, 'user');
  try {
    assert.equal((await call(user, 'PUT', '/api/notes', { markdown: 'member edit' })).status, 200, 'everyone can edit by default');
    assert.equal((await call(user, 'PUT', '/api/config', { notesMode: 'admins' })).status, 403);
    assert.equal((await call(admin, 'PUT', '/api/config', { notesMode: 'admins' })).status, 200);
    assert.equal((await call(user, 'GET', '/api/config')).data.notesMode, 'admins');
    const refused = await call(user, 'PUT', '/api/notes', { markdown: 'again' });
    assert.equal(refused.status, 403);
    assert.match(refused.data.error, /Only Admins/);
    assert.equal((await call(admin, 'PUT', '/api/notes', { markdown: 'admin edit' })).status, 200);
    assert.equal((await call(user, 'GET', '/api/notes')).data.markdown, 'admin edit');
  } finally {
    await srv.close();
  }

  const locked = await startServer({ ...PROD_ENV, FLEET_POLICY: JSON.stringify({ defaults: { notesMode: 'admins' }, locked: ['notesMode'] }) }, { iamService: fakeIamService() });
  try {
    await locked.fleetPolicyReady;
    const lc = caller(locked);
    const res = await lc(locked.cookieFor(ADMIN, 'admin'), 'PUT', '/api/config', { notesMode: 'everyone' });
    assert.equal(res.status, 403);
    assert.equal((await lc(locked.cookieFor(USER, 'user'), 'PUT', '/api/notes', { markdown: 'x' })).status, 403);
  } finally {
    await locked.close();
  }

  const files = await loadRepoFixture('valid');
  const json = JSON.parse(files['workplane/console.json']);
  files['workplane/console.json'] = `${JSON.stringify({ ...json, governance: { prRequiredFor: ['notes', 'pins'] } }, null, 2)}\n`;
  const github = fakeGithub({ files });
  const gov = await startServer(repoEnv(), { iamService: fakeIamService(), githubFetch: github.fetch, repoSyncDelayMs: 0 });
  try {
    await gov.repoSync.importNow();
    const gc = caller(gov);
    const member = gov.cookieFor(USER, 'user');
    const notes = await gc(member, 'PUT', '/api/notes', { markdown: 'member edit' });
    assert.equal(notes.status, 403);
    assert.match(notes.data.error, /only Admins/);
    const pins = await gc(member, 'PUT', '/api/config/pinned-outputs', { projectId: 'p1', outputKey: 'k', pinned: true });
    assert.equal(pins.status, 403);
    const adminNotes = await gc(gov.cookieFor(ADMIN, 'admin'), 'PUT', '/api/notes', { markdown: 'admin edit' });
    assert.equal(adminNotes.status, 200);
    assert.ok(adminNotes.data.pendingReview, 'an Admin’s governed notes edit opens a pull request');
  } finally {
    await gov.close();
  }
});

test('team changes are audited, the last Admin is protected, and admin_emails Admins can’t be demoted here', async () => {
  let members = [
    { iamId: 'IBMid-admin', email: ADMIN, name: 'Admin', role: 'admin' },
    { iamId: 'IBMid-user', email: USER, name: 'User', role: 'user' },
    { iamId: 'IBMid-boss', email: 'boss@corp.example', name: 'Boss', role: 'user' }
  ];
  const iamService = fakeIamService({
    listTeam: async () => ({ usersGroupId: 'ug', adminsGroupId: 'ag', members: members.map((m) => ({ ...m })) }),
    addMember: async ({ email, role }) => {
      const m = { iamId: `IBMid-${email}`, email, name: email, role: role === 'admin' ? 'admin' : 'user', invited: true };
      members.push(m);
      return m;
    },
    setMemberRole: async (iamId, role) => {
      members = members.map((m) => (m.iamId === iamId ? { ...m, role } : m));
      return { iamId, role };
    },
    removeMember: async (iamId) => {
      members = members.filter((m) => m.iamId !== iamId);
      return { ok: true, iamId };
    }
  });
  const srv = await startServer({ ...PROD_ENV, ADMIN_EMAILS: 'boss@corp.example' }, { iamService });
  const call = caller(srv);
  const admin = srv.cookieFor(ADMIN, 'admin');
  try {
    const team = await call(admin, 'GET', '/api/team');
    assert.equal(team.data.members.find((m) => m.email === 'boss@corp.example').fixedAdmin, true);

    const fixed = await call(admin, 'PATCH', '/api/team/members/IBMid-boss', { role: 'user' });
    assert.equal(fixed.status, 409);
    assert.match(fixed.data.error, /admin_emails/);

    assert.equal((await call(admin, 'POST', '/api/team/members', { email: 'new@corp.example', role: 'user' })).status, 201);
    assert.equal((await call(admin, 'PATCH', '/api/team/members/IBMid-user', { role: 'admin' })).status, 200);
    assert.equal((await call(admin, 'DELETE', '/api/team/members/IBMid-new%40corp.example')).status, 200);
    assert.equal((await call(admin, 'PUT', '/api/team/avatar', { email: USER, avatarDataUrl: '' })).status, 200);
    const log = await srv.store.getAuditLog(20);
    assert.ok(log.some((e) => e.action === 'team-member' && /invited new@corp\.example as a Member/i.test(e.detail)));
    assert.ok(log.some((e) => e.action === 'team-member' && /made user@corp\.example an Admin/i.test(e.detail)));
    assert.ok(log.some((e) => e.action === 'team-member' && /removed new@corp\.example/i.test(e.detail)));
    assert.ok(log.some((e) => e.action === 'team-avatar'));
  } finally {
    await srv.close();
  }

  // Without admin_emails: the only Admin can't be demoted or removed.
  members = [
    { iamId: 'IBMid-admin', email: ADMIN, name: 'Admin', role: 'admin' },
    { iamId: 'IBMid-user', email: USER, name: 'User', role: 'user' }
  ];
  const solo = await startServer(PROD_ENV, { iamService });
  try {
    const sc = caller(solo);
    const a = solo.cookieFor(ADMIN, 'admin');
    const demote = await sc(a, 'PATCH', '/api/team/members/IBMid-admin', { role: 'user' });
    assert.equal(demote.status, 409);
    assert.match(demote.data.error, /at least one Admin/);
    assert.equal((await sc(a, 'DELETE', '/api/team/members/IBMid-admin')).status, 409);
    assert.equal(members.find((m) => m.iamId === 'IBMid-admin').role, 'admin');
    assert.equal((await sc(a, 'DELETE', '/api/team/members/IBMid-user')).status, 200, 'removing a Member is fine');
  } finally {
    await solo.close();
  }
});

test('member activity never pushes Admin actions out of the audit log', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    await srv.store.appendAudit({ action: 'edit', actor: 'Admin', detail: 'the Admin action' });
    for (let i = 0; i < 230; i += 1) await srv.store.appendAudit({ action: 'edit', kind: 'member', actor: 'Member', detail: `noise ${i}` });
    const all = await srv.store.getAuditLog(1000);
    assert.equal(all.filter((e) => e.kind === 'member').length, 200, 'members keep their own 200');
    assert.ok(all.some((e) => e.detail === 'the Admin action'), 'the Admin entry is still there');
  } finally {
    await srv.close();
  }
});
