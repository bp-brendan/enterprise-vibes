// Monthly metering on IBM's Instance metric (monthlyproration). Sources for what IBM accepts:
// https://cloud.ibm.com/docs/sell?topic=sell-service-metering-integration and https://cloud.ibm.com/apidocs/usage-metering
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { env as mkEnv, fakeFetch, iamOk, T0, H } from './fakes.js';
import { call, provisionBody } from './helpers.js';
import { handleScheduled } from '../src/index.js';

const M = 60_000;
const D = 24 * H;
const JAN = Date.UTC(2027, 0, 1);
const FEB = Date.UTC(2027, 1, 1);
const MAR = Date.UTC(2027, 2, 1);
const all = (status, extra = {}) => ['/usage', (u, init) => ({ status: 202, body: { resources: JSON.parse(init.body).map(() => ({ status, ...extra })) } })];
const meteringOk = all(201);
const ok = () => fakeFetch([iamOk, meteringOk]);
const hourly = (e, f, at) => handleScheduled('5 * * * *', e, f, () => at);
const run = async (e, at, f = ok()) => (await hourly(e, f, at)).metering;
const sentIn = (f) => f.calls.filter((c) => c.url.includes('/usage')).flatMap((c) => JSON.parse(c.init.body));
const prov = (e, id, plan, now, acct = 'a') => call(e, 'PUT', `/v2/service_instances/${id}`, { body: provisionBody(plan, acct, id), now });
const patch = (e, id, plan, now) => call(e, 'PATCH', `/v2/service_instances/${id}`, { body: { service_id: 'svc-1', plan_id: plan }, now });
const del = (e, id, now) => call(e, 'DELETE', `/v2/service_instances/${id}?service_id=svc-1&plan_id=plan-std`, { now });
const enable = (e, id, enabled, now) => call(e, 'PUT', `/bluemix_v1/service_instances/${id}`, { body: { enabled }, now });
const alerts = (e, kind) => e.DB.q('SELECT * FROM alerts WHERE kind = ? ORDER BY id', kind);
// What was queued for an instance: the moments billed, as dates.
const billed = (e, id = 'i') => e.DB.q('SELECT at FROM usage_queue WHERE instance_id = ? ORDER BY at', id).map((r) => new Date(r.at).toISOString().slice(0, 16));

test('record shape: Instance, quantity 1, start = end = creation; once a month; Free never', async () => {
  const e = mkEnv();
  const created = JAN + 15 * D + 9.5 * H; // 16 January 09:30
  await prov(e, 'i', 'plan-std', created);
  await prov(e, 'free', 'plan-free', created, 'b');
  const f = ok();
  assert.equal((await run(e, created + 35 * M, f)).sent, 1);
  const post = f.calls.find((c) => c.url.includes('/usage'));
  assert.equal(post.url, 'https://billing.cloud.ibm.com/v4/metering/resources/svc-1/usage');
  assert.equal(post.init.headers.authorization, 'Bearer tok'); // pragma: allowlist secret
  assert.deepEqual(JSON.parse(post.init.body), [{
    resource_instance_id: 'crn:v1:bluemix:public:teamspace:us-south:a/a:i::',
    plan_id: 'plan-std',
    region: 'us-south',
    start: created, // IBM prorates from this day; we send the full quantity
    end: created,
    measured_usage: [{ measure: 'INSTANCE', quantity: 1 }],
  }]);
  // Every later run in the month adds nothing; each new month adds one record at its first moment.
  for (const at of [created + 2 * H, JAN + 30 * D, FEB + 5 * M, FEB + H, FEB + 10 * D, MAR + 5 * M]) await run(e, at, f);
  assert.deepEqual(sentIn(f).map((r) => [r.start, r.end]), [[created, created], [FEB, FEB], [MAR, MAR]]);
  assert.equal(billed(e, 'free').length, 0);
});

test('METERING_MEASURE sets the metric ID in one place', async () => {
  const e = mkEnv({ METERING_MEASURE: 'instances' });
  await prov(e, 'i', 'plan-std', T0);
  const f = ok();
  await run(e, T0 + H, f);
  assert.equal(sentIn(f)[0].measured_usage[0].measure, 'instances');
});

