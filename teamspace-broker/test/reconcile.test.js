import { test } from 'node:test';
import assert from 'node:assert/strict';
import { env as mkEnv, fakeFetch, iamOk, T0, H } from './fakes.js';
import { call, provisionBody } from './helpers.js';
import { handleScheduled, DAILY_CRON } from '../src/index.js';

const prov = (e, id, plan, acct = 'a') => call(e, 'PUT', `/v2/service_instances/${id}`, { body: provisionBody(plan, acct, id), now: T0 });
const rc = (id, plan, state = 'active') => ({ guid: id, id: `crn:v1:bluemix:public:teamspace:us-south:a/x:${id}::`, crn: `crn:v1:bluemix:public:teamspace:us-south:a/x:${id}::`, resource_plan_id: plan, state, account_id: 'x' });

// Pages of 1 resource each, so paging and resumption are exercised.
function rcFetch(resources, { failAt } = {}) {
  return fakeFetch([
    iamOk,
    ['/usage', (u, init) => ({ status: 202, body: { resources: JSON.parse(init.body).map(() => ({ status: 201 })) } })],
    ['/v2/resource_instances', (url) => {
      const u = new URL(url);
      assert.equal(u.searchParams.get('resource_id'), 'svc-1');
      const i = Number(u.searchParams.get('start') || 0);
      if (failAt === i) return { status: 500 };
      const next = i + 1 < resources.length ? `/v2/resource_instances?start=${i + 1}&limit=100` : null;
      return { body: { rows_count: 1, next_url: next, resources: resources.slice(i, i + 1) } };
    }],
  ]);
}

test('reconciliation flags missing, unknown and plan-mismatched instances', async () => {
  const e = mkEnv();
  await prov(e, 'ok', 'plan-std');
  await prov(e, 'gone', 'plan-std', 'b');
  await prov(e, 'mismatch', 'plan-lite', 'c');
  const f = rcFetch([rc('ok', 'plan-std'), rc('mismatch', 'plan-std'), rc('stranger', 'plan-std'), rc('old', 'plan-std', 'removed')]);
  const r = await handleScheduled(DAILY_CRON, e, f, () => T0 + H);
  assert.equal(r.reconcile.status, 'ok');
  const drift = e.DB.q('SELECT instance_id, kind FROM drift ORDER BY instance_id');
  assert.deepEqual(drift, [
    { instance_id: 'gone', kind: 'missing_in_ibm' },
    { instance_id: 'mismatch', kind: 'plan_mismatch' },
    { instance_id: 'stranger', kind: 'missing_in_broker' },
  ]);
  const inst = Object.fromEntries(e.DB.q('SELECT id, drift FROM instances').map((r) => [r.id, r.drift]));
  assert.deepEqual(inst, { ok: null, gone: 'missing_in_ibm', mismatch: 'plan_mismatch' });
  assert.equal(e.DB.q("SELECT * FROM alerts WHERE kind = 'drift'").length, 1);
});

test('reconciliation splits across runs under the subrequest cap and resumes from the saved page', async () => {
  const e = mkEnv({ MAX_SUBREQUESTS: '6' });
  const resources = [];
  for (let i = 0; i < 7; i++) {
    await prov(e, `i${i}`, 'plan-std', `acct${i}`);
    resources.push(rc(`i${i}`, 'plan-std'));
  }
  const f1 = rcFetch(resources);
  const r1 = await handleScheduled(DAILY_CRON, e, f1, () => T0 + H);
  assert.equal(r1.reconcile.status, 'partial');
  assert.ok(f1.calls.length <= 6);
  // Hourly runs carry on with what metering leaves after metering takes its share.
  let last;
  for (let n = 0; n < 6 && last?.status !== 'ok'; n++) {
    const f = rcFetch(resources);
    last = (await handleScheduled('5 * * * *', e, f, () => T0 + (2 + n) * H)).reconcile;
    assert.ok(f.calls.length <= 6);
  }
  assert.equal(last.status, 'ok');
  assert.equal(e.DB.q('SELECT COUNT(*) n FROM drift')[0].n, 0);
  assert.equal(e.DB.q('SELECT COUNT(*) n FROM recon_seen')[0].n, 0);
});

test('Resource Controller failure records a failed run and resumes later', async () => {
  const e = mkEnv();
  await prov(e, 'a', 'plan-std');
  await prov(e, 'b', 'plan-std', 'b');
  const r = await handleScheduled(DAILY_CRON, e, rcFetch([rc('a', 'plan-std'), rc('b', 'plan-std')], { failAt: 1 }), () => T0 + H);
  assert.equal(r.reconcile.status, 'failed');
  assert.equal(e.DB.q('SELECT COUNT(*) n FROM drift')[0].n, 0, 'no findings from a half-read list');
  const r2 = await handleScheduled('5 * * * *', e, rcFetch([rc('a', 'plan-std'), rc('b', 'plan-std')]), () => T0 + 2 * H);
  assert.equal(r2.reconcile.status, 'ok');
  assert.equal(e.DB.q('SELECT COUNT(*) n FROM drift')[0].n, 0);
});

test('hourly run with no reconciliation in progress makes no Resource Controller calls', async () => {
  const e = mkEnv();
  const f = fakeFetch([iamOk]);
  const r = await handleScheduled('5 * * * *', e, f, () => T0);
  assert.equal(r.reconcile, null);
  assert.equal(f.calls.length, 0);
});
