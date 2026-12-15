import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createProjectOwners, isPersonIamId, ownerInitials, ownerVerb } from '../src/projectOwners.js';
import { ownerHash } from '../src/ephemeral.js';
import { ownerLine } from '../public/projectTile.js';
import { PROD_ENV, TEST_SESSION_SECRET, fakeIamService, startServer } from './helpers.js';

const MEMBERS = [
  { iamId: 'IBMid-1', email: 'maya@workplane.example', name: 'Maya K.', avatarUrl: '', role: 'admin' },
  { iamId: 'IBMid-2', email: 'priya@workplane.example', name: 'Priya R.', avatarUrl: '', role: 'user' }
];
const ACCOUNT = [...MEMBERS, { iamId: 'IBMid-9', email: 'sam@workplane.example', name: 'Sam O.' }];

function memoryStore() {
  let owners = {};
  return {
    getProjectOwners: async () => structuredClone(owners),
    updateProjectOwners: async (fn) => (owners = await fn(structuredClone(owners))),
    peek: () => owners
  };
}

test('owner helpers: verbs, initials, people only', () => {
  assert.equal(ownerVerb('started'), 'Started by');
  assert.equal(ownerVerb('created'), 'Created by');
  assert.equal(ownerInitials('Maya K.'), 'MK');
  assert.equal(isPersonIamId('IBMid-6620001BF'), true);
  assert.equal(isPersonIamId('iam-ServiceId-123'), false);
  assert.equal(isPersonIamId('iam-Profile-123'), false);
  assert.equal(isPersonIamId(''), false);
  assert.equal(ownerLine({ name: 'Maya K.', verb: 'Started by', source: 'started' }), 'Started by Maya K.');
  assert.equal(ownerLine({ name: 'Maya K.', verb: 'Owner', source: 'assigned' }), 'Owner: Maya K.');
  assert.equal(ownerLine(null), '');
});

test('owners resolve from Workplane, the owner tag, created_by (member or account user); nobody nameable shows nothing', async () => {
  const store = memoryStore();
  let lookups = 0;
  const createdBy = { p2: 'IBMid-2', p3: 'IBMid-9', p4: 'iam-ServiceId-abc', p5: 'IBMid-gone' };
  const owners = createProjectOwners({
    config: { sessionSecret: TEST_SESSION_SECRET },
    store,
    iamService: { listTeam: async () => ({ members: MEMBERS }), listAccountUsers: async () => ACCOUNT },
    projectsService: { createdBy: async (p) => (lookups++, createdBy[p.id] || '') }
  });
  await owners.recordStarted('p0', { email: 'Maya@workplane.example', name: 'Maya K.', iamId: 'IBMid-1' });
  const projects = [
    { id: 'p0', name: 'started-here' },
    { id: 'p1', name: 'tagged', selfDestruct: { owner: ownerHash(TEST_SESSION_SECRET, 'priya@workplane.example') } },
    { id: 'p2', name: 'console-member' },
    { id: 'p3', name: 'console-account-user' },
    { id: 'p4', name: 'automation' },
    { id: 'p5', name: 'departed' }
  ];
  const out = Object.fromEntries((await owners.withOwners(projects)).map((p) => [p.id, p.owner]));
  assert.deepEqual([out.p0.name, out.p0.verb], ['Maya K.', 'Started by']);
  assert.deepEqual([out.p1.name, out.p1.source], ['Priya R.', 'started']);
  assert.deepEqual([out.p2.name, out.p2.verb, out.p2.member], ['Priya R.', 'Created by', true]);
  assert.deepEqual([out.p3.name, out.p3.member], ['Sam O.', false]);
  assert.equal(out.p4, null, 'a service ID is no owner');
  assert.equal(out.p5, null, 'someone no longer in the account is no owner');
  assert.doesNotMatch(JSON.stringify(out), /@|IBMid/, 'names only: no email or IAM ID leaves');
  // Cached: no Resource Controller lookups the second time, including for "nobody".
  const before = lookups;
  await owners.withOwners(projects);
  assert.equal(lookups, before);
  assert.equal(store.peek().p4.none, true);
  assert.equal(await owners.ownerEmail(projects[2]), 'priya@workplane.example');
});

test('a Resource Controller failure is retried later, not remembered as "no owner"', async () => {
  const store = memoryStore();
  let fail = true;
  const owners = createProjectOwners({
    config: { sessionSecret: 's' },
    store,
    iamService: { listTeam: async () => ({ members: MEMBERS }), listAccountUsers: async () => ACCOUNT },
    projectsService: {
      createdBy: async () => {
        if (fail) throw new Error('503');
        return 'IBMid-1';
      }
    }
  });
  assert.equal((await owners.withOwners([{ id: 'x' }]))[0].owner, null);
  assert.equal(store.peek().x, undefined);
  fail = false;
  assert.equal((await owners.withOwners([{ id: 'x' }]))[0].owner.name, 'Maya K.');
});

