import test from 'node:test';
import assert from 'node:assert/strict';
import { EXPIRES_TAG, TEARDOWN_FAILED_TAG, TEARDOWN_TXN_TAG, TORN_DOWN_TAG, selfDestructFromTags } from '../src/ephemeral.js';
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
    detachTags: async () => {
      throw new Error('teardown never removes tags');
    }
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
  const failTags = svc.calls.find((c) => c[0] === 'tag' && c[1] === 'broken')[2];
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

test('an undeploy_failed configuration is reported as a failed teardown, not retried', async () => {
  const svc = fakeProjects([{ id: 'p', configs: [{ id: 'c', state: 'undeploy_failed' }], tags: [expired] }]);
  await runTeardown({ config: { ephemeralTeardownMode: 'on' }, projectsService: svc, now: () => NOW, log: () => {} });
  assert.ok(!svc.calls.some((c) => c[0] === 'undeploy'));
  assert.match(svc.calls[0][2][0], new RegExp(`^${TEARDOWN_FAILED_TAG}:`));
});
