import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { createIamService } from '../src/services/ibmIam.js';
import { jsonResponse, PROD_ENV, startServer } from './helpers.js';

const liveIam = { isConfigured: () => true, getAccessToken: async () => 'iam-tok' };

/** Fake IBM Cloud: one existing account user (alice), group membership, and invite calls recorded. */
function fakeIbmCloud() {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    calls.push({ url, method, body: opts.body ? JSON.parse(opts.body) : null });
    if (url.includes('/users?limit=100')) {
      return jsonResponse({ resources: [{ iam_id: 'IBMid-alice', email: 'alice@corp.example', firstname: 'Alice', state: 'ACTIVE' }] });
    }
    if (url.endsWith('/users') && method === 'POST') {
      return jsonResponse({ resources: [{ id: 'IBMid-new' }] }, 202);
    }
    if (url.includes('/groups/') && method === 'GET') return jsonResponse({ members: [] });
    return jsonResponse({});
  };
  return { calls, fetchImpl, invites: () => calls.filter((c) => c.method === 'POST' && /\/v2\/accounts\/[^/]+\/users$/.test(c.url)) };
}

function iamFor(env) {
  const cloud = fakeIbmCloud();
  const cfg = loadConfig({ ...PROD_ENV, ACCOUNT_ID: 'acct-1', ...env });
  return { cloud, iam: createIamService(cfg, { iamClient: liveIam, fetchImpl: cloud.fetchImpl }) };
}

test('INVITES_ENABLED defaults to true and accepts "false"', () => {
  assert.equal(loadConfig({}).invitesEnabled, true);
  assert.equal(loadConfig({ INVITES_ENABLED: 'true' }).invitesEnabled, true);
  assert.equal(loadConfig({ INVITES_ENABLED: 'false' }).invitesEnabled, false);
});

test('invites off: someone already in the account is added to the access groups', async () => {
  const { cloud, iam } = iamFor({ INVITES_ENABLED: 'false' });
  const member = await iam.addMember({ email: 'alice@corp.example', role: 'admin' });
  assert.equal(member.iamId, 'IBMid-alice');
  assert.equal(member.invited, false);
  const groupPuts = cloud.calls.filter((c) => c.method === 'PUT' && c.url.includes('/groups/'));
  assert.equal(groupPuts.length, 2, 'added to Users and Admins');
  assert.equal(cloud.invites().length, 0);
});

test('invites off: a new email address is refused with 403 and never invited', async () => {
  const { cloud, iam } = iamFor({ INVITES_ENABLED: 'false' });
  await assert.rejects(iam.addMember({ email: 'stranger@corp.example' }), (err) => {
    assert.equal(err.statusCode, 403);
    assert.equal(err.code, 'invites_disabled');
    assert.match(err.message, /Invites are off in this deployment/);
    return true;
  });
  assert.equal(cloud.invites().length, 0);
});

test('invites on: a new email address gets an IBM Cloud invite into the Users group', async () => {
  const { cloud, iam } = iamFor({});
  const member = await iam.addMember({ email: 'newbie@corp.example' });
  assert.equal(member.invited, true);
  assert.equal(cloud.invites().length, 1);
  assert.deepEqual(cloud.invites()[0].body.access_groups, ['AccessGroupId-users']);
});

test('demo mode honours INVITES_ENABLED=false too', async () => {
  const iam = createIamService(loadConfig({ DEMO_MODE: 'true', INVITES_ENABLED: 'false' }));
  await assert.rejects(iam.addMember({ email: 'stranger@corp.example' }), { code: 'invites_disabled' });
  const added = await iam.addMember({ email: 'samira@team-console.demo' });
  assert.equal(added.invited, false);
});

test('HTTP: /api/me exposes invitesEnabled, and adding a new email is refused with a clear 403', async () => {
  const cloud = fakeIbmCloud();
  const env = { ...PROD_ENV, ACCOUNT_ID: 'acct-1', INVITES_ENABLED: 'false' };
  const realIam = createIamService(loadConfig(env), { iamClient: liveIam, fetchImpl: cloud.fetchImpl });
  const iamService = {
    ...realIam,
    resolveMembership: async (email) => (email === 'admin@corp.example' ? 'admin' : 'none')
  };
  const srv = await startServer(env, { iamService });
  try {
    const admin = srv.cookieFor('admin@corp.example', 'admin');
    const me = await (await fetch(`${srv.baseUrl}/api/me`, { headers: { Cookie: admin } })).json();
    assert.equal(me.invitesEnabled, false);

    const accountUsers = await (await fetch(`${srv.baseUrl}/api/team/account-users`, { headers: { Cookie: admin } })).json();
    assert.deepEqual(accountUsers.users.map((u) => u.email), ['alice@corp.example']);

    const refused = await fetch(`${srv.baseUrl}/api/team/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({ email: 'stranger@corp.example', role: 'user' })
    });
    assert.equal(refused.status, 403);
    const body = await refused.json();
    assert.equal(body.code, 'invites_disabled');
    assert.match(body.error, /Invites are off in this deployment/);

    const added = await fetch(`${srv.baseUrl}/api/team/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({ email: 'alice@corp.example', role: 'user' })
    });
    assert.equal(added.status, 201);
    assert.equal(cloud.invites().length, 0);
  } finally {
    await srv.close();
  }
});

test('HTTP: invites default to on in /api/me', async () => {
  const srv = await startServer({ DEMO_MODE: 'true' });
  try {
    const me = await (await fetch(`${srv.baseUrl}/api/me`)).json();
    assert.equal(me.invitesEnabled, true);
  } finally {
    await srv.close();
  }
});
