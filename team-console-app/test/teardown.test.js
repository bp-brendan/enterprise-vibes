// The hourly self-destruct job, hour by hour, with the real Projects service against the fake IBM Cloud. The rule under
// test: what's uncertain is never undeployed and never called torn down; it waits, then an Admin hears.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { EXPIRES_TAG, TEARDOWN_ASKED_TAG, TEARDOWN_FAILED_TAG, TEARDOWN_TXN_TAG, TORN_DOWN_TAG, parseExpiry, selfDestructFromTags, selfDestructPulseBlocks } from '../src/ephemeral.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { runTeardown } from '../src/teardown.js';
import { createFakeIbmCloud } from './fakes/ibmCloud.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const T0 = Date.parse('2026-12-14T10:07:00Z');
const HOUR = 3600_000;
const ENV = { RESOURCE_GROUP_NAME: 'team-rg', RESOURCE_GROUP_ID: 'a'.repeat(32), PROJECT_DEPLOY_TRUSTED_PROFILE_ID: 'Profile-deploy', EPHEMERAL_TEARDOWN_MODE: 'on' };
const VERSION = 'cat-1.ver-1';

/** One deployed sandbox whose timer ran out at 10:00, and an hourly job starting at 10:07. */
async function sandbox({ cloudOptions = {}, names = ['web-dev'], mode = 'on' } = {}) {
  const versions = cloudOptions.versions || { [VERSION]: { inputs: ['region'] } };
  const cloud = createFakeIbmCloud({ groups: { 'team-rg': 'a'.repeat(32) }, ...cloudOptions, versions });
  const config = loadConfig({ DEMO_MODE: 'false', STORAGE_MODE: 'local', ...ENV, EPHEMERAL_TEARDOWN_MODE: mode });
  // Each pass is a new process, so it gets its own service (and caches).
  const service = () => createProjectsService(config, { iamClient: cloud.iamClient, fetchImpl: cloud.fetch, sleep: async () => {} });
  const svc = service();
  const all = [];
  for (const name of names) {
    const { id, crn, configId } = await svc.createProject({ name, catalogId: 'cat-1', offeringId: 'off-1', versionLocator: VERSION, offeringName: 'Starter' });
    const c = cloud.projects.get(id).configs.get(configId);
    cloud.deployInConsole(c);
    await svc.attachTags(id, [`${EXPIRES_TAG}:2026-12-14T10:00Z`], { crn });
    all.push({ id, crn, c });
  }
  const t = { cloud, config, svc, versions, all, ...all[0], hours: 0, logs: [] };
  t.tags = (p = t) => cloud.tags.get(p.crn) || [];
  t.has = (name, p = t) => t.tags(p).filter((x) => x.startsWith(`${name}:`));
  t.untag = (name) => cloud.tags.set(t.crn, t.tags().filter((x) => !x.startsWith(`${name}:`)));
  t.retime = (iso) => { t.untag(EXPIRES_TAG); if (iso) cloud.tags.get(t.crn).push(`${EXPIRES_TAG}:${iso.toLowerCase()}`); };
  t.asks = (p = t) => cloud.calls.filter((x) => x.method === 'POST' && x.path === `/v1/projects/${p.id}/configs/${p.c.id}/undeploy`).length;
  t.job = (at = T0 + t.hours * HOUR) => runTeardown({ config, projectsService: service(), now: () => new Date(at), log: (o) => t.logs.push(o) });
  /** The job runs, then the hour goes by. */
  t.hour = async () => {
    const s = await t.job();
    t.hours += 1;
    cloud.finish();
    return s;
  };
  /** Do `fn` just before the nth IBM Cloud call that matches ('down' makes that call fail). */
  t.at = (match, fn, n = 1) => {
    let seen = 0;
    cloud.hooks.before = (call) => (match(call) && (seen += 1) === n ? fn() : undefined);
  };
  return t;
}
const tagWrite = (c) => c.method === 'POST' && c.path === '/v3/tags/attach';
const tagRead = (c) => c.method === 'GET' && c.path === '/v3/tags';
const configRead = (c) => c.method === 'GET' && /\/configs\/[^/]+$/.test(c.path);
const undeployCall = (c) => c.path.endsWith('/undeploy');

