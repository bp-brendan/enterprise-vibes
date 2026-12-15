import test from 'node:test';
import assert from 'node:assert/strict';
import { EXPIRES_TAG, TEARDOWN_ASKED_TAG, TEARDOWN_FAILED_TAG, TEARDOWN_TXN_TAG, TORN_DOWN_TAG, selfDestructFromTags } from '../src/ephemeral.js';
import { runTeardown } from '../src/teardown.js';

const NOW = new Date('2026-12-14T12:00:00Z');

function fakeProjects(list, { undeployFails = new Set() } = {}) {
  const calls = [];
  return {
    calls,
    listProjects: async () => list.map((p) => ({ ...p, ...(selfDestructFromTags(p.tags) ? { selfDestruct: selfDestructFromTags(p.tags) } : {}) })),
    undeployConfig: async (pid, cid) => {
      calls.push(['undeploy', pid, cid]);
      if (undeployFails.has(cid)) {
        const err = new Error('Projects API error');
        err.upstream = { service: 'IBM Cloud Projects', status: 500, transactionId: 'txn-abc', requestId: '' };
        throw err;
      }
    },
    attachTags: async (pid, tags) => calls.push(['tag', pid, tags]),
    detachTags: async (pid, tags) => calls.push(['untag', pid, tags])
  };
}

const expired = `${EXPIRES_TAG}:2026-12-14T10:00Z`;
const future = `${EXPIRES_TAG}:2026-12-15T10:00Z`;
const PROJECTS = [
  { id: 'untagged', configs: [{ id: 'u1', state: 'deployed' }], tags: ['env:prod'] },
  { id: 'later', configs: [{ id: 'l1', state: 'deployed' }], tags: [future] },
  { id: 'due', configs: [{ id: 'd1', state: 'deployed' }, { id: 'd2', state: 'draft' }], tags: [expired] },
  { id: 'done', configs: [{ id: 'x1', state: 'undeployed' }], tags: [expired] },
  { id: 'busy', configs: [{ id: 'b1', state: 'undeploying' }], tags: [expired] },
  { id: 'broken', configs: [{ id: 'f1', state: 'deployed' }], tags: [expired] },
  { id: 'already', configs: [{ id: 'a1', state: 'undeployed' }], tags: [expired, `${TORN_DOWN_TAG}:2026-12-14T11:00Z`] }
];

test('teardown "on": undeploys expired configurations through Projects, tags torn-down projects, never touches untagged ones', async () => {
  const svc = fakeProjects(PROJECTS, { undeployFails: new Set(['f1']) });
  const logs = [];
  const summary = await runTeardown({ config: { ephemeralTeardownMode: 'on' }, projectsService: svc, now: () => NOW, log: (o) => logs.push(o) });
  const undeployed = svc.calls.filter((c) => c[0] === 'undeploy').map((c) => c[2]);
  assert.deepEqual(undeployed, ['d1', 'f1'], 'only deployed configs of expired projects; drafts and running ones left alone');
  assert.ok(!svc.calls.some((c) => c[1] === 'untagged' || c[1] === 'later' || c[1] === 'already' || c[1] === 'busy'));
  assert.deepEqual(svc.calls.find((c) => c[0] === 'tag' && c[1] === 'done')[2], [`${TORN_DOWN_TAG}:2026-12-14T12:00Z`]);
  const failTags = svc.calls.filter((c) => c[0] === 'tag' && c[1] === 'broken')[1][2];
  assert.deepEqual(failTags, [`${TEARDOWN_FAILED_TAG}:2026-12-14T12:00Z`, `${TEARDOWN_TXN_TAG}:txn-abc`]);
  assert.equal(summary.tornDown, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.waiting, 1);
  assert.ok(!JSON.stringify(logs).includes('@'), 'logs carry no emails');
});

test('teardown "warn-only" changes nothing and "off" does not even list projects', async () => {
  const svc = fakeProjects(PROJECTS);
  const summary = await runTeardown({ config: { ephemeralTeardownMode: 'warn-only' }, projectsService: svc, now: () => NOW, log: () => {} });
  assert.equal(svc.calls.length, 0);
  assert.equal(summary.expired, 4);
  let listed = false;
  await runTeardown({ config: { ephemeralTeardownMode: 'off' }, projectsService: { listProjects: async () => ((listed = true), []) }, log: () => {} });
  assert.equal(listed, false);
});

