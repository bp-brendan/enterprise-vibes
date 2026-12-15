import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probe, run, decide, readState } from '../scripts/uptime-check.mjs';

const T = Date.UTC(2027, 0, 4);
const H = 3_600_000;
const BOT = { login: 'github-actions[bot]' };
const reply = (status, body, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
const OK = [200, { status: 'ok' }];

// Broker and GitHub in one fake. `broker.health` / `broker.catalog` are [status, body, headers], or null for a dead host.
function world(broker, issues = []) {
  const w = { broker: { catalog: [401, {}], ...broker }, issues, writes: [], probes: 0, githubDown: false };
  w.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.host === 'api.github.com') {
      if (w.githubDown) return reply(502, {});
      const m = init.method;
      const body = init.body && JSON.parse(init.body);
      if (m === 'GET') return reply(200, issues.filter((i) => i.state === 'open'));
      w.writes.push(`${m} ${u.pathname.replace('/repos/o/r', '')}`);
      const n = Number(/issues\/(\d+)/.exec(u.pathname)?.[1]);
      if (m === 'POST' && !n) issues.push({ number: issues.length + 1, state: 'open', user: BOT, ...body });
      if (m === 'PATCH') Object.assign(issues.find((i) => i.number === n), body);
      return reply(200, {});
    }
    if (u.pathname === '/health') w.probes++;
    const a = u.pathname === '/health' ? w.broker.health : w.broker.catalog;
    const answer = typeof a === 'function' ? a(w.probes) : a;
    if (!answer) throw new TypeError('fetch failed');
    return reply(...answer);
  };
  w.run = (at, opts) => run({ origin: 'https://b.example', repo: 'o/r', token: 't', fetchImpl: w.fetch, now: () => at, log: () => {}, waitMs: 0, ...opts });
  return w;
}

test('what counts as a problem', async () => {
  const kind = async (b) => (await probe('https://b.example', world(b).fetch)).kind;
  const html = '<title>Just a moment...</title>';
  assert.equal(await kind({ health: OK }), 'ok');
  assert.equal(await kind({ health: [503, { status: 'degraded' }] }), 'degraded');
  assert.equal(await kind({ health: [503, { status: 'down' }] }), 'down');
  assert.equal(await kind({ health: null }), 'unreachable');
  assert.equal(await kind({ health: [200, 'parked domain'] }), 'unreachable');
  assert.equal(await kind({ health: [503, { status: 'ok' }] }), 'unreachable');
  assert.equal(await kind({ health: [403, html, { 'cf-mitigated': 'challenge' }] }), 'blocked');
  assert.equal(await kind({ health: OK, catalog: [200, { services: [] }] }), 'catalog');
  assert.equal(await kind({ health: OK, catalog: [403, html, { 'cf-mitigated': 'challenge' }] }), 'blocked');
  assert.equal(await kind({ health: OK, catalog: null }), 'catalog');
});

test('a blip or a deploy shorter than the retries is silent', async () => {
  const w = world({ health: (n) => (n < 4 ? null : OK) });
  assert.equal(await w.run(T), false);
  assert.equal(w.probes, 4);
  assert.deepEqual(w.writes, []);
});

test('a long outage: one email, silent updates, a daily reminder, then the issue closes', async () => {
  const w = world({ health: [503, { status: 'degraded', alert_kinds: ['orphan'], account: 'acct-123' }] });
  assert.equal(await w.run(T), true);
  assert.equal(w.issues.length, 1);
  const mails = [];
  for (let m = 10; m <= 48 * 60; m += 10) if (await w.run(T + m * 60_000)) mails.push(m / 60);
  assert.deepEqual(mails, [24, 48]);
  assert.equal(w.issues.length, 1);
  assert.ok(!JSON.stringify(w.issues).includes('acct-123'), 'never the body of an answer');
  assert.match(w.issues[0].body, /Last checked 2027-01-06T00:00/);
  w.broker.health = OK;
  assert.equal(await w.run(T + 49 * H), false);
  assert.equal(w.issues[0].state, 'closed');
  assert.equal(await w.run(T + 50 * H), false);
  w.broker.health = null;
  assert.equal(await w.run(T + 51 * H), true, 'the next problem is a new issue');
  assert.equal(w.issues.length, 2);
});

test('a new cause emails at once; one that comes and goes does not', async () => {
  const w = world({ health: [503, { status: 'degraded', alert_kinds: ['orphan'] }] });
  const kinds = (...k) => (w.broker.health = [503, { status: 'degraded', alert_kinds: k }]);
  assert.equal(await w.run(T), true);
  kinds('orphan', 'metering_expiring');
  assert.equal(await w.run(T + H), true);
  kinds('orphan');
  assert.equal(await w.run(T + 2 * H), false);
  kinds('orphan', 'metering_expiring');
  assert.equal(await w.run(T + 3 * H), false);
  w.broker.health = [503, { status: 'degraded', alert_kinds: ['orphan'], metering_stale: true }];
  assert.equal(await w.run(T + 4 * H), true);
});

test('only an issue the workflow opened counts, with or without a state marker', () => {
  const bad = { kind: 'down', reasons: [] };
  assert.equal(decide(bad, { body: 'opened by the earlier version' }, T).email, true);
  assert.deepEqual(readState('<!-- state {"causes":1} -->'), { causes: [], alerted: 0 });
});

test("someone else's issue with the label is left alone", async () => {
  const w = world({ health: OK }, [{ number: 1, state: 'open', user: { login: 'someone' }, body: '' }]);
  assert.equal(await w.run(T), false);
  assert.deepEqual(w.writes, []);
});

test('GitHub API down: fail on a problem, stay quiet when healthy; a dry run changes nothing', async () => {
  const w = world({ health: null });
  assert.equal(await w.run(T, { dryRun: true }), false);
  assert.deepEqual(w.writes, []);
  w.githubDown = true;
  assert.equal(await w.run(T), true);
  w.broker.health = OK;
  assert.equal(await w.run(T), false);
});