test('an ordinary run: undeployed once, then tagged and untrusted; others are never touched', async () => {
  const t = await sandbox({ names: ['web-dev', 'later-dev', 'kept-dev'] });
  const [, later, kept] = t.all;
  t.cloud.tags.set(later.crn, [`${EXPIRES_TAG}:2026-12-20t10:00z`]);
  t.cloud.tags.set(kept.crn, ['env:prod']);
  assert.equal((await t.hour()).undeployRequested, 1);
  assert.equal((await t.hour()).tornDown, 1);
  for (let i = 0; i < 4; i += 1) await t.hour();
  assert.deepEqual([t.asks(), t.asks(later), t.asks(kept)], [1, 0, 0]);
  assert.deepEqual([t.has(TORN_DOWN_TAG).length, t.has(TEARDOWN_FAILED_TAG).length], [1, 0]);
  assert.deepEqual([...t.cloud.trust].includes(t.crn), false);
  assert.equal(t.cloud.trust.size, 2, 'the others keep their trust');
  assert.ok(!JSON.stringify(t.logs).includes('@'), 'logs carry no emails');
});

test('warn-only changes nothing, and off does not even list projects', async () => {
  const t = await sandbox({ mode: 'warn-only' });
  const before = t.cloud.calls.filter((c) => c.method !== 'GET').length;
  assert.equal((await t.hour()).expired, 1);
  assert.equal(t.cloud.calls.filter((c) => c.method !== 'GET').length, before);
  let listed = false;
  await runTeardown({ config: { ephemeralTeardownMode: 'off' }, projectsService: { listProjects: async () => ((listed = true), []) }, log: () => {} });
  assert.equal(listed, false);
});

test('Extend while the job is running: whenever it lands before the undeploy, nothing is undeployed', async () => {
  const moments = {
    'after the projects were listed': [configRead, 1],
    'while the configuration is read': [configRead, 2],
    'just before the request is remembered': [tagWrite, 1],
    'just before the undeploy': [tagRead, 4]
  };
  for (const [when, [match, n]] of Object.entries(moments)) {
    for (const iso of ['2026-12-15T10:00Z', '']) {
      const t = await sandbox();
      let acted = false;
      t.at(match, () => { acted = true; t.retime(iso); }, n);
      const s = await t.hour();
      assert.ok(acted, `${when}: the test reached that moment`);
      assert.equal(t.asks(), 0, `${when}, ${iso ? 'extended' : 'timer removed'}`);
      assert.deepEqual([s.undeployRequested, s.tornDown, s.failed], [0, 0, 0]);
      for (let i = 0; i < 3; i += 1) await t.hour();
      assert.equal(t.c.state, 'deployed');
      assert.deepEqual([...t.has(TORN_DOWN_TAG), ...t.has(TEARDOWN_FAILED_TAG), ...t.has(TEARDOWN_ASKED_TAG)], []);
    }
  }
});

test('a timer that cannot be read stops the undeploy, and the next pass goes on as usual', async () => {
  for (const n of [2, 3, 4]) {
    const t = await sandbox();
    t.at(tagRead, () => 'down', n);
    const s = await t.hour();
    assert.deepEqual([t.asks(), s.undeployRequested, s.waiting], [0, 0, 1], `tag read ${n}`);
    await t.hour();
    await t.hour();
    assert.deepEqual([t.asks(), t.has(TORN_DOWN_TAG).length, t.has(TEARDOWN_FAILED_TAG).length], [1, 1, 0]);
  }
});

test('Extend right as a project is tagged torn down takes the tag off again and keeps the trust', async () => {
  const t = await sandbox();
  await t.hour();
  t.at(tagWrite, () => t.retime('2026-12-16T10:00Z'));
  assert.equal((await t.hour()).tornDown, 0);
  assert.deepEqual(t.has(TORN_DOWN_TAG), []);
  assert.ok(t.cloud.trust.has(t.crn));
});

test('deployed again within the hour, then edited or failing validation: never torn down, never undeployed again, reported', async () => {
  for (const state of ['draft', 'validating_failed', 'validated', 'deployed']) {
    const t = await sandbox();
    await t.hour();
    t.cloud.deployInConsole(t.c); // straight in IBM Cloud Projects: the expired timer is still there
    t.c.state = state;
    const s = await t.hour();
    for (let i = 0; i < 4; i += 1) await t.hour();
    assert.equal(t.asks(), 1, `${state}: the new deploy isn't the job's to remove`);
    assert.equal(t.has(TORN_DOWN_TAG).length, 0, state);
    assert.deepEqual([s.failed, t.has(TEARDOWN_FAILED_TAG).length], [1, 1], 'an Admin hears, once');
    assert.equal(t.c.deployed, true);
  }
});

