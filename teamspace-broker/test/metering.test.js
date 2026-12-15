// Monthly metering on IBM's Instance metric (monthlyproration). Sources for what IBM accepts:
// https://cloud.ibm.com/docs/sell?topic=sell-service-metering-integration and https://cloud.ibm.com/apidocs/usage-metering
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFile } from 'node:child_process';
import { createServer } from 'node:http';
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
  await prov(e, 'gone', 'plan-std', FEB - 12 * M);
  await del(e, 'gone', FEB - 5 * M);
  const f = ok();
  await run(e, FEB + 5 * H, f);
  assert.deepEqual(billed(e, 'late'), ['2027-01-31T23:50', '2027-02-01T00:00']);
  assert.deepEqual(billed(e, 'gone'), ['2027-01-31T23:48']);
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
  const reject = () => fakeFetch([iamOk, all(400, { code: 'bad', message: 'instance crn:v1:bluemix:public:teamspace:us-south:a/acct-1:i:: refused' }), ['hooks.example.com', (u, i) => (hooks.push(JSON.parse(i.body)), {})]]);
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
  assert.ok(['metering_expiring', 'metering_expired'].every((k) => hooks.some((h) => h.kind === k)));
  assert.match(hooks.find((h) => h.kind === 'metering_expiring').text, /Last answer: 400 bad\./);
  assert.doesNotMatch(JSON.stringify(hooks) + JSON.stringify(e.DB.q('SELECT message FROM alerts')), /crn:|acct-1/, 'IBM\'s message stays in D1');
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

// IBM refuses the whole request when `bad` matches one of its records; otherwise accepts every record.
const poison = (bad, status = 400) => fakeFetch([iamOk, ['/usage', (u, init) => {
  const recs = JSON.parse(init.body);
  return recs.some((r) => bad.test(r.resource_instance_id)) ? { status, body: {} } : { status: 202, body: { resources: recs.map(() => ({ status: 201 })) } };
}]]);

test('one record that makes IBM refuse the request is isolated in that run and sent alone from then on', async () => {
  for (const [bad, n] of [[/:s0:/, 120], [/:s99:/, 120], [/:s(3|57|58):/, 120]]) {
    const e = mkEnv();
    for (let i = 0; i < n; i++) await prov(e, `s${i}`, 'plan-std', T0 + i);
    const count = e.DB.q('SELECT id FROM instances').filter((r) => bad.test(`:${r.id}:`)).length;
    const f = poison(bad);
    const r = await run(e, T0 + H, f);
    assert.equal(r.sent, n - count, String(bad));
    assert.equal(r.failed, count);
    assert.equal(r.status, 'partial');
    assert.ok(f.calls.length <= 45);
    assert.ok(e.DB.q("SELECT instance_id, rejected FROM usage_queue WHERE status = 'pending'").every((x) => x.rejected === 2 && bad.test(`:${x.instance_id}:`)));
    await prov(e, 'later', 'plan-std', T0 + H);
    const g = poison(bad);
    assert.equal((await run(e, T0 + 2 * H, g)).sent, 1);
    const sizes = g.calls.filter((c) => c.url.includes('/usage')).map((c) => JSON.parse(c.init.body).length);
    assert.deepEqual(sizes, Array(1 + count).fill(1), 'the good record first, then each bad one alone');
    assert.equal((await run(e, T0 + 3 * H)).sent, count, 'they go through once fixed');
  }
});

test('when IBM refuses every request the run stops early and fails, so the streak alert fires', async () => {
  const e = mkEnv();
  for (let i = 0; i < 100; i++) await prov(e, `s${i}`, 'plan-std', T0);
  const f = poison(/./, 404);
  const r = await run(e, T0 + H, f);
  assert.equal(r.status, 'failed');
  assert.ok(f.calls.filter((c) => c.url.includes('/usage')).length <= 11);
  await run(e, T0 + 2 * H, poison(/./, 404));
  assert.equal(alerts(e, 'metering').length, 1);
  for (let h = 3; h < 8; h++) await run(e, T0 + h * H);
  assert.equal(e.DB.q("SELECT COUNT(*) n FROM usage_queue WHERE status = 'sent'")[0].n, 100, 'nothing was lost');
});

