// "You can close this. It keeps going": Code Engine stops the app when nobody calls it, so the app keeps one request to
// itself open while a deploy runs, and only for so long: an app that can't go to sleep costs money.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AWAKE_HEADER, AWAKE_MAX_MS, AWAKE_PATH, createStayAwake, ownAddress, worthStayingAwake } from '../src/stayAwake.js';
import { UNREAD_LIMIT } from '../src/services/deployPipeline.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 4000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await fn()) return true; await wait(10); } return false; };
const MIN = 60_000;

/** A clock that moves only when the code sleeps or a request takes time. */
function simulated({ record, answer = async () => new Response('ok'), limit = 5000 }) {
  const t = { now: Date.parse('2026-12-15T10:00:00Z'), starts: [], reads: 0 };
  t.record = { stage: 'deploying', startedAt: new Date(t.now).toISOString(), ...record };
  t.awake = createStayAwake({
    address: 'https://app', secret: 's', now: () => t.now,
    records: async () => { t.reads += 1; return { p: t.record }; },
    sleep: async (ms) => { t.now += ms; await null; },
    fetchImpl: async () => { t.starts.push(t.now); if (t.starts.length > limit) t.awake.stop(); return answer(t); }
  });
  return t;
}

test('a quick answer never makes a busy loop: requests start at least 15 seconds apart', async () => {
  for (const answer of [async () => new Response('ok'), async () => new Response('no', { status: 500 }), async () => { throw new Error('refused'); }]) {
    const t = simulated({ answer });
    await t.awake.whileActive();
    assert.ok(t.starts.length > 10 && t.starts.length <= AWAKE_MAX_MS / 15_000, `${t.starts.length} requests in two hours`);
    assert.ok(t.starts.slice(1).every((at, i) => at - t.starts[i] >= 15_000));
  }
});

test('it stops two hours after the deploy started, and nothing but a new deploy extends that', async () => {
  const t = simulated({ answer: async (x) => { x.now += 90_000; Object.assign(x.record, { updatedAt: new Date(x.now).toISOString(), polls: 0, stage: 'validating' }); return new Response('ok'); } });
  const began = t.now;
  await t.awake.whileActive();
  assert.ok(t.now - began >= AWAKE_MAX_MS && t.now - began < AWAKE_MAX_MS + 2 * MIN, `${(t.now - began) / MIN} minutes`);
  const calls = t.starts.length;
  await t.awake.whileActive();
  await t.awake.hold();
  assert.equal(t.starts.length, calls, 'asking again changes nothing');
  const at = Date.parse('2026-12-15T10:00:00Z');
  const rec = (x) => ({ stage: 'validating', startedAt: new Date(at).toISOString(), ...x });
  assert.equal(worthStayingAwake(rec(), at + MIN), true);
  for (const [x, now] of [[{}, at + AWAKE_MAX_MS], [{ unread: UNREAD_LIMIT }, at], [{ stage: 'deployed' }, at], [{ startedAt: 'nonsense' }, at], [{ startedAt: undefined }, at], [{ startedAt: new Date(at + MIN).toISOString() }, at]]) assert.equal(worthStayingAwake(rec(x), now), false, JSON.stringify(x));
  assert.equal(worthStayingAwake(null), false);
});

test('a held request reads the records every 30 seconds, and ends with the deploy', async () => {
  const t = simulated({});
  await t.awake.hold();
  assert.ok(t.reads <= 6, `${t.reads} reads in 90 seconds`);
  t.awake.stop();
  const done = simulated({ record: { stage: 'deployed' } });
  const began = done.now;
  await done.awake.hold();
  assert.equal(done.now, began);
});

/** IBM Cloud taking its time, independent of Workplane. */
function slowCloud() {
  let state = 'draft';
  const go = (during, after, ms) => async () => { state = during; setTimeout(() => { if (state === during) state = after; }, ms); };
  return { state: () => state, listProjects: async () => [], getConfigDetail: async () => ({ state }), validateConfig: go('validating', 'validated', 150), approveConfig: async () => { state = 'approved'; }, deployConfig: go('deploying', 'deployed', 150) };
}
const running = (startedAt = new Date()) => ({ p: { projectId: 'p', configId: 'c', projectName: 'web', actor: {}, stage: 'validating', startedAt: new Date(startedAt).toISOString(), updatedAt: new Date(startedAt).toISOString(), nextAt: new Date(startedAt).toISOString(), polls: 0 } });

