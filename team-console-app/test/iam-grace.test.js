import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoleGrace, IAM_GRACE_MS, isIamOutage, lowerRole } from '../src/roleGrace.js';
import { outageError } from '../src/outage.js';
import { PROD_ENV, fakeIamService, startServer } from './helpers.js';

const upstreamErr = (status) => Object.assign(new Error(`IAM said ${status}`), { code: 'iam_unavailable', upstream: { service: 'IAM Access Groups', status } });

/** IAM whose answer each test sets: 'ok', 'outage' (503), 'down' (no connection), 'forbidden' (403) or 'removed'. */
function switchableIam() {
  const ctl = { mode: 'ok', calls: 0 };
  const iamService = fakeIamService({
    resolveMembership: async (email) => {
      ctl.calls += 1;
      if (ctl.mode === 'outage') throw upstreamErr(503);
      if (ctl.mode === 'down') throw upstreamErr(0);
      if (ctl.mode === 'forbidden') throw upstreamErr(403);
      if (ctl.mode === 'removed') return 'none';
      return { 'admin@corp.example': 'admin', 'user@corp.example': 'user' }[email] || 'none';
    },
    iamIdFor: (email) => ({ 'admin@corp.example': 'IBMid-admin', 'user@corp.example': 'IBMid-user' })[email] || ''
  });
  return { ctl, iamService };
}

async function withServer(fn) {
  const { ctl, iamService } = switchableIam();
  const srv = await startServer({ ...PROD_ENV }, { iamService });
  const call = (cookie, method, p) => fetch(`${srv.baseUrl}${p}`, { method, headers: { Cookie: cookie, ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }) }, ...(method === 'GET' ? {} : { body: '{}' }) });
  try {
    await fn({ srv, ctl, call });
  } finally {
    await srv.close();
  }
}

test('outage classification: 5xx and no connection are outages; 403 and plain errors are not', () => {
  assert.equal(isIamOutage(upstreamErr(503)), true);
  assert.equal(isIamOutage(upstreamErr(0)), true);
  assert.equal(isIamOutage(outageError('iam', {}, 'Teamspace')), true);
  assert.equal(isIamOutage(upstreamErr(403)), false);
  assert.equal(isIamOutage(new Error('bad api key')), false);
  assert.equal(lowerRole('admin', 'user'), 'user');
  assert.equal(lowerRole('user', 'admin'), 'user');
  assert.equal(lowerRole('admin', 'nonsense'), 'none');
});

test('grace cache: keyed by IAM id, expires after 15 minutes, survives a restart through the store', async () => {
  let t = Date.parse('2026-12-14T10:00:00Z');
  const saved = [];
  const store = { getVerifiedRoles: async () => saved.slice(), saveVerifiedRoles: async (e) => saved.splice(0, saved.length, ...e) };
  const grace = createRoleGrace({ store, now: () => t });
  grace.remember({ iamId: 'IBMid-1', email: 'A@corp.example', role: 'admin' });
  await new Promise((r) => setImmediate(r));
  assert.equal(saved[0].iamId, 'IBMid-1');
  assert.equal((await grace.lookup({ email: 'a@corp.example' })).role, 'admin');

  const restarted = createRoleGrace({ store, now: () => t });
  assert.equal((await restarted.lookup({ iamId: 'IBMid-1' })).role, 'admin');

  t += IAM_GRACE_MS + 1;
  assert.equal(await grace.lookup({ email: 'a@corp.example' }), null);

  t = Date.parse('2026-12-14T10:00:00Z');
  grace.forget({ email: 'a@corp.example' });
  assert.equal(await grace.lookup({ iamId: 'IBMid-1' }), null);
});

test('IAM outage: a signed-in member keeps their last verified role and the session says so', async () => {
  await withServer(async ({ srv, ctl, call }) => {
    const user = srv.cookieFor('user@corp.example', 'user');
    assert.equal((await call(user, 'GET', '/api/me')).status, 200);

    for (const mode of ['outage', 'down']) {
      ctl.mode = mode;
      const res = await call(user, 'GET', '/api/me');
      assert.equal(res.status, 200, mode);
      const me = await res.json();
      assert.equal(me.user.role, 'user');
      assert.match(me.user.iamGrace.message, /^IAM unavailable — using your role from \d\d:\d\d UTC$/);
      assert.match(decodeURIComponent(res.headers.get('x-teamspace-iam-grace')), /IAM unavailable/);
    }
    const stored = await srv.store.getVerifiedRoles();
    assert.equal(stored.find((e) => e.email === 'user@corp.example').iamId, 'IBMid-user');
  });
});

test('IAM outage: no verified role on record still signs the person out', async () => {
  await withServer(async ({ srv, ctl, call }) => {
    ctl.mode = 'outage';
    assert.equal((await call(srv.cookieFor('user@corp.example', 'user'), 'GET', '/api/me')).status, 401);
  });
});

test('explicit denials apply at once: removed from the groups or a 403 from IAM, even during a later outage', async () => {
  await withServer(async ({ srv, ctl, call }) => {
    const user = srv.cookieFor('user@corp.example', 'user');
    assert.equal((await call(user, 'GET', '/api/me')).status, 200);
    ctl.mode = 'forbidden';
    assert.equal((await call(user, 'GET', '/api/me')).status, 401);
    ctl.mode = 'outage';
    assert.equal((await call(user, 'GET', '/api/me')).status, 401, 'the 403 dropped the cached role');

    ctl.mode = 'ok';
    assert.equal((await call(user, 'GET', '/api/me')).status, 200);
    ctl.mode = 'removed';
    assert.equal((await call(user, 'GET', '/api/me')).status, 401);
    ctl.mode = 'outage';
    assert.equal((await call(user, 'GET', '/api/me')).status, 401, 'removal dropped the cached role');
  });
});

test('a cached role never raises a session: an Admin whose session says user stays a user', async () => {
  await withServer(async ({ srv, ctl, call }) => {
    const asUser = srv.cookieFor('admin@corp.example', 'user');
    const me1 = await (await call(asUser, 'GET', '/api/me')).json();
    assert.equal(me1.user.role, 'admin', 'a fresh check can promote');
    ctl.mode = 'outage';
    const me2 = await (await call(asUser, 'GET', '/api/me')).json();
    assert.equal(me2.user.role, 'user', 'the cache cannot');
  });
});

test('destructive Admin actions need a fresh IAM check; everyday Admin reads still work on the cached role', async () => {
  await withServer(async ({ srv, ctl, call }) => {
    const admin = srv.cookieFor('admin@corp.example', 'admin');
    assert.equal((await call(admin, 'GET', '/api/me')).status, 200);
    ctl.mode = 'outage';
    assert.equal((await call(admin, 'GET', '/api/activity')).status, 200);
    for (const [method, p] of [['POST', '/api/sessions/sign-out-all'], ['DELETE', '/api/team/members/IBMid-user'], ['DELETE', '/api/skills/catch-me-up']]) {
      const res = await call(admin, method, p);
      assert.equal(res.status, 503, `${method} ${p}`);
      const body = await res.json();
      assert.equal(body.code, 'ibm_cloud_outage');
      assert.match(body.error, /can’t confirm you’re still an Admin/);
    }
    ctl.mode = 'ok';
    assert.equal((await call(admin, 'POST', '/api/sessions/sign-out-all')).status, 200);
  });
});
