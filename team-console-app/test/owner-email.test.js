// A template's owner (`admin_email`) is whoever starts the project, and that address stays personal.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { canChangeOwner, isEmail, ownerEmailInput } from '../public/ownerEmail.js';
import { firstVisitNote } from '../public/projectTile.js';
import { shownOutput } from '../src/outputs.js';
import { plainText } from '../src/upstream.js';
import { createDeployPipeline } from '../src/services/deployPipeline.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { createFakeIbmCloud } from './fakes/ibmCloud.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';
const LOCATOR = 'cat-1.ver-1';
const VARS = [{ key: 'resource_group_name' }, { key: 'admin_email', type: 'string', hidden: true, default: '' }, { key: 'contact_email', type: 'string', default: '' }, { key: 'owner_signin', default: 'both' }];
const entry = (extra = {}) => ({ id: 'studio', name: 'studio', label: 'Studio', flavor: 'Quickstart', catalogId: 'cat-1', privateOfferingId: 'off-1', importState: 'ready', inputsSource: 'catalog', privateVersions: [{ flavor: 'quickstart', label: 'Quickstart', locator: LOCATOR }], variables: VARS, team: { oneClick: true }, ...extra });

/** Workplane against the fake IBM Cloud, with one template in the team catalog. */
async function setup({ item = entry(), outputs = [], cloudOptions = {} } = {}) {
  const cloud = createFakeIbmCloud({ versions: { [LOCATOR]: { inputs: ['region', 'resource_group_name', 'admin_email', 'contact_email', 'owner_signin', 'api_key'], outputs } }, groups: { 'team-rg': 'a'.repeat(32) }, ...cloudOptions });
  const env = { ...PROD_ENV, RESOURCE_GROUP_NAME: 'team-rg', RESOURCE_GROUP_ID: 'a'.repeat(32), PROJECT_DEPLOY_TRUSTED_PROFILE_ID: 'Profile-deploy' };
  const svc = createProjectsService(loadConfig({ STORAGE_MODE: 'local', DEMO_MODE: 'false', ...env }), { iamClient: cloud.iamClient, fetchImpl: cloud.fetch, sleep: async () => {} });
  const srv = await startServer(env, { iamService: fakeIamService(), projectsService: svc, deployDelayMs: () => 60_000 });
  await srv.store.updateConfig({ teamCatalogDAs: [item] });
  const call = async (who, method, pathname, body) => {
    const res = await fetch(`${srv.baseUrl}${pathname}`, { method, headers: { Cookie: srv.cookieFor(who, who === ADMIN ? 'admin' : 'user'), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const start = (who, extra = {}) => call(who, 'POST', '/api/projects', { name: 'studio-dev', offeringId: 'studio', flavorName: 'Quickstart', inputs: {}, ...extra });
  const config = () => [...[...cloud.projects.values()][0].configs.values()][0];
  return { cloud, svc, srv, call, start, config, sent: () => config().definition.inputs, close: () => srv.close() };
}
const using = async (opts, fn) => {
  const t = await setup(opts);
  const logs = [];
  const orig = [console.error, console.log];
  console.error = console.log = (...a) => logs.push(a.join(' '));
  try {
    await fn(t, logs);
  } finally {
    [console.error, console.log] = orig;
    await t.close();
  }
};

test('ownerEmailInput: only the exact admin_email key, and only when nobody set or locked it', () => {
  const of = (v, extra = {}) => ownerEmailInput({ variables: [{ key: 'admin_email', default: '', ...v }], ...extra });
  assert.ok(of({}));
  for (const v of [{ default: 'x@corp.example', hasDefault: true }, { readOnly: true }, { sensitive: true }, { key: 'owner_email' }, { key: 'admin_emails' }, { key: 'contact_email' }]) assert.equal(of(v), null, JSON.stringify(v));
  assert.equal(canChangeOwner({ variables: VARS }), true);
  assert.equal(canChangeOwner({ variables: VARS, team: { hidden: ['admin_email'] } }), false);
  assert.deepEqual(['a@b.example', ' a@b.example ', 'a@b', 'a b@c.example', 'a@@b.example', ''].map(isEmail), [true, true, false, false, false, false]);
});

test('Deploy and Configure & launch: the person who starts it is the owner, and only admin_email is filled', async () => {
  for (const deploy of [true, false]) {
    await using({}, async (t, logs) => {
      const r = await t.start(USER, { deploy });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      assert.equal(t.sent().admin_email, USER);
      assert.equal(t.sent().contact_email, undefined, 'never guessed at');
      assert.match(r.data.notice, /You’re set as its owner/);
      assert.ok(!JSON.stringify(r.data).includes(USER), 'the reply has no address');
      assert.ok(!logs.join('\n').includes(USER), 'nor do the logs');
      assert.ok(!(await t.srv.store.getAuditLog(20)).some((a) => String(a.detail || a.text || '').includes(USER)), 'nor what Activity says happened');
    });
  }
});

test('a value someone set wins: the person, an Admin default, a lock; a bad address is refused', async () => {
  await using({}, async (t) => {
    assert.equal((await t.start(USER, { inputs: { admin_email: 'not-an-address' } })).status, 400);
    assert.equal(t.cloud.projects.size, 0, 'refused before IBM Cloud');
    await t.start(USER, { inputs: { admin_email: 'priya@corp.example' } });
    assert.equal(t.sent().admin_email, 'priya@corp.example');
  });
  await using({}, async (t) => {
    await t.start(USER, { inputs: { admin_email: '' } });
    assert.equal(t.sent().admin_email, undefined, 'cleared on purpose');
  });
  await using({ item: entry({ team: { oneClick: true, defaults: { admin_email: 'platform@corp.example' } } }) }, async (t) => {
    await t.start(USER);
    assert.equal(t.sent().admin_email, 'platform@corp.example');
  });
  await using({ item: entry({ team: { oneClick: true, locked: ['admin_email'] } }) }, async (t) => {
    await t.start(USER);
    assert.equal(t.sent().admin_email, undefined, 'locked empty stays empty');
  });
  await using({ item: entry({ variables: VARS.filter((v) => v.key !== 'admin_email') }) }, async (t) => {
    await t.start(USER);
    assert.equal(t.sent().admin_email, undefined, 'a template without the input gets nothing');
  });
});

test('Deploy on an older draft sets its owner once, keeps its inputs, and never overwrites secrets or a deployed owner', async () => {
  const draft = async (t, inputs = {}) => {
    await t.start(ADMIN, { inputs: { admin_email: '' } });
    Object.assign(t.config().definition.inputs, inputs);
    return [...t.cloud.projects.keys()][0];
  };
  const patches = (t) => t.cloud.calls.filter((c) => c.method === 'PATCH');
  await using({}, async (t) => {
    const id = await draft(t);
    const before = { ...t.sent() };
    const r = await t.call(ADMIN, 'POST', `/api/projects/${id}/deploy`, {});
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(t.sent(), { ...before, admin_email: ADMIN });
    assert.ok(!JSON.stringify(r.data).includes(ADMIN));
    assert.equal(t.config().state, 'validating', 'then validated as usual');
  });
  await using({}, async (t) => {
    const id = await draft(t, { admin_email: 'priya@corp.example' });
    await t.call(ADMIN, 'POST', `/api/projects/${id}/deploy`, {});
    assert.equal(patches(t).length, 0);
    assert.equal(t.sent().admin_email, 'priya@corp.example');
  });
  await using({}, async (t) => {
    const id = await draft(t);
    t.config().applied = { result: 'failed', job: { id: 'old' } };
    await t.call(ADMIN, 'POST', `/api/projects/${id}/deploy`, {});
    assert.equal(patches(t).length, 0, 'an app that has been deployed keeps its owner');
  });
  await using({ item: entry({ variables: [...VARS, { key: 'api_key', type: 'password' }] }) }, async (t) => {
    const id = await draft(t); // IBM Cloud never returns the secret, so nothing in the configuration says it's set
    const r = await t.call(ADMIN, 'POST', `/api/projects/${id}/deploy`, {});
    assert.equal(patches(t).length, 0);
    assert.match(r.data.warning, /couldn't set this project's owner/);
  });
  await using({ cloudOptions: { patchDrops: 'resource_group_name' } }, async (t) => {
    const id = await draft(t);
    const r = await t.call(ADMIN, 'POST', `/api/projects/${id}/deploy`, {});
    assert.equal(r.status, 409);
    assert.match(r.data.error, /changed other settings .* nothing was deployed/);
    assert.equal(t.config().state, 'draft');
  });
});

test("an Admin deploying a member's draft: the project's owner is shown, kept and changeable; only whoever may deploy sees it", async () => {
  const memberDraft = async (t) => {
    await t.start(USER, { inputs: { admin_email: '' } });
    return [...t.cloud.projects.keys()][0];
  };
  await using({}, async (t, logs) => {
    const id = await memberDraft(t);
    const asked = await t.call(ADMIN, 'GET', `/api/projects/${id}/deploy-owner`);
    assert.deepEqual(asked.data, { needed: true, email: USER, canChange: true });
    assert.equal((await t.call(ADMIN, 'POST', `/api/projects/${id}/deploy`, { ownerEmail: 'nope' })).status, 400);
    const r = await t.call(ADMIN, 'POST', `/api/projects/${id}/deploy`, {});
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(t.sent().admin_email, USER);
    assert.ok(!JSON.stringify(r.data).includes(USER));
    assert.ok(!logs.join('\n').includes(USER));
  });
  await using({}, async (t) => {
    await t.start(ADMIN, { inputs: { admin_email: '' } });
    const r = await t.call(USER, 'GET', `/api/projects/${[...t.cloud.projects.keys()][0]}/deploy-owner`);
    assert.equal(r.status, 403);
    assert.ok(!JSON.stringify(r.data).includes(ADMIN));
  });
  for (const [chosen, sent] of [['priya@corp.example', 'priya@corp.example'], ['', undefined]]) {
    await using({}, async (t) => {
      const id = await memberDraft(t);
      assert.equal((await t.call(ADMIN, 'POST', `/api/projects/${id}/deploy`, { ownerEmail: chosen })).status, 200);
      assert.equal(t.sent().admin_email, sent);
    });
  }
  await using({ item: entry({ team: { oneClick: true, hidden: ['admin_email'] } }) }, async (t) => {
    const id = await memberDraft(t);
    delete t.config().definition.inputs.admin_email;
    assert.equal((await t.call(ADMIN, 'GET', `/api/projects/${id}/deploy-owner`)).data.canChange, false);
    await t.call(ADMIN, 'POST', `/api/projects/${id}/deploy`, { ownerEmail: 'priya@corp.example' });
    assert.equal(t.sent().admin_email, USER, 'a hidden input is not changeable');
  });
});

test('URL-encoded forms of the address are masked too', () => {
  const email = 'maya.k+lab@corp.example';
  const shown = (value) => shownOutput({ name: 'studio_url', value, sensitive: false }, undefined, email).value;
  for (const form of [email, email.toUpperCase(), encodeURIComponent(email), 'maya.k%2blab%40corp%2Eexample', encodeURIComponent(encodeURIComponent(email)), [...email].map((c) => `%${c.charCodeAt(0).toString(16)}`).join('')]) {
    assert.equal(shown(`https://studio.workplane.example/hi?u=${form}&x=1`), "https://studio.workplane.example/hi?u=(the owner's email)&x=1", form);
  }
  assert.equal(shown('https://studio.workplane.example/mayaxk+lab@corp.example'), 'https://studio.workplane.example/mayaxk+lab@corp.example');
  assert.equal(plainText('User user%40corp.example already exists'), 'User (email address) already exists');
});

test('an approved agent request: the owner is the person the agent works for, not the Admin who approved it', async () => {
  await using({}, async (t) => {
    const policy = await t.call(ADMIN, 'PUT', '/api/config', { agents: { writeEnabled: true, actions: { start_project_from_team_catalog: 'approval' } } });
    assert.equal(policy.status, 200, JSON.stringify(policy.data));
    const key = await t.call(USER, 'POST', '/api/mcp-tokens', { label: 'Agent', ttlDays: 7, access: 'write' });
    const token = key.data?.token;
    assert.ok(token, JSON.stringify(key.data));
    const rpc = async (name, args) => {
      const res = await fetch(`${t.srv.baseUrl}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
      return res.json();
    };
    const asked = await rpc('start_project_from_team_catalog', { name: 'studio-dev', offering_id: 'studio', catalog_id: 'cat-1' });
    const requestId = JSON.stringify(asked).match(/requestId\\*":\s*\\*"([^"\\]+)/)?.[1];
    assert.ok(requestId, JSON.stringify(asked));
    const ok = await t.call(ADMIN, 'POST', `/api/agent-requests/${requestId}/approve`, {});
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(t.sent().admin_email, USER);
    for (const said of [await rpc('get_agent_request', { request_id: requestId }), await rpc('list_projects_and_exports', {})]) {
      // The request names the key's own owner to that key, as before; the project adds nothing.
      assert.ok(!JSON.stringify(said).replace(/\\"ownerEmail\\": \\"[^"]*\\"/, '').includes(USER), JSON.stringify(said));
    }
  });
});

test('the address stays out of outputs, agents and failure reasons; the owner is told what happens next', async () => {
  const outputs = [
    { name: 'studio_launch_url', value: 'https://studio.workplane.example/auth/bootstrap?token=raw', sensitive: true },
    { name: 'studio_url', value: 'https://studio.workplane.example/studio', sensitive: false },
    { name: 'getting_started', value: `Your studio sign-in is ${USER.toUpperCase()}.`, sensitive: false }
  ];
  await using({ outputs }, async (t) => {
    await t.start(USER, { deploy: true });
    const p0 = [...t.cloud.projects.values()][0];
    const pipeline = createDeployPipeline({ projects: t.svc, now: () => Date.now(), setTimer: () => 0, clearTimer: () => {} });
    await pipeline.start({ projectId: p0.id, configId: t.config().id, projectName: 'studio-dev', actor: {} });
    for (let i = 0; i < 12; i += 1) await pipeline.tick(p0.id);
    assert.equal((await pipeline.get(p0.id)).stage, 'deployed');
    const list = await t.svc.listProjects();
    assert.ok(!JSON.stringify(list).toLowerCase().includes(USER), JSON.stringify(list));
    assert.match(list[0].outputs.find((o) => o.key === 'getting_started').value, /sign-in is \(the owner's email\)\./);
    assert.deepEqual([list[0].ownerSet, list[0].ownerSignIn], [true, 'both']);
    assert.equal(firstVisitNote(list[0]), '', 'teammates see nothing');
    const note = firstVisitNote({ ...list[0], canDeploy: true });
    assert.match(note, /Google.*link to set a password.*don't need the one-time link/);
    assert.match(firstVisitNote({ ...list[0], ownerSignIn: 'google', canDeploy: true }), /with Google/);
    assert.doesNotMatch(firstVisitNote({ ...list[0], ownerSignIn: 'google', canDeploy: true }), /password/);
    assert.match(firstVisitNote({ ...list[0], ownerSet: false, canDeploy: true }), /studio_launch_url output/);
    // Clubhouse 2.6+ signs in with passkeys: the owner needs the link, and is told which page shows it.
    const passkey = [...list[0].outputs, { key: 'signin_method', value: 'passkey', sensitive: false }, { key: 'launch_link_page', value: 'https://cloud.ibm.com/containers/serverless/x', sensitive: false }];
    const first = firstVisitNote({ ...list[0], outputs: passkey, canDeploy: true });
    assert.match(first, /launch_link_page output in IBM Cloud and choose Show/);
    assert.doesNotMatch(first, /Google|password|don't need/);
  });
  await using({ cloudOptions: { versions: { [LOCATOR]: { inputs: ['region', 'resource_group_name', 'admin_email'], planError: `User ${USER} already exists` } } } }, async (t, logs) => {
    await t.start(USER, { deploy: true });
    const p0 = [...t.cloud.projects.values()][0];
    const pipeline = createDeployPipeline({ projects: t.svc, setTimer: () => 0, clearTimer: () => {} });
    await pipeline.start({ projectId: p0.id, configId: t.config().id, projectName: 'studio-dev', actor: {} });
    for (let i = 0; i < 6; i += 1) await pipeline.tick(p0.id);
    assert.equal((await pipeline.get(p0.id)).reason, 'User (email address) already exists');
    assert.ok(!logs.join('\n').includes(USER));
  });
});

test('app.js: the confirm names the owner and Change settings lets people choose someone else', async () => {
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const confirm = js.slice(js.indexOf('function deployConfirmBox(item)'), js.indexOf('function daCard'));
  assert.match(confirm, /if \(ownerEmailInput\(item\) && isEmail\(state\.me\?\.user\?\.email\)\) rows\.push\(\['Owner', state\.me\.user\.email\]\)/);
  assert.match(js, /if \(ownerIn && !ownerIn\.readOnly\) inputs\[OWNER_EMAIL_KEY\] = ownerIn\.value\.trim\(\)/);
  assert.match(js, /locked \? 'You own what this deploys\. Set by your team catalog\.'/);
});
