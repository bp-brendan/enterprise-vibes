import test from 'node:test';
import assert from 'node:assert/strict';
import { createIbmClient, ibmEndpoints, retryAfterMs, classifyUpstream } from '../src/services/ibmClient.js';

const API = 'https://projects.example';
const endpoints = [{ name: 'projects', prefix: API, ttlMs: 60_000, service: 'IBM Cloud Projects' }];

/** A fake fetch: answers from a queue of { status, body, headers } (last one repeats), records calls. */
function fakeFetch(answers, { delayMs = 0 } = {}) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET' });
    const a = answers[Math.min(calls.length - 1, answers.length - 1)];
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    if (a instanceof Error) throw a;
    return new Response(JSON.stringify(a.body ?? {}), { status: a.status || 200, headers: a.headers || {} });
  };
  fn.calls = calls;
  return fn;
}

function client(fetchImpl, extra = {}) {
  let t = 1_000_000;
  const clock = { now: () => t, advance: (ms) => (t += ms) };
  const sleeps = [];
  const c = createIbmClient({ fetchImpl, endpoints, now: clock.now, sleep: async (ms) => sleeps.push(ms), random: () => 0.5, ...extra });
  return { c, clock, sleeps };
}

test('concurrent GETs for one key share a single upstream fetch', async () => {
  const f = fakeFetch([{ body: { n: 1 } }], { delayMs: 10 });
  const { c } = client(f);
  const res = await Promise.all([1, 2, 3].map(() => c.fetch(`${API}/v1/projects`, { headers: { Authorization: 'Bearer a' } })));
  assert.equal(f.calls.length, 1);
  for (const r of res) assert.deepEqual(await r.json(), { n: 1 });
  assert.equal(c.metrics().endpoints.projects.coalesced, 2);
});

test('fresh hits, then stale-while-revalidate serves the old copy while one refresh runs', async () => {
  const f = fakeFetch([{ body: { v: 1 } }, { body: { v: 2 } }]);
  const { c, clock } = client(f);
  const get = () => c.fetch(`${API}/v1/projects`, { headers: { Authorization: 'Bearer a' } }).then((r) => r.json());
  assert.deepEqual(await get(), { v: 1 });
  assert.deepEqual(await get(), { v: 1 });
  assert.equal(f.calls.length, 1, 'fresh copy served from cache');
  clock.advance(61_000);
  assert.deepEqual(await get(), { v: 1 }, 'stale copy served at once');
  await new Promise((r) => setImmediate(r));
  assert.equal(f.calls.length, 2, 'one background refresh');
  assert.deepEqual(await get(), { v: 2 });
  const m = c.metrics().endpoints.projects;
  assert.equal(m.hits, 2);
  assert.equal(m.staleHits, 1);
  assert.equal(m.misses, 1);
  clock.advance(10 * 60_000);
  await get();
  assert.equal(f.calls.length, 3, 'too old to serve stale: a normal miss');
});

test('different credentials never share a cached answer', async () => {
  const f = fakeFetch([{ body: { who: 'a' } }, { body: { who: 'b' } }]);
  const { c } = client(f);
  const a = await (await c.fetch(`${API}/x`, { headers: { Authorization: 'Bearer a' } })).json();
  const b = await (await c.fetch(`${API}/x`, { headers: { Authorization: 'Bearer b' } })).json();
  assert.deepEqual([a.who, b.who], ['a', 'b']);
});

test('429 with Retry-After is retried after the given wait; 502/503 back off; at most 3 tries', async () => {
  const f = fakeFetch([{ status: 429, headers: { 'Retry-After': '2' } }, { status: 200, body: { ok: 1 } }]);
  const { c, sleeps } = client(f);
  const r = await c.fetch(`${API}/a`);
  assert.equal(r.status, 200);
  assert.deepEqual(sleeps, [2000]);
  assert.equal(c.metrics().endpoints.projects.retries, 1);

  const down = fakeFetch([{ status: 503, headers: { 'x-global-transaction-id': 'txn-1' } }]);
  const d = client(down);
  const r2 = await d.c.fetch(`${API}/b`);
  assert.equal(r2.status, 503);
  assert.equal(down.calls.length, 3);
  assert.equal(d.sleeps.length, 2);
  assert.ok(d.sleeps[1] > d.sleeps[0], 'exponential backoff');
  assert.equal(r2.headers.get('x-global-transaction-id'), 'txn-1', 'transaction ID kept for upstreamError');
  const last = d.c.metrics().endpoints.projects.lastError;
  assert.equal(last.class, 'unavailable');
  assert.equal(last.transactionId, 'txn-1');
});