test('API: tiles get owner names; Admins change the owner (audited); members cannot; MCP gets the display name only', async () => {
  const projectsService = {
    listProjects: async () => [
      { id: 'p-a', name: 'alpha', region: 'us-south', configCount: 1, statusTone: 'green', statusLabel: 'Deployed', needsAttentionState: [], outputs: [] },
      { id: 'p-b', name: 'bravo', region: 'us-south', configCount: 1, statusTone: 'green', statusLabel: 'Deployed', needsAttentionState: [], outputs: [] }
    ],
    createdBy: async (p) => (p.id === 'p-a' ? 'IBMid-2' : 'iam-ServiceId-x'),
    getProjectOutputs: async () => ({ outputs: [] })
  };
  const iamService = fakeIamService({ listTeam: async () => ({ members: MEMBERS }), listAccountUsers: async () => ACCOUNT });
  const srv = await startServer(PROD_ENV, { iamService, projectsService });
  try {
    const get = async (cookie) => (await (await fetch(`${srv.baseUrl}/api/projects`, { headers: { cookie } })).json()).projects;
    const admin = srv.cookieFor('admin@corp.example', 'admin');
    const member = srv.cookieFor('user@corp.example', 'user');
    let list = await get(member);
    assert.deepEqual(list.map((p) => p.owner?.name || null), ['Priya R.', null]);
    assert.equal(list[0].owner.verb, 'Created by');
    assert.doesNotMatch(JSON.stringify(list.map((p) => p.owner)), /@/);

    const post = (cookie, id, body) => fetch(`${srv.baseUrl}/api/projects/${id}/owner`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json', origin: srv.baseUrl }, body: JSON.stringify(body) });
    assert.equal((await post(member, 'p-b', { member: 'IBMid-1' })).status, 403);
    assert.equal((await post(admin, 'p-b', { member: 'IBMid-404' })).status, 400, 'owners come from team members');
    const ok = await post(admin, 'p-b', { member: 'IBMid-1' });
    assert.equal(ok.status, 200, await ok.clone().text());
    assert.deepEqual([(await ok.json()).owner.name], ['Maya K.']);
    list = await get(member);
    assert.deepEqual([list[1].owner.name, list[1].owner.source], ['Maya K.', 'assigned']);
    const audit = await srv.store.getAuditLog(10);
    assert.ok(audit.some((e) => /Changed the owner of bravo to Maya K\./.test(e.detail) && e.action === 'project-owner' && e.actor === 'admin'), 'audited in Activity');

    const resp = await srv.mcp.handlePayload({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_projects_and_exports', arguments: {} } });
    const projects = JSON.parse(resp.result.content[0].text).projects;
    assert.deepEqual(projects.map((p) => p.owner), ['Priya R.', 'Maya K.']);
    assert.doesNotMatch(JSON.stringify(projects.map((p) => [p.owner, p.ownerSource])), /@|IBMid/);
  } finally {
    await srv.close();
    await fs.rm(srv.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {});
  }
});

test('the owner an Admin sets may extend the self-destruct timer and owns the sandbox; the Status pulse offers Extend', async () => {
  const soon = new Date(Date.now() + 60 * 60 * 1000);
  const tag = `workplane-expires-at:${soon.toISOString().slice(0, 16)}Z`;
  const project = { id: 'p-t', crn: 'crn:p-t', name: 'timed', region: 'us-south', configCount: 1, statusTone: 'green', statusLabel: 'Deployed', needsAttentionState: [], outputs: [], tags: [tag, `workplane-owner:${ownerHash(TEST_SESSION_SECRET, 'maya@workplane.example')}`] };
  const { selfDestructFromTags } = await import('../src/ephemeral.js');
  const projectsService = {
    listProjects: async () => {
      const sd = selfDestructFromTags(project.tags);
      return [{ ...project, expiresAt: sd.expiresAt, selfDestruct: sd }];
    },
    createdBy: async () => '',
    attachTags: async (id, tags) => project.tags.push(...tags),
    detachTags: async (id, tags) => (project.tags = project.tags.filter((t) => !tags.includes(t))),
    stickyResources: async () => []
  };
  const team = [...MEMBERS, { iamId: 'IBMid-3', email: 'user@corp.example', name: 'Uma S.', avatarUrl: '', role: 'user' }];
  const iamService = fakeIamService({ listTeam: async () => ({ members: team }), listAccountUsers: async () => team, resolveMembership: async (e) => (e === 'admin@corp.example' ? 'admin' : team.some((m) => m.email === e) ? 'user' : 'none') });
  const srv = await startServer({ ...PROD_ENV, EPHEMERAL_TEARDOWN_MODE: 'on' }, { iamService, projectsService });
  try {
    const admin = srv.cookieFor('admin@corp.example', 'admin');
    const user = srv.cookieFor('user@corp.example', 'user');
    const call = (cookie, path, body) => fetch(`${srv.baseUrl}${path}`, { method: body ? 'POST' : 'GET', headers: { cookie, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const extendFor = async (cookie) => (await (await call(cookie, '/api/status')).json()).blocks.find((b) => b.projectId === 'p-t' && b.noticeId === 'self-destruct');
    assert.equal((await extendFor(user)).actionType, 'outputs', 'not the owner yet: no Extend');
    assert.equal((await call(user, '/api/projects/p-t/extend', {})).status, 403);
    assert.equal((await call(admin, '/api/projects/p-t/owner', { member: 'IBMid-3' })).status, 200);
    assert.equal((await extendFor(user)).actionType, 'extend', 'the new owner gets Extend');
    const res = await call(user, '/api/projects/p-t/extend', {});
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal((await call(srv.cookieFor('maya@workplane.example', 'user'), '/api/projects/p-t/extend', {})).status, 403, 'the previous owner no longer may');
  } finally {
    await srv.close();
    await fs.rm(srv.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {});
  }
});
