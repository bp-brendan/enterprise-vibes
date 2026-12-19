// The whole start-a-project pipeline against a fake IBM Cloud that enforces the real APIs' rules (test/fakes/ibmCloud.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { CATALOG_HINT, createDeployPipeline, decide, SERVICES_HINT, withAuthHint } from '../src/services/deployPipeline.js';
import { createProjectsService, projectLocation, workspaceFromCrn } from '../src/services/ibmProjects.js';
import { attentionText, runError } from '../src/services/projectEvents.js';
import { EXPIRES_TAG } from '../src/ephemeral.js';
import { runTeardown } from '../src/teardown.js';
import { errorPayload, plainText, upstreamError } from '../src/upstream.js';
import { CONSOLE_ACCESS, createFakeIbmCloud, DEPLOY_ACCESS } from './fakes/ibmCloud.js';

const RG = 'team-rg';
const TEMPLATE = { catalogId: 'cat-1', offeringId: 'off-1', versionLocator: 'cat-1.ver-1', offeringName: 'Starter' };

function setup(cloudOptions = {}, env = {}) {
  const cloud = createFakeIbmCloud(cloudOptions);
  const config = loadConfig({ DEMO_MODE: 'false', STORAGE_MODE: 'local', RESOURCE_GROUP_NAME: RG, RESOURCE_GROUP_ID: cloud.groups[RG] || 'x', PROJECT_DEPLOY_TRUSTED_PROFILE_ID: 'Profile-deploy', EPHEMERAL_TEARDOWN_MODE: 'on', ...env });
  const svc = createProjectsService(config, { iamClient: cloud.iamClient, fetchImpl: cloud.fetch, sleep: async () => {} });
  return { cloud, config, svc };
}

async function deploy(svc, created, { start = {} } = {}) {
  const pending = [];
  let clock = Date.parse('2026-12-15T10:00:00Z');
  const pipeline = createDeployPipeline({ projects: svc, store: null, now: () => clock, setTimer: (fn, ms) => pending.push({ fn, ms }), clearTimer: () => {} });
  const run = async (extra) => {
    await pipeline.start({ projectId: created.id, configId: created.configId, projectName: created.name, consoleUrl: created.consoleUrl, actor: {}, authorized: true, isNew: true, ...extra });
    for (let i = 0; i < 40 && pending.length; i += 1) {
      const next = pending.shift();
      clock += next.ms;
      next.fn();
      await new Promise((r) => setTimeout(r, 2));
    }
    return pipeline.get(created.id);
  };
  return { record: await run(start), again: run };
}

const quiet = async (fn) => {
  const orig = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = orig;
  }
};

test('create, trust, configure, validate, approve, deploy, outputs, state, undeploy, untrust: every call fits the real APIs', async () => {
  const { cloud, config, svc } = setup({ trustConflicts: 2, newProjectNotFound: 1 });
  const created = await svc.createProject({ name: 'starter-dev', region: 'us-south', ...TEMPLATE, inputs: { prefix: 'dev', resource_group_name: RG } });
  assert.equal(created.deployAuthorization.trusted, true, 'an IAM 409 is retried, not taken for trusted');
  assert.deepEqual([...cloud.trust], [created.crn]);

  const { record } = await deploy(svc, created);
  assert.equal(record.stage, 'deployed', record.reason);

  const [p] = await svc.listProjects();
  assert.equal(p.status, 'deployed');
  assert.deepEqual(p.outputs.map((o) => [o.key, o.value]), [['app_url', 'https://app.workplane.example']], 'outputs come from the configuration itself');
  const arch = await svc.readArchitectureStates(created.id);
  assert.deepEqual(arch.errors, []);
  assert.equal(arch.configs[0].serial, 3);
  assert.ok(cloud.calls.some((c) => c.host === 'us-south.schematics.cloud.ibm.com' && c.path.endsWith('/runtime_data/tpl-1/state_store')));
  assert.deepEqual(await svc.stickyResources(created.id), [{ type: 'ibm_cos_bucket', name: 'site' }]);

  // The hourly job: undeploy, wait, then tag and untrust.
  await svc.attachTags(created.id, [`${EXPIRES_TAG}:2026-12-14T10:00Z`], { crn: created.crn });
  let hour = 12;
  const pass = () => runTeardown({ config, projectsService: svc, now: () => new Date(Date.UTC(2026, 11, 15, (hour += 1))), log: () => {} });
  assert.equal((await pass()).undeployRequested, 1);
  let last;
  for (let i = 0; i < 4; i += 1) last = await pass();
  assert.equal([...cloud.projects.values()][0].configs.get(created.configId).deployed, false);
  assert.ok(cloud.tags.get(created.crn).some((t) => t.startsWith('workplane-torn-down:')), JSON.stringify(last));
  assert.equal(cloud.trust.size, 0);
});

