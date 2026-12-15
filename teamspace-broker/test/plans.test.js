// The Free plan: one per account, enforced by this broker even when requests race, and the move from "lite" to "free".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { env as mkEnv, fakeFetch, iamOk, T0, H } from './fakes.js';
import { call, provisionBody } from './helpers.js';
import { handleScheduled } from '../src/index.js';

const FEB = Date.UTC(2027, 1, 1);

const prov = (e, id, now = T0, plan = 'plan-std', acct = 'a') => call(e, 'PUT', `/v2/service_instances/${id}`, { body: provisionBody(plan, acct, id), now });
const patch = (e, id, plan, now) => call(e, 'PATCH', `/v2/service_instances/${id}`, { body: { service_id: 'svc-1', plan_id: plan }, now });
const del = (e, id, now) => call(e, 'DELETE', `/v2/service_instances/${id}?service_id=svc-1&plan_id=plan-std`, { now });
const enable = (e, id, enabled, now) => call(e, 'PUT', `/bluemix_v1/service_instances/${id}`, { body: { enabled }, now });

test('race: Free provisions arriving together leave one; the same request twice creates one', async () => {
  const e = mkEnv();
  const rs = await Promise.all(['f1', 'f2', 'f3'].map((id) => prov(e, id, T0, 'plan-free')));
  assert.deepEqual(rs.map((r) => r.status).sort(), [201, 400, 400]);
  assert.equal(rs.find((r) => r.status === 400).json.error, 'FreeLimitReached');
  assert.equal(e.DB.q('SELECT COUNT(*) n FROM instances')[0].n, 1);
  assert.equal(e.DB.q('SELECT COUNT(*) n FROM plan_periods')[0].n, 1);
  const twice = await Promise.all([prov(e, 's'), prov(e, 's')]);
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 201]);
  assert.equal(e.DB.q("SELECT COUNT(*) n FROM plan_periods WHERE instance_id = 's'")[0].n, 1);
  // Once the free one is deleted the slot is open again.
  const winner = e.DB.q("SELECT id FROM instances WHERE plan = 'free'")[0].id;
  await del(e, winner, T0 + H);
  assert.equal((await prov(e, 'f4', T0 + H, 'plan-free')).status, 201);
});

test('race: two instances moving to Free together leave one there, and the refused one keeps billing', async () => {
  const e = mkEnv();
  await prov(e, 'a1');
  await prov(e, 'a2');
  const rs = await Promise.all([patch(e, 'a1', 'plan-free', T0 + H), patch(e, 'a2', 'plan-free', T0 + H)]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 422]);
  assert.deepEqual(e.DB.q('SELECT plan FROM plan_periods WHERE end_ms IS NULL ORDER BY plan').map((r) => r.plan), ['free', 'standard']);
  const refused = rs[0].status === 422 ? 'a1' : 'a2';
  assert.equal(e.DB.q('SELECT COUNT(*) n FROM plan_periods WHERE instance_id = ?', refused)[0].n, 1);
});

test('race: repeated plan changes, enables, and an enable against a delete never leave a stray open period', async () => {
  const e = mkEnv();
  const open = (id) => e.DB.q('SELECT COUNT(*) n FROM plan_periods WHERE instance_id = ? AND end_ms IS NULL', id)[0].n;
  await prov(e, 'i', T0, 'plan-free');
  await Promise.all([patch(e, 'i', 'plan-std', T0 + H), patch(e, 'i', 'plan-std', T0 + H)]);
  assert.equal(open('i'), 1);
  await enable(e, 'i', false, T0 + 2 * H);
  await Promise.all([enable(e, 'i', true, T0 + 3 * H), enable(e, 'i', true, T0 + 3 * H)]);
  assert.equal(open('i'), 1);
  await enable(e, 'i', false, T0 + 4 * H);
  await Promise.all([del(e, 'i', T0 + 5 * H), enable(e, 'i', true, T0 + 5 * H)]);
  assert.equal(open('i'), 0);
});

// Make the next read of an instance row return what it holds now, so the request that does it acts on a stale row.
function freezeNextRead(e) {
  const db = e.DB;
  const real = db.prepare.bind(db);
  const row = db.q('SELECT * FROM instances')[0];
  return (fn) => {
    let used = false;
    db.prepare = (sql) => (!used && sql.startsWith('SELECT * FROM instances WHERE id') ? ((used = true), { bind: () => ({ first: async () => row }) }) : real(sql));
    return fn().finally(() => { db.prepare = real; });
  };
}

