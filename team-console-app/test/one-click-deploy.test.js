import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createDeployPipeline, decide, deployStageActivity, pollDelayMs, publicDeployment, withDeployment, DEPLOY_DEADLINE_MS } from '../src/services/deployPipeline.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { deployActive, deployCopy, deploySteps, DRAFT_NEXT_STEP } from '../public/projectTile.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const T0 = Date.parse('2026-12-15T10:00:00Z');
const rec = (extra = {}) => ({ projectId: 'p1', configId: 'c1', projectName: 'web-dev', consoleUrl: 'https://cloud.ibm.com/projects/p1', stage: 'validating', startedAt: new Date(T0).toISOString(), ...extra });

test('decide: the documented Projects states map to the next step', () => {
  const at = T0 + 60_000;
  assert.equal(decide(rec(), { state: 'draft' }, at).action, 'validate');
  assert.equal(decide(rec({ validateSentAt: new Date(T0).toISOString() }), { state: 'draft' }, at).action, 'wait');
  assert.equal(decide(rec(), { state: 'validating' }, at).action, 'wait');
  assert.deepEqual(decide(rec(), { state: 'validated', last_validated: { result: 'succeeded' } }, at), { action: 'approve', stage: 'approving' });
  assert.equal(decide(rec({ approveSentAt: new Date(T0).toISOString() }), { state: 'validated' }, at).action, 'wait');
  assert.deepEqual(decide(rec(), { state: 'approved' }, at), { action: 'deploy', stage: 'deploying' });
  assert.equal(decide(rec({ deploySentAt: new Date(T0).toISOString() }), { state: 'approved' }, at).action, 'wait');
  assert.equal(decide(rec(), { state: 'deploying' }, at).stage, 'deploying');
  assert.deepEqual(decide(rec(), { state: 'deployed', last_deployed: { result: 'succeeded' } }, at), { action: 'done', stage: 'deployed' });
  assert.equal(decide(rec(), { state: 'some_new_state' }, at).action, 'wait', 'an unknown state keeps watching');
});

