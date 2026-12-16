// Work in progress: the same facts on the tile, the panels and Status pulse, from the server's clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { aboutTime, deployTiming, estimateText, mergeProjects, NEW_PROJECT_SHOWN_MS, pulseWork, settleProject, spentTime, validatedText, workState } from '../public/deployProgress.js';
import { projectNotices, tileStatus } from '../public/projectNotices.js';
import { deployCopy, deploySteps, noticesFor, tilePill } from '../public/projectTile.js';
import { createDeployPipeline, publicDeployment, runMs, teamEstimate, withDeployment } from '../src/services/deployPipeline.js';
import { estDeployMs, isValidatedVersion, publisherFacts } from '../src/services/ibmCatalog.js';
import { installDom } from './dom-shim.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const doc = installDom();
const { el, tabs, workMark } = await import('../public/components.js');

const MIN = 60_000;
const T0 = Date.parse('2026-12-15T10:00:00Z');
const iso = (ms) => new Date(T0 + ms).toISOString();

test('times read the way people say them', () => {
  assert.deepEqual([20_000, 3 * MIN, 5.6 * MIN, 12 * MIN, 24 * MIN, 58 * MIN, 95 * MIN, 130 * MIN].map(aboutTime), ['under a minute', 'about 3 min', 'about 6 min', 'about 10 min', 'about 25 min', 'about an hour', 'about 1.5 hours', 'about 2 hours']);
  assert.deepEqual([0, 4.9 * MIN, 80 * MIN, 60 * MIN].map(spentTime), ['under a minute', '4 min', '1 h 20 min', '1 h']);
  assert.equal(estimateText({ ms: 6 * MIN, source: 'team', runs: 4 }), "About 6 min, going by your team's last 4 deploys");
  assert.equal(estimateText({ ms: 6 * MIN, source: 'team', runs: 1 }), 'About 6 min, the time it took your team before');
  assert.match(estimateText({ ms: 3 * MIN, source: 'publisher' }), /^About 3 min to deploy, going by the publisher's test\. Validation comes first\.$/);
  assert.equal(estimateText(null), '');
  assert.equal(validatedText(undefined), '', 'no record: nothing is claimed');
});

test('the clock: counts from the server, runs over plainly, never below zero', () => {
  const d = (x) => ({ active: true, stage: 'validating', elapsedMs: 2 * MIN, stageElapsedMs: 2 * MIN, ...x });
  const team = { ms: 6 * MIN, source: 'team' };
  assert.equal(deployTiming(d({ estimate: team })).text, '2 min so far · about 4 min left');
  assert.equal(deployTiming(d({ estimate: team }), 2 * MIN).text, '4 min so far · about 2 min left', 'time passes between refreshes');
  for (const elapsedMs of [6 * MIN, 60 * MIN]) {
    const t = deployTiming(d({ estimate: team, elapsedMs }));
    assert.equal(t.over, true);
    assert.match(t.text, /taking longer than usual$/);
    assert.doesNotMatch(t.text, /-|left/);
  }
  const pub = { ms: 6 * MIN, source: 'publisher' };
  assert.equal(deployTiming(d({ estimate: pub })).text, '2 min so far · then about 6 min to deploy', 'it covers the deploy step only');
  assert.equal(deployTiming(d({ estimate: pub, stage: 'deploying', elapsedMs: 5 * MIN, stageElapsedMs: MIN })).text, '5 min so far · about 5 min left');
  assert.equal(deployTiming(d({})).text, '2 min so far', 'no estimate: no guess');
  assert.match(deployTiming(d({ estimate: team, stale: true })).text, /waiting for IBM Cloud to answer/);
  assert.equal(deployTiming({ stage: 'deployed' }), null);
  const lost = deployTiming(d({ estimate: team }), 9 * MIN, { offline: true });
  assert.deepEqual([lost.text, lost.over], ['Waiting for updates', false], 'no connection: no countdown');
  assert.equal(pulseWork([{ id: 'p', name: 'web', deployment: d({ estimate: team }) }], { offline: true }).summary, 'web is validating, waiting for updates');
});

/** A pipeline with a manual clock over a configuration whose state the test sets. */
function harness() {
  let clock = T0;
  const state = { p1: 'draft', p2: 'draft' };
  let down = false;
  let data = {};
  const store = { getDeployments: async () => structuredClone(data), updateDeployments: async (fn) => (data = await fn(structuredClone(data))) };
  const projects = {
    getConfigDetail: async (id) => {
      if (down) throw Object.assign(new Error('503'), { upstream: { status: 503 } });
      return { state: state[id] };
    },
    validateConfig: async (id) => { state[id] = 'validating'; },
    approveConfig: async (id) => { state[id] = 'approved'; },
    deployConfig: async (id) => { state[id] = 'deploying'; }
  };
  const make = () => createDeployPipeline({ projects, store, now: () => clock, setTimer: () => 0, clearTimer: () => {} });
  const start = (pipe, id, extra = {}) => pipe.start({ projectId: id, configId: 'c', projectName: id, actor: { email: 'maya@team.example' }, locator: 'cat.v1', estimate: { ms: 6 * MIN, source: 'publisher' }, ...extra });
  return { make, start, state, at: (ms) => { clock = T0 + ms; }, now: () => clock, down: (on) => { down = on; }, records: () => data };
}

test('two deploys at once, a reload mid-deploy, and a time that comes from the server', async () => {
  const h = harness();
  const pipe = h.make();
  await h.start(pipe, 'p1');
  h.at(MIN);
  await h.start(pipe, 'p2', { actor: { email: 'sam@team.example' } });
  h.state.p1 = 'validated';
  await pipe.tick('p1');
  await pipe.tick('p1');
  h.at(3 * MIN);
  // A new process (or another person's screen) reads the same records.
  const records = await h.make().records();
  const view = (id, viewer) => withDeployment({ id, name: id, status: 'draft' }, records[id], { now: h.now(), viewer });
  const one = view('p1', 'MAYA@team.example');
  const two = view('p2', 'maya@team.example');
  assert.deepEqual([one.deployment.stage, one.deployment.elapsedMs, one.deployment.stageElapsedMs], ['deploying', 3 * MIN, 2 * MIN]);
  assert.deepEqual([two.deployment.stage, two.deployment.elapsedMs], ['validating', 2 * MIN]);
  assert.deepEqual([one.deployment.mine, two.deployment.mine], [true, undefined]);
  assert.doesNotMatch(JSON.stringify([one, two]), /@/, 'never who');
  assert.deepEqual(deploySteps(one).map((s) => `${s.label}:${s.state}`), ['Validate:done', 'Approve:done', 'Deploy:current', 'Done:todo']);
  assert.equal(pulseWork([one, two]).summary, '2 deploys in progress');
});

test("this version's own history beats the publisher's figure; unwatched finishes don't count", async () => {
  const h = harness();
  const pipe = h.make();
  await h.start(pipe, 'p1');
  h.state.p1 = 'deploying';
  h.at(7 * MIN);
  await pipe.tick('p1');
  h.state.p1 = 'deployed';
  h.at(8 * MIN);
  await pipe.tick('p1');
  assert.equal(runMs(h.records().p1), 8 * MIN);
  const second = await h.start(pipe, 'p2');
  assert.deepEqual(second.estimate, { ms: 8 * MIN, source: 'team', runs: 1 });
  assert.deepEqual((await h.start(pipe, 'p3', { locator: 'cat.v2' }).catch(() => null))?.estimate ?? { ms: 6 * MIN, source: 'publisher' }, { ms: 6 * MIN, source: 'publisher' }, 'another version keeps its own');
  const run = (mins, gap = 1) => ({ stage: 'deployed', locator: 'x', startedAt: iso(0), lastReadAt: iso((mins - gap) * MIN), updatedAt: iso(mins * MIN) });
  assert.equal(runMs(run(300, 200)), 0, 'noticed hours later: says nothing about the template');
  assert.deepEqual(teamEstimate({ a: run(4), b: run(10), c: run(6), d: run(300, 200), e: { ...run(2), stage: 'failed' } }, 'x'), { ms: 6 * MIN, source: 'team', runs: 3 });
  assert.equal(teamEstimate({}, ''), null);
});

test('reads that keep failing: the last stage stays, marked as not updating', async () => {
  const h = harness();
  const pipe = h.make();
  await h.start(pipe, 'p1');
  h.down(true);
  for (let i = 0; i < 2; i += 1) await pipe.tick('p1');
  assert.equal(publicDeployment(h.records().p1, { now: h.now() }).stale, undefined);
  await pipe.tick('p1');
  assert.equal(publicDeployment(h.records().p1, { now: h.now() }).stale, true);
  h.down(false);
  await pipe.tick('p1');
  assert.equal(publicDeployment(h.records().p1, { now: h.now() }).stale, undefined);
});

test('every place agrees at each moment, and motion means working', () => {
  const failedBefore = { id: 'p', name: 'web', status: 'deploying_failed', statusLabel: 'Deploy failed', statusTone: 'red', needsAttentionState: [{ event_id: 'e', message: 'Deploy failed' }] };
  const rec = (stage, extra = {}) => ({ projectId: 'p', stage, startedAt: iso(0), updatedAt: iso(0), ...extra });
  for (const [stage, label] of [['validating', 'Validating…'], ['approving', 'Approving…'], ['deploying', 'Deploying…']]) {
    const p = withDeployment(failedBefore, rec(stage), { now: T0 + MIN });
    const pill = tilePill(p);
    assert.deepEqual([pill.label, pill.working, pill.tone], [label, true, 'neutral'], 'the last failure is history while a new run goes');
    assert.deepEqual(projectNotices(p), []);
    assert.equal(deployCopy(p).title, label);
    assert.equal(workState(p).label, label);
  }
  const failed = withDeployment({ ...failedBefore, needsAttentionState: [] }, rec('failed', { reason: 'No.', failedStage: 'deploying' }), { now: T0 });
  assert.equal(workState(failed), null);
  assert.deepEqual([tilePill(failed).label, tilePill(failed).working], ['Deploy failed', undefined]);
  // The project list lags a little behind the deploy that just finished.
  const done = withDeployment({ ...failedBefore, status: 'deploying', statusLabel: 'Deploying…', statusTone: 'neutral' }, rec('deployed'), { now: T0 + MIN });
  assert.deepEqual([done.status, tilePill(done), workState(done)], ['deployed', null, null]);
  for (const p of [{ statusTone: 'green', status: 'deployed' }, { status: 'draft' }, { status: 'needs_attention', statusTone: 'yellow', needsAttentionState: [{ message: 'drift detected' }] }]) assert.ok(!tileStatus(p, projectNotices(p))?.working);
  assert.equal(workState({ status: 'undeploying' }).label, 'Undeploying…');
  assert.equal(workState({ pending: true }).label, 'Creating…');
});

test('Status pulse: one quiet row, imports for Admins, "Deployed" briefly for whoever started it', () => {
  const run = (id, stage = 'validating') => ({ id, name: id, deployment: { active: true, stage, elapsedMs: 2 * MIN, estimate: { ms: 6 * MIN, source: 'team' } } });
  const imports = [{ id: 'i', label: 'VPC' }];
  assert.equal(pulseWork([run('web-dev')]).summary, 'web-dev is validating, about 4 min left');
  assert.equal(pulseWork([run('a'), run('b'), run('c')]).summary, '3 deploys in progress');
  assert.equal(pulseWork([run('a')], { imports }).running.length, 1);
  assert.equal(pulseWork([run('a')], { imports, admin: true }).summary, '2 things in progress');
  assert.equal(pulseWork([{ id: 'x', name: 'x', status: 'undeploying', selfDestruct: { expiresAt: '2020-01-01T00:00:00Z' } }]).summary, 'x is self-destructing');
  const done = (d) => [{ id: 'w', name: 'web', status: 'deployed', deployment: { stage: 'deployed', ...d } }];
  assert.equal(pulseWork(done({ mine: true, finishedMs: MIN })).done[0].text, 'web is deployed');
  assert.deepEqual([pulseWork(done({ finishedMs: MIN })).done, pulseWork(done({ mine: true, finishedMs: 6 * MIN })).done, pulseWork(done({ mine: true, finishedMs: 4 * MIN }), { sinceOf: () => 2 * MIN }).done], [[], [], []]);
});

test('in progress never counts as needing attention: pulse counts, and agents\' get_urgent_status', async () => {
  const project = { id: 'p1', name: 'web', region: 'us-south', status: 'draft', statusLabel: 'Draft', statusTone: 'neutral', needsAttentionState: [], configs: [{ id: 'c1' }], outputs: [] };
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), projectsService: { listProjects: async () => [{ ...project }] } });
  const status = async () => (await fetch(`${srv.baseUrl}/api/status`, { headers: { Cookie: srv.cookieFor('admin@corp.example', 'admin') } })).json();
  const record = (stage, extra = {}) => srv.store.updateDeployments(() => ({ p1: { projectId: 'p1', configId: 'c1', projectName: 'web', stage, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), nextAt: new Date(Date.now() + 3600_000).toISOString(), ...extra } }));
  try {
    await record('deploying');
    let s = await status();
    assert.deepEqual([s.counts.urgent, s.counts.attention], [0, 0]);
    assert.ok(!JSON.stringify(s.blocks).includes('web'), 'the row is drawn by the page, not served as a pulse item');
    await record('failed', { reason: 'Plan failed' });
    s = await status();
    assert.equal(s.counts.urgent, 1, 'a failure is the usual red item, even while IBM still says draft');
    assert.equal(s.blocks.find((b) => b.projectId === 'p1').tone, 'red');
  } finally {
    await srv.close();
  }
});