test('race: a disable and an enable acting on stale rows leave billing matching the last one, both ways round', async () => {
  const at = (e) => [e.DB.q('SELECT enabled FROM instances')[0].enabled, e.DB.q('SELECT COUNT(*) n FROM plan_periods WHERE end_ms IS NULL')[0].n];
  const bills = async (e) => {
    await handleScheduled('5 * * * *', e, fakeFetch([iamOk, ['/usage', (u, i) => ({ status: 202, body: { resources: JSON.parse(i.body).map(() => ({ status: 201 })) } })]]), () => FEB + H);
    return e.DB.q("SELECT COUNT(*) n FROM usage_queue WHERE month = '2027-02'")[0].n;
  };
  // Disabled; a repeated disable reads that, an enable commits, then the disable lands.
  const a = mkEnv();
  await prov(a, 'i');
  await enable(a, 'i', false, T0 + H);
  const staleA = freezeNextRead(a);
  await enable(a, 'i', true, T0 + 2 * H);
  await staleA(() => enable(a, 'i', false, T0 + 2 * H + 1));
  assert.deepEqual(at(a), [0, 0], 'suspended, so not billed');
  assert.equal(await bills(a), 0);
  // Enabled; a repeated enable reads that, a disable commits, then the enable lands.
  const b = mkEnv();
  await prov(b, 'i');
  const staleB = freezeNextRead(b);
  await enable(b, 'i', false, T0 + H);
  await staleB(() => enable(b, 'i', true, T0 + H + 1));
  assert.deepEqual(at(b), [1, 1], 'active, so billed');
  assert.equal(await bills(b), 1);
});

test('migration 0003: lite rows become free with their plan IDs, periods and foreign key intact; the hourly queue is gone', () => {
  const db = new DatabaseSync(':memory:');
  const apply = (f) => db.exec(`BEGIN;${readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8')}COMMIT;`);
  apply('0001.sql');
  apply('0002.sql');
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1, 'as on D1');
  db.exec(`INSERT INTO instances (id, account_id, plan, plan_id, service_id, region, created_at, updated_at, enabled, state_reason)
    VALUES ('l', 'a', 'lite', 'ID-1', 's', 'us-south', 1, 2, 0, 'X'), ('s', 'a', 'standard', 'ID-2', 's', 'us-south', 1, 2, 1, NULL);
    INSERT INTO plan_periods (instance_id, plan, plan_id, start_ms, end_ms) VALUES ('l', 'lite', 'ID-1', 1, 2), ('s', 'standard', 'ID-2', 1, NULL);
    INSERT INTO usage_queue (instance_id, resource_instance_crn, plan_id, region, window_start, window_end, measure, quantity, status, attempts)
    VALUES ('s', 'c', 'ID-2', 'r', 0, 10, 'INSTANCE_HOURS', 1, 'dead', 12);
    INSERT INTO meta (key, value) VALUES ('metering_cursor', '5'), ('recon', '{}');`);
  apply('0003.sql');
  const q = (sql) => db.prepare(sql).all().map((r) => ({ ...r }));
  assert.deepEqual(q('SELECT id, plan, plan_id, enabled, state_reason FROM instances ORDER BY id'), [
    { id: 'l', plan: 'free', plan_id: 'ID-1', enabled: 0, state_reason: 'X' },
    { id: 's', plan: 'standard', plan_id: 'ID-2', enabled: 1, state_reason: null },
  ]);
  assert.deepEqual(q('SELECT instance_id, plan, end_ms FROM plan_periods ORDER BY id'), [
    { instance_id: 'l', plan: 'free', end_ms: 2 },
    { instance_id: 's', plan: 'standard', end_ms: null },
  ]);
  assert.deepEqual(q('SELECT * FROM usage_queue'), [], 'hourly records are never sent');
  assert.deepEqual(q('SELECT key FROM meta'), [{ key: 'recon' }]);
  assert.deepEqual(q('PRAGMA foreign_key_check'), []);
  assert.throws(() => db.exec("INSERT INTO plan_periods (instance_id, plan, plan_id, start_ms) VALUES ('ghost', 'free', 'x', 1)"), /FOREIGN KEY/);
});