/** Real servers on one data folder, as instances of the app: `address` is where the platform sends the app's own calls. */
async function instances() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-awake-'));
  const cloud = slowCloud();
  const held = [];
  const list = [];
  const fast = (ms) => wait(Math.min(ms, 15));
  return {
    cloud, held, dir,
    boot: async ({ to = () => list.at(-1).baseUrl, carriesOn = true } = {}) => {
      const srv = await startServer({ ...PROD_ENV, DATA_DIR: dir }, {
        iamService: fakeIamService(), projectsService: cloud, deployDelayMs: () => (carriesOn ? 10 : 1e9), ownAddress: 'http://app.internal',
        stayAwake: { holdMs: 200, sleep: fast, fetchImpl: async (url, o) => { held.push(Date.now()); return fetch(to() + new URL(url).pathname, o); } }
      });
      list.push(srv);
      return srv;
    },
    clean: () => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  };
}

test('an instance that starts while a deploy is under way carries on and stays awake, with nobody visiting', async () => {
  const w = await instances();
  const first = await w.boot();
  await first.store.updateDeployments(() => running());
  await first.close();
  const before = w.held.length;
  const next = await w.boot();
  try {
    assert.ok(await until(async () => (await next.store.getDeployments()).p.stage === 'deployed'), 'the deploy finished');
    assert.ok(w.held.length > before, 'and the app kept itself awake for it');
    await wait(400);
    const after = w.held.length;
    await wait(300);
    assert.equal(w.held.length, after, 'then it lets the app go to sleep');
  } finally {
    await next.close();
    await w.clean();
  }
});

test('an instance that only receives the held request takes over: it carries on and keeps itself awake', async () => {
  const w = await instances();
  const receiver = await w.boot();
  await receiver.store.updateDeployments(() => running()); // it started before there was anything to do
  try {
    const { proof } = createStayAwake({ address: 'x', secret: PROD_ENV.SESSION_SECRET, records: async () => ({}) });
    await fetch(`${receiver.baseUrl}${AWAKE_PATH}`, { method: 'POST', headers: { [AWAKE_HEADER]: proof } });
    assert.ok(w.held.length >= 1, 'its own loop runs now');
    assert.ok(await until(async () => (await receiver.store.getDeployments()).p.stage === 'deployed'));
  } finally {
    await receiver.close();
    await w.clean();
  }
});

test('an old record does not wake the app for ever: past two hours a new instance leaves it to the next visit', async () => {
  const w = await instances();
  const first = await w.boot();
  await first.store.updateDeployments(() => running(Date.now() - AWAKE_MAX_MS - MIN));
  await first.close();
  const before = w.held.length;
  const next = await w.boot({ carriesOn: false });
  await wait(200);
  assert.equal(w.held.length, before);
  await next.close();
  await w.clean();
});

test('the app calls only its own address, and only the app can hold a request there', async () => {
  assert.equal(ownAddress({ publicBaseUrl: 'https://set.example' }, {}), 'https://set.example');
  assert.equal(ownAddress({}, { CE_APP: 'wp', CE_SUBDOMAIN: 'abc', CE_DOMAIN: 'us-south.codeengine.appdomain.cloud' }), 'https://wp.abc.us-south.codeengine.appdomain.cloud');
  assert.equal(ownAddress({}, { CE_APP: 'wp' }), '', 'not on Code Engine: nothing is called');
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    for (const headers of [{}, { [AWAKE_HEADER]: 'x'.repeat(64) }]) assert.equal((await fetch(`${srv.baseUrl}${AWAKE_PATH}`, { method: 'POST', headers })).status, 404);
    const { proof } = createStayAwake({ address: 'https://x', secret: PROD_ENV.SESSION_SECRET, records: async () => ({}) });
    const started = Date.now();
    assert.equal((await fetch(`${srv.baseUrl}${AWAKE_PATH}`, { method: 'POST', headers: { [AWAKE_HEADER]: proof } })).status, 200);
    assert.ok(Date.now() - started < 1000, 'no deploy running: not held');
  } finally {
    await srv.close();
  }
});