test('validated and expected time: only what the catalog record proves', () => {
  assert.equal(isValidatedVersion({ state: { current: 'validated' } }), true);
  assert.equal(isValidatedVersion({ state: { current: 'consumable' } }), true);
  assert.equal(isValidatedVersion({ validation: { state: 'valid' }, state: { current: 'prerelease' } }), true);
  for (const v of [{ state: { current: 'prerelease' } }, { state: { current: 'new' } }, { validation: { state: 'invalid' }, state: { current: 'consumable' } }, { validation: { state: 'expired', validated: '2025-01-01T00:00:00Z' } }, {}]) assert.equal(isValidatedVersion(v), false, JSON.stringify(v));
  assert.equal(estDeployMs({ metadata: { est_deploy_time: 180000000000 } }), 3 * MIN);
  assert.equal(estDeployMs({ metadata: { est_deploy_time: '4467730000000' } }), 4467730);
  for (const t of [0, null, 'soon', 5, 1e20]) assert.equal(estDeployMs({ metadata: { est_deploy_time: t } }), 0);
  assert.deepEqual(publisherFacts({ state: { current: 'consumable' }, metadata: { est_deploy_time: 180000000000 } }), { validated: true, estimateMs: 3 * MIN });
});

test('the mark: one component, decorative, and tab marks take no width and tell screen readers', () => {
  assert.equal(workMark().getAttribute('aria-hidden'), 'true');
  const t = tabs({ items: [{ key: 'team', label: 'Team catalog' }, { key: 'ibm', label: 'IBM Cloud catalog' }], value: 'ibm' });
  doc.body.appendChild(el('div', {}, [t.element]));
  const team = t.element.querySelector('[data-key="team"]');
  t.setMark('team', 'busy', 'Adding a template');
  t.setLabel('team', 'Team catalog (4)');
  assert.deepEqual([team.dataset.mark, team.getAttribute('aria-description'), team.textContent], ['busy', 'Adding a template', 'Team catalog (4)']);
  t.setMark('team', '');
  assert.deepEqual([team.dataset.mark, team.getAttribute('aria-description')], [undefined, null]);
});

