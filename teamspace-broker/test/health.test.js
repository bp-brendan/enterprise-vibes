// /health is what the outside check reads, so "degraded" must cover everything that needs a person, and nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { env as mkEnv, fakeFetch, iamOk, T0, H } from './fakes.js';
import { call, provisionBody } from './helpers.js';
import { handleScheduled, jobContext, DAILY_CRON } from '../src/index.js';
import { runMetering } from '../src/metering.js';

const M = 60_000;
const prov = (e, id, plan = 'plan-std') => call(e, 'PUT', `/v2/service_instances/${id}`, { body: provisionBody(plan, id, id), now: T0 });
const health = async (e, now) => {
  const r = await call(e, 'GET', '/health', { headers: { authorization: '' }, now });
  assert.equal(r.status, r.json.status === 'ok' ? 200 : 503);
  return r.json;
};
const noKey = () => fakeFetch([['/identity/token', () => ({ status: 400 })]]);
const metered = ['/usage', (u, init) => ({ status: 202, body: { resources: JSON.parse(init.body).map(() => ({ status: 201 })) } })];
const listing = (resources) => fakeFetch([iamOk, metered, ['/v2/resource_instances', () => ({ body: { next_url: null, resources } })]]);
const hourly = (e, f, at) => handleScheduled('5 * * * *', e, f, () => at);

test('no IBM key yet: reconciliation fails every run, health stays ok', async () => {
  const e = mkEnv();
  await handleScheduled(DAILY_CRON, e, noKey(), () => T0 + H);
  for (let n = 2; n < 6; n++) await hourly(e, noKey(), T0 + n * H);
  const h = await health(e, T0 + 5 * H + M);
  assert.equal(h.reconcile.status, 'failed');
  assert.equal(h.metering.status, 'ok');
  assert.equal(h.status, 'ok');
  assert.deepEqual(h.alert_kinds, []);
});

test('metering: one failed run is not a page, two in a row are, for as long as it lasts', async () => {
  const e = mkEnv();
  await prov(e, 'a');
  await hourly(e, noKey(), T0 + H);
  assert.equal((await health(e, T0 + H + M)).status, 'ok');
  await hourly(e, noKey(), T0 + 2 * H);
  const h = await health(e, T0 + 2 * H + M);
  assert.equal(h.status, 'degraded');
  assert.deepEqual(h.alert_kinds, ['metering']);
  // Long after the streak's only alert has aged out, the failing runs still count.
  e.DB.raw.exec('DELETE FROM alerts');
  assert.equal((await health(e, T0 + 2 * H + M)).status, 'degraded');
});

test('metering runs killed midway are stale, however often they start', async () => {
  const e = mkEnv();
  const start = (at) => e.DB.raw.exec(`INSERT INTO runs (kind, started_at, status) VALUES ('metering', ${at}, 'running')`);
  start(T0);
  assert.equal((await health(e, T0 + M)).status, 'ok', 'the first run is still going');
  for (let n = 1; n < 5; n++) start(T0 + n * H);
  assert.equal((await health(e, T0 + 4 * H + M)).metering_stale, true, 'none ever completed');
  await hourly(e, listing([]), T0 + 5 * H);
  assert.equal((await health(e, T0 + 5 * H + M)).status, 'ok');
  for (let n = 6; n < 10; n++) start(T0 + n * H);
  const h = await health(e, T0 + 9 * H + M);
  assert.equal(h.status, 'degraded');
  assert.equal(h.metering_stale, true);
});

test('records near the two-day limit, then expired, are degraded', async () => {
  const e = mkEnv();
  await prov(e, 'a');
  const refuse = () => fakeFetch([iamOk, ['/usage', (u, init) => ({ status: 202, body: { resources: JSON.parse(init.body).map(() => ({ status: 404 })) } })]]);
  for (let n = 1; n <= 47; n++) {
    await runMetering(jobContext(e, refuse(), () => T0 + n * H));
    const h = await health(e, T0 + n * H + M);
    assert.equal(h.status, n < 12 ? 'ok' : 'degraded', `hour ${n}`);
  }
  await runMetering(jobContext(e, refuse(), () => T0 + 49 * H));
  const h = await health(e, T0 + 49 * H + M);
  assert.equal(h.status, 'degraded');
  assert.equal(h.usage_expired, 1);
  assert.ok(h.alert_kinds.includes('metering_expired'));
});

test('orphans and period mismatches stay degraded from one daily run to the next, without a gap', async () => {
  const e = mkEnv();
  await prov(e, 'gone');
  e.DB.raw.exec("UPDATE plan_periods SET end_ms = start_ms"); // enabled, but nothing open
  const daily = T0 + 3 * H;
  const check = async (at) => {
    await runMetering(jobContext(e, listing([]), () => at - M)); // keep metering fresh
    const h = await health(e, at);
    assert.equal(h.status, 'degraded');
    assert.deepEqual(h.alert_kinds, ['drift', 'orphan', 'period_mismatch']);
    return h;
  };
  await handleScheduled(DAILY_CRON, e, listing([]), () => daily);
  await check(daily + 2 * M);
  assert.equal((await check(daily + 24 * H + 2 * M)).alerts_last_24h, 0, 'the next daily run is a little late');
  await handleScheduled(DAILY_CRON, e, listing([]), () => daily + 24 * H + 5 * M);
  await check(daily + 24 * H + 7 * M);
});