test('deployed again in IBM Cloud Projects after it was torn down: the label goes and an Admin hears', async () => {
  for (const state of ['deployed', 'draft', 'validating_failed']) {
    const t = await sandbox();
    await t.hour();
    await t.hour();
    assert.equal(t.has(TORN_DOWN_TAG).length, 1);
    t.cloud.deployInConsole(t.c);
    t.c.state = state;
    for (let i = 0; i < 3; i += 1) await t.hour();
    assert.deepEqual([t.has(TORN_DOWN_TAG).length, t.has(TEARDOWN_FAILED_TAG).length, t.asks()], [0, 1, 1], state);
    // The Admin decides it should go after all.
    t.untag(TEARDOWN_FAILED_TAG);
    for (let i = 0; i < 3; i += 1) await t.hour();
    assert.deepEqual([t.has(TORN_DOWN_TAG).length, t.asks(), t.c.deployed], [1, 2, false]);
  }
});

test('an undeploy from before proves nothing: deployed, undeployed by hand, deployed again, then the timer runs out', async () => {
  const t = await sandbox();
  await t.svc.undeployConfig(t.id, t.c.id);
  t.cloud.finish();
  t.cloud.deployInConsole(t.c);
  t.c.state = 'draft';
  const before = t.asks();
  await t.hour();
  assert.equal(t.has(TORN_DOWN_TAG).length, 0);
  assert.equal(t.asks(), before + 1);
  await t.hour();
  assert.equal(t.has(TORN_DOWN_TAG).length, 1);
});

test('an unreadable configuration is never taken for empty, before or after asking', async () => {
  const unreadable = {
    'one configuration': (c) => configRead(c),
    'the list': (c) => c.method === 'GET' && c.path.endsWith('/configs')
  };
  for (const [what, match] of Object.entries(unreadable)) {
    for (const asked of [false, true]) {
      const t = await sandbox();
      if (asked) await t.hour();
      t.c.state = 'draft'; // all the summary says is "draft"
      t.cloud.hooks.before = (c) => (match(c) ? 'down' : undefined);
      for (let i = 0; i < 4; i += 1) assert.equal((await t.hour()).waiting, 1, `${what}, asked: ${asked}`);
      assert.deepEqual([t.asks(), t.has(TORN_DOWN_TAG).length, t.has(TEARDOWN_FAILED_TAG).length], [asked ? 1 : 0, 0, 0]);
      // Waiting isn't silent: Status pulse reports a timer that ran out three hours ago.
      const [block] = selfDestructPulseBlocks({ projects: [{ id: t.id, name: 'web-dev', selfDestruct: selfDestructFromTags(t.tags()) }], mode: 'on', now: new Date(T0 + 4 * HOUR) });
      assert.equal(block.badge, 'Teardown failed');
      t.cloud.hooks.before = null;
      await t.hour();
      await t.hour();
      assert.deepEqual([t.asks(), t.has(TORN_DOWN_TAG).length], [1, 1]);
    }
  }
  // A second configuration that can't be read holds up the whole project.
  const t = await sandbox();
  const second = { ...structuredClone(t.c), id: 'cfg-second', state: 'draft', deployed: false };
  t.cloud.projects.get(t.id).configs.set(second.id, second);
  t.cloud.hooks.before = (c) => (configRead(c) && c.path.endsWith('cfg-second') ? 'down' : undefined);
  await t.hour();
  assert.equal(t.asks(), 0);
});

test('a list answer without its list is not "no configurations"', async () => {
  const t = await sandbox();
  const svc = createProjectsService(t.config, { iamClient: t.cloud.iamClient, fetchImpl: async (url, o) => (/\/configs\?/.test(url) ? new Response('{}', { status: 200 }) : t.cloud.fetch(url, o)) });
  const s = await runTeardown({ config: t.config, projectsService: svc, now: () => new Date(T0), log: () => {} });
  assert.deepEqual([s.waiting, s.tornDown, t.has(TORN_DOWN_TAG).length], [1, 0, 0]);
});