test('deletion: the month already reported stands, no record after it, and none for a month it never saw', async () => {
  const e = mkEnv();
  await prov(e, 'i', 'plan-std', T0);
  await prov(e, 'turn', 'plan-std', T0);
  await prov(e, 'feb', 'plan-std', T0);
  await run(e, T0 + H);
  await del(e, 'i', T0 + 2 * D);
  await del(e, 'turn', FEB); // exactly as February starts: not in February
  await del(e, 'feb', FEB + M); // a minute into February: IBM's full month
  for (const at of [FEB + 5 * M, MAR + 5 * M]) await run(e, at);
  assert.deepEqual(billed(e), ['2027-01-04T00:00']);
  assert.deepEqual(billed(e, 'turn'), ['2027-01-04T00:00']);
  assert.deepEqual(billed(e, 'feb'), ['2027-01-04T00:00', '2027-02-01T00:00']);
});

test('created and deleted between two runs is still one record, at a moment inside its life', async () => {
  const e = mkEnv();
  await prov(e, 'i', 'plan-std', T0 + 10 * M);
  await del(e, 'i', T0 + 25 * M);
  await run(e, T0 + H + 5 * M);
  assert.deepEqual(billed(e), ['2027-01-04T00:10']);
});

test('delete and recreate in the same month: two instances, so two records', async () => {
  const e = mkEnv();
  await prov(e, 'old', 'plan-std', T0);
  await del(e, 'old', T0 + 5 * D);
  await prov(e, 'new', 'plan-std', T0 + 6 * D);
  await run(e, T0 + 7 * D);
  await run(e, FEB + 5 * M);
  assert.deepEqual(billed(e, 'old'), ['2027-01-04T00:00']);
  assert.deepEqual(billed(e, 'new'), ['2027-01-10T00:00', '2027-02-01T00:00']);
});

test('Free to Standard: billed from the change; back to Free stops the next month; there and back adds nothing', async () => {
  const e = mkEnv();
  await prov(e, 'i', 'plan-free', T0);
  await run(e, T0 + H);
  assert.deepEqual(billed(e), []);
  await patch(e, 'i', 'plan-std', T0 + 2 * D);
  await run(e, T0 + 2 * D + H);
  await patch(e, 'i', 'plan-free', T0 + 3 * D);
  await patch(e, 'i', 'plan-std', T0 + 4 * D);
  await run(e, T0 + 4 * D + H);
  await patch(e, 'i', 'plan-free', T0 + 5 * D);
  await run(e, FEB + 5 * M); // all of February on Free so far
  assert.deepEqual(billed(e), ['2027-01-06T00:00']);
  await patch(e, 'i', 'plan-std', FEB + 9 * D);
  await run(e, FEB + 9 * D + H);
  assert.deepEqual(billed(e), ['2027-01-06T00:00', '2027-02-10T00:00']);
});

test('disable and enable: same month adds nothing, a month disabled throughout is free, enabling later bills from then', async () => {
  const e = mkEnv();
  await prov(e, 'i', 'plan-std', T0);
  await run(e, T0 + H);
  await enable(e, 'i', false, T0 + D);
  await enable(e, 'i', true, T0 + 2 * D);
  await run(e, T0 + 2 * D + H);
  await enable(e, 'i', false, T0 + 3 * D);
  for (const at of [FEB + 5 * M, FEB + 20 * D, MAR + 5 * M]) await run(e, at);
  assert.deepEqual(billed(e), ['2027-01-04T00:00']);
  await enable(e, 'i', true, MAR + 11 * D);
  await run(e, MAR + 11 * D + H);
  assert.deepEqual(billed(e), ['2027-01-04T00:00', '2027-03-12T00:00']);
});