test('the fake refuses what IBM Cloud refuses: the resource group by ID, and a create without each documented role', async () => {
  const { cloud } = setup();
  const post = (body) => cloud.fetch('https://projects.api.cloud.ibm.com/v1/projects', { method: 'POST', body: JSON.stringify(body) });
  const good = { location: 'us-south', resource_group: RG, definition: { name: 'a' } };
  assert.equal((await post({ ...good, resource_group: cloud.groups[RG] })).status, 401);
  assert.equal((await post({ ...good, location: 'jp-tok' })).status, 400);
  assert.equal((await post(good)).status, 201);
  for (const gone of ['resource-group', 'schematics', 'project-account']) {
    const { svc } = setup({ access: { ...CONSOLE_ACCESS, [gone]: [] } });
    const err = await svc.createProject({ name: 'starter-dev', ...TEMPLATE }).catch((e) => e);
    assert.equal(err.upstream.status, 401, gone);
    for (const admin of [true, false]) {
      const { body } = errorPayload(err, { admin });
      assert.match(body.error, /^IBM Cloud didn't let Workplane create the project, so nothing was created\. .*permission for the whole account.*an Admin creates an empty project named “starter-dev” in the team-rg resource group/);
      assert.doesNotMatch(JSON.stringify(body), /[{]\\"|ISB022E/);
      assert.match(body.transactionId, /^txn-/);
    }
  }
});

/* ---------- Creating a project takes account-wide permission ---------- */

const GROUP_ONLY = { ...CONSOLE_ACCESS, 'project-account': [] };

test('no create permission: the reason names it, and an empty project an Admin made is used as it is', async () => {
  const { cloud, svc } = setup({ access: GROUP_ONLY });
  const start = (name = 'starter-dev') => svc.createProject({ name, region: 'us-south', ...TEMPLATE, inputs: { prefix: 'dev' } });
  const err = await start().catch((e) => e);
  assert.equal(err.friendly.code, 'project_create_access');
  assert.match(err.friendly.message, /only has access to its own resource group\. .*project_creation_note.* To go on now, an Admin creates an empty project/);
  assert.doesNotMatch(err.friendly.message, /latest version|update Workplane/);
  assert.equal(cloud.projects.size, 0);
  const made = cloud.createInConsole('starter-dev');
  const created = await start();
  assert.equal(created.id, made.id);
  assert.equal(created.deployAuthorization.trusted, true);
  const { record } = await deploy(svc, created);
  assert.equal(record.stage, 'deployed', 'the group-scoped roles do the rest');
});

test('only a certain match is used: the same name, in our group, empty, not being deleted', async () => {
  const cases = {
    'another group': (c) => c.createInConsole('starter-dev', 'their-rg'),
    'another name': (c) => c.createInConsole('Starter-dev'),
    'being deleted': (c) => c.createInConsole('starter-dev', RG, { state: 'deleting_failed' }),
    'not empty': (c) => c.createInConsole('starter-dev').configs.set('x', { id: 'x', projectId: 'p', version: 1, state: 'draft', definition: { name: 'someone-elses' }, attention: [] }),
    'configurations unreadable': (c) => { c.createInConsole('starter-dev'); c.hooks.before = ({ method, path }) => (method === 'GET' && path.endsWith('/configs') ? 'down' : undefined); }
  };
  for (const [what, prepare] of Object.entries(cases)) {
    const { cloud, svc } = setup({ access: GROUP_ONLY });
    prepare(cloud);
    const err = await quiet(() => svc.createProject({ name: 'starter-dev', ...TEMPLATE }).catch((e) => e));
    assert.equal(err.friendly?.code, 'project_create_access', what);
    assert.ok(!cloud.calls.some((c) => c.method === 'POST' && c.path.endsWith('/configs')), `${what}: left alone`);
  }
});

test("an Admin's empty project stays when the template can't be added", async () => {
  const { cloud, svc } = setup({ access: { ...GROUP_ONLY, catalog: [] } });
  const made = cloud.createInConsole('starter-dev');
  const err = await svc.createProject({ name: 'starter-dev', ...TEMPLATE }).catch((e) => e);
  assert.match(err.friendly.message, /didn't let Workplane add this template/);
  assert.ok(cloud.projects.has(made.id));
  assert.ok(!cloud.calls.some((c) => c.method === 'DELETE'));
});

test('a role that was given but does not work is named', async () => {
  const { svc } = setup({ access: GROUP_ONLY }, { PROJECT_CREATE_ROLE: 'Workplane Project Creator' });
  const err = await svc.createProject({ name: 'starter-dev', ...TEMPLATE }).catch((e) => e);
  assert.match(err.friendly.message, /the custom role this Workplane has for it \(Workplane Project Creator\) didn't work/);
});

test('whatever its access allows, Workplane lists only its own group and added projects, and reads no others', async () => {
  const { cloud, svc, config } = setup();
  await svc.createProject({ name: 'ours', ...TEMPLATE });
  const theirs = cloud.createInConsole('theirs', 'their-rg', { state: 'deleting_failed' });
  const added = cloud.createInConsole('added', 'their-rg');
  const unknown = cloud.createInConsole('no-group', 'their-rg', { resource_group_id: undefined });
  cloud.calls.length = 0;
  assert.deepEqual((await svc.listProjects()).map((p) => p.name), ['ours']);
  assert.ok(!cloud.calls.some((c) => [theirs.id, added.id, unknown.id].some((id) => c.path.includes(id))), 'their configurations are never read');
  await assert.rejects(svc.getProjectOutputs(theirs.id), /not found/);
  await assert.rejects(svc.getProjectResources(theirs.id), /not found/);
  const withAdded = createProjectsService(config, { iamClient: cloud.iamClient, fetchImpl: cloud.fetch, importedProjectIds: async () => [added.id] });
  assert.deepEqual((await withAdded.listProjects()).map((p) => p.name).sort(), ['added', 'ours']);
  const noGroup = createProjectsService({ ...config, resourceGroupId: '' }, { iamClient: cloud.iamClient, fetchImpl: cloud.fetch });
  assert.deepEqual(await noGroup.listProjects(), [], 'its own group unknown: nothing is assumed to be the team\'s');
});

test('create: an unknown resource group name is refused before IBM Cloud; a long one is sent whole', async () => {
  const none = setup({}, { RESOURCE_GROUP_NAME: '' });
  await assert.rejects(none.svc.createProject({ name: 'x-dev', ...TEMPLATE }), /doesn't know its resource group's name/);
  assert.equal(none.cloud.calls.length, 0);
  const long = 'the platform engineering team sandbox resource group 1';
  const l = setup({ groups: { [long]: 'f'.repeat(32) } }, { RESOURCE_GROUP_NAME: long });
  await l.svc.createProject({ name: 'x-dev', ...TEMPLATE });
  assert.equal(l.cloud.calls[0].body.resource_group, long);
});

test('create: a region Projects is not in keeps the project nearby and still goes to the template', async () => {
  const { cloud, svc } = setup();
  const p = await svc.createProject({ name: 'tokyo-dev', region: 'jp-tok', ...TEMPLATE });
  assert.equal(cloud.projects.get(p.id).location, 'us-south');
  assert.equal(cloud.projects.get(p.id).configs.get(p.configId).definition.inputs.region, 'jp-tok');
  assert.deepEqual(['eu-es', 'eu-gb', 'au-syd', 'ca-tor', ''].map(projectLocation), ['eu-de', 'eu-gb', 'us-south', 'ca-tor', 'us-south']);
  const bare = setup({ versions: { 'cat-1.ver-1': { inputs: ['prefix'] } } });
  await bare.svc.createProject({ name: 'bare-dev', ...TEMPLATE, inputs: { prefix: 'x' }, sendRegion: false });
});

test('create: when the template is refused, the empty project is removed so the same name works again', async () => {
  await quiet(async () => {
    const { cloud, svc } = setup();
    const err = await svc.createProject({ name: 'starter-dev', ...TEMPLATE, inputs: { nope: 1 } }).catch((e) => e);
    assert.match(errorPayload(err).body.error, /didn't accept the template's settings: nope is not an input of this deployable architecture\. .*The empty project was removed\.$/);
    assert.equal(cloud.projects.size, 0);
    assert.equal(cloud.trust.size, 0);
    await svc.createProject({ name: 'starter-dev', ...TEMPLATE });
    const dup = await svc.createProject({ name: 'starter-dev', ...TEMPLATE }).catch((e) => e);
    assert.match(errorPayload(dup).body.error, /name already exists .* Choose another name/);
  });
});

test('create: a configuration IBM Cloud added despite the error keeps its project and trust', async () => {
  await quiet(async () => {
    const { cloud, config } = setup();
    const fetchImpl = async (url, opts = {}) => {
      const res = await cloud.fetch(url, opts);
      return opts.method === 'POST' && /\/configs$/.test(url) ? new Response('{"message":"timeout"}', { status: 504 }) : res;
    };
    const svc = createProjectsService(config, { iamClient: cloud.iamClient, fetchImpl, sleep: async () => {} });
    await assert.rejects(svc.createProject({ name: 'starter-dev', ...TEMPLATE }));
    assert.equal(cloud.projects.size, 1);
    assert.equal(cloud.trust.size, 1);
    assert.ok(!cloud.calls.some((c) => c.method === 'DELETE'));
  });
});

test('validate: failures say why, from the Schematics job, with what to fix', async () => {
  const failing = async (cloudOptions) => {
    const { svc } = setup(cloudOptions);
    const created = await svc.createProject({ name: 'starter-dev', ...TEMPLATE });
    return { svc, created, ...(await deploy(svc, created)) };
  };
  const plan = await failing({ versions: { 'cat-1.ver-1': { inputs: ['region'], planError: 'Unsupported Terraform Core version' } } });
  assert.equal(plan.record.reason, 'Unsupported Terraform Core version');
  assert.match(plan.record.jobId, /JOB/);
  // One of the Projects service authorizations is missing in this account.
  const s2s = await failing({ authorizations: ['resource-group'] });
  assert.ok(s2s.record.reason.endsWith(SERVICES_HINT), s2s.record.reason);
  // The deploy profile can't read the team catalog.
  const cat = await failing({ deployAccess: { ...DEPLOY_ACCESS, catalog: [] } });
  assert.ok(cat.record.reason.endsWith(CATALOG_HINT), cat.record.reason);
  const draft = await failing({ versions: { 'cat-1.ver-1': { inputs: ['region'], state: 'new' } } });
  assert.ok(draft.record.reason.endsWith(CATALOG_HINT), 'a draft version says it is not ready');
  assert.ok(!withAuthHint('Cannot create the authorization policy between cloud-object-storage and kms: not authorized', true).includes(SERVICES_HINT), 'a template\'s own authorization policy is not a Projects setup problem');
  const apply = await failing({ versions: { 'cat-1.ver-1': { inputs: ['region'], applyError: 'You can only have one instance of a Lite plan per account for cloud-object-storage' } } });
  assert.equal(apply.record.failedStage, 'deploying');
  assert.match(apply.record.reason, /already has its free Object Storage instance.*deploy_allowed_resource_groups/);
});

test('Deploy again after a failure validates again instead of reporting the old failure', async () => {
  const versions = { 'cat-1.ver-1': { inputs: ['region'], planError: 'A service was down' } };
  const { svc } = setup({ versions });
  const created = await svc.createProject({ name: 'starter-dev', ...TEMPLATE });
  const d = await deploy(svc, created);
  assert.equal(d.record.stage, 'failed');
  versions['cat-1.ver-1'].planError = '';
  versions['cat-1.ver-1'].applyError = 'Timed out';
  assert.equal((await d.again()).failedStage, 'deploying');
  versions['cat-1.ver-1'].applyError = '';
  assert.equal((await d.again()).stage, 'deployed');

  const at = Date.parse('2026-12-15T10:01:00Z');
  const rec = { startedAt: '2026-12-15T10:00:00Z', validateSentAt: '2026-12-15T10:00:30Z', priorJobs: { last_validated: 'job-1' } };
  const old = { state: 'validating_failed', last_validated: { result: 'failed', job: { id: 'job-1' } } };
  assert.equal(decide(rec, old, at).action, 'wait', 'a stale read of the last run');
  assert.equal(decide(rec, { ...old, last_validated: { result: 'failed', job: { id: 'job-2' } } }, at).action, 'fail');
  assert.equal(decide({ ...rec, approveSentAt: '2026-12-15T10:00:40Z' }, { state: 'validated' }, at + 10 * 60_000).action, 'fail');
  assert.match(decide(rec, { state: 'undeploying' }, at).reason, /being undeployed/);
});

test('a new configuration that answers 404 at first is waited for; one that is gone later fails', async () => {
  let n = 0;
  const gone = () => Object.assign(new Error('404'), { upstream: { status: 404 } });
  const svc = { getConfigDetail: async () => { if ((n += 1) === 1) throw gone(); return { state: 'deployed', last_deployed: { result: 'succeeded' } }; } };
  assert.equal((await deploy(svc, { id: 'p', configId: 'c', name: 'x' })).record.stage, 'deployed');
  assert.equal((await deploy({ getConfigDetail: async () => { throw gone(); } }, { id: 'p', configId: 'c', name: 'x' }, { start: { isNew: false } })).record.stage, 'failed');
});

test('listing: a version that may hold resources shows under a draft, a failed validation and any list shape', async () => {
  const held = async (config) => {
    const fetchImpl = async (url) => new Response(JSON.stringify(/\/configs\?/.test(url) ? { configs: [{ id: 'c1', definition: { name: 'c' }, ...config }] } : /\/configs\/c1$/.test(url) ? { id: 'c1', outputs: [] } : { projects: [{ id: 'p1', resource_group_id: 'rg-team', definition: { name: 'p' } }] }), { status: 200 });
    const svc = createProjectsService({ projectsApiUrl: 'https://p', demoMode: false, resourceGroupId: 'rg-team' }, { iamClient: { isConfigured: () => true, getAccessToken: async () => 't' }, fetchImpl });
    return (await svc.listProjects())[0].configs[0].heldState;
  };
  for (const state of ['draft', 'validating_failed', 'approved']) {
    for (const v of ['deployed', 'applied', 'deploying_failed', 'apply_failed', 'undeploying_failed']) {
      assert.equal(await held({ state, deployed_version: { state: v } }), v, `${state} over ${v}`);
      assert.equal(await held({ state, approved_version: { state: v } }), v);
    }
    // Validated again by Deploy again: the version's state no longer says deployed, but its resources are still there.
    for (const v of ['superseded', 'validating_failed', 'validated', 'approved', '']) assert.equal(await held({ state, deployed_version: { state: v } }), 'deployed', `${state} over ${v}`);
    assert.equal(await held({ state, approved_version: { state: 'approved' } }), undefined, 'approved and never deployed');
    assert.equal(await held({ state }), undefined);
  }
});

test('outputs: hidden unless IBM or the template says they are not secret; secret names and links never show', async () => {
  const outputs = [
    { name: 'site_url', value: 'https://site.workplane.example' },
    { name: 'region', value: 'us-south', sensitive: false },
    { name: 'unknown_thing', value: 'raw-unknown' },
    { name: 'flagged', value: 'raw-flagged', sensitive: true },
    { name: 'declared_secret', value: 'raw-declared' },
    { name: 'studio_launch_url', value: 'https://studio.workplane.example/auth/bootstrap?token=raw-launch', sensitive: false },
    { name: 'admin-password', value: 'raw-password' },
    { name: 'webhook_secret', value: 'raw-secret', sensitive: false },
    { name: 'next_step_url', value: 'https://app.workplane.example/?token=raw-query', sensitive: false },
    { name: 'database', value: 'postgres://u:raw-dsn@db.workplane.example', sensitive: false }
  ];
  const declared = { site_url: false, flagged: false, declared_secret: true, studio_launch_url: false, 'admin-password': false };
  const run = async (version) => {
    const { cloud, svc } = setup({ versions: { 'cat-1.ver-1': { inputs: ['region'], outputs, ...version } } });
    const created = await svc.createProject({ name: 'starter-dev', ...TEMPLATE });
    assert.equal((await deploy(svc, created)).record.stage, 'deployed');
    return { cloud, svc, project: (await svc.listProjects())[0], one: await svc.getProjectOutputs(created.id) };
  };
  const { project, one, svc } = await run({ declared });
  for (const p of [project, one]) {
    assert.deepEqual(p.outputs.filter((o) => !o.sensitive).map((o) => o.key), ['site_url', 'region']);
    assert.ok(p.outputs.filter((o) => o.sensitive).every((o) => o.value === '••••••••'));
    assert.doesNotMatch(JSON.stringify(p), /raw-/);
  }
  // Ask, AGENTS.md / WORKSPACE.md and MCP read the same list.
  const { buildTeamContextMd } = await import('../src/context.js');
  const md = buildTeamContextMd({ projects: await svc.listProjects(), consoleConfig: { pinnedOutputs: { [project.id]: ['studio_launch_url', 'unknown_thing'] } }, outputsPerProject: 20, projectDetail: true });
  assert.match(md, /site\.workplane\.example/);
  assert.doesNotMatch(md, /raw-/);
  assert.doesNotMatch(JSON.stringify(await svc.readArchitectureStates(project.id)), /raw-/);
  // Nothing declared (or unreadable): what IBM didn't mark stays hidden.
  assert.deepEqual((await run({})).project.outputs.filter((o) => !o.sensitive).map((o) => o.key), ['region']);
});

test('first visit: the owner and Admins are told how to sign in, without the link', async () => {
  const { firstVisitNote } = await import('../public/projectTile.js');
  const proj = { name: 'studio-dev', outputs: [{ key: 'studio_launch_url', value: '••••••••', sensitive: true }] };
  assert.equal(firstVisitNote(proj), '', 'a teammate sees nothing about it');
  assert.match(firstVisitNote({ ...proj, canDeploy: true }), /studio_launch_url output\. .*Open that link yourself, soon: it works once/);
  assert.equal(firstVisitNote({ ...proj, canDeploy: true, status: 'deploy_failed' }), '');
  assert.equal(firstVisitNote({ ...proj, canDeploy: true, deployment: { stage: 'failed' } }), '');
  assert.equal(firstVisitNote({ ...proj, canDeploy: true, outputs: [] }), '');
});

test('workspace CRNs, event words and error text', () => {
  assert.deepEqual(workspaceFromCrn('crn:v1:bluemix:public:schematics:eu-de:a/1:g:workspace:eu-de.workspace.x.1a'), { id: 'eu-de.workspace.x.1a', region: 'eu-de' });
  assert.equal(workspaceFromCrn('crn:v1:bluemix:public:schematics:eu-de:a/1:g::'), null);
  assert.equal(attentionText({ event_id: '489f0090', event: 'check.pipeline.failed', severity: 'ERROR' }), 'Validation failed');
  assert.equal(attentionText({ event_id: '489f0090', event: 'config.version.available' }), '');
  assert.equal(attentionText({ event_id: '489f0090-6d7c-4af5-8f20-9106543e4974' }), '');
  assert.equal(runError({ config_error: { message: '{"errors":[{"message":"Cart order failed"}]}' } }), 'Cart order failed');
  const raw = '{"code":"ISB022E","message":"Failed to create. User not authorized"}';
  assert.equal(plainText(raw), 'Failed to create. User not authorized');
  assert.equal(plainText(`IBM Cloud Projects API error (401): ${raw.slice(0, -20)}`), 'IBM Cloud Projects API error (401)');
  const err = upstreamError('IBM Cloud Projects', new Response(raw, { status: 401, headers: { 'transaction-id': 't1' } }), { bodyText: raw, message: `Projects (401): ${raw}`, statusCode: 401 });
  const { body } = errorPayload(err, { admin: true });
  assert.equal(body.error, 'IBM Cloud Projects didn’t let Workplane do this. Ask an Admin to check Workplane’s access in IBM Cloud, then try again.');
  assert.equal(body.upstream.said, 'Failed to create. User not authorized');
});
