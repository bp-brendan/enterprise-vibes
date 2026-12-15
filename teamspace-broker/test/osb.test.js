import { test } from 'node:test';
import assert from 'node:assert/strict';
import { env as mkEnv, T0, H } from './fakes.js';
import { call, auth, provisionBody } from './helpers.js';
import { safeEqual, parseOriginatingIdentity, checkApiVersion } from '../src/util.js';

test('catalog: teamspace service, free + standard, not bindable, plan updateable', async () => {
  const e = mkEnv();
  const r = await call(e, 'GET', '/v2/catalog');
  assert.equal(r.status, 200);
  const s = r.json.services[0];
  assert.equal(s.name, 'teamspace');
  assert.equal(s.id, 'svc-1');
  assert.equal(s.bindable, false);
  assert.equal(s.plan_updateable, true);
  assert.deepEqual(s.plans.map((p) => [p.name, p.id, p.free]), [['free', 'plan-free', true], ['standard', 'plan-std', false]]);
});

test('auth: missing, wrong user, wrong password and unset secrets are 401', async () => {
  const e = mkEnv();
  assert.equal((await call(e, 'GET', '/v2/catalog', { headers: { authorization: '' } })).status, 401);
  assert.equal((await call(e, 'GET', '/v2/catalog', { headers: { authorization: auth('x', 's3cret-pass') } })).status, 401); // pragma: allowlist secret
  const r = await call(e, 'GET', '/v2/catalog', { headers: { authorization: auth('broker', 'nope') } }); // pragma: allowlist secret
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate'), /Basic/);
  assert.equal((await call(mkEnv({ BROKER_PASSWORD: '' }), 'GET', '/v2/catalog', { headers: { authorization: auth('broker', '') } })).status, 401); // pragma: allowlist secret
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
});

test('API version: missing, 1.x and 2.10 rejected with 412; 2.12 and 2.17 accepted', async () => {
  const e = mkEnv();
  for (const v of ['', '1.0', '2.10', '3.0', 'abc']) {
    assert.equal((await call(e, 'GET', '/v2/catalog', { headers: { 'x-broker-api-version': v } })).status, 412, v);
  }
  assert.equal(checkApiVersion(new Request('https://x', { headers: { 'x-broker-api-version': '2.17' } })).ok, true);
});

test('originating identity parsed (IBM IAM id) and malformed values ignored', () => {
  assert.deepEqual(parseOriginatingIdentity('ibmcloud ' + btoa('{"iam_id":"IBMid-9"}')), { platform: 'ibmcloud', iamId: 'IBMid-9' });
  assert.equal(parseOriginatingIdentity('ibmcloud !!!'), null);
  assert.equal(parseOriginatingIdentity('ibmcloud ' + btoa('not json')), null);
  assert.equal(parseOriginatingIdentity(null), null);
});

test('provision: 201 with dashboard_url, records context, identity and version; repeat is 200; conflict 409', async () => {
  const e = mkEnv();
  const r = await call(e, 'PUT', '/v2/service_instances/inst-1?accepts_incomplete=true', { body: provisionBody(), now: T0 });
  assert.equal(r.status, 201);
  assert.equal(r.json.dashboard_url, 'https://broker.example.com/dashboard/inst-1');
  const [row] = e.DB.q('SELECT * FROM instances');
  assert.equal(row.account_id, 'acct-1');
  assert.equal(row.plan, 'standard');
  assert.equal(row.region, 'us-south');
  assert.equal(row.platform, 'ibmcloud');
  assert.equal(row.originating_iam_id, 'IBMid-123');
  assert.equal(row.api_version, '2.12');
  assert.match(row.resource_instance_crn, /^crn:v1:/);
  assert.equal((await call(e, 'PUT', '/v2/service_instances/inst-1', { body: provisionBody() })).status, 200);
  assert.equal((await call(e, 'PUT', '/v2/service_instances/inst-1', { body: provisionBody('plan-free') })).status, 409);
  assert.equal(e.DB.q('SELECT * FROM plan_periods').length, 1);
});

test('provision validation: unknown service/plan, missing account, bad JSON are 400', async () => {
  const e = mkEnv();
  const b = provisionBody();
  assert.equal((await call(e, 'PUT', '/v2/service_instances/a', { body: { ...b, service_id: 'x' } })).status, 400);
  assert.equal((await call(e, 'PUT', '/v2/service_instances/a', { body: { ...b, plan_id: 'x' } })).status, 400);
  assert.equal((await call(e, 'PUT', '/v2/service_instances/a', { body: { ...b, context: {} } })).status, 400);
  assert.equal((await call(e, 'PUT', '/v2/service_instances/a', { body: '{oops' })).status, 400);
  assert.equal(e.DB.q('SELECT * FROM instances').length, 0);
});

