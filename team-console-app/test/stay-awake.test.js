// "You can close this. It keeps going": Code Engine stops the app when nobody calls it, so the app itself keeps one request
// open while a deploy runs. The platform here stops an instance the moment it has no open request.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeployPipeline } from '../src/services/deployPipeline.js';
import { AWAKE_HEADER, AWAKE_PATH, createStayAwake, ownAddress } from '../src/stayAwake.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

/** IBM Cloud taking its time, independent of Workplane: each step ends on its own. */
function slowCloud() {
  let state = 'draft';
  const go = (during, after, ms) => async () => { state = during; setTimeout(() => { if (state === during) state = after; }, ms); };
  return { state: () => state, getConfigDetail: async () => ({ state }), validateConfig: go('validating', 'validated', 60), approveConfig: async () => { state = 'approved'; }, deployConfig: go('deploying', 'deployed', 60) };
}

async function run({ keepAwake, dropInstanceAt = -1 }) {
  let data = {};
  const store = { getDeployments: async () => structuredClone(data), updateDeployments: async (fn) => (data = await fn(structuredClone(data))) };
  const cloud = slowCloud();
  const platform = { open: 0, instance: null, starts: 0, calls: 0 };
  const boot = () => {
    const timers = new Set();
    const pipeline = createDeployPipeline({ projects: cloud, store, delayMs: () => 10, setTimer: (fn, ms) => { const t = setTimeout(fn, ms); timers.add(t); return t; }, clearTimer: clearTimeout });
    const isActive = async () => Object.values(data).some((r) => ['validating', 'approving', 'deploying'].includes(r.stage));
    const awake = createStayAwake({ address: keepAwake ? 'https://app' : '', secret: 's', isActive, resume: () => pipeline.resumeDue(), holdMs: 30, sleep: (ms) => tick(Math.min(ms, 5)), fetchImpl: request });
    platform.starts += 1;
    return { pipeline, awake, kill: () => { for (const t of timers) clearTimeout(t); pipeline.stop(); awake.stop(); } };
  };
  /** A request starts an instance when there is none, and the last one to end lets the platform stop it. */
  async function request() {
    platform.calls += 1;
    platform.instance ||= boot();
    platform.open += 1;
    try {
      if (platform.calls === dropInstanceAt) {
        platform.instance.kill();
        platform.instance = boot(); // a new revision, or the platform moved it
        platform.instance.awake.whileActive();
      }
      await platform.instance.awake.hold();
      return new Response('ok');
    } finally {
      platform.open -= 1;
      setTimeout(() => { if (!platform.open && platform.instance) { platform.instance.kill(); platform.instance = null; } }, 3);
    }
  }
  platform.instance = boot();
  platform.open += 1; // the person's own request: they press Deploy, then close every page
  await platform.instance.pipeline.start({ projectId: 'p', configId: 'c', projectName: 'p', actor: {} });
  platform.instance.awake.whileActive();
  platform.open -= 1;
  setTimeout(() => { if (!platform.open && platform.instance) { platform.instance.kill(); platform.instance = null; } }, 3);
  await tick(600);
  const out = { stage: data.p.stage, cloud: cloud.state(), running: Boolean(platform.instance), open: platform.open, starts: platform.starts };
  platform.instance?.kill();
  return out;
}

test('every page closed: the deploy finishes, and then the app scales to zero again', async () => {
  const r = await run({ keepAwake: true });
  assert.deepEqual([r.stage, r.cloud, r.starts], ['deployed', 'deployed', 1]);
  assert.deepEqual([r.open, r.running], [0, false], 'nothing is held once it is done');
});

test('why it is needed: without it the deploy stops at "validated" until someone comes back', async () => {
  const r = await run({ keepAwake: false });
  assert.deepEqual([r.stage, r.cloud, r.running], ['validating', 'validated', false]);
});

test('an instance replaced in the middle: the new one carries on', async () => {
  const r = await run({ keepAwake: true, dropInstanceAt: 2 });
  assert.equal(r.stage, 'deployed');
});

test('the app calls only its own address, and only the app can hold a request there', async () => {
  assert.equal(ownAddress({ publicBaseUrl: 'https://set.example' }, {}), 'https://set.example');
  assert.equal(ownAddress({}, { CE_APP: 'wp', CE_SUBDOMAIN: 'abc', CE_DOMAIN: 'us-south.codeengine.appdomain.cloud' }), 'https://wp.abc.us-south.codeengine.appdomain.cloud');
  assert.equal(ownAddress({}, { CE_APP: 'wp' }), '', 'not on Code Engine: nothing is called');
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), awakeHoldMs: 50 });
  try {
    for (const headers of [{}, { [AWAKE_HEADER]: 'x'.repeat(64) }]) {
      const res = await fetch(`${srv.baseUrl}${AWAKE_PATH}`, { method: 'POST', headers });
      assert.equal(res.status, 404);
    }
    const { proof } = createStayAwake({ address: 'https://x', secret: PROD_ENV.SESSION_SECRET, isActive: async () => false });
    const started = Date.now();
    assert.equal((await fetch(`${srv.baseUrl}${AWAKE_PATH}`, { method: 'POST', headers: { [AWAKE_HEADER]: proof } })).status, 200);
    assert.ok(Date.now() - started < 1000, 'no deploy running: not held');
  } finally {
    await srv.close();
  }
});