test('decide: failure paths give a reason and the job ID', () => {
  const at = T0 + 60_000;
  const sent = { validateSentAt: new Date(T0).toISOString() };
  const vf = decide(rec(sent), { state: 'validating_failed', last_validated: { result: 'failed', job: { id: 'job-1' } }, needs_attention_state: [{ message: 'CRA found 2 failed goals' }] }, at);
  assert.deepEqual(vf, { action: 'fail', stage: 'failed', reason: 'CRA found 2 failed goals', jobId: 'job-1' });
  assert.equal(decide(rec(sent), { state: 'validated', last_validated: { result: 'failed' } }, at).action, 'fail');
  const df = decide(rec({ ...sent, deploySentAt: sent.validateSentAt }), { state: 'deploying_failed', last_deployed: { result: 'failed', job: { id: 'job-2' } } }, at);
  assert.equal(df.reason, 'Deploy failed. IBM Cloud Projects shows the log.');
  assert.equal(df.jobId, 'job-2');
  assert.match(decide(rec(), { state: 'draft', state_code: 'awaiting_input' }, at).reason, /needs inputs/);
  assert.match(decide(rec(), { state: 'superseded' }, at).reason, /changed in IBM Cloud Projects/);
  assert.match(decide(rec({ validateSentAt: new Date(T0).toISOString() }), { state: 'draft' }, T0 + 6 * 60_000).reason, /didn't start/);
  assert.match(decide(rec(), { state: 'deploying' }, T0 + DEPLOY_DEADLINE_MS + 1).reason, /hasn't finished/);
});

test('poll delay backs off from 10 s to 60 s', () => {
  assert.equal(pollDelayMs(0), 10_000);
  assert.equal(pollDelayMs(2), 20_000);
  assert.equal(pollDelayMs(100), 60_000);
});

/** A fake Projects service that walks the config through IBM Cloud's states as the pipeline acts. */
function fakeProjects({ failOn = '', failState = '' } = {}) {
  const calls = [];
  let state = 'draft';
  let reads = 0;
  return {
    calls,
    async getConfigDetail() {
      reads += 1;
      if (state === 'validating' && reads > 1) state = failState === 'validating_failed' ? 'validating_failed' : 'validated';
      else if (state === 'deploying' && reads > 1) state = failState === 'deploying_failed' ? 'deploying_failed' : 'deployed';
      const detail = { state, ...(state === 'validating_failed' ? { needs_attention_state: [{ message: 'Plan failed' }], last_validated: { result: 'failed', job: { id: 'job-9' } } } : {}) };
      return Object.defineProperty(detail, '__transactionId', { value: 'txn-read', enumerable: false });
    },
    async validateConfig() {
      calls.push('validate');
      if (failOn === 'validate') throw Object.assign(new Error('nope'), { upstream: { status: 403, transactionId: 'txn-403' } });
      state = 'validating';
      reads = 0;
    },
    async approveConfig(_p, _c, comment) {
      calls.push(`approve:${comment}`);
      state = 'approved';
    },
    async deployConfig() {
      calls.push('deploy');
      state = 'deploying';
      reads = 0;
    }
  };
}

function memoryStore() {
  let data = {};
  return {
    getDeployments: async () => structuredClone(data),
    updateDeployments: async (fn) => (data = await fn(structuredClone(data)))
  };
}

/** Run the pipeline with manual timers: each `step()` fires the pending tick. */
function harness(projects, store = memoryStore()) {
  const pending = [];
  const stages = [];
  let clock = T0;
  const pipeline = createDeployPipeline({
    projects,
    store,
    now: () => clock,
    setTimer: (fn, ms) => (pending.push({ fn, ms }), pending.length),
    clearTimer: () => {},
    onStage: (r, prev) => stages.push(`${prev}→${r.stage}`)
  });
  return {
    pipeline,
    stages,
    pending,
    store,
    async step() {
      const next = pending.shift();
      clock += next.ms;
      await next.fn();
      await new Promise((r) => setImmediate(r));
    }
  };
}

test('pipeline: validate → approve → deploy → deployed, one action per tick, each stage recorded', async () => {
  const projects = fakeProjects();
  const h = harness(projects);
  const first = await h.pipeline.start({ projectId: 'p1', configId: 'c1', projectName: 'web-dev', consoleUrl: 'u', actor: { name: 'Maya' } });
  assert.equal(first.stage, 'validating');
  assert.deepEqual(projects.calls, ['validate']);
  for (let i = 0; i < 10 && h.pending.length; i++) await h.step();
  assert.deepEqual(projects.calls, ['validate', 'approve:Approved by one click deploy for web-dev', 'deploy']);
  assert.deepEqual(h.stages, ['validating→approving', 'approving→deploying', 'deploying→deployed']);
  const done = await h.pipeline.get('p1');
  assert.equal(done.stage, 'deployed');
  assert.equal(h.pending.length, 0, 'nothing polls after it finishes');
});

test('pipeline: a refused validate fails at once with the transaction ID', async () => {
  const h = harness(fakeProjects({ failOn: 'validate' }));
  const r = await h.pipeline.start({ projectId: 'p1', configId: 'c1', projectName: 'web-dev', consoleUrl: 'u', actor: {} });
  assert.equal(r.stage, 'failed');
  assert.match(r.reason, /couldn't start validation\. IBM Cloud didn't allow Workplane to do this\. It needs the Editor role on IBM Cloud Projects in its resource group/);
  assert.equal(r.transactionId, 'txn-403');
  assert.equal(r.failedStage, 'validating');
  assert.match(deployStageActivity(r), /failed: .*transaction ID txn-403/);
});

test('pipeline: validation failure keeps the reason, job ID and read transaction ID', async () => {
  const h = harness(fakeProjects({ failState: 'validating_failed' }));
  await h.pipeline.start({ projectId: 'p1', configId: 'c1', projectName: 'web-dev', consoleUrl: 'u', actor: {} });
  while (h.pending.length) await h.step();
  const r = await h.pipeline.get('p1');
  assert.equal(r.stage, 'failed');
  assert.equal(r.reason, 'Plan failed');
  assert.equal(r.jobId, 'job-9');
  assert.equal(r.transactionId, 'txn-read');
  assert.deepEqual(h.stages, ['validating→failed']);
});

test('pipeline: deploy failure and a read error that backs off', async () => {
  const h = harness(fakeProjects({ failState: 'deploying_failed' }));
  await h.pipeline.start({ projectId: 'p1', configId: 'c1', projectName: 'web-dev', consoleUrl: 'u', actor: {} });
  while (h.pending.length) await h.step();
  const r = await h.pipeline.get('p1');
  assert.equal(r.stage, 'failed');
  assert.equal(r.failedStage, 'deploying');

  let n = 0;
  const flaky = { ...fakeProjects(), getConfigDetail: async () => { n += 1; throw Object.assign(new Error('503'), { upstream: { status: 503 } }); }, validateConfig: async () => {} };
  const h2 = harness(flaky);
  await h2.pipeline.start({ projectId: 'p2', configId: 'c2', projectName: 'x', consoleUrl: 'u', actor: {} });
  assert.equal(h2.pending[0].ms, 15_000, 'a failed read waits longer each time');
  await h2.step();
  assert.equal(h2.pending[0].ms, 20_000);
  assert.equal((await h2.pipeline.get('p2')).stage, 'validating', 'a read error is not a failure');
  const gone = harness({ ...flaky, getConfigDetail: async () => { throw Object.assign(new Error('404'), { upstream: { status: 404, transactionId: 't404' } }); } });
  const g = await gone.pipeline.start({ projectId: 'p3', configId: 'c3', projectName: 'x', consoleUrl: 'u', actor: {} });
  assert.equal(g.stage, 'failed');
  assert.ok(n >= 2);
});

test('pipeline: a new process carries on from the saved record (restart or scale to zero)', async () => {
  const projects = fakeProjects();
  const store = memoryStore();
  const h1 = harness(projects, store);
  await h1.pipeline.start({ projectId: 'p1', configId: 'c1', projectName: 'web-dev', consoleUrl: 'u', actor: {} });
  // The first process goes away with a tick pending; a second one resumes from the store.
  const h2 = harness(projects, store);
  await h2.pipeline.resumeDue();
  assert.equal(h2.pending.length, 1);
  while (h2.pending.length) await h2.step();
  assert.equal((await h2.pipeline.get('p1')).stage, 'deployed');
  assert.deepEqual(projects.calls.filter((c) => c === 'validate'), ['validate'], 'validate is sent once');
});

test('withDeployment and publicDeployment: the tile shows the stage, never the actor', () => {
  const p = { id: 'p1', name: 'web-dev', status: 'draft', statusLabel: 'Draft', statusTone: 'neutral' };
  const running = withDeployment(p, rec({ actor: { email: 'maya@team.example' }, updatedAt: 'x' }));
  assert.equal(running.statusLabel, 'Validating…');
  assert.equal(running.deployment.active, true);
  assert.equal(JSON.stringify(running).includes('maya@'), false);
  const failed = withDeployment(p, rec({ stage: 'failed', reason: 'Plan failed', transactionId: 't1' }));
  assert.equal(failed.statusTone, 'red');
  assert.equal(failed.deployment.transactionId, 't1');
  const deployed = withDeployment({ ...p, status: 'deployed', statusLabel: 'Deployed', statusTone: 'green' }, rec({ stage: 'deployed' }));
  assert.equal(deployed.statusLabel, 'Deployed', "IBM Cloud's own state speaks once deployed");
  assert.equal(publicDeployment(null), null);
});

test('copy: honest words at every stage; drafts say how to finish', () => {
  const at = (stage, extra = {}) => ({ name: 'web-dev', deployment: { stage, ...extra } });
  assert.equal(deployCopy({ name: 'x' }), null);
  assert.equal(deployCopy(at('validating')).toast, 'Started validation for web-dev. Its tile shows progress.');
  for (const s of ['validating', 'approving', 'deploying']) assert.doesNotMatch(deployCopy(at(s)).summary + deployCopy(at(s)).toast, /\bdeployed\b|\bdone\b/i, `${s} never claims done`);
  assert.equal(deployCopy(at('deployed')).toast, 'web-dev is deployed.');
  const f = deployCopy(at('failed', { reason: 'Plan failed', transactionId: 't1', jobId: 'j1' }));
  assert.equal(f.tone, 'red');
  assert.equal(f.ids, 'Transaction ID t1 · Job ID j1');
  assert.match(f.toast, /didn't deploy: Plan failed/);
  assert.match(DRAFT_NEXT_STEP, /^Draft — choose Deploy here: Workplane validates, approves and deploys it\.$/);
  assert.equal(deployActive(at('deploying', { active: true })), true);
  assert.deepEqual(deploySteps(at('approving')).map((s) => s.state), ['done', 'current', 'todo', 'todo']);
  assert.deepEqual(deploySteps(at('failed', { failedStage: 'deploying' })).map((s) => s.state), ['done', 'done', 'failed', 'todo']);
  assert.deepEqual(deploySteps(at('deployed')).map((s) => s.state), ['done', 'done', 'done', 'done']);
});

test('Projects service: validate, approve and deploy call the documented endpoints; polls skip the cache', async () => {
  const seen = [];
  const fetchImpl = async (url, opts = {}) => {
    seen.push({ url, method: opts.method || 'GET', body: opts.body, fresh: opts.ibmFresh === true });
    return new Response(JSON.stringify({ id: 'c1', state: 'validating' }), { status: 200, headers: { 'Content-Type': 'application/json', 'transaction-id': 'txn-1' } });
  };
  const svc = createProjectsService({ projectsApiUrl: 'https://projects.api.cloud.ibm.com', demoMode: false }, { iamClient: { isConfigured: () => true, getAccessToken: async () => 'tok' }, fetchImpl });
  const d = await svc.getConfigDetail('p1', 'c1');
  assert.equal(d.__transactionId, 'txn-1');
  await svc.validateConfig('p1', 'c1');
  await svc.approveConfig('p1', 'c1', 'ok');
  await svc.deployConfig('p1', 'c1');
  assert.deepEqual(seen.map((s) => `${s.method} ${s.url.replace('https://projects.api.cloud.ibm.com', '')}`), [
    'GET /v1/projects/p1/configs/c1',
    'POST /v1/projects/p1/configs/c1/validate',
    'POST /v1/projects/p1/configs/c1/approve',
    'POST /v1/projects/p1/configs/c1/deploy'
  ]);
  assert.equal(seen[0].fresh, true);
  assert.deepEqual(JSON.parse(seen[2].body), { comment: 'ok' });
});

test('classify: validating and deploying configs never show as Draft', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('/configs?')) return new Response(JSON.stringify({ configs: [{ id: 'c1', state: 'deploying' }] }), { status: 200 });
    return new Response(JSON.stringify({ projects: [{ id: 'p1', resource_group_id: 'rg-team', definition: { name: 'web-dev' } }] }), { status: 200 });
  };
  const svc = createProjectsService({ projectsApiUrl: 'https://p', demoMode: false, resourceGroupId: 'rg-team' }, { iamClient: { isConfigured: () => true, getAccessToken: async () => 't' }, fetchImpl });
  const [p] = await svc.listProjects();
  assert.equal(p.statusLabel, 'Deploying…');
});