test('runs missed around the turn of the month are caught up for both months', async () => {
  const e = mkEnv();
  await prov(e, 'late', 'plan-std', FEB - 10 * M);
  await prov(e, 'gone', 'plan-std', FEB - 9 * M);
  await del(e, 'gone', FEB - 5 * M);
  const f = ok();
  await run(e, FEB + 5 * H, f);
  assert.deepEqual(billed(e, 'late'), ['2027-01-31T23:50', '2027-02-01T00:00']);
  assert.deepEqual(billed(e, 'gone'), ['2027-01-31T23:51']);
  assert.equal(sentIn(f).length, 3);
});

test('batches of at most 100 records, capped per run and within the subrequest budget', async () => {
  const e = mkEnv({ MAX_METERING_BATCHES: '2' });
  for (let i = 0; i < 260; i++) await prov(e, `s${i}`, 'plan-std', T0);
  const f = ok();
  assert.equal((await run(e, T0 + H, f)).sent, 200);
  const posts = f.calls.filter((c) => c.url.includes('/usage'));
  assert.deepEqual(posts.map((p) => JSON.parse(p.init.body).length), [100, 100]);
  assert.equal((await run(e, T0 + 2 * H)).sent, 60);
  const small = mkEnv({ MAX_METERING_BATCHES: '1000', MAX_SUBREQUESTS: '5' });
  for (let i = 0; i < 600; i++) await prov(small, `s${i}`, 'plan-std', T0);
  const g = ok();
  await run(small, T0 + H, g);
  assert.ok(g.calls.length <= 5, `used ${g.calls.length}`);
});

test('a resend after a lost answer is identical even if the instance changed, so IBM\'s 409 settles it', async () => {
  const e = mkEnv();
  await prov(e, 'i', 'plan-std', T0 + 10 * M);
  const lost = fakeFetch([iamOk, ['/usage', () => { throw new Error('timeout'); }]]);
  assert.equal((await run(e, T0 + H + 5 * M, lost)).status, 'failed');
  await del(e, 'i', T0 + H + 30 * M);
  const early = ok();
  await run(e, T0 + H + 40 * M, early);
  assert.equal(sentIn(early).length, 0, 'not due again until the next hourly run');
  const dup = fakeFetch([iamOk, all(409)]);
  await run(e, T0 + 2 * H + 5 * M, dup);
  assert.deepEqual(sentIn(dup), sentIn(lost));
  assert.deepEqual(e.DB.q('SELECT status, last_error FROM usage_queue'), [{ status: 'sent', last_error: 'duplicate (already recorded)' }]);
  const after = ok();
  await run(e, T0 + 3 * H + 5 * M, after);
  assert.equal(sentIn(after).length, 0);
});

test('only a per-record 201 counts as accepted; a missing or other status is sent again', async () => {
  const e = mkEnv();
  await prov(e, 'i', 'plan-std', T0);
  const status = () => e.DB.q('SELECT status FROM usage_queue')[0].status;
  await run(e, T0 + H, fakeFetch([iamOk, ['/usage', () => ({ status: 202, body: {} })]]));
  assert.equal(status(), 'pending');
  const r = await run(e, T0 + 2 * H, fakeFetch([iamOk, all(202)]));
  assert.equal(status(), 'pending');
  assert.equal(r.status, 'partial');
  await run(e, T0 + 3 * H);
  assert.equal(status(), 'sent');
});