/** One project whose tags and configuration change as IBM Cloud's would; `undeploy(config, n)` is IBM's side of the nth ask. */
function world(cfg, undeploy) {
  const w = { tags: new Set([expired]), cfg: { id: 'c', ...cfg }, asks: 0 };
  const svc = {
    listProjects: async () => [{ id: 'p', configs: [{ ...w.cfg }], tags: [...w.tags], selfDestruct: selfDestructFromTags([...w.tags]) }],
    undeployConfig: async () => undeploy(w.cfg, (w.asks += 1)),
    attachTags: async (_, tags) => tags.forEach((t) => w.tags.add(t.toLowerCase())),
    detachTags: async (_, tags) => tags.forEach((t) => w.tags.delete(t))
  };
  let hour = 0;
  w.pass = () => runTeardown({ config: { ephemeralTeardownMode: 'on' }, projectsService: svc, now: () => new Date(NOW.getTime() + (hour += 1) * 3600_000), log: () => {} });
  w.has = (name) => [...w.tags].filter((t) => t.startsWith(`${name}:`));
  return w;
}

test('a failed undeploy is reported once; removing the failure tag tries exactly once more', async () => {
  const w = world({ state: 'deployed' }, (c) => { c.state = 'undeploying_failed'; c.lastUndeploy = 'failed'; });
  for (let i = 0; i < 4; i += 1) await w.pass();
  assert.equal(w.asks, 1);
  assert.equal(w.has(TEARDOWN_FAILED_TAG).length, 1);
  for (const round of [2, 3]) {
    w.has(TEARDOWN_FAILED_TAG).forEach((t) => w.tags.delete(t));
    for (let i = 0; i < 4; i += 1) await w.pass();
    assert.equal(w.asks, round, 'one try for each time an Admin removes the tag');
    assert.equal(w.has(TEARDOWN_FAILED_TAG).length, 1);
    assert.equal(w.has(TORN_DOWN_TAG).length, 0);
  }
});

test('IBM Cloud still listing a deployed version after a successful undeploy ends in torn down, not an undeploy every hour', async () => {
  const w = world({ state: 'validating_failed', heldState: 'deployed' }, (c) => { c.state = 'draft'; c.lastUndeploy = 'succeeded'; });
  for (let i = 0; i < 4; i += 1) await w.pass();
  assert.equal(w.asks, 1);
  assert.equal(w.has(TORN_DOWN_TAG).length, 1);
  // An undeploy from before this timer ran out proves nothing: it was deployed again since.
  const again = world({ state: 'draft', heldState: 'deployed', lastUndeploy: 'succeeded' }, () => {});
  await again.pass();
  assert.equal(again.asks, 1);
  assert.equal(again.has(TORN_DOWN_TAG).length, 0);
  // So does the marker of an earlier timer.
  const extended = world({ state: 'deployed', lastUndeploy: 'succeeded' }, (c) => { c.state = 'undeploying'; });
  extended.tags.add(`${TEARDOWN_ASKED_TAG}:2026-12-13t10:00z`);
  await extended.pass();
  assert.equal(extended.asks, 1);
});

test('no result after an undeploy: IBM Cloud\'s "already undeployed" settles it, anything else is reported', async () => {
  const settled = world({ state: 'draft', heldState: 'deployed' }, () => ({ already: true }));
  await settled.pass();
  assert.equal(settled.has(TORN_DOWN_TAG).length, 0, 'one answer is not enough');
  await settled.pass();
  assert.equal(settled.has(TORN_DOWN_TAG).length, 1);
  for (const cfg of [{ state: 'draft', heldState: 'deployed' }, { state: 'deployed' }]) {
    const stuck = world(cfg, () => ({}));
    for (let i = 0; i < 5; i += 1) await stuck.pass();
    assert.ok(stuck.asks <= 2, `${stuck.asks} asks`);
    assert.equal(stuck.has(TEARDOWN_FAILED_TAG).length, 1);
    assert.equal(stuck.has(TORN_DOWN_TAG).length, 0);
  }
  const unread = world({ state: 'draft', heldState: 'deployed', unread: true }, () => ({}));
  for (let i = 0; i < 3; i += 1) await unread.pass();
  assert.equal(unread.has(TEARDOWN_FAILED_TAG).length + unread.has(TORN_DOWN_TAG).length, 0, 'unreadable: wait');
});