test('a Retry-After longer than the cap is not waited for', async () => {
  const f = fakeFetch([{ status: 429, headers: { 'Retry-After': '120' } }]);
  const { c } = client(f);
  assert.equal((await c.fetch(`${API}/a`)).status, 429);
  assert.equal(f.calls.length, 1);
});

test('POST is never retried and a successful write invalidates cached reads', async () => {
  const down = fakeFetch([{ status: 503 }]);
  const d = client(down);
  assert.equal((await d.c.fetch(`${API}/deploy`, { method: 'POST', body: '{}' })).status, 503);
  assert.equal(down.calls.length, 1);

  const f = fakeFetch([{ body: { v: 1 } }, { status: 202 }, { body: { v: 2 } }]);
  const { c } = client(f);
  await c.fetch(`${API}/v1/projects`);
  await c.fetch(`${API}/v1/projects/p/deploy`, { method: 'POST' });
  assert.deepEqual(await (await c.fetch(`${API}/v1/projects`)).json(), { v: 2 });
  assert.equal(c.metrics().endpoints.projects.invalidations, 1);
});

test('errors are not cached, unknown hosts pass straight through, and a caller can abort a shared fetch', async () => {
  const f = fakeFetch([{ status: 404 }, { body: { v: 1 } }]);
  const { c } = client(f);
  assert.equal((await c.fetch(`${API}/x`)).status, 404);
  assert.equal((await c.fetch(`${API}/x`)).status, 200);

  const other = fakeFetch([{ body: {} }]);
  const o = client(other);
  await o.c.fetch('https://example.org/status.json');
  await o.c.fetch('https://example.org/status.json');
  assert.equal(other.calls.length, 2);

  const slow = fakeFetch([{ body: {} }], { delayMs: 50 });
  const s = client(slow);
  const ctl = new AbortController();
  const p = s.c.fetch(`${API}/slow`, { signal: ctl.signal });
  ctl.abort();
  await assert.rejects(p, (e) => e.name === 'AbortError');
});

test('per-host concurrency limit queues extra requests', async () => {
  let active = 0;
  let peak = 0;
  const f = async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active -= 1;
    return new Response('{}', { status: 200 });
  };
  const { c } = client(f, { maxConcurrentPerHost: 2 });
  await Promise.all([1, 2, 3, 4, 5].map((i) => c.fetch(`${API}/p${i}`)));
  assert.equal(peak, 2);
});

test('helpers: Retry-After parsing, classification, endpoint table from config', () => {
  assert.equal(retryAfterMs('3'), 3000);
  assert.equal(retryAfterMs(new Date(10_000).toUTCString(), 4_000), 6_000);
  assert.equal(retryAfterMs(''), null);
  assert.deepEqual([429, 503, 0, 403, 404, 400, 200].map(classifyUpstream), ['throttled', 'unavailable', 'network', 'auth', 'not_found', 'client', 'ok']);
  const eps = ibmEndpoints({ catalogApiUrl: 'https://cm.example', projectsApiUrl: 'https://projects.example', iamUrl: 'https://iam.example' });
  const byName = Object.fromEntries(eps.map((e) => [e.name, e]));
  assert.equal(byName.catalog.ttlMs, 15 * 60_000);
  assert.equal(byName.projects.ttlMs, 60_000);
  assert.equal(byName.status.ttlMs, 5 * 60_000);
  assert.equal(byName.iam.ttlMs, 0, 'IAM is never cached');
});
