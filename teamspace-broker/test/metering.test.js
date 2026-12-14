import { test } from 'node:test';
import assert from 'node:assert/strict';
import { env as mkEnv, fakeFetch, iamOk, T0, H } from './fakes.js';
import { call, provisionBody } from './helpers.js';
import { hourlyUsage } from '../src/metering.js';
import { handleScheduled } from '../src/index.js';

const accepted = (records) => ({ status: 202, body: { resources: records.map(() => ({ status: 201 })) } });
const meteringOk = ['/v4/metering/resources/', (url, init) => accepted(JSON.parse(init.body))];
const hourly = (e, f, at) => handleScheduled('5 * * * *', e, f, () => at);
const prov = (e, id, plan, now, acct = 'a') => call(e, 'PUT', `/v2/service_instances/${id}`, { body: provisionBody(plan, acct, id), now });
const patch = (e, id, plan, now) => call(e, 'PATCH', `/v2/service_instances/${id}`, { body: { service_id: 'svc-1', plan_id: plan }, now });
const del = (e, id, plan, now) => call(e, 'DELETE', `/v2/service_instances/${id}?service_id=svc-1&plan_id=${plan}`, { now });

test('hourlyUsage: whole hours, partial first/last hour, open periods, clipping', () => {
  const p = [{ instance_id: 'i', start_ms: T0 + 0.25 * H, end_ms: T0 + 2.5 * H }];
  assert.deepEqual(hourlyUsage(p, T0, T0 + 3 * H).map((r) => [r.window_start - T0, r.quantity]), [[0, 0.75], [H, 1], [2 * H, 0.5]]);
  const open = [{ instance_id: 'i', start_ms: T0 - 5 * H, end_ms: null }];
  assert.deepEqual(hourlyUsage(open, T0, T0 + 2 * H).map((r) => r.quantity), [1, 1]);
  // Two Standard stretches in one hour (std -> lite -> std) add up in one record.
  const two = [
    { instance_id: 'i', start_ms: T0, end_ms: T0 + H / 4 },
    { instance_id: 'i', start_ms: T0 + H / 2, end_ms: T0 + H },
  ];
  assert.deepEqual(hourlyUsage(two, T0, T0 + H).map((r) => r.quantity), [0.75]);
  assert.equal(hourlyUsage([{ instance_id: 'i', start_ms: T0 + H, end_ms: T0 + H }], T0, T0 + 2 * H).length, 0);
});

test('metering: Standard instance-hours are submitted once per hour with IBM record shape; Lite never', async () => {
  const e = mkEnv();
  await prov(e, 'std', 'plan-std', T0 + 0.5 * H);
  await prov(e, 'lite', 'plan-lite', T0, 'b');
  const f = fakeFetch([iamOk, meteringOk]);
  const r = await hourly(e, f, T0 + 2 * H + 5 * 60_000);
  assert.equal(r.metering.status, 'ok');
  assert.equal(r.metering.sent, 2);
  const post = f.calls.find((c) => c.url.includes('/usage'));
  assert.equal(post.url, 'https://billing.cloud.ibm.com/v4/metering/resources/svc-1/usage');
  assert.equal(post.init.headers.authorization, 'Bearer tok'); // pragma: allowlist secret
  const body = JSON.parse(post.init.body);
  assert.deepEqual(body[0], {
    resource_instance_id: 'crn:v1:bluemix:public:teamspace:us-south:a/a:std::',
    plan_id: 'plan-std',
    region: 'us-south',
    start: T0,
    end: T0 + H,
    measured_usage: [{ measure: 'INSTANCE_HOURS', quantity: 0.5 }],
  });
  assert.equal(body[1].measured_usage[0].quantity, 1);
  assert.ok(body.every((b) => b.plan_id === 'plan-std'));
  // Same hour again: nothing new is queued or sent (idempotent windows).
  const again = await hourly(e, fakeFetch([iamOk, meteringOk]), T0 + 2 * H + 30 * 60_000);
  assert.equal(again.metering.enqueued, 0);
  assert.equal(again.metering.sent, 0);
  assert.equal(e.DB.q("SELECT COUNT(*) n FROM usage_queue WHERE status='sent'")[0].n, 2);
});