test('two overlapping jobs: one undeploy that counts, no false failure, one torn-down tag', async () => {
  const t = await sandbox();
  // The second starts in the middle of the first, right before its undeploy, and again right after it.
  let inner = null;
  t.at(undeployCall, async () => { t.cloud.hooks.before = null; inner = await t.job(T0 + 60_000); });
  const outer = await t.job();
  assert.deepEqual([outer.failed, inner.failed, outer.tornDown, inner.tornDown], [0, 0, 0, 0]);
  assert.equal((await t.job(T0 + 120_000)).failed, 0, 'asked a minute ago is not overdue');
  assert.equal(t.asks(), 1);
  t.cloud.finish();
  t.hours = 1;
  const both = await Promise.all([t.job(), t.job()]);
  assert.equal(both.reduce((n, s) => n + s.failed, 0), 0);
  assert.equal(t.has(TORN_DOWN_TAG).length, 1);
  // Started at the very same moment: both may ask, for the same undeploy.
  const same = await sandbox();
  await Promise.all([same.job(), same.job()]);
  same.cloud.finish();
  same.hours = 1;
  for (let i = 0; i < 3; i += 1) await same.hour();
  assert.deepEqual([same.has(TORN_DOWN_TAG).length, same.has(TEARDOWN_FAILED_TAG).length, same.c.deployed], [1, 0, false]);
});

test('what IBM Cloud says after an undeploy, as seen live: the deploy record is gone, and that is torn down, not redeployed', async () => {
  const t = await sandbox();
  const before = (await t.svc.readTeardownConfigs(t.id))[0];
  assert.ok(before.deployRun && before.deployedVersion);
  await t.hour();
  const after = (await t.svc.readTeardownConfigs(t.id))[0];
  assert.deepEqual([after.state, after.deployRun, after.deployedVersion, after.heldState, after.lastUndeploy], ['approved', '', false, '', 'succeeded']);
  assert.match(after.undeployRun, /^\.ACTIVITY\./);
  assert.deepEqual([(await t.hour()).tornDown, t.has(TORN_DOWN_TAG).length, t.has(TEARDOWN_FAILED_TAG).length], [1, 1, 0]);
  for (let i = 0; i < 3; i += 1) await t.hour();
  assert.deepEqual([t.has(TORN_DOWN_TAG).length, t.has(TEARDOWN_FAILED_TAG).length, t.asks()], [1, 0, 1], 'outputs that are still listed make nobody think it is live');
  const [p] = await t.svc.listProjects();
  assert.deepEqual([p.status, p.statusLabel, p.outputs], ['undeployed', 'Undeployed', []]);
});

test('undeployed by hand before its timer runs out: torn down without asking', async () => {
  const t = await sandbox();
  await t.svc.undeployConfig(t.id, t.c.id);
  t.cloud.finish();
  const asks = t.asks();
  assert.equal((await t.hour()).tornDown, 1);
  assert.equal(t.asks(), asks);
});

test('a 409 means busy, never "already undeployed": wait, then ask again', async () => {
  const t = await sandbox();
  t.c.schematicsBusy = true;
  for (let i = 0; i < 3; i += 1) assert.equal((await t.hour()).waiting, 1);
  assert.deepEqual([t.has(TORN_DOWN_TAG).length, t.has(TEARDOWN_FAILED_TAG).length, t.has(TEARDOWN_ASKED_TAG).length, t.c.deployed], [0, 0, 0, true]);
  assert.deepEqual(await t.svc.undeployConfig(t.id, t.c.id), { busy: true });
  t.c.schematicsBusy = false;
  await t.hour();
  await t.hour();
  assert.deepEqual([t.has(TORN_DOWN_TAG).length, t.c.deployed], [1, false]);
});