const ADMIN = 'admin@team.example';
const ONE_CLICK = { id: 'starter', name: 'starter', label: 'Starter', flavor: 'Quickstart', variables: [{ key: 'prefix', default: 'dev' }, { key: 'resource_group_name', default: '' }], team: { oneClick: true } };
const NEEDS_INPUTS = { id: 'big', name: 'big', label: 'Big', flavor: 'Standard', variables: [{ key: 'prefix', required: true }] };

async function withDemo(fn) {
  const srv = await startServer({ ...PROD_ENV, DEMO_MODE: 'true' }, { iamService: fakeIamService(), deployDelayMs: () => 60_000 });
  const call = async (pathname, { method = 'GET', body } = {}) => {
    const res = await fetch(`${srv.baseUrl}${pathname}`, { method, headers: { Cookie: srv.cookieFor(ADMIN, 'admin'), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  try {
    await srv.store.updateConfig({ teamCatalogDAs: [ONE_CLICK, NEEDS_INPUTS] });
    await fn({ srv, call });
  } finally {
    await srv.close();
  }
}

test('server (demo): one click deploy starts validation; a draft stays a draft; templates that need inputs are refused', async () => {
  await withDemo(async ({ srv, call }) => {
    const one = await call('/api/projects', { method: 'POST', body: { name: 'starter-dev', offeringId: 'starter', flavorName: 'Quickstart', inputs: {}, deploy: true } });
    assert.equal(one.status, 201, JSON.stringify(one.data));
    assert.equal(one.data.project.deployment.stage, 'validating');
    assert.equal(one.data.project.statusLabel, 'Validating…');

    const draft = await call('/api/projects', { method: 'POST', body: { name: 'starter-draft', offeringId: 'starter', inputs: {} } });
    assert.equal(draft.status, 201);
    assert.equal(draft.data.project.deployment, undefined);
    assert.equal(draft.data.project.statusLabel, 'Draft');

    const refused = await call('/api/projects', { method: 'POST', body: { name: 'big-dev', offeringId: 'big', inputs: {}, deploy: true } });
    assert.equal(refused.status, 400);
    assert.match(refused.data.error, /isn't set up for one click deploy/);

    const audit = JSON.stringify(await srv.store.getAuditLog(20));
    assert.match(audit, /Started project starter-dev from Starter \(Quickstart\) one click deploy/);
    assert.match(audit, /Started project starter-draft from Starter \(Quickstart\) as a draft/);
  });
});

test('server (demo): a draft deploys from Workplane (owner or Admin only); members never need Projects Editor', async () => {
  await withDemo(async ({ srv, call }) => {
    const draft = await call('/api/projects', { method: 'POST', body: { name: 'starter-later', offeringId: 'starter', inputs: {} } });
    assert.equal(draft.status, 201);
    const id = draft.data.project.id;

    // Someone else on the team (a member who didn't start it) is refused.
    const res = await fetch(`${srv.baseUrl}/api/projects/${encodeURIComponent(id)}/deploy`, { method: 'POST', headers: { Cookie: srv.cookieFor('someone@team.example', 'member'), 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 403);
    assert.match((await res.json()).error, /owner, or an Admin/);

    const dep = await call(`/api/projects/${encodeURIComponent(id)}/deploy`, { method: 'POST', body: {} });
    assert.equal(dep.status, 200, JSON.stringify(dep.data));
    assert.equal(dep.data.project.deployment.stage, 'validating');
    const again = await call(`/api/projects/${encodeURIComponent(id)}/deploy`, { method: 'POST', body: {} });
    assert.equal(again.status, 409);
    assert.match(again.data.error, /already being deployed/);
    const missing = await call('/api/projects/nope/deploy', { method: 'POST', body: {} });
    assert.equal(missing.status, 404);
    assert.match(JSON.stringify(await srv.store.getAuditLog(20)), /started deploying project starter-later from Workplane/i);
  });
});

test('copy: nothing tells members to validate or deploy in IBM Cloud Projects', async () => {
  const pipeline = await fs.readFile(new URL('../src/services/deployPipeline.js', import.meta.url), 'utf8');
  const tile = await fs.readFile(new URL('../public/projectTile.js', import.meta.url), 'utf8');
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  // (app.js still tells Admins to Validate and Deploy Workplane's own configuration, which only Admins can.)
  for (const src of [pipeline, tile]) assert.doesNotMatch(src, /(Validate and Deploy|Try Validate|Finish (?:it |them )?in IBM Cloud Projects|finish in IBM Cloud Projects)/);
  // Only Admins-only templates (no team resource group input) are finished in IBM Cloud Projects, by an Admin.
  assert.doesNotMatch(js.replaceAll('Finish in IBM Cloud Projects: deploy with your own access', ''), /(Finish in IBM Cloud Projects|Configure in IBM Cloud)/);
  assert.match(js, /\/api\/projects\/\$\{encodeURIComponent\(projectId\)\}\/deploy/);
});

test('app.js: Deploy sends deploy:true, says "Started validation", and drafts say how to finish', async () => {
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const oneClick = js.slice(js.indexOf('function oneClickPayload'), js.indexOf('function deployConfirmBox'));
  assert.match(oneClick, /deploy: true/);
  assert.doesNotMatch(oneClick, /`Deploying \$\{/, 'no "Deploying X" toast before IBM Cloud starts');
  assert.doesNotMatch(oneClick, /statusLabel: 'Deploying…'/);
  assert.match(js, /Created draft "\$\{resp\.project\.name\}"/);
  assert.match(js, /function watchDeploys\(/);
});

test('createProject: returns the config ID, adds the deploy trusted profile when set; refusals carry IBM Cloud\'s words', async () => {
  const posts = [];
  const fetchImpl = async (url, opts = {}) => {
    posts.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    if (url.endsWith('/validate')) return new Response(JSON.stringify({ errors: [{ message: 'The authorization  method is not set.' }] }), { status: 400, headers: { 'transaction-id': 'txn-v' } });
    if (url.endsWith('/configs')) return new Response(JSON.stringify({ id: 'cfg-1' }), { status: 201 });
    return new Response(JSON.stringify({ id: 'p1', crn: 'crn:p1', definition: { name: 'web-dev' } }), { status: 201 });
  };
  const svc = createProjectsService({ projectsApiUrl: 'https://p', demoMode: false, resourceGroupName: 'team-rg', projectDeployTrustedProfileId: 'Profile-deploy', teamName: 'Team' }, { iamClient: { isConfigured: () => true, getAccessToken: async () => 't' }, fetchImpl });
  const created = await svc.createProject({ name: 'web-dev', catalogId: 'cat', offeringId: 'off', versionLocator: 'cat.v1', inputs: {} });
  assert.equal(created.configId, 'cfg-1');
  assert.equal(created.statusLabel, 'Draft');
  // The project joins the deploy profile's trust (by CRN) before the configuration names the profile.
  assert.equal(posts[1].url, 'https://iam.cloud.ibm.com/v1/profiles/Profile-deploy/identities/crn');
  assert.deepEqual({ identifier: posts[1].body.identifier, type: posts[1].body.type }, { identifier: 'crn:p1', type: 'crn' });
  assert.deepEqual(posts[2].body.definition.authorizations, { method: 'trusted_profile', trusted_profile_id: 'Profile-deploy' });
  assert.equal(posts[0].body.definition.auto_deploy, false);
  const h = harness({ ...svc, getConfigDetail: async () => ({ state: 'draft' }) });
  const r = await h.pipeline.start({ projectId: 'p1', configId: 'cfg-1', projectName: 'web-dev', consoleUrl: 'u', actor: {} });
  assert.equal(r.stage, 'failed');
  assert.match(r.reason, /^IBM Cloud Projects couldn't start validation\. IBM Cloud said: The authorization method is not set\. One click deploy needs Workplane's deploy profile on this configuration/);
  assert.doesNotMatch(r.reason, /API key/i, 'never suggests an API key');
  assert.equal(r.transactionId, 'txn-v');
});

test('review fixes: a fixed project drops the failed overlay; a missing deploy authorization says how to finish', async () => {
  const failed = rec({ stage: 'failed', reason: 'Validation failed.' });
  for (const status of ['deployed', 'validating', 'deploying']) {
    const p = withDeployment({ id: 'p1', status, statusLabel: 'Live', statusTone: 'green' }, failed);
    assert.equal(p.deployment, undefined, `${status}: IBM's live state wins`);
    assert.equal(p.statusLabel, 'Live');
  }
  assert.equal(withDeployment({ id: 'p1', status: 'draft' }, failed).statusLabel, 'Deploy failed', 'still a draft: the failure stays');
  assert.equal(withDeployment({ id: 'p1', status: 'validating_failed' }, failed).statusLabel, 'Deploy failed');
  // A draft with an IBM attention item (validate refused) keeps the failure, its reason and IDs.
  const attention = withDeployment({ id: 'p1', status: 'needs_attention', statusLabel: 'Needs attention', statusTone: 'yellow' }, rec({ stage: 'failed', reason: 'No auth.', transactionId: 't9' }));
  assert.equal(attention.statusLabel, 'Deploy failed');
  assert.equal(attention.deployment.reason, 'No auth.');
  assert.equal(attention.deployment.transactionId, 't9');

  const { AUTH_HINT, withAuthHint } = await import('../src/services/deployPipeline.js');
  assert.match(withAuthHint('The authorization method is not set.'), /set Workplane's deploy profile on this configuration|sets Workplane's deploy profile on this configuration/);
  assert.doesNotMatch(AUTH_HINT, /API key/i);
  assert.match(AUTH_HINT, /One Click Deploy Profile/, 'says how to turn on automatic deploy authorization');
  assert.match(withAuthHint('You are not authorized to create this resource.', true), /Deploys access group/, 'with the deploy profile set, says how to widen its access');
  assert.equal(withAuthHint('Plan failed'), 'Plan failed');
  // No deploy authorization on the config: a validation failure carries the hint.
  const h = harness(fakeProjects({ failState: 'validating_failed' }));
  await h.pipeline.start({ projectId: 'p1', configId: 'c1', projectName: 'web-dev', consoleUrl: 'u', actor: {}, authorized: false });
  while (h.pending.length) await h.step();
  assert.equal((await h.pipeline.get('p1')).reason, `Plan failed ${AUTH_HINT}`);
  // With one set, IBM's reason stands alone.
  const h2 = harness(fakeProjects({ failState: 'validating_failed' }));
  await h2.pipeline.start({ projectId: 'p1', configId: 'c1', projectName: 'web-dev', consoleUrl: 'u', actor: {}, authorized: true });
  while (h2.pending.length) await h2.step();
  assert.equal((await h2.pipeline.get('p1')).reason, 'Plan failed');
});

test('deploy trust: a refusal to add the project is logged and the configuration is still created; no profile, no IAM call', async () => {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push(url);
    if (url.includes('/identities/crn')) return new Response(JSON.stringify({ errors: [{ message: 'Forbidden' }] }), { status: 403 });
    if (url.endsWith('/configs')) return new Response(JSON.stringify({ id: 'cfg-1' }), { status: 201 });
    return new Response(JSON.stringify({ id: 'p1', crn: 'crn:p1', definition: { name: 'web-dev' } }), { status: 201 });
  };
  const iamClient = { isConfigured: () => true, getAccessToken: async () => 't' };
  const origError = console.error;
  console.error = () => {};
  try {
    const svc = createProjectsService({ projectsApiUrl: 'https://p', iamUrl: 'https://iam.test', demoMode: false, resourceGroupName: 'team-rg', projectDeployTrustedProfileId: 'Profile-deploy', teamName: 'Team' }, { iamClient, fetchImpl });
    const created = await svc.createProject({ name: 'web-dev', catalogId: 'cat', offeringId: 'off', versionLocator: 'cat.v1', inputs: {} });
    assert.equal(created.configId, 'cfg-1');
    assert.ok(calls.includes('https://iam.test/v1/profiles/Profile-deploy/identities/crn'));
  } finally {
    console.error = origError;
  }
  calls.length = 0;
  const plain = createProjectsService({ projectsApiUrl: 'https://p', demoMode: false, resourceGroupName: 'team-rg', teamName: 'Team' }, { iamClient, fetchImpl });
  await plain.createProject({ name: 'web-dev', catalogId: 'cat', offeringId: 'off', versionLocator: 'cat.v1', inputs: {} });
  assert.ok(!calls.some((u) => u.includes('/identities/')), 'no deploy profile: no trust call');
});