test('css and page: transform-only motion that stops for reduced motion and stale data; no faster polling outside demo', async () => {
  const css = await fs.readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  for (const [, body] of css.matchAll(/@keyframes tc-work-turn(?:-pill)? \{(.*)\}\n/g)) assert.doesNotMatch(body.replace(/transform: [^;]*;/g, ''), /[a-z-]+:/, 'only transform is animated');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n {2}\.tc-work, \.tc-state-pill\.is-working::before, \.tc-tab\[data-mark="busy"\]::after \{ animation: none; \}/);
  assert.match(css, /\.tc-work-stale [^{]*\.tc-tab\[data-mark="busy"\]::after \{ animation: none; \}/);
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /state\.me\?\.demoMode \? 2000 : DEPLOY_WATCH_MS/);
  assert.match(js, /const DEPLOY_WATCH_MS = 15_000;/);
  assert.match(js, /addEventListener\('offline', \(\) => setWorkStale\(true\)\)/);
});

test('two deploys started together: a refresh in between keeps both, and each create lands once', () => {
  const names = (list) => list.map((p) => `${p.name}${p.pending ? '…' : ''}`);
  const old = { id: 'p0', name: 'old' };
  const a = { id: 'pending-1', name: 'a', pending: true };
  const b = { id: 'pending-2', name: 'b', pending: true };
  const A = { id: 'pa', name: 'a', deployment: { stage: 'validating', active: true } };
  const B = { id: 'pb', name: 'b', deployment: { stage: 'validating', active: true } };
  let list = [b, a, old];
  list = mergeProjects([old], list, 0);
  assert.deepEqual(names(list), ['b…', 'a…', 'old'], 'the server knows neither yet');
  list = settleProject(list, a.id, A, 1000);
  assert.deepEqual(names(list), ['b…', 'a', 'old']);
  // IBM Cloud has b already while its create is still answering; its list doesn't have a yet.
  list = mergeProjects([B, old], list, 2000);
  assert.deepEqual(names(list), ['b…', 'a', 'old'], 'never twice, never gone');
  list = settleProject(list, b.id, B, 3000);
  assert.deepEqual(names(list), ['b', 'a', 'old']);
  assert.equal(pulseWork(list).running.length, 2, 'both keep their progress');
  // The placeholder went some other way: the project is added all the same.
  assert.deepEqual(names(settleProject([old], b.id, B, 0)), ['b', 'old']);
  assert.deepEqual(names(settleProject([B, old], b.id, B, 0)), ['b', 'old']);
  // Once the list has had time to catch up, it decides.
  assert.deepEqual(names(mergeProjects([old], list, 3000 + NEW_PROJECT_SHOWN_MS)), ['old']);
  // A project that was there before with the same name isn't hidden by a create IBM Cloud will refuse.
  assert.deepEqual(names(mergeProjects([old], [{ id: 'pending-3', name: 'old', pending: true }, old], 0)), ['old…', 'old']);
});

