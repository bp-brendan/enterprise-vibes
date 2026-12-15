// Teardown and billing-stop paths: deprovision (incl. duplicate, late and during an outage), reclamation,
// orphan reconciliation, /health D1 checks, and the DA's Terraform resource staying deletable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { env as mkEnv, fakeFetch, iamOk, T0, H } from './fakes.js';
import { call, provisionBody } from './helpers.js';
import worker, { handleScheduled, handleRequest, DAILY_CRON } from '../src/index.js';
import { ORPHAN_REASON } from '../src/reconcile.js';

const M = 60_000;
const accepted = (records) => ({ status: 202, body: { resources: records.map(() => ({ status: 201 })) } });
const meteringOk = ['/v4/metering/resources/', (url, init) => accepted(JSON.parse(init.body))];
const hourly = (e, at, f = fakeFetch([iamOk, meteringOk])) => handleScheduled('5 * * * *', e, f, () => at);
const prov = (e, id, now = T0, acct = 'a', plan = 'plan-std') => call(e, 'PUT', `/v2/service_instances/${id}`, { body: provisionBody(plan, acct, id), now });
const del = (e, id, now) => call(e, 'DELETE', `/v2/service_instances/${id}?service_id=svc-1&plan_id=plan-std`, { now });
const state = (e, id, body, now) => call(e, 'PUT', `/bluemix_v1/service_instances/${id}?service_id=svc-1`, { body, now });
const usage = (e, id = 'i') =>
  e.DB.q('SELECT at FROM usage_queue WHERE instance_id = ? ORDER BY at', id).map((r) => (r.at - T0) / H);

test('deprovision mid-hour: the month is billed once, nothing after; duplicate and late DELETE are 410', async () => {
  const e = mkEnv();
  await prov(e, 'i');
  assert.equal((await del(e, 'i', T0 + 2 * H + 20 * M)).status, 200);
  const f = fakeFetch([iamOk, meteringOk]);
  await hourly(e, T0 + 3 * H + 5 * M, f);
  assert.deepEqual(usage(e), [0]);
  assert.equal(e.DB.q("SELECT COUNT(*) n FROM usage_queue WHERE status = 'sent'")[0].n, 1);
  // Duplicate DELETE (IBM retry) and a late one days later: 410, no new period, no new usage.
  assert.equal((await del(e, 'i', T0 + 3 * H)).status, 410);
  assert.equal((await del(e, 'i', T0 + 72 * H)).status, 410);
  for (const at of [T0 + 4 * H + 5 * M, T0 + 30 * H + 5 * M, T0 + 30 * 24 * H, T0 + 60 * 24 * H]) await hourly(e, at);
  assert.deepEqual(usage(e), [0]);
  assert.equal(e.DB.q('SELECT COUNT(*) n FROM plan_periods WHERE end_ms IS NULL')[0].n, 0);
  assert.equal(f.calls.filter((c) => c.url.includes('/usage')).length, 1, 'submitted once');
});

test('reclamation: soft delete stops the next month, a restore in the same month adds nothing, final delete closes', async () => {
  const e = mkEnv();
  await prov(e, 'i');
  await state(e, 'i', { enabled: false, reason_code: 'IBMCLOUD_RECLAMATION_SCHEDULE' }, T0 + H + 15 * M);
  await hourly(e, T0 + 2 * H + 5 * M);
  await state(e, 'i', { enabled: true, reason_code: 'IBMCLOUD_RECLAMATION_RESTORE' }, T0 + 3 * H + 30 * M);
  await state(e, 'i', { enabled: false, reason_code: 'IBMCLOUD_RECLAMATION_SCHEDULE' }, T0 + 4 * H + 45 * M);
  assert.equal((await del(e, 'i', T0 + 6 * H)).status, 200); // final reclaim
  await hourly(e, T0 + 8 * H + 5 * M);
  await hourly(e, T0 + 30 * 24 * H);
  assert.deepEqual(usage(e), [0]);
});

// D1 that fails every call, as during a Cloudflare/D1 incident.
const brokenDb = () => ({
  prepare() {
    return { bind() { return this; }, first: () => Promise.reject(new Error('D1 unavailable')), run: () => Promise.reject(new Error('D1 unavailable')), all: () => Promise.reject(new Error('D1 unavailable')) };
  },
  batch: () => Promise.reject(new Error('D1 unavailable')),
});