test('an outage or a spent budget in the middle of a split keeps what IBM already accepted', async () => {
  const e = mkEnv();
  for (let i = 0; i < 100; i++) await prov(e, `s${i}`, 'plan-std', T0 + i);
  let calls = 0;
  const f = fakeFetch([iamOk, ['/usage', (u, init) => (++calls === 1 ? { status: 400 } : calls === 2 ? { status: 202, body: { resources: JSON.parse(init.body).map(() => ({ status: 201 })) } } : { status: 503 })]]);
  const r = await run(e, T0 + H, f);
  assert.equal(r.sent, 50);
  assert.equal(r.status, 'failed');
  assert.equal(calls, 3);
  assert.equal((await run(e, T0 + 2 * H)).sent, 50);
  const small = mkEnv({ MAX_SUBREQUESTS: '6' });
  for (let i = 0; i < 100; i++) await prov(small, `s${i}`, 'plan-std', T0 + i);
  const g = poison(/:s99:/);
  await run(small, T0 + H, g);
  assert.ok(g.calls.length <= 6);
  for (let h = 2; h < 12; h++) await run(small, T0 + h * H, poison(/:s99:/));
  assert.equal(small.DB.q("SELECT COUNT(*) n FROM usage_queue WHERE status = 'sent'")[0].n, 99);
});

test('a 40-hour outage that answers 400 or 404 to everything loses nothing and nothing is accepted twice', async () => {
  for (const status of [400, 404]) {
    const e = mkEnv();
    for (let i = 0; i < 300; i++) await prov(e, `s${i}`, 'plan-std', T0);
    for (let h = 1; h <= 40; h++) await run(e, T0 + h * H, poison(/./, status));
    assert.equal(e.DB.q('SELECT COUNT(*) n FROM usage_queue WHERE rejected = 2')[0].n, 0, 'nobody is singled out');
    const accepted = [];
    for (let h = 41; h <= 49; h++) {
      const f = ok();
      await run(e, T0 + h * H, f);
      accepted.push(...sentIn(f).map((r) => r.resource_instance_id));
    }
    assert.equal(accepted.length, 300);
    assert.equal(new Set(accepted).size, 300);
    assert.deepEqual(e.DB.q('SELECT status, COUNT(*) n FROM usage_queue GROUP BY status'), [{ status: 'sent', n: 300 }]);
  }
});

test('many bad records ahead of the good ones still make way for them', async () => {
  const e = mkEnv();
  const bad = /:s(\d|1\d):/; // s0 to s19, the oldest
  for (let i = 0; i < 100; i++) await prov(e, `s${i}`, 'plan-std', T0 + i);
  let sent = 0;
  for (let h = 1; h <= 40; h++) sent += (await run(e, T0 + h * H, poison(bad))).sent;
  assert.equal(sent, 80);
});

test('a provision the platform gave up on and deleted within the grace period is never reported', async () => {
  const e = mkEnv();
  const t = T0 + H - 60_000; // created a minute before a run
  await prov(e, 'timedout', 'plan-std', t);
  await prov(e, 'kept', 'plan-std', t);
  const f = ok();
  await run(e, t + 60_000, f);
  assert.equal(sentIn(f).length, 0, 'too young to report: its DELETE may be on the way');
  assert.equal((await del(e, 'timedout', t + 90_000)).status, 200);
  await run(e, T0 + 2 * H, f);
  await run(e, FEB + 5 * M, f);
  assert.deepEqual(billed(e, 'timedout'), []);
  assert.deepEqual(billed(e, 'kept'), ['2027-01-04T00:59', '2027-02-01T00:00']);
  // Five minutes is the limit; from there it is an ordinary instance.
  await prov(e, 'short', 'plan-std', FEB + H);
  await del(e, 'short', FEB + H + 5 * M - 1);
  await prov(e, 'long', 'plan-std', FEB + H);
  await del(e, 'long', FEB + H + 5 * M);
  await run(e, FEB + 2 * H);
  assert.deepEqual([billed(e, 'short').length, billed(e, 'long').length], [0, 1]);
});

