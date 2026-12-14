// IBM service-framework extensions: Bearer CRN auth, enable/disable lifecycle, locations, dashboard SSO.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { env as mkEnv, fakeFetch, iamOk, T0, H } from './fakes.js';
import { call, provisionBody } from './helpers.js';
import { handleScheduled } from '../src/index.js';
import { resetAuthCache, identityAllowed } from '../src/auth.js';
import { resetSsoCache } from '../src/dashboard.js';

const BROKER_CRN = 'crn:v1:bluemix:public:resource-controller::a/f71446b6474d45bf81196da45de13940::resource-broker:1f4a9711';
const NOW = T0;
const b64url = (buf) => Buffer.from(buf).toString('base64url');

async function keypair(kid) {
  const kp = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
  const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  return { kid, priv: kp.privateKey, jwk: { kty: 'RSA', kid, alg: 'RS256', use: 'sig', n: jwk.n, e: jwk.e } };
}
const K1 = await keypair('k1');
const K2 = await keypair('k2');

async function sign(key, claims = {}, header = {}) {
  const now = Math.floor(NOW / 1000);
  const h = b64url(JSON.stringify({ alg: 'RS256', kid: key.kid, ...header }));
  const p = b64url(JSON.stringify({
    iam_id: `crn-${BROKER_CRN}`, sub: BROKER_CRN, sub_type: 'CRN', iss: 'https://iam.cloud.ibm.com/identity',
    iat: now - 10, exp: now + 1800, client_id: 'resource-controller', ...claims,
  }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.priv, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64url(sig)}`;
}

const keysFetch = (keys = [K1]) => fakeFetch([['/identity/keys', () => ({ body: { keys: keys.map((k) => k.jwk) } })]]);
const crnEnv = (extra) => mkEnv({ ALLOWED_BROKER_CRNS: BROKER_CRN, ...extra });
const bearer = async (e, token, f, path = '/v2/catalog') =>
  call(e, 'GET', path, { headers: { authorization: `Bearer ${token}` }, fetch: f, now: NOW });

beforeEach(() => {
  resetAuthCache();
  resetSsoCache();
});

test('Bearer CRN: a token signed by an IAM key for the allowed broker CRN is accepted; keys are cached', async () => {
  const e = crnEnv();
  const f = keysFetch();
  const t = await sign(K1);
  assert.equal((await bearer(e, t, f)).status, 200);
  assert.equal((await bearer(e, t, f)).status, 200);
  assert.equal(f.calls.length, 1, 'IAM keyset fetched once, then served from the cache');
  assert.equal(f.calls[0].url, 'https://iam.cloud.ibm.com/identity/keys');
});

test('Bearer CRN: unknown kid refreshes the keyset (rate-limited); rotated key then verifies', async () => {
  const e = crnEnv();
  let keys = [K1];
  const f = fakeFetch([['/identity/keys', () => ({ body: { keys: keys.map((k) => k.jwk) } })]]);
  assert.equal((await bearer(e, await sign(K1), f)).status, 200);
  keys = [K1, K2];
  // Within a minute of the last fetch, the miss is not re-fetched (no IAM amplification from junk kids).
  assert.equal((await bearer(e, await sign(K2), f)).status, 401);
  assert.equal(f.calls.length, 1);
  const later = await call(e, 'GET', '/v2/catalog', { headers: { authorization: `Bearer ${await sign(K2)}` }, fetch: f, now: NOW + 120_000 });
  assert.equal(later.status, 200);
  assert.equal(f.calls.length, 2);
});

test('Bearer CRN: wrong CRN, expired, future iat, wrong issuer, bad signature, alg none are 401', async () => {
  const e = crnEnv();
  const f = keysFetch();
  const now = Math.floor(NOW / 1000);
  const bad = [
    await sign(K1, { sub: 'crn:v1:bluemix:public:resource-controller::a/other::resource-broker:x', iam_id: 'crn-crn:v1:x' }),
    await sign(K1, { exp: now - 3600, iat: now - 7200 }),
    await sign(K1, { iat: now + 3600 }),
    await sign(K1, { iss: 'https://evil.example.com/identity' }),
    (await sign(K1)).slice(0, -6) + 'AAAAAA',
    (await sign(K1)).replace(/^[^.]+/, b64url(JSON.stringify({ alg: 'none', kid: 'k1' }))),
    'not-a-jwt',
  ];
  for (const t of bad) {
    const r = await bearer(e, t, f);
    assert.equal(r.status, 401, t.slice(0, 40));
    assert.match(r.headers.get('www-authenticate'), /Bearer/);
  }
  // A token signed by a key IAM never published fails too.
  const rogue = await keypair('k1');
  assert.equal((await bearer(e, await sign(rogue), f)).status, 401);
});

test('Bearer CRN: fails closed without ALLOWED_BROKER_CRNS; audience checked only when configured', async () => {
  const f = keysFetch();
  assert.equal((await bearer(mkEnv(), await sign(K1), f)).status, 401);
  const e = crnEnv({ BROKER_TOKEN_AUDIENCE: 'teamspace' });
  assert.equal((await bearer(e, await sign(K1), f)).status, 401);
  assert.equal((await bearer(e, await sign(K1, { aud: ['teamspace'] }), f)).status, 200);
});

test('identityAllowed: CRN and service ID entries', () => {
  assert.equal(identityAllowed({ sub: BROKER_CRN, sub_type: 'CRN' }, [BROKER_CRN]), true);
  assert.equal(identityAllowed({ iam_id: `crn-${BROKER_CRN}` }, [BROKER_CRN]), true);
  assert.equal(identityAllowed({ sub: BROKER_CRN, sub_type: 'ServiceId' }, [BROKER_CRN]), false);
  assert.equal(identityAllowed({ iam_id: 'iam-ServiceId-abc', sub: 'ServiceId-abc' }, ['ServiceId-abc']), true);
  assert.equal(identityAllowed({ iam_id: 'iam-ServiceId-abc' }, ['iam-ServiceId-abc']), true);
  assert.equal(identityAllowed({ iam_id: 'iam-ServiceId-zzz' }, ['ServiceId-abc']), false);
});

test('BROKER_AUTH_MODE: basic refuses Bearer, bearer_crn refuses Basic, both accepts either', async () => {
  const f = keysFetch();
  const t = await sign(K1);
  assert.equal((await bearer(crnEnv({ BROKER_AUTH_MODE: 'basic' }), t, f)).status, 401);
  const crnOnly = crnEnv({ BROKER_AUTH_MODE: 'bearer_crn' });
  const r = await call(crnOnly, 'GET', '/v2/catalog', { fetch: f, now: NOW });
  assert.equal(r.status, 401);
  assert.equal(r.headers.get('www-authenticate'), 'Bearer realm="teamspace-broker"');
  assert.equal((await bearer(crnOnly, t, f)).status, 200);
  const both = crnEnv();
  assert.equal((await call(both, 'GET', '/v2/catalog', { fetch: f, now: NOW })).status, 200);
  assert.equal((await bearer(both, t, f)).status, 200);
});

// ---- Lifecycle: /bluemix_v1 enable/disable ----
const meteringOk = ['/v4/metering/resources/', (url, init) => ({ status: 202, body: { resources: JSON.parse(init.body).map(() => ({ status: 201 })) } })];
const state = (e, id, body, now) =>
  call(e, body ? 'PUT' : 'GET', `/bluemix_v1/service_instances/${id}?service_id=svc-1&plan_id=plan-std`, { body, now, headers: { 'x-broker-api-version': '' } });

test('lifecycle: GET state, suspend and reactivate, 410 for unknown or deleted, validation', async () => {
  const e = mkEnv();
  await call(e, 'PUT', '/v2/service_instances/i', { body: provisionBody('plan-std', 'a', 'i'), now: T0 });
  assert.deepEqual((await state(e, 'i')).json, { active: true, enabled: true });
  const off = await state(e, 'i', { enabled: false, reason_code: 'IBMCLOUD_ACCT_SUSPEND', initiator_id: 'IBMid-ops' }, T0 + H);
  assert.equal(off.status, 200);
  assert.deepEqual(off.json, { active: false, enabled: false });
  assert.deepEqual((await state(e, 'i')).json, { active: false, enabled: false });
  const [row] = e.DB.q('SELECT enabled, state_reason, state_initiator FROM instances');
  assert.deepEqual(row, { enabled: 0, state_reason: 'IBMCLOUD_ACCT_SUSPEND', state_initiator: 'IBMid-ops' });
  // Repeating the same state is idempotent (no extra plan period).
  assert.equal((await state(e, 'i', { enabled: false }, T0 + 1.5 * H)).status, 200);
  assert.equal((await state(e, 'i', { enabled: true, reason_code: 'IBMCLOUD_ACCT_ACTIVATE' }, T0 + 2 * H)).json.enabled, true);
  assert.deepEqual(e.DB.q('SELECT start_ms, end_ms FROM plan_periods ORDER BY id'), [
    { start_ms: T0, end_ms: T0 + H },
    { start_ms: T0 + 2 * H, end_ms: null },
  ]);
  assert.equal(e.DB.q('SELECT * FROM state_changes').length, 3);
  assert.equal((await state(e, 'ghost')).status, 410);
  assert.equal((await state(e, 'ghost', { enabled: true })).status, 410);
  assert.equal((await state(e, 'i', { enabled: 'yes' })).status, 400);
  assert.equal((await call(e, 'GET', '/bluemix_v1/service_instances/i?service_id=other')).status, 400);
  assert.equal((await call(e, 'GET', '/bluemix_v1/service_instances/i', { headers: { authorization: '' } })).status, 401);
});

test('metering pauses while disabled and resumes on enable; plan change while disabled applies on enable', async () => {
  const e = mkEnv();
  await call(e, 'PUT', '/v2/service_instances/i', { body: provisionBody('plan-std', 'a', 'i'), now: T0 });
  await state(e, 'i', { enabled: false, reason_code: 'IBMCLOUD_ACCT_SUSPEND' }, T0 + 0.5 * H);
  // Plan change while suspended: recorded, no period opened.
  await call(e, 'PATCH', '/v2/service_instances/i', { body: { service_id: 'svc-1', plan_id: 'plan-lite' }, now: T0 + 2 * H });
  await call(e, 'PATCH', '/v2/service_instances/i', { body: { service_id: 'svc-1', plan_id: 'plan-std' }, now: T0 + 2.5 * H });
  await state(e, 'i', { enabled: true, reason_code: 'IBMCLOUD_ACCT_ACTIVATE' }, T0 + 3.25 * H);
  const f = fakeFetch([iamOk, meteringOk]);
  await handleScheduled('5 * * * *', e, f, () => T0 + 5 * H + 5 * 60_000);
  const q = e.DB.q('SELECT window_start, quantity, region FROM usage_queue ORDER BY window_start');
  assert.deepEqual(q.map((r) => [(r.window_start - T0) / H, r.quantity]), [[0, 0.5], [3, 0.75], [4, 1]]);
  assert.ok(q.every((r) => r.region === 'us-south'), 'usage carries the instance region');
});

test('reclamation: schedule disables (metering stops), restore enables, final delete is the OSB DELETE', async () => {
  const e = mkEnv();
  await call(e, 'PUT', '/v2/service_instances/i', { body: provisionBody('plan-std', 'a', 'i'), now: T0 });
  await state(e, 'i', { enabled: false, reason_code: 'IBMCLOUD_RECLAMATION_SCHEDULE' }, T0 + H);
  await state(e, 'i', { enabled: true, reason_code: 'IBMCLOUD_RECLAMATION_RESTORE' }, T0 + 2 * H);
  await state(e, 'i', { enabled: false, reason_code: 'IBMCLOUD_RECLAMATION_SCHEDULE' }, T0 + 3 * H);
  const d = await call(e, 'DELETE', '/v2/service_instances/i?service_id=svc-1&plan_id=plan-std', { now: T0 + 10 * H });
  assert.equal(d.status, 200);
  assert.equal((await state(e, 'i')).status, 410);
  assert.deepEqual(e.DB.q('SELECT start_ms, end_ms FROM plan_periods ORDER BY id'), [
    { start_ms: T0, end_ms: T0 + H },
    { start_ms: T0 + 2 * H, end_ms: T0 + 3 * H },
  ]);
});

// ---- Locations ----
test('locations: catalog lists SUPPORTED_LOCATIONS; provision outside them is refused; target_crn fallback', async () => {
  const e = mkEnv({ SUPPORTED_LOCATIONS: 'us-south, eu-de' });
  const cat = (await call(e, 'GET', '/v2/catalog')).json.services[0];
  assert.deepEqual(cat.metadata.locations, ['us-south', 'eu-de']);
  assert.deepEqual(cat.plans[1].metadata.locations, ['us-south', 'eu-de']);
  const tok = provisionBody('plan-std', 'a', 'x');
  tok.context.crn = tok.context.crn.replace('us-south', 'jp-tok');
  const r = await call(e, 'PUT', '/v2/service_instances/x', { body: tok });
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'UnsupportedLocation');
  const de = provisionBody('plan-std', 'a', 'y');
  delete de.context.crn;
  de.context.target_crn = 'crn:v1:bluemix:public:globalcatalog:eu-de:::deployment:teamspace-eu-de';
  assert.equal((await call(e, 'PUT', '/v2/service_instances/y', { body: de })).status, 201);
  assert.equal(e.DB.q("SELECT region FROM instances WHERE id = 'y'")[0].region, 'eu-de');
  assert.deepEqual((await call(mkEnv(), 'GET', '/v2/catalog')).json.services[0].metadata.locations, ['us-south']);
});

// ---- Dashboard SSO ----
const ssoEnv = (extra) => mkEnv({ DASHBOARD_SSO_ENABLED: 'true', DASHBOARD_CLIENT_ID: 'cid', DASHBOARD_CLIENT_SECRET: 'csecret', ...extra }); // pragma: allowlist secret
const discovery = ['/.well-known/openid-configuration', () => ({ body: { authorization_endpoint: 'https://iam-region2.cloud.ibm.com/identity/authorize', token_endpoint: 'https://iam-region2.cloud.ibm.com/identity/token' } })];
const fakeJwt = (claims) => `x.${b64url(JSON.stringify(claims))}.y`;

test('dashboard SSO: off by default; catalog dashboard_client only when enabled', async () => {
  assert.equal((await call(mkEnv(), 'GET', '/v2/catalog')).json.services[0].dashboard_client, undefined);
  assert.equal((await call(mkEnv(), 'GET', '/dashboard/callback?code=x&state=y')).status, 404);
  const s = (await call(ssoEnv(), 'GET', '/v2/catalog')).json.services[0];
  assert.deepEqual(s.dashboard_client, { id: 'cid', redirect_uri: 'https://broker.example.com/dashboard/callback' });
  // Flag on but no secret: stays off.
  assert.equal((await call(mkEnv({ DASHBOARD_SSO_ENABLED: 'true', DASHBOARD_CLIENT_ID: 'cid' }), 'GET', '/v2/catalog')).json.services[0].dashboard_client, undefined);
});

test('dashboard SSO: redirect to IAM with state cookie, callback exchanges code and checks the account', async () => {
  const e = ssoEnv();
  await call(e, 'PUT', '/v2/service_instances/inst-1', { body: provisionBody('plan-std', 'acct-1', 'inst-1') });
  let account = 'acct-1';
  const f = fakeFetch([discovery, ['/identity/token', (url, init) => {
    const p = new URLSearchParams(init.body);
    assert.equal(p.get('grant_type'), 'authorization_code');
    assert.equal(p.get('response_type'), 'cloud_iam');
    assert.equal(p.get('account'), 'acct-1');
    assert.equal(init.headers.authorization, 'Basic ' + btoa('cid:csecret')); // pragma: allowlist secret
    return { body: { access_token: fakeJwt({ email: 'ana@example.com', account: { bss: account } }) } };
  }]]);
  const start = await call(e, 'GET', '/dashboard/inst-1', { headers: { authorization: '' }, fetch: f });
  assert.equal(start.status, 302);
  const loc = new URL(start.headers.get('location'));
  assert.equal(loc.origin + loc.pathname, 'https://iam-region2.cloud.ibm.com/identity/authorize');
  assert.equal(loc.searchParams.get('client_id'), 'cid');
  assert.equal(loc.searchParams.get('response_type'), 'code');
  const st = loc.searchParams.get('state');
  const nonce = st.split('.')[0];
  assert.match(start.headers.get('set-cookie'), new RegExp(`__Host-ts_sso=${nonce}`));
  const cb = (cookie, s = st) => call(e, 'GET', `/dashboard/callback?code=abc&state=${encodeURIComponent(s)}`, { headers: { authorization: '', cookie }, fetch: f });
  const ok = await cb(`__Host-ts_sso=${nonce}`);
  assert.equal(ok.status, 200);
  assert.match(ok.text, /Signed in with IBM Cloud as <strong>ana@example.com<\/strong>/);
  assert.equal((await cb('__Host-ts_sso=wrong')).status, 400, 'state must match the cookie (CSRF)');
  assert.equal((await cb('')).status, 400);
  account = 'acct-other';
  assert.equal((await cb(`__Host-ts_sso=${nonce}`)).status, 403, 'user from another account is refused');
  assert.equal((await cb(`__Host-ts_sso=${nonce}`, `${nonce}.ghost`)).status, 404);
});

test('metering test kit: dry run prints the IBM record and sends nothing', async () => {
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, [
    new URL('../scripts/submit-test-usage.mjs', import.meta.url).pathname,
    '--service-id', 'svc-1', '--plan', 'plan-std', '--instance', 'crn:v1:bluemix:public:teamspace:us-south:a/acct:i::',
    '--start', String(T0), '--end', String(T0 + H),
  ], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
  assert.match(out, /POST https:\/\/billing\.cloud\.ibm\.com\/v4\/metering\/resources\/svc-1\/usage/);
  assert.match(out, /"region": "us-south"/);
  assert.match(out, /"measure": "INSTANCE_HOURS"/);
  assert.match(out, /Dry run: nothing sent/);
});