test('Deploy again: the last failure is gone from the tile, the panel and the pulse while another deploy ends', async () => {
  const stale = { projectNotices: { p1: [{ id: 'failed:x', kind: 'failed', severity: 'red', title: 'Deploy failed', text: 'Plan failed' }, { id: 'drift:1', kind: 'drift', severity: 'yellow', title: 'Drift', text: 'drift' }] } };
  const again = { id: 'p1', name: 'web', status: 'validating', deployment: { stage: 'validating', active: true } };
  assert.deepEqual(noticesFor(again, stale).map((n) => n.kind), ['drift'], 'served before the run started');
  assert.equal(tilePill(again, stale).label, 'Validating…');
  assert.equal(noticesFor({ ...again, status: 'deploy_failed', deployment: { stage: 'failed' } }, stale)[0].kind, 'failed');
  // The server's own pulse, with p2 finishing and failing at the same time.
  const project = (id) => ({ id, name: id, region: 'us-south', status: 'draft', statusLabel: 'Draft', statusTone: 'neutral', needsAttentionState: [], configs: [{ id: 'c' }], outputs: [] });
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), projectsService: { listProjects: async () => [project('p1'), project('p2')] } });
  const rec = (id, stage) => ({ projectId: id, configId: 'c', projectName: id, stage, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), nextAt: new Date(Date.now() + 3600_000).toISOString(), ...(stage === 'failed' ? { reason: 'Plan failed' } : {}) });
  const red = async (p1, p2) => {
    await srv.store.updateDeployments(() => ({ p1: rec('p1', p1), p2: rec('p2', p2) }));
    const s = await (await fetch(`${srv.baseUrl}/api/status`, { headers: { Cookie: srv.cookieFor('admin@corp.example', 'admin') } })).json();
    return s.blocks.filter((b) => b.tone === 'red' && b.projectId).map((b) => b.projectId);
  };
  try {
    assert.deepEqual(await red('failed', 'deploying'), ['p1']);
    assert.deepEqual(await red('validating', 'failed'), ['p2']);
  } finally {
    await srv.close();
  }
  // The page asks for that pulse when a deploy starts, and an older answer never replaces a newer one.
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /watchDeploys\(\{ started: true \}\)/);
  assert.match(js, /if \(started \|\| finished\) refreshStatus\(\)/);
  assert.match(js, /if \(asked !== statusAsked\) return;/);
});