test('metering: plan switch mid-hour and deprovision bill exact fractions', async () => {
  const e = mkEnv();
  await prov(e, 'i', 'plan-lite', T0);
  await patch(e, 'i', 'plan-std', T0 + 20 * 60_000); // Standard from :20
  await patch(e, 'i', 'plan-lite', T0 + H + 30 * 60_000); // back to Lite at 1:30
  await patch(e, 'i', 'plan-std', T0 + 2 * H); // Standard again at 2:00
  await del(e, 'i', 'plan-std', T0 + 2 * H + 15 * 60_000); // deleted at 2:15
  await hourly(e, fakeFetch([iamOk, meteringOk]), T0 + 4 * H);
  const q = e.DB.q('SELECT window_start, quantity FROM usage_queue ORDER BY window_start');
  assert.deepEqual(q.map((r) => [(r.window_start - T0) / H, r.quantity]), [[0, 0.666667], [1, 0.5], [2, 0.25]]);
});

test('metering: batches of at most 100 records, capped batches per run, within the subrequest budget', async () => {
  const e = mkEnv({ MAX_METERING_BATCHES: '2' });
  for (let i = 0; i < 130; i++) await prov(e, `s${i}`, 'plan-std', T0);
  const f = fakeFetch([iamOk, meteringOk]);
  const r = await hourly(e, f, T0 + 2 * H); // 2 hours x 130 = 260 records
  const posts = f.calls.filter((c) => c.url.includes('/usage'));
  assert.equal(posts.length, 2);
  assert.ok(posts.every((p) => JSON.parse(p.init.body).length <= 100));
  assert.equal(r.metering.sent, 200);
  assert.ok(f.calls.length <= 45);
  assert.equal(e.DB.q("SELECT COUNT(*) n FROM usage_queue WHERE status='pending'")[0].n, 60);
  const next = await hourly(e, fakeFetch([iamOk, meteringOk]), T0 + 2 * H + 10 * 60_000);
  assert.equal(next.metering.sent, 60);
});

test('metering: subrequest budget is never exceeded even with a large backlog', async () => {
  const e = mkEnv({ MAX_METERING_BATCHES: '1000', MAX_SUBREQUESTS: '5' });
  for (let i = 0; i < 20; i++) await prov(e, `s${i}`, 'plan-std', T0);
  await hourly(e, fakeFetch([iamOk, meteringOk]), T0 + 48 * H); // 960 records
  const f = fakeFetch([iamOk, meteringOk]);
  await hourly(e, f, T0 + 48 * H + 60_000);
  assert.ok(f.calls.length <= 5, `used ${f.calls.length}`);
});

test('metering: catch-up after downtime is bounded per run and resumes from the cursor', async () => {
  const e = mkEnv({ MAX_CATCH_UP_HOURS: '10' });
  await prov(e, 'i', 'plan-std', T0);
  const r1 = await hourly(e, fakeFetch([iamOk, meteringOk]), T0 + 30 * H);
  assert.equal(r1.metering.enqueued, 10);
  const r2 = await hourly(e, fakeFetch([iamOk, meteringOk]), T0 + 30 * H + 60_000);
  assert.equal(r2.metering.enqueued, 10);
  assert.equal(e.DB.q('SELECT MAX(window_start) m FROM usage_queue')[0].m, T0 + 19 * H);
});