test('deleted projects come off the trust Workplane added; new ones, live ones and what someone added by hand stay', async () => {
  const t = await sandbox({ names: ['gone-dev', 'live-dev', 'new-dev', 'hand-dev'] });
  const [gone, live, fresh, hand] = t.all;
  t.cloud.trustNotes.set(hand.crn, 'Added by the platform team');
  const late = t.cloud.projects.get(fresh.id);
  for (const p of [gone, fresh, hand]) t.cloud.projects.delete(p.id);
  // One that was created this moment: trusted already, listed only a little later.
  const svc = createProjectsService(t.config, { iamClient: t.cloud.iamClient, fetchImpl: t.cloud.fetch, sleep: async () => { t.cloud.projects.set(fresh.id, late); } });
  assert.equal(await svc.pruneDeployTrust(), 1);
  assert.deepEqual([...t.cloud.trust].sort(), [live.crn, fresh.crn, hand.crn].sort());
});

test('trust is never taken away when Workplane lost its access or cannot tell', async () => {
  const about = (p) => (c) => c.host.startsWith('projects.') && c.path === `/v1/projects/${p.id}`;
  for (const status of [401, 403, 'down']) {
    const t = await sandbox({ names: ['gone-dev', 'live-dev'] });
    const [gone, live] = t.all;
    t.cloud.projects.delete(gone.id);
    // Every project refused, the live one too: this says nothing about the deleted one.
    t.cloud.hooks.before = (c) => (about(gone)(c) || about(live)(c) ? status : undefined);
    assert.equal(await t.svc.pruneDeployTrust(), 0, `all ${status}`);
    // The list no longer shows any project (access lost between two calls): nothing to prove access with.
    const real = t.cloud.fetch;
    const blind = createProjectsService(t.config, { iamClient: t.cloud.iamClient, sleep: async () => {}, fetchImpl: async (url, o) => (/\/v1\/projects\?/.test(String(url)) ? new Response('{"projects":[]}', { status: 200 }) : real(url, o)) });
    t.cloud.hooks.before = (c) => (about(live)(c) ? 401 : undefined);
    assert.equal(await blind.pruneDeployTrust(), 0);
    // Only the deleted one is refused: still no proof that it's gone.
    t.cloud.hooks.before = (c) => (about(gone)(c) ? status : undefined);
    assert.equal(await t.svc.pruneDeployTrust(), 0, `one ${status}`);
    assert.equal(t.cloud.trust.size, 2);
  }
});