const req = (method, path, body) =>
  new Request('https://broker.example.com' + path, {
    method,
    headers: { authorization: 'Basic ' + btoa('broker:s3cret-pass'), 'x-broker-api-version': '2.12', 'content-type': 'application/json' }, // pragma: allowlist secret
    body: body ? JSON.stringify(body) : undefined,
  });

test('broker outage during deprovision: 503 + Retry-After at once, nothing written; IBM retry stops metering then', async () => {
  const e = mkEnv();
  await prov(e, 'i');
  const healthy = e.DB;
  e.DB = brokenDb();
  const res = await worker.fetch(req('DELETE', '/v2/service_instances/i?service_id=svc-1&plan_id=plan-std'), e);
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('retry-after'), '30');
  const h = await worker.fetch(new Request('https://broker.example.com/health'), e);
  assert.equal(h.status, 503);
  assert.equal((await h.json()).d1, 'unreachable');
  // A batch that fails halfway leaves nothing behind (atomic), so the retry starts clean.
  e.DB = healthy;
  const realBatch = healthy.batch.bind(healthy);
  healthy.batch = async (stmts) => realBatch([...stmts, healthy.prepare('INSERT INTO no_such_table VALUES (1)')]);
  assert.equal((await worker.fetch(req('DELETE', '/v2/service_instances/i?service_id=svc-1&plan_id=plan-std'), e)).status, 503);
  assert.equal(e.DB.q('SELECT deleted_at FROM instances')[0].deleted_at, null);
  assert.equal(e.DB.q('SELECT COUNT(*) n FROM plan_periods WHERE end_ms IS NULL')[0].n, 1);
  healthy.batch = realBatch;
  // IBM retries after recovery: 200, metering stops at the accepted DELETE; a further retry is 410.
  assert.equal((await del(e, 'i', T0 + H + 30 * M)).status, 200);
  assert.equal((await del(e, 'i', T0 + H + 31 * M)).status, 410);
  await hourly(e, T0 + 5 * H + 5 * M);
  await hourly(e, T0 + 30 * 24 * H);
  assert.deepEqual(usage(e), [0]);
});

test('provision repeated after a 5xx is safe: orphan-mitigation DELETE of nothing is 410, retry provisions once', async () => {
  const e = mkEnv();
  const healthy = e.DB;
  e.DB = brokenDb();
  assert.equal((await worker.fetch(req('PUT', '/v2/service_instances/i', provisionBody('plan-std', 'a', 'i')), e)).status, 503);
  e.DB = healthy;
  assert.equal((await del(e, 'i', T0)).status, 410);
  assert.equal((await prov(e, 'i')).status, 201);
  assert.equal((await prov(e, 'i')).status, 200);
  assert.equal(e.DB.q('SELECT COUNT(*) n FROM plan_periods')[0].n, 1);
});

const rc = (id, state = 'active') => ({ guid: id, crn: `crn:v1:bluemix:public:teamspace:us-south:a/a:${id}::`, resource_plan_id: 'plan-std', state, account_id: 'a' });
const rcFetch = (resources) =>
  fakeFetch([iamOk, meteringOk, ['/v2/resource_instances', () => ({ body: { next_url: null, resources } })]]);
const daily = (e, at, resources) => handleScheduled(DAILY_CRON, e, rcFetch(resources), () => at);

