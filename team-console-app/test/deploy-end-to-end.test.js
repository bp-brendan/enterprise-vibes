// The whole start-a-project pipeline against a fake IBM Cloud that enforces the real APIs' rules (test/fakes/ibmCloud.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { createDeployPipeline, decide, PROFILE_HINT, SERVICES_HINT } from '../src/services/deployPipeline.js';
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
  const pass = () => runTeardown({ config, projectsService: svc, now: () => new Date('2026-12-15T12:00:00Z'), log: () => {} });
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
  for (const gone of ['resource-group', 'schematics', 'project']) {
    const { svc } = setup({ access: { ...CONSOLE_ACCESS, [gone]: gone === 'project' ? ['Viewer'] : [] } });
    const err = await svc.createProject({ name: 'starter-dev', ...TEMPLATE }).catch((e) => e);
    assert.equal(err.upstream.status, 401, gone);
    for (const admin of [true, false]) {
      const { body } = errorPayload(err, { admin });
      assert.match(body.error, /^IBM Cloud didn't let Workplane create the project in the team-rg resource group, so nothing was created\. Ask an Admin to update Workplane/);
      assert.doesNotMatch(JSON.stringify(body), /[{]\\"|ISB022E/);
      assert.match(body.transactionId, /^txn-/);
    }
  }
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
  assert.ok(cat.record.reason.includes(PROFILE_HINT), cat.record.reason);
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

test('teardown: unreadable configurations and a version still deployed under a draft are never taken for torn down', async () => {
  const tagged = { selfDestruct: { expiresAt: '2026-12-14T10:00:00Z' } };
  const calls = [];
  const projectsService = {
    listProjects: async () => [{ id: 'blind', configs: [], configsUnavailable: true, ...tagged }, { id: 'edited', configs: [{ id: 'c1', state: 'draft', deployed: true }], ...tagged }],
    attachTags: async (id) => calls.push(`tag ${id}`),
    undeployConfig: async (id) => calls.push(`undeploy ${id}`)
  };
  const s = await runTeardown({ config: { ephemeralTeardownMode: 'on' }, projectsService, now: () => new Date('2026-12-15T12:00:00Z'), log: () => {} });
  assert.deepEqual(calls, ['undeploy edited']);
  assert.equal(s.waiting, 1);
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