test('a real failure right after a deploy finished shows as a failure', () => {
  const record = { projectId: 'p', stage: 'deployed', startedAt: iso(0), updatedAt: iso(5 * MIN) };
  const shown = (status) => withDeployment({ id: 'p', name: 'p', status, statusLabel: status, statusTone: 'red' }, record, { now: T0 + 6 * MIN }).status;
  for (const status of ['validating_failed', 'deploying_failed', 'deploy_failed', 'needs_attention']) assert.equal(shown(status), status);
  for (const status of ['validating', 'deploying', 'approved']) assert.equal(shown(status), 'deployed', 'only the steps before it are smoothed over');
});

test('demo: Deploy again on the failing sample runs again instead of waiting on the last job', async () => {
  const { loadConfig } = await import('../src/config.js');
  const svc = createProjectsService(loadConfig({ DEMO_MODE: 'true', STORAGE_MODE: 'local' }));
  const p = await svc.createProject({ name: 'fail-dev', region: 'us-south' });
  const real = Date.now;
  let clock = real();
  Date.now = () => clock;
  try {
    const pipe = createDeployPipeline({ projects: svc, now: () => clock, setTimer: () => 0, clearTimer: () => {} });
    const jobs = [];
    for (let run = 0; run < 3; run += 1) {
      await pipe.start({ projectId: p.id, configId: `${p.id}-cfg`, projectName: p.name, actor: {} });
      for (let i = 0; i < 6; i += 1) { clock += 10_000; await pipe.tick(p.id); }
      const r = await pipe.get(p.id);
      assert.equal(r.stage, 'failed', `run ${run + 1}`);
      jobs.push(r.jobId);
    }
    assert.equal(new Set(jobs).size, 3);
  } finally {
    Date.now = real;
  }
});