test('a timer outside its own resource group: not shown, not offered, never run, and the project says why', async () => {
  const t = await sandbox();
  t.cloud.projects.get(t.id).resource_group_id = 'another-group';
  const added = createProjectsService(t.config, { iamClient: t.cloud.iamClient, fetchImpl: t.cloud.fetch, sleep: async () => {}, importedProjectIds: async () => [t.id] });
  const [p] = await added.listProjects();
  assert.deepEqual([p.selfDestruct, p.expiresAt, p.timerElsewhere, p.outsideGroup], [undefined, undefined, true, true]);
  // Even a job that could see it, timer and all, leaves it alone.
  const eager = { ...added, listProjects: async () => [{ ...p, selfDestruct: selfDestructFromTags(t.tags()) }] };
  const s = await runTeardown({ config: t.config, projectsService: eager, now: () => new Date(T0), log: () => {} });
  assert.deepEqual([s.expired, t.asks(), t.has(TEARDOWN_ASKED_TAG).length], [0, 0, 0]);
  const srv = await startServer({ ...PROD_ENV, ...ENV }, { iamService: fakeIamService(), projectsService: added });
  try {
    const res = await fetch(`${srv.baseUrl}/api/projects/${t.id}/extend`, { method: 'POST', headers: { Cookie: srv.cookieFor(ADMIN, 'admin'), 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 409);
    assert.match((await res.json()).error, /outside Workplane's resource group/);
  } finally {
    await srv.close();
  }
});

test('a deploy that failed partway after a teardown counts as newer, whatever its result and job ID', async () => {
  for (const job of [true, false]) {
    const t = await sandbox();
    t.untag(TEARDOWN_ASKED_TAG);
    await t.svc.undeployConfig(t.id, t.c.id); // torn down without Workplane asking: no marker to compare with
    t.cloud.finish();
    await t.hour();
    assert.equal(t.has(TORN_DOWN_TAG).length, 1);
    t.cloud.deployInConsole(t.c);
    t.c.applied.result = 'failed';
    if (!job) delete t.c.applied.job;
    Object.assign(t.c, { state: 'validating_failed', deployed: false }); // validated again since; the undeploy before it succeeded
    await t.hour();
    assert.deepEqual([t.has(TORN_DOWN_TAG).length, t.has(TEARDOWN_FAILED_TAG).length], [0, 1], `job ID: ${job}`);
  }
});

test('a failed undeploy is reported once, with its transaction ID; removing the failure tag tries exactly once more', async () => {
  const t = await sandbox({ cloudOptions: { versions: { [VERSION]: { inputs: ['region'], destroyError: 'The bucket is not empty' } } } });
  for (const round of [1, 2, 3]) {
    for (let i = 0; i < 4; i += 1) await t.hour();
    assert.equal(t.asks(), round, 'one try for each time an Admin removes the tag');
    assert.deepEqual([t.has(TEARDOWN_FAILED_TAG).length, t.has(TORN_DOWN_TAG).length, t.has(TEARDOWN_ASKED_TAG).length], [1, 0, 0]);
    t.untag(TEARDOWN_FAILED_TAG);
  }
  const refused = await sandbox();
  refused.at(undeployCall, () => 'down');
  assert.equal((await refused.hour()).failed, 1);
  assert.match(refused.has(TEARDOWN_TXN_TAG)[0], /txn-/);
});

test('no result after an hour: "already undeployed" settles it, still deployed is reported', async () => {
  // A deploy on record and nothing left: undeployed some other way, with no undeploy on record.
  const gone = await sandbox();
  Object.assign(gone.c, { state: 'draft', deployed: false, holds: false });
  await gone.hour();
  assert.equal(gone.has(TORN_DOWN_TAG).length, 0, 'one answer is not enough');
  await gone.hour();
  assert.equal(gone.has(TORN_DOWN_TAG).length, 1);
  // IBM Cloud took the request and nothing came of it.
  const stuck = await sandbox();
  await stuck.job();
  Object.assign(stuck.c, { state: 'deployed', pending: null });
  stuck.hours = 1;
  for (let i = 0; i < 4; i += 1) await stuck.hour();
  assert.deepEqual([stuck.asks(), stuck.has(TEARDOWN_FAILED_TAG).length, stuck.has(TORN_DOWN_TAG).length], [1, 1, 0]);
  // A deploy without a job ID can't be told from a newer one, so while one is on record nothing is concluded.
  const anonymous = await sandbox();
  await anonymous.hour();
  anonymous.cloud.deployInConsole(anonymous.c);
  delete anonymous.c.applied.job;
  anonymous.c.state = 'draft';
  for (let i = 0; i < 3; i += 1) await anonymous.hour();
  assert.deepEqual([anonymous.has(TORN_DOWN_TAG).length, anonymous.has(TEARDOWN_FAILED_TAG).length, anonymous.c.deployed], [0, 1, true]);
});

test('two expiry tags: the later one counts', () => {
  assert.equal(selfDestructFromTags([`${EXPIRES_TAG}:2026-12-14t10:00z`, `${EXPIRES_TAG}:2026-12-17t10:00z`]).expiresAt, '2026-12-17T10:00:00.000Z');
});

/* ---------- Deploy in Workplane on a project whose timer ran out ---------- */

const ADMIN = 'admin@corp.example';
async function workplane(t) {
  const srv = await startServer({ ...PROD_ENV, ...ENV }, { iamService: fakeIamService(), projectsService: t.svc, deployDelayMs: () => 60_000 });
  const call = async (method, path, body) => {
    const res = await fetch(`${srv.baseUrl}${path}`, { method, headers: { Cookie: srv.cookieFor(ADMIN, 'admin'), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json() };
  };
  return { srv, call, deploy: () => call('POST', `/api/projects/${t.id}/deploy`, {}) };
}

test('Deploy after a teardown starts a new timer, shown in the confirm, and that timer tears down in its turn', async () => {
  const t = await sandbox();
  await t.hour();
  await t.hour();
  assert.equal(t.has(TORN_DOWN_TAG).length, 1);
  const w = await workplane(t);
  try {
    const { data: confirm } = await w.call('GET', `/api/projects/${t.id}/deploy-owner`);
    assert.equal(confirm.timer.hours, 72, "the team's default");
    const r = await w.deploy();
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.ok(Math.abs(Date.parse(r.data.project.selfDestruct.expiresAt) - Date.parse(confirm.timer.expiresAt)) <= 60_000, 'as the confirm said');
    assert.equal(r.data.project.selfDestruct.tornDownAt, '');
    const [expiry, ...more] = t.has(EXPIRES_TAG);
    assert.deepEqual(more, []);
    const hours = (parseExpiry(expiry.slice(EXPIRES_TAG.length + 1)) - Date.now()) / HOUR;
    assert.ok(hours > 71.9 && hours < 72.1, `${hours}`);
    assert.deepEqual([...t.has(TORN_DOWN_TAG), ...t.has(TEARDOWN_FAILED_TAG), ...t.has(TEARDOWN_ASKED_TAG)], []);
    assert.ok(t.cloud.trust.has(t.crn));
    assert.ok((await w.srv.store.getAuditLog(5)).some((a) => /with a new 72-hour self-destruct timer/.test(JSON.stringify(a))));
    // Deployed, then the new timer runs out.
    t.cloud.deployInConsole(t.c);
    const asks = t.asks();
    const start = Date.now() + 60 * HOUR;
    await t.job(start);
    assert.equal(t.asks(), asks, 'not before its time');
    for (const h of [13, 14]) { await t.job(start + h * HOUR); t.cloud.finish(); }
    assert.deepEqual([t.asks(), t.has(TORN_DOWN_TAG).length], [asks + 1, 1]);
  } finally {
    await w.srv.close();
  }
});

test('Deploy never goes ahead on a stale timer: tags that cannot be read or changed stop it and say so', async () => {
  const cases = {
    'tags unreadable': [tagRead, /couldn't check web-dev's self-destruct timer, so nothing was deployed/],
    'new timer refused': [tagWrite, /couldn't start a new self-destruct timer for web-dev, so nothing was deployed/],
    'old tags stay': [(c) => c.path === '/v3/tags/detach', /couldn't start a new self-destruct timer/]
  };
  for (const [what, [match, said]] of Object.entries(cases)) {
    const t = await sandbox();
    await t.hour();
    await t.hour();
    const w = await workplane(t);
    try {
      t.cloud.hooks.before = (c) => (match(c) ? 'down' : undefined);
      const orig = console.error;
      console.error = () => {};
      const r = await w.deploy().finally(() => { console.error = orig; });
      assert.equal(r.status, 502, what);
      assert.match(r.data.error, said);
      assert.ok(!t.cloud.calls.some((c) => c.path.endsWith('/validate')), `${what}: nothing ran`);
      // Once IBM Cloud answers again, the same button works.
      t.cloud.hooks.before = null;
      assert.equal((await w.deploy()).status, 200, what);
      assert.deepEqual([t.has(EXPIRES_TAG).length, t.has(TORN_DOWN_TAG).length], [1, 0], what);
    } finally {
      await w.srv.close();
    }
  }
});

test('Deploy while the timer still runs leaves it alone; Extend clears a failed teardown for a fresh start', async () => {
  const t = await sandbox();
  const soon = new Date(Date.now() + 5 * HOUR).toISOString().slice(0, 16) + 'z';
  t.retime(soon);
  Object.assign(t.c, { state: 'draft', deployed: false });
  const w = await workplane(t);
  try {
    assert.equal((await w.call('GET', `/api/projects/${t.id}/deploy-owner`)).data.timer, undefined);
    assert.equal((await w.deploy()).status, 200);
    assert.deepEqual(t.has(EXPIRES_TAG), [`${EXPIRES_TAG}:${soon.toLowerCase()}`]);
    await t.svc.detachTags(t.id, t.has(EXPIRES_TAG), { crn: t.crn });
    await t.svc.attachTags(t.id, [`${EXPIRES_TAG}:2026-12-14T10:00Z`, `${TEARDOWN_FAILED_TAG}:2026-12-14T11:07Z`, `${TEARDOWN_TXN_TAG}:txn-1`], { crn: t.crn });
    const block = (await w.call('GET', '/api/status')).data.blocks.find((b) => b.id === `teardown-failed-${t.id}`);
    assert.equal(block?.actionType, 'extend', 'whoever may extend it can keep it from here');
    const r = await w.call('POST', `/api/projects/${t.id}/extend`, {});
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual([...t.has(TEARDOWN_FAILED_TAG), ...t.has(TEARDOWN_TXN_TAG)], []);
    assert.equal(t.has(EXPIRES_TAG).length, 1);
  } finally {
    await w.srv.close();
  }
});
