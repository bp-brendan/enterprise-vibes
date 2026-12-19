import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fakeGithub, fakeIamService, loadRepoFixture, repoEnv, signWebhook, startServer, TEST_WEBHOOK_SECRET } from './helpers.js';

const ADMIN = 'admin@corp.example';
const PREV = 'workplane-previous-webhook-secret'; // pragma: allowlist secret
const SHA = 'a'.repeat(40);

async function start({ env = {}, gh = {}, overrides = {} } = {}) {
  const github = fakeGithub({ files: await loadRepoFixture('valid'), ...gh });
  const srv = await startServer(repoEnv(env), { iamService: fakeIamService(), githubFetch: github.fetch, repoSyncDelayMs: 0, ...overrides });
  const cookie = srv.cookieFor(ADMIN, 'admin');
  const call = async (pathname, { method = 'GET', body } = {}) => {
    const res = await fetch(`${srv.baseUrl}${pathname}`, {
      method,
      headers: { Cookie: cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  return { srv, github, call };
}

function send(srv, event, payload, { secret = TEST_WEBHOOK_SECRET, delivery = 'd-1' } = {}) {
  const body = JSON.stringify(payload);
  return fetch(`${srv.baseUrl}/hooks/github`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GitHub-Event': event, 'X-GitHub-Delivery': delivery, 'X-Hub-Signature-256': signWebhook(body, secret) },
    body
  });
}

const push = { ref: 'refs/heads/main', after: SHA, repository: { full_name: 'acme/workplane-config' }, pusher: { name: 'octo-admin' } };

test('rotation overlap: the previous secret is accepted until REPO_WEBHOOK_SECRET_PREVIOUS_UNTIL, then refused', async () => {
  const future = new Date(Date.now() + 3 * 86400000).toISOString();
  const { srv, call } = await start({ env: { REPO_WEBHOOK_SECRET_PREVIOUS: PREV, REPO_WEBHOOK_SECRET_PREVIOUS_UNTIL: future } });
  try {
    assert.equal((await send(srv, 'ping', { zen: 'x' })).status, 200, 'current secret');
    assert.equal((await send(srv, 'ping', { zen: 'x' }, { secret: PREV, delivery: 'd-prev' })).status, 200, 'previous secret inside the window');
    const wh = (await call('/api/repo')).data.webhook;
    assert.equal(wh.lastDelivery.previousSecret, true, 'flags deliveries signed with the previous secret');
    assert.equal(wh.previousSecretUntil, new Date(future).toISOString());
    assert.equal(wh.rotationInput, 'rotate_repo_webhook_secret');
    assert.equal(JSON.stringify(wh).includes(PREV), false, 'the previous secret never reaches the browser');
    assert.equal((await send(srv, 'ping', { zen: 'x' }, { secret: 'nope' })).status, 401); // pragma: allowlist secret
  } finally {
    await srv.close();
  }
  for (const until of [new Date(Date.now() - 1000).toISOString(), '']) {
    const { srv: s2 } = await start({ env: { REPO_WEBHOOK_SECRET_PREVIOUS: PREV, REPO_WEBHOOK_SECRET_PREVIOUS_UNTIL: until } });
    try {
      assert.equal((await send(s2, 'ping', {}, { secret: PREV })).status, 401, `refused with until="${until}"`);
    } finally {
      await s2.close();
    }
  }
});

test('a push is answered 202, imported in the background, and the outcome is persisted across restarts', async () => {
  const { srv, call } = await start();
  try {
    const res = await send(srv, 'push', push, { delivery: 'd-push' });
    assert.equal(res.status, 202);
    assert.equal((await res.json()).importing, true);
    await srv.repoSync.whenIdle();
    const last = (await call('/api/repo')).data.webhook.lastDelivery;
    assert.equal(last.outcome, 'imported');
    assert.equal(last.deliveryId, 'd-push');
    assert.match(last.commit, /^[0-9a-f]{7}$/);
    assert.equal((await srv.store.getRepoState()).webhook.lastDelivery.outcome, 'imported', 'stored in the repo state');

    // A second instance on the same storage (restart or scale from zero) shows the same delivery.
    const again = await startServer(repoEnv({ DATA_DIR: srv.dir }), { iamService: fakeIamService(), githubFetch: fakeGithub({ files: await loadRepoFixture('valid') }).fetch });
    try {
      const st = await again.repoSync.status({ admin: true, baseUrl: again.baseUrl });
      assert.equal(st.webhook.lastDelivery.outcome, 'imported');
      assert.equal(st.webhook.lastDelivery.deliveryId, 'd-push');
    } finally {
      await again.close();
    }

    // Rejected and failed outcomes are recorded too.
    assert.equal((await send(srv, 'push', push, { secret: 'wrong', delivery: 'd-bad' })).status, 401); // pragma: allowlist secret
    await srv.repoSync.whenIdle();
    assert.equal((await call('/api/repo')).data.webhook.lastDelivery.outcome, 'rejected');
  } finally {
    await srv.close();
  }
});

test('an import that fails in the background is recorded as failed with a reason', async () => {
  const { srv, github, call } = await start();
  try {
    github.pushFiles({ 'workplane/console.json': '{ not json' }, { message: 'break it' });
    assert.equal((await send(srv, 'push', push, { delivery: 'd-broken' })).status, 202);
    await srv.repoSync.whenIdle();
    const last = (await call('/api/repo')).data.webhook.lastDelivery;
    assert.equal(last.outcome, 'failed');
    assert.match(last.detail, /problem/);
  } finally {
    await srv.close();
  }
});

test('Test delivery: signed self-ping plus the GitHub hook and its recent deliveries; checklist values in status', async () => {
  const hooks = [];
  const { srv, call } = await start({ gh: { hooks } });
  hooks.push({
    id: 7,
    url: `${srv.baseUrl}/hooks/github`,
    contentType: 'json',
    events: ['push'],
    secret: true,
    deliveries: [{ id: 1, guid: 'g1', delivered_at: '2026-12-14T10:00:00Z', event: 'push', status: 'OK', status_code: 202, redelivery: false, duration: 0.2 }]
  });
  try {
    const before = (await call('/api/repo')).data.webhook;
    assert.equal(before.contentType, 'application/json');
    assert.deepEqual(before.events, ['push', 'pull_request']);
    assert.equal(before.secretOutput, 'repo_webhook_secret');

    const r = await call('/api/repo/webhook/test', { method: 'POST', body: {} });
    assert.equal(r.status, 200);
    assert.equal(r.data.selfTest.ok, true, JSON.stringify(r.data.selfTest));
    assert.equal(r.data.github.hook.id, 7);
    assert.equal(r.data.github.ok, false);
    assert.deepEqual(r.data.github.problems, ['the pull request event is not selected']);
    assert.equal(r.data.github.deliveries[0].statusCode, 202);
    assert.equal((await call('/api/repo')).data.webhook.lastDelivery, null, 'the self-test is not recorded as a delivery');

    const user = await fetch(`${srv.baseUrl}/api/repo/webhook/test`, { method: 'POST', headers: { Cookie: srv.cookieFor('user@corp.example', 'user'), 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(user.status, 403, 'Admins only');
  } finally {
    await srv.close();
  }

  const { srv: s2, call: c2 } = await start({ gh: { hooksForbidden: true } });
  try {
    const r = await c2('/api/repo/webhook/test', { method: 'POST', body: {} });
    assert.equal(r.data.github.ok, false);
    assert.match(r.data.github.detail, /Webhooks read permission/);
  } finally {
    await s2.close();
  }
});

test('Customize → Repo → Webhook renders the setup checklist with copy buttons, rotation help and Test delivery', async () => {
  const app = await fs.readFile('public/app.js', 'utf8');
  const start = app.indexOf('function renderWebhookSection(');
  const fn = app.slice(start, app.indexOf('\nfunction ', start + 10));
  for (const step of ["step('url'", "step('content-type'", "step('events'", "step('secret'", "step('status'"]) assert.ok(fn.includes(step), step);
  assert.match(fn, /ui\.copyField\(webhook\.url/);
  assert.match(fn, /ui\.copyField\(webhook\.contentType \|\| 'application\/json'/);
  assert.match(fn, /Pushes and Pull requests/);
  assert.match(fn, /Secrets and configmaps → the secret ending in -secrets, and choose Show/);
  assert.match(fn, /\/api\/repo\/webhook\/test/);
  assert.match(fn, /previous secret keeps working for 7 days/);
  assert.match(app, /\.\.\.renderWebhookSection\(webhook\)/);
});