test('one Free per account (defence in depth) on provision and on plan change', async () => {
  const e = mkEnv();
  assert.equal((await call(e, 'PUT', '/v2/service_instances/l1', { body: provisionBody('plan-free', 'acct-1', 'l1') })).status, 201);
  const second = await call(e, 'PUT', '/v2/service_instances/l2', { body: provisionBody('plan-free', 'acct-1', 'l2') });
  assert.equal(second.status, 400);
  assert.match(second.json.description, /Standard plan/);
  assert.equal((await call(e, 'PUT', '/v2/service_instances/l3', { body: provisionBody('plan-free', 'acct-2', 'l3') })).status, 201);
  assert.equal((await call(e, 'PUT', '/v2/service_instances/s1', { body: provisionBody('plan-std', 'acct-1', 's1') })).status, 201);
  assert.equal((await call(e, 'PATCH', '/v2/service_instances/s1', { body: { service_id: 'svc-1', plan_id: 'plan-free' } })).status, 422);
  const off = mkEnv({ ENFORCE_ONE_LITE: 'false' });
  await call(off, 'PUT', '/v2/service_instances/l1', { body: provisionBody('plan-free', 'acct-1', 'l1') });
  assert.equal((await call(off, 'PUT', '/v2/service_instances/l2', { body: provisionBody('plan-free', 'acct-1', 'l2') })).status, 201);
});

test('plan change free <-> standard closes and opens plan periods; same plan is a no-op', async () => {
  const e = mkEnv();
  await call(e, 'PUT', '/v2/service_instances/i', { body: provisionBody('plan-free', 'a', 'i'), now: T0 });
  const up = await call(e, 'PATCH', '/v2/service_instances/i', { body: { service_id: 'svc-1', plan_id: 'plan-std' }, now: T0 + H });
  assert.equal(up.status, 200);
  assert.ok(up.json.dashboard_url);
  assert.equal((await call(e, 'PATCH', '/v2/service_instances/i', { body: { service_id: 'svc-1', plan_id: 'plan-std' }, now: T0 + 2 * H })).status, 200);
  await call(e, 'PATCH', '/v2/service_instances/i', { body: { service_id: 'svc-1', plan_id: 'plan-free' }, now: T0 + 3 * H });
  const p = e.DB.q('SELECT plan, start_ms, end_ms FROM plan_periods ORDER BY id');
  assert.deepEqual(p, [
    { plan: 'free', start_ms: T0, end_ms: T0 + H },
    { plan: 'standard', start_ms: T0 + H, end_ms: T0 + 3 * H },
    { plan: 'free', start_ms: T0 + 3 * H, end_ms: null },
  ]);
  assert.equal(e.DB.q('SELECT plan FROM instances')[0].plan, 'free');
  assert.equal((await call(e, 'PATCH', '/v2/service_instances/nope', { body: { service_id: 'svc-1', plan_id: 'plan-std' } })).status, 404);
  assert.equal((await call(e, 'PATCH', '/v2/service_instances/i', { body: { service_id: 'svc-1', plan_id: 'zzz' } })).status, 400);
});

test('deprovision: 200 then 410 (idempotent); requires service_id and plan_id; last_operation', async () => {
  const e = mkEnv();
  await call(e, 'PUT', '/v2/service_instances/i', { body: provisionBody('plan-std', 'a', 'i'), now: T0 });
  assert.deepEqual((await call(e, 'GET', '/v2/service_instances/i/last_operation')).json, { state: 'succeeded', description: 'Done' });
  assert.equal((await call(e, 'GET', '/v2/service_instances/i')).json.plan_id, 'plan-std');
  assert.equal((await call(e, 'DELETE', '/v2/service_instances/i')).status, 400);
  const q = '?service_id=svc-1&plan_id=plan-std&accepts_incomplete=true';
  const d = await call(e, 'DELETE', '/v2/service_instances/i' + q, { now: T0 + H });
  assert.equal(d.status, 200);
  assert.deepEqual(d.json, {});
  assert.equal((await call(e, 'DELETE', '/v2/service_instances/i' + q)).status, 410);
  assert.equal((await call(e, 'DELETE', '/v2/service_instances/ghost' + q)).status, 410);
  assert.equal((await call(e, 'GET', '/v2/service_instances/i/last_operation')).status, 410);
  assert.equal((await call(e, 'GET', '/v2/service_instances/ghost/last_operation')).status, 404);
  assert.equal(e.DB.q('SELECT end_ms FROM plan_periods')[0].end_ms, T0 + H);
  // Reusing a deleted id is a conflict, not a silent resurrection.
  assert.equal((await call(e, 'PUT', '/v2/service_instances/i', { body: provisionBody('plan-std', 'a', 'i') })).status, 409);
});

test('bindings refused; unknown routes 404; dashboard is static and escapes nothing unsafe', async () => {
  const e = mkEnv();
  assert.equal((await call(e, 'PUT', '/v2/service_instances/i/service_bindings/b', { body: {} })).status, 400);
  assert.equal((await call(e, 'GET', '/v2/nope')).status, 404);
  const d = await call(e, 'GET', '/dashboard/inst-1', { headers: { authorization: '' } });
  assert.equal(d.status, 200);
  assert.match(d.text, /Open your Workplane/);
  assert.match(d.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal((await call(e, 'GET', '/dashboard/%3Cscript%3E')).status, 404);
  assert.equal(e.DB.calls, 0, 'dashboard and refusals never touch D1');
});