test('the grace period also covers a disable that becomes a delete later, and a quick move to Free', async () => {
  const e = mkEnv();
  for (const id of ['reclaimed', 'restored', 'tofree']) await prov(e, id, 'plan-std', T0);
  for (const id of ['reclaimed', 'restored']) await enable(e, id, false, T0 + 2 * M);
  await patch(e, 'tofree', 'plan-free', T0 + 4 * M);
  await run(e, T0 + H);
  await run(e, T0 + 2 * D);
  await enable(e, 'restored', true, T0 + 3 * D); // it was wanted after all: billed from here
  await del(e, 'reclaimed', T0 + 7 * D);
  await run(e, T0 + 8 * D);
  await run(e, FEB + 5 * M);
  assert.deepEqual(billed(e, 'reclaimed'), []);
  assert.deepEqual(billed(e, 'tofree'), []);
  assert.deepEqual(billed(e, 'restored'), ['2027-01-07T00:00', '2027-02-01T00:00']);
});

test('a short stay across the turn of the month pays for one month, not two', async () => {
  const e = mkEnv();
  const start = FEB - 2 * M;
  for (const id of ['brief', 'under', 'hour', 'stays', 'back']) await prov(e, id, 'plan-std', start);
  await prov(e, 'old', 'plan-std', T0);
  await run(e, FEB - M); // only "old" is due yet
  await del(e, 'brief', FEB + 4 * M); // 23:58 to 00:04
  await enable(e, 'back', false, FEB + 4 * M);
  await del(e, 'old', FEB + 4 * M); // here for weeks: February is charged
  await run(e, FEB + 5 * M); // "under" and "hour" still exist, and must not be charged for February yet
  await enable(e, 'back', true, FEB + 10 * M); // a new stretch that starts in February is February's
  await del(e, 'under', start + H - 1);
  await del(e, 'hour', start + H);
  await run(e, FEB + H + 5 * M);
  await run(e, FEB + 2 * H + 5 * M);
  const jan = '2027-01-31T23:58';
  const feb = '2027-02-01T00:00';
  assert.deepEqual(billed(e, 'brief'), [jan]);
  assert.deepEqual(billed(e, 'under'), [jan]);
  assert.deepEqual(billed(e, 'hour'), [jan, feb]);
  assert.deepEqual(billed(e, 'stays'), [jan, feb]);
  assert.deepEqual(billed(e, 'back'), [jan, '2027-02-01T00:10']);
  assert.deepEqual(billed(e, 'old'), ['2027-01-04T00:00', feb]);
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

test('submit-test-usage.mjs --send succeeds only on a 201 for the record', async () => {
  const script = new URL('../scripts/submit-test-usage.mjs', import.meta.url).pathname;
  let answer;
  const server = createServer((req, res) => {
    req.resume();
    const [status, body] = req.url.includes('/identity/token') ? [200, '{"access_token":"tok"}'] : answer; // pragma: allowlist secret
    res.writeHead(status, { 'content-type': 'application/json' }).end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const go = () => new Promise((resolve) => {
    execFile(process.execPath, [script, '--service-id', 's', '--plan', 'p', '--instance', 'crn:x', '--iam-url', base, '--metering-url', base, '--send'],
      { env: { PATH: process.env.PATH, IBM_METERING_APIKEY: 'k' } }, (err) => resolve(err ? err.code : 0)); // pragma: allowlist secret
  });
  try {
    for (const [a, code] of [
      [[202, '{"resources":[{"status":201}]}'], 0],
      [[202, '{"resources":[{"status":202}]}'], 1],
      [[202, '{"resources":[{"status":400}]}'], 1],
      [[202, '{"resources":[]}'], 1],
      [[202, '{}'], 1],
      [[202, 'oops'], 1],
      [[500, '{"resources":[{"status":201}]}'], 1],
    ]) {
      answer = a;
      assert.equal(await go(), code, a.join(' '));
    }
  } finally {
    server.close();
  }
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