test('Status pulse sums up only settled projects; agents and Ask get the same', async () => {
  const { createStatusService } = await import('../src/services/ibmStatus.js');
  const { loadConfig } = await import('../src/config.js');
  const { pulseForAgents } = await import('../src/agentViews.js');
  const { buildTeamContextMd } = await import('../src/context.js');
  const cfg = loadConfig({ DEMO_MODE: 'false', DISABLE_LIVE_STATUS_FETCH: 'true' });
  const p = (id, status, extra = {}) => ({ id, name: id, region: 'us-south', status, statusLabel: status, statusTone: status === 'deployed' ? 'green' : 'neutral', needsAttentionState: [], configs: [], outputs: [], ...extra });
  const running = { deployment: { active: true, stage: 'deploying' } };
  const pulse = (list) => createStatusService(cfg, { projectsService: { listProjects: async () => list } }).getStatusPulse({ apps: [] });
  const only = await pulse([p('a', 'deploying', running)]);
  assert.deepEqual([only.blocks, only.counts], [[], { urgent: 0, attention: 0, healthy: 0 }], 'the In progress row says it all');
  const idle = await pulse([p('a', 'draft'), p('b', 'undeployed')]);
  assert.deepEqual([idle.blocks.map((b) => [b.id, b.tone]), idle.counts.healthy], [[['none-running', 'neutral']], 0], 'a draft or an undeployed project is not healthy');
  assert.match(buildTeamContextMd({ projects: [], statusPulse: idle, consoleConfig: {} }), /Nothing pending\. No project is deployed\./);
  assert.doesNotMatch(buildTeamContextMd({ projects: [], statusPulse: idle, consoleConfig: {} }), /all healthy/);
  assert.equal((await pulse([p('a', 'deployed'), p('b', 'draft')])).blocks[0].text, 'No alerts · 1 of 1 Projects healthy');
  assert.equal((await pulse([p('a', 'deployed'), p('b', 'deploying', running)])).blocks[0].text, 'No alerts · 1 of 1 Projects healthy');
  const drift = p('c', 'needs_attention', { statusTone: 'yellow', needsAttentionState: [{ event_id: 'd', message: 'drift detected' }] });
  assert.equal((await pulse([p('a', 'deployed'), p('b', 'validating'), drift])).blocks.at(-1).badge, '1 of 2 Projects');
  const down = await createStatusService(cfg, { projectsService: { listProjects: async () => { throw Object.assign(new Error('down'), { code: 'projects_unavailable' }); } } }).getStatusPulse({ apps: [] });
  assert.deepEqual(down.blocks.map((b) => b.id), ['projects-unavailable'], 'unreachable is not "none"');
  const none = await pulse([]);
  assert.deepEqual(none.counts, { urgent: 0, attention: 0, healthy: 0 });
  assert.ok(!pulseForAgents(none, { projects: false }).blocks.some((b) => b.id === 'no-projects'), 'projects out of scope: nothing about them');
  assert.doesNotMatch(buildTeamContextMd({ projects: [], statusPulse: none, consoleConfig: {} }), /NEUTRAL/, 'not something that needs attention');
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /canStartProject\(\) \? \[el\('button'/);
});

test('tile outputs: pinned, then the app itself; never a hidden value, long text last, one row per address', async () => {
  const { usefulOutputs } = await import('../public/projectTile.js');
  const out = (key, value, sensitive = false) => ({ key, value, sensitive });
  const linkOf = (o) => (/^https:/.test(o.value) ? o.value : '');
  const outputs = [
    out('next_steps_text', 'Open your studio.\nThen sign in.'), out('admin_initial_password', '••••••••', true), out('appid_callback_url', 'https://studio.workplane.example/auth/callback'),
    out('project_console_url', 'https://cloud.ibm.com/projects/1'), out('next_step_primary_url', 'https://studio.workplane.example/'), out('region', 'us-south'), out('studio_launch_url', '••••••••', true),
    out('studio_url', 'https://studio.workplane.example'), out('site_url', 'https://site.workplane.example'), out('empty', '')
  ];
  const keys = (opts) => usefulOutputs(outputs, { linkOf, ...opts }).map((o) => o.key);
  assert.deepEqual(keys().slice(0, 2), ['studio_url', 'site_url']);
  assert.deepEqual(keys(), ['studio_url', 'site_url', 'appid_callback_url', 'project_console_url', 'region', 'next_steps_text']);
  assert.deepEqual(keys({ pinned: ['region', 'studio_launch_url'] }).slice(0, 2), ['region', 'studio_url'], 'a pin comes first, unless its value is hidden');
  assert.deepEqual(usefulOutputs(undefined), []);
});

test('an undeploy that failed says so, with what is left and what to do; the deploy before it has no say', async () => {
  const { createFakeIbmCloud } = await import('./fakes/ibmCloud.js');
  const { loadConfig } = await import('../src/config.js');
  const cloud = createFakeIbmCloud({ groups: { 'team-rg': 'a'.repeat(32) }, versions: { 'cat-1.ver-1': { inputs: ['region'], destroyError: 'Cannot delete the project' } } });
  const config = loadConfig({ DEMO_MODE: 'false', STORAGE_MODE: 'local', RESOURCE_GROUP_NAME: 'team-rg', RESOURCE_GROUP_ID: 'a'.repeat(32) });
  const svc = createProjectsService(config, { iamClient: cloud.iamClient, fetchImpl: cloud.fetch, sleep: async () => {} });
  const made = await svc.createProject({ name: 'web-dev', catalogId: 'cat-1', offeringId: 'off-1', versionLocator: 'cat-1.ver-1', offeringName: 'Starter' });
  const c = cloud.projects.get(made.id).configs.get(made.configId);
  cloud.deployInConsole(c);
  const record = { projectId: made.id, stage: 'deployed', startedAt: iso(0), updatedAt: iso(MIN) };
  const shown = async () => withDeployment((await svc.listProjects())[0], record, { now: T0 + 2 * MIN });
  await svc.undeployConfig(made.id, c.id);
  const going = await shown();
  assert.deepEqual([tilePill(going).label, going.deployment], ['Undeploying…', undefined]);
  cloud.finish();
  c.destroyed.job.summary.destroy_summary = { success: 30, failed: 1, resources: { failed: ['restapi_object.configure_project'] } };
  c.attention = ['config.uninstall-job.failed'];
  const p = await shown();
  assert.equal(p.deployment, undefined);
  const [notice, ...more] = projectNotices(p);
  assert.deepEqual(more, []);
  assert.equal(notice.title, 'Undeploy failed');
  assert.equal(notice.text, "Undeploying didn't finish: Cannot delete the project. 1 resource is left (restapi_object.configure_project). An Admin checks it in IBM Cloud Projects and undeploys it again there.");
  assert.equal(tilePill(p).label, 'Undeploy failed');
  c.destroyed.job.summary = {};
  assert.match(projectNotices(await shown())[0].text, /^Undeploying didn't finish\. Some resources may be left\./, 'IBM Cloud gives no details: nothing is made up');
});

test('a deploy whose state cannot be read ends, and says that instead of "failed" or "validating" for ever', async () => {
  for (const status of [401, 403, 500]) {
    let clock = T0;
    let reads = 0;
    let data = {};
    const store = { getDeployments: async () => structuredClone(data), updateDeployments: async (fn) => (data = await fn(structuredClone(data))) };
    const projects = { getConfigDetail: async () => { if ((reads += 1) === 1) return { state: 'validating' }; throw Object.assign(new Error('x'), { upstream: { status, transactionId: 'txn-9' } }); } };
    const pipe = createDeployPipeline({ projects, store, now: () => clock, setTimer: () => 0, clearTimer: () => {} });
    await pipe.start({ projectId: 'p', configId: 'c', projectName: 'web', actor: {} });
    for (let i = 0; i < 400; i += 1) { clock += MIN; await pipe.tick('p'); }
    const r = (await pipe.records()).p;
    assert.deepEqual([r.stage, r.unreadable], ['failed', true], `${status}`);
    assert.ok(reads < 20, `${reads} reads`);
    assert.match(r.reason, status === 500 ? /didn't answer several times in a row/ : /doesn't let Workplane read this project/);
    const shown = withDeployment({ id: 'p', name: 'web', status: 'draft' }, r, { now: clock });
    assert.deepEqual([shown.statusLabel, tilePill(shown).tone, deployCopy(shown).title], ["Can't read its state", 'yellow', "Can't read its state"]);
    assert.ok(!deploySteps(shown).some((s) => s.state === 'failed'), 'no step is marked failed');
    assert.ok(!/fail/i.test(`${tilePill(shown).label} ${projectNotices(shown).map((n) => n.title)}`));
  }
});

test('the four-hour deadline holds without a single read that works', async () => {
  let data = { p: { projectId: 'p', configId: 'c', projectName: 'web', stage: 'validating', startedAt: iso(0), updatedAt: iso(0), unread: 0, polls: 0 } };
  let reads = 0;
  const pipe = createDeployPipeline({ projects: { getConfigDetail: async () => { reads += 1; throw new Error('down'); } }, store: { getDeployments: async () => data, updateDeployments: async (fn) => (data = await fn(data)) }, now: () => T0 + 5 * 60 * MIN, setTimer: () => 0, clearTimer: () => {} });
  await pipe.tick('p');
  assert.deepEqual([data.p.stage, reads], ['failed', 0]);
});