test('retries: every hourly run, warned early, expired at two days as lost revenue and never sent again', async () => {
  const e = mkEnv({ ALERT_WEBHOOK: 'https://hooks.example.com/x' });
  const hooks = [];
  const reject = () => fakeFetch([iamOk, all(400, { code: 'bad' }), ['hooks.example.com', (u, i) => (hooks.push(JSON.parse(i.body).kind), {})]]);
  await prov(e, 'i', 'plan-std', T0);
  for (let h = 0; h < 48; h++) {
    const f = reject();
    const r = await run(e, T0 + h * H + 5 * M, f);
    assert.equal(sentIn(f).length, 1, `hour ${h}: retried`);
    assert.equal(r.expired, 0);
    if (h === 11) assert.equal(alerts(e, 'metering_expiring').length, 0);
    if (h === 12) assert.equal(alerts(e, 'metering_expiring').length, 1, 'warned with about 36 hours left');
  }
  assert.match(alerts(e, 'metering_expiring')[0].message, /2027-01-06T00:00:00/);
  assert.equal(alerts(e, 'metering_expiring').length, 3, 'repeated every 12 hours, not every run');
  const f = reject();
  assert.equal((await run(e, T0 + 48 * H + 5 * M, f)).expired, 1);
  assert.equal(sentIn(f).length, 0);
  assert.deepEqual(e.DB.q('SELECT status, attempts FROM usage_queue'), [{ status: 'expired', attempts: 48 }]);
  assert.match(alerts(e, 'metering_expired')[0].message, /lost revenue/);
  assert.ok(hooks.includes('metering_expiring') && hooks.includes('metering_expired'));
  // The month stays closed: not sent again, not queued again, alerted once. The next month is billed as usual.
  const late = ok();
  await run(e, T0 + 60 * H, late);
  assert.equal(sentIn(late).length, 0);
  assert.equal(alerts(e, 'metering_expired').length, 1);
  const health = await call(e, 'GET', '/health', { now: T0 + 60 * H });
  assert.equal(health.json.usage_expired, 1);
  assert.equal(health.json.usage_backlog.submit_by, null);
  await run(e, FEB + 5 * M, late);
  assert.deepEqual(sentIn(late).map((r) => r.start), [FEB]);
});

test('IBM answering expired_usage marks the record expired at once', async () => {
  const e = mkEnv();
  await prov(e, 'i', 'plan-std', T0);
  const r = await run(e, T0 + H, fakeFetch([iamOk, all(400, { code: 'expired_usage', message: 'Usage should be submitted within 172800000ms' })]));
  assert.equal(r.expired, 1);
  assert.equal(r.failed, 0);
  assert.equal(e.DB.q('SELECT status FROM usage_queue')[0].status, 'expired');
  assert.equal(alerts(e, 'metering_expired').length, 1);
});

test('records IBM refuses go behind good ones', async () => {
  const e = mkEnv({ MAX_METERING_BATCHES: '1' });
  for (let i = 0; i < 100; i++) await prov(e, `bad${i}`, 'plan-std', T0);
  await run(e, T0 + H, fakeFetch([iamOk, all(400)]));
  await prov(e, 'good', 'plan-std', T0 + H);
  const f = ok();
  await run(e, T0 + 2 * H, f);
  assert.match(sentIn(f)[0].resource_instance_id, /:good::/);
});

test('submit-test-usage.mjs dry run builds the same record', () => {
  const script = new URL('../scripts/submit-test-usage.mjs', import.meta.url).pathname;
  const go = (...extra) => spawnSync(process.execPath, [script, '--service-id', 's', '--plan', 'p', '--instance', 'crn:x', ...extra], { encoding: 'utf8', env: { PATH: process.env.PATH } });
  const r = go('--at', String(Date.now() - H));
  assert.equal(r.status, 0);
  const [rec] = JSON.parse(r.stdout.slice(r.stdout.indexOf('['), r.stdout.indexOf('\n]') + 2));
  assert.equal(rec.start, rec.end);
  assert.deepEqual(rec.measured_usage, [{ measure: 'INSTANCE', quantity: 1 }]);
  assert.match(go('--at', String(T0 - 365 * D)).stderr, /two days/);
  assert.equal(go('--at', 'x').status, 2);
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
  assert.equal(h.json.usage_backlog.pending, 1);
  assert.equal(h.json.usage_backlog.submit_by, new Date(T0 + 48 * H).toISOString());
  // Recovery: the record goes out on the next run.
  await hourly(e, fakeFetch([iamOk, meteringOk]), T0 + 4 * H);
  await hourly(e, fakeFetch([iamOk, meteringOk]), T0 + 6 * H);
  const ok = await call(e, 'GET', '/health', { now: T0 + 6 * H + 25 * H });
  assert.equal(ok.json.metering.status, 'ok');
  assert.equal(ok.json.usage_backlog.pending, 0);
});

test('health with no runs yet is ok', async () => {
  const r = await call(mkEnv(), 'GET', '/health', { headers: { authorization: '' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.metering, null);
});