test('reconciliation stops metering orphans (absent or pending reclamation) with an alert, and resumes if they return', async () => {
  const e = mkEnv();
  await prov(e, 'keep', T0, 'a');
  await prov(e, 'absent', T0, 'b');
  await prov(e, 'reclaiming', T0, 'c');
  await prov(e, 'fresh', T0 + 4 * H + 30 * M, 'd'); // newer than an hour: not judged yet
  const r = await daily(e, T0 + 5 * H, [rc('keep'), rc('reclaiming', 'pending_reclamation')]);
  assert.equal(r.reconcile.status, 'ok');
  assert.equal(r.reconcile.stopped, 2);
  const rows = Object.fromEntries(e.DB.q('SELECT id, enabled, state_reason FROM instances').map((x) => [x.id, [x.enabled, x.state_reason]]));
  assert.deepEqual(rows.absent, [0, ORPHAN_REASON]);
  assert.deepEqual(rows.reclaiming, [0, ORPHAN_REASON]);
  assert.deepEqual(rows.keep, [1, null]);
  assert.deepEqual(rows.fresh, [1, null]);
  assert.equal(e.DB.q("SELECT COUNT(*) n FROM alerts WHERE kind = 'orphan'")[0].n, 1);
  assert.equal(e.DB.q('SELECT COUNT(*) n FROM state_changes WHERE reason_code = ?', ORPHAN_REASON)[0].n, 2);
  await hourly(e, T0 + 7 * H + 5 * M);
  for (const id of ['absent', 'reclaiming', 'keep']) assert.equal(usage(e, id).length, 1);
  const health = await handleRequest(new Request('https://broker.example.com/health'), e, T0 + 7 * H + 6 * M);
  assert.equal((await health.json()).orphans_stopped, 2);
  // Next day "absent" is listed active again (it was a listing gap): metering resumes; a second pass stops nobody new.
  const r2 = await daily(e, T0 + 29 * H, [rc('keep'), rc('absent'), rc('fresh'), rc('reclaiming', 'pending_reclamation')]);
  assert.equal(r2.reconcile.resumed, 1);
  assert.equal(r2.reconcile.stopped, 0);
  assert.equal(e.DB.q("SELECT enabled FROM instances WHERE id = 'absent'")[0].enabled, 1);
  assert.equal(e.DB.q("SELECT COUNT(*) n FROM plan_periods WHERE instance_id = 'absent' AND end_ms IS NULL")[0].n, 1);
  await hourly(e, T0 + 30 * 24 * H); // February: the orphan stopped in January is not billed
  assert.equal(usage(e, 'reclaiming').length, 1);
  assert.equal(usage(e, 'keep').length, 2);
  // A late IBM DELETE for the stopped one still succeeds and stays closed.
  assert.equal((await del(e, 'reclaiming', T0 + 30 * H)).status, 200);
  assert.equal((await del(e, 'reclaiming', T0 + 30 * H)).status, 410);
});

test('reconciliation guard: an empty Resource Controller list never stops several instances at once', async () => {
  const e = mkEnv();
  await prov(e, 'x', T0, 'a');
  await prov(e, 'y', T0, 'b');
  const r = await daily(e, T0 + 5 * H, []);
  assert.equal(r.reconcile.stopped, 0);
  assert.equal(e.DB.q('SELECT COUNT(*) n FROM instances WHERE enabled = 1')[0].n, 2);
  assert.equal(e.DB.q("SELECT COUNT(*) n FROM alerts WHERE kind = 'orphan_guard'")[0].n, 1);
});

test('health reports D1 ok and the last metering run age; stale metering is degraded', async () => {
  const e = mkEnv();
  await prov(e, 'i');
  await hourly(e, T0 + H + 5 * M);
  let res = await handleRequest(new Request('https://broker.example.com/health'), e, T0 + H + 35 * M);
  let body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.d1, 'ok');
  assert.equal(body.metering.age_minutes, 30);
  assert.equal(body.metering_stale, false);
  res = await handleRequest(new Request('https://broker.example.com/health'), e, T0 + 5 * H);
  body = await res.json();
  assert.equal(res.status, 503);
  assert.equal(body.metering_stale, true);
});

test('Workplane DA: the teamspace service instance has nothing blocking terraform destroy and no dependants', () => {
  const dir = new URL('../../modules/team-console-core/', import.meta.url);
  if (!existsSync(dir)) return; // broker checked out on its own
  const tf = readFileSync(new URL('subscription.tf', dir), 'utf8');
  const block = tf.slice(tf.indexOf('resource "ibm_resource_instance" "workplane"'));
  const body = block.slice(0, block.indexOf('\n}\n') + 3);
  assert.ok(body.includes('service           = "teamspace"'));
  assert.doesNotMatch(body, /prevent_destroy|ignore_changes|create_before_destroy/);
  // A leaf resource is destroyed in Terraform's first wave, before anything else can fail.
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.tf'))) {
    assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8'), /ibm_resource_instance\.workplane\b/, `${f} must not depend on the workplane instance`);
  }
});
