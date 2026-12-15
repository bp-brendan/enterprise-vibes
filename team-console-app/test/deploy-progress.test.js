// Work in progress: the same facts on the tile, the panels and Status pulse, from the server's clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { aboutTime, deployTiming, estimateText, pulseWork, spentTime, validatedText, workState } from '../public/deployProgress.js';
import { projectNotices, tileStatus } from '../public/projectNotices.js';
import { deployCopy, deploySteps, tilePill } from '../public/projectTile.js';
import { createDeployPipeline, publicDeployment, runMs, teamEstimate, withDeployment } from '../src/services/deployPipeline.js';
import { estDeployMs, isValidatedVersion, publisherFacts } from '../src/services/ibmCatalog.js';
import { installDom } from './dom-shim.js';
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