test('IBM failures: 5xx retried with backoff across runs; per-record rejects and 409 duplicates handled', async () => {
  const e = mkEnv();
  await prov(e, 'a1', 'plan-std', T0);
  await prov(e, 'a2', 'plan-std', T0, 'b');
  const down = fakeFetch([iamOk, ['/usage', () => ({ status: 503 })]]);
  const r1 = await hourly(e, down, T0 + H + 60_000);
  assert.equal(r1.metering.status, 'failed');
  let rows = e.DB.q('SELECT attempts, next_attempt_at, last_error FROM usage_queue');
  assert.ok(rows.every((r) => r.attempts === 1 && r.next_attempt_at > T0 + H + 60_000 && /503/.test(r.last_error)));
  // Too early for the retry: nothing is sent.
  const early = fakeFetch([iamOk, meteringOk]);
  await hourly(e, early, T0 + H + 10 * 60_000);
  assert.equal(early.calls.filter((c) => c.url.includes('/usage')).length, 0);
  // Next hourly run: one record accepted as duplicate, one rejected (400) and rescheduled.
  const mixed = fakeFetch([iamOk, ['/usage', () => ({ status: 202, body: { resources: [{ status: 409 }, { status: 400, code: 'bad', message: 'no' }] } })]]);
  const r2 = await hourly(e, mixed, T0 + 2 * H + 60_000);
  assert.equal(r2.metering.status, 'partial');
  rows = e.DB.q('SELECT window_start, status, attempts, last_error FROM usage_queue ORDER BY id');
  assert.equal(rows.filter((r) => r.status === 'sent').length >= 1, true);
  assert.ok(rows.some((r) => r.status === 'pending' && r.attempts === 2 && /400/.test(r.last_error)));
});

test('IAM failure fails the run; two consecutive failures raise one alert and call ALERT_WEBHOOK', async () => {
  const e = mkEnv({ ALERT_WEBHOOK: 'https://hooks.example.com/x' });
  await prov(e, 'a1', 'plan-std', T0);
  const hook = [];
  const bad = () => fakeFetch([['/identity/token', () => ({ status: 400 })], ['hooks.example.com', (u, i) => (hook.push(JSON.parse(i.body)), { status: 200 })]]);
  assert.equal((await hourly(e, bad(), T0 + H)).metering.status, 'failed');
  assert.equal(e.DB.q('SELECT * FROM alerts').length, 0);
  await hourly(e, bad(), T0 + 2 * H);
  await hourly(e, bad(), T0 + 3 * H);
  const alerts = e.DB.q('SELECT * FROM alerts');
  assert.equal(alerts.length, 1, 'one alert per failure streak');
  assert.equal(alerts[0].kind, 'metering');
  assert.ok(alerts[0].notified_at);
  assert.equal(hook.length, 1);
  assert.match(hook[0].text, /metering/);
  const h = await call(e, 'GET', '/health', { headers: { authorization: '' }, now: T0 + 3 * H });
  assert.equal(h.status, 503);
  assert.equal(h.json.status, 'degraded');
  assert.equal(h.json.metering.status, 'failed');
  assert.equal(h.json.usage_backlog.pending, 3);
  // Recovery: backed-off records go out as each one comes due.
  await hourly(e, fakeFetch([iamOk, meteringOk]), T0 + 4 * H);
  await hourly(e, fakeFetch([iamOk, meteringOk]), T0 + 6 * H);
  const ok = await call(e, 'GET', '/health', { now: T0 + 6 * H + 25 * H });
  assert.equal(ok.json.metering.status, 'ok');
  assert.equal(ok.json.usage_backlog.pending, 0);
});

test('records that keep failing go dead after MAX_METERING_ATTEMPTS and raise an alert', async () => {
  const e = mkEnv({ MAX_METERING_ATTEMPTS: '2' });
  await prov(e, 'a1', 'plan-std', T0);
  const reject = () => fakeFetch([iamOk, ['/usage', () => ({ status: 202, body: { resources: [{ status: 400 }] } })]]);
  await hourly(e, reject(), T0 + H);
  await hourly(e, reject(), T0 + 2 * H);
  const rows = e.DB.q("SELECT status FROM usage_queue WHERE window_start = ?", T0);
  assert.equal(rows[0].status, 'dead');
  assert.ok(e.DB.q("SELECT * FROM alerts WHERE kind = 'metering_dead'").length >= 1);
});

test('health with no runs yet is ok', async () => {
  const r = await call(mkEnv(), 'GET', '/health', { headers: { authorization: '' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.metering, null);
});
