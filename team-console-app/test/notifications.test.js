import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createNotifier, cleanSummary, slackPayload, slackUrlProblem, teamsPayload, teamsUrlProblem, webhookPayload, maskUrl } from '../src/notifications.js';
import { createNotifySecrets, ceSecretUrl } from '../src/notifySecrets.js';
import { createEventNotifications, enBaseUrl } from '../src/eventNotifications.js';
import { guardedLookup, isBlockedAddress, safePost, signatureHeaders, urlProblem, verifySignature, REPLAY_WINDOW_SECONDS } from '../src/safeWebhook.js';
import { defaultRoutes, sanitizeNotifications, NOTIFICATION_EVENT_IDS, EN_LITE_LIMITS } from '../public/notificationEvents.js';
import { createStore } from '../src/store.js';
import { loadConfig } from '../src/config.js';
import { fakeIamService, makeTempDir, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';
const SLACK = 'https://hooks.slack.com/services/T000/B000/abcdefghijklmnop';
const TEAMS = 'https://prod-12.westus.logic.azure.com:443/workflows/0123abcd/triggers/manual/paths/invoke?sig=s3cr3tsig';
const iam = { getAccessToken: async () => 'tok', isConfigured: () => true };

async function memoryStore(env = {}) {
  const dir = await makeTempDir('tc-notify-');
  const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, SESSION_SECRET: 'notify-test-secret-0123456789', ...env }); // pragma: allowlist secret
  return { dir, config, store: createStore(config) };
}

function fakeSecrets(values = {}) {
  const v = { slack: { url: '', source: '' }, teams: { url: '', source: '' }, webhook: { url: '', secret: '', source: '' }, ...values };
  return { mode: 'encrypted', get: async () => v, set: async () => {}, clear: async () => {} };
}

// ── Payloads and URL rules ────────────────────────────────────────────────────

test('Slack payload: escaped one-liner with an Open in Workplane link', () => {
  const p = slackPayload({ summary: 'Deploy <failed> & retried', url: 'https://ts.example/#project=p1' });
  assert.equal(p.text, 'Deploy &lt;failed&gt; &amp; retried <https://ts.example/#project=p1|Open in Workplane>');
});

test('Teams payload: Adaptive Card 1.5 in the Workflows message envelope, well under 28 KB', () => {
  const p = teamsPayload({ title: 'Deploy failed', summary: 'x'.repeat(300), url: 'https://ts.example/' });
  assert.equal(p.type, 'message');
  assert.equal(p.attachments[0].contentType, 'application/vnd.microsoft.card.adaptive');
  assert.equal(p.attachments[0].content.type, 'AdaptiveCard');
  assert.ok(Number(p.attachments[0].content.version) <= 1.5);
  assert.equal(p.attachments[0].content.actions[0].type, 'Action.OpenUrl');
  assert.ok(Buffer.byteLength(JSON.stringify(p)) < 4 * 1024);
});

test('webhook payload names the event, and summaries never carry email addresses', () => {
  const p = webhookPayload({ deliveryId: 'd1', type: 'team.redAlert', group: 'team', time: 't', severity: 'HIGH', summary: 's', url: '', team: 'T' });
  assert.equal(p.type, 'workplane.team.redAlert');
  assert.equal(cleanSummary('Ana (ana@corp.example) did it'), 'Ana (a team member) did it');
});

test('Slack and Teams URLs: Workflows hosts accepted, retired Office 365 Connectors refused with the way forward', () => {
  assert.equal(slackUrlProblem(SLACK), '');
  assert.match(slackUrlProblem('https://example.com/services/x'), /hooks\.slack\.com/);
  assert.equal(teamsUrlProblem(TEAMS), '');
  assert.equal(teamsUrlProblem('https://default0123.ab.environment.api.powerplatform.com:443/powerautomate/automations/direct/workflows/abc/triggers/manual/paths/invoke'), '');
  assert.match(teamsUrlProblem('https://contoso.webhook.office.com/webhookb2/abc'), /retired.*Workflows/);
  assert.match(teamsUrlProblem('https://evil.example/logic.azure.com'), /Workflows webhook/);
  assert.match(teamsUrlProblem('http://prod-1.westus.logic.azure.com/workflows/x'), /https/);
  assert.equal(maskUrl(SLACK), 'https://hooks.slack.com/…/mnop');
});

// ── Signing and SSRF ──────────────────────────────────────────────────────────

test('HMAC signature over timestamp.body verifies, and stale or tampered deliveries are refused', () => {
  const body = '{"a":1}';
  const ts = 1_800_000_000;
  const h = signatureHeaders('shared-secret-0123456789abcdef', body, { timestamp: ts });
  assert.match(h['X-Workplane-Signature'], /^sha256=[0-9a-f]{64}$/);
  const lower = Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
  assert.ok(verifySignature('shared-secret-0123456789abcdef', body, lower, { now: ts + 10 }));
  assert.ok(!verifySignature('shared-secret-0123456789abcdef', body, lower, { now: ts + REPLAY_WINDOW_SECONDS + 1 }), 'replay window');
  assert.ok(!verifySignature('shared-secret-0123456789abcdef', '{"a":2}', lower, { now: ts }), 'tampered body');
  assert.ok(!verifySignature('other-secret-0123456789abcdef', body, lower, { now: ts }), 'wrong secret');
  assert.equal(REPLAY_WINDOW_SECONDS, 300);
});

test('blocked addresses: loopback, RFC 1918, CGNAT, link-local, metadata and IPv6 equivalents', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '169.254.169.254', '0.0.0.0', '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '64:ff9b::10.0.0.1']) {
    assert.ok(isBlockedAddress(ip), ip);
  }
  for (const ip of ['8.8.8.8', '52.1.2.3', '172.32.0.1', '2606:4700::1111']) assert.ok(!isBlockedAddress(ip), ip);
  assert.match(urlProblem('http://hooks.example/x'), /https/);
  assert.match(urlProblem('https://user:pw@hooks.example/x'), /user name/); // pragma: allowlist secret
  assert.match(urlProblem('https://localhost/x'), /reachable/);
  assert.match(urlProblem('https://169.254.169.254/latest'), /private/);
  assert.match(urlProblem('https://[::1]/x'), /private/);
  assert.equal(urlProblem('https://hooks.example/x'), '');
});

test('guarded lookup refuses a host that resolves to a private address (no DNS rebinding through the socket)', async () => {
  const resolveTo = (addrs) => (_h, _o, cb) => cb(null, addrs.map((a) => ({ address: a, family: a.includes(':') ? 6 : 4 })));
  const lookup = guardedLookup(resolveTo(['93.184.216.34', '10.0.0.5']));
  const err = await new Promise((r) => lookup('hooks.example', {}, (e) => r(e)));
  assert.equal(err.code, 'EBLOCKED');
  const ok = await new Promise((r) => guardedLookup(resolveTo(['93.184.216.34']))('hooks.example', {}, (e, a) => r(e || a)));
  assert.equal(ok, '93.184.216.34');
  await assert.rejects(safePost('https://hooks.example/x', '{}', { resolver: resolveTo(['192.168.0.10']) }), (e) => e.code === 'EBLOCKED');
  await assert.rejects(safePost('https://169.254.169.254/x', '{}'), (e) => e.code === 'EBADURL');
  await assert.rejects(safePost('https://hooks.example/x', 'x'.repeat(30 * 1024), { resolver: resolveTo(['93.184.216.34']) }), (e) => e.code === 'ETOOBIG');
});

// ── Routing settings ──────────────────────────────────────────────────────────

test('routing settings: every event present, unknown events and channels dropped', () => {
  const s = sanitizeNotifications({ enabled: false, routes: { 'team.redAlert': ['slack', 'pager'], bogus: ['slack'] } });
  assert.equal(s.enabled, false);
  assert.deepEqual(Object.keys(s.routes).sort(), [...NOTIFICATION_EVENT_IDS].sort());
  assert.deepEqual(s.routes['team.redAlert'], ['slack']);
  assert.deepEqual(s.routes['approval.pending'], defaultRoutes()['approval.pending']);
  assert.deepEqual(EN_LITE_LIMITS, { topics: 10, filtersPerTopic: 2, destinations: 5, subscriptions: 10, outboundWebhooks: 20 });
});

// ── Delivery queue ────────────────────────────────────────────────────────────

test('delivery: routed and ready channels only, dedupe by event id, 202 counts as success, signed webhook', async () => {
  const { store, config } = await memoryStore({ PUBLIC_BASE_URL: 'https://ts.example' });
  const sent = [];
  const transport = async (url, body, { headers }) => {
    sent.push({ url, body: JSON.parse(body), headers });
    return { status: url.includes('logic.azure.com') ? 202 : 200, headers: {} };
  };
  const secrets = fakeSecrets({ slack: { url: SLACK, source: 'customize' }, teams: { url: TEAMS, source: 'deploy' }, webhook: { url: 'https://hooks.example/in', secret: 'shared-secret-0123456789abcdef', source: 'customize' } }); // pragma: allowlist secret
  const n = createNotifier({ config, store, secrets, transport, sleep: async () => {} });
  const r = await n.emit('team.redAlert', { key: 'b1', summary: 'Red Alert from Ana: DB down (ana@corp.example)', path: '/' });
  assert.equal(r.queued, 3, 'slack, teams and webhook (Event Notifications not set up)');
  await n.idle();
  assert.equal(sent.length, 3);
  assert.ok(sent.every((s) => !JSON.stringify(s.body).includes('@corp.example')), 'no email addresses');
  const hook = sent.find((s) => s.url === 'https://hooks.example/in');
  assert.ok(verifySignature('shared-secret-0123456789abcdef', JSON.stringify(hook.body), Object.fromEntries(Object.entries(hook.headers).map(([k, v]) => [k.toLowerCase(), v])), { now: Number(hook.headers['X-Workplane-Timestamp']) }));
  assert.equal(sent.find((s) => s.url === SLACK).body.text.includes('<https://ts.example/|Open in Workplane>'), true);
  assert.equal((await n.emit('team.redAlert', { key: 'b1', summary: 'again' })).duplicate, true);
  const routed = await n.emit('team.memberInvited', { key: 'm1', summary: 'added' });
  assert.equal(routed.queued, 0, 'member invites are not routed by default');
  const ov = await n.overview();
  assert.equal(ov.deliveries.length, 3);
  assert.ok(ov.deliveries.every((d) => d.ok));
  assert.equal(ov.health.teams.ok, true);
});

test('delivery: retries 5xx and 429 (Retry-After) with backoff, then a failing channel shows in the Status pulse for Admins', async () => {
  const { store, config } = await memoryStore();
  const statuses = [500, 429, 200];
  const waits = [];
  const transport = async () => ({ status: statuses.shift() ?? 200, headers: { 'retry-after': '2' } });
  const n = createNotifier({ config, store, secrets: fakeSecrets({ slack: { url: SLACK, source: 'customize' } }), transport, sleep: async (ms) => waits.push(ms), baseDelayMs: 1000 });
  await n.emit('approval.pending', { key: 'r1', summary: 'Agent asks' });
  await n.idle();
  assert.equal((await n.overview()).deliveries[0].ok, true);
  assert.ok(waits.includes(2000), 'honours Retry-After');

  const failing = createNotifier({ config, store, secrets: fakeSecrets({ slack: { url: SLACK, source: 'customize' } }), transport: async () => ({ status: 503, headers: {} }), sleep: async () => {}, maxAttempts: 3 });
  await failing.emit('approval.pending', { key: 'r2', summary: 'Agent asks again' });
  await failing.idle();
  const blocks = await failing.pulseBlocks({ role: 'admin', email: ADMIN });
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].actionType, 'notifications');
  assert.match(blocks[0].badge, /Slack notifications failing/);
  assert.deepEqual(await failing.pulseBlocks({ role: 'user', email: USER }), []);
  // A 4xx is not retried.
  let calls = 0;
  const fourxx = createNotifier({ config, store, secrets: fakeSecrets({ slack: { url: SLACK, source: 'customize' } }), transport: async () => ((calls += 1), { status: 404, headers: {} }), sleep: async () => {} });
  await fourxx.emit('approval.pending', { key: 'r3', summary: 'x' });
  await fourxx.idle();
  assert.equal(calls, 1);
});

test('delivery: turned off sends nothing; derived notices (timers, teardowns, failed deploys, drift, incidents) are sent once', async () => {
  const { store, config } = await memoryStore();
  const sent = [];
  const n = createNotifier({ config, store, secrets: fakeSecrets({ slack: { url: SLACK, source: 'customize' } }), transport: async (u, b) => (sent.push(JSON.parse(b).text), { status: 200, headers: {} }), sleep: async () => {} });
  await store.updateConfig({ notifications: { enabled: false, routes: defaultRoutes() } });
  assert.equal((await n.emit('team.redAlert', { key: 'x', summary: 'x' })).queued, 0);
  await store.updateConfig({ notifications: { enabled: true, routes: { ...defaultRoutes(), 'selfDestruct.tornDown': ['slack'], 'project.drift': ['slack'] } } });
  const soon = new Date(Date.now() + 30 * 60_000).toISOString();
  const projects = [
    { id: 'p1', name: 'Sandbox', selfDestruct: { expiresAt: soon } },
    { id: 'p2', name: 'Old', selfDestruct: { expiresAt: soon, tornDownAt: '2026-12-15T10:00:00Z' } },
    { id: 'p3', name: 'Stuck', selfDestruct: { expiresAt: soon, teardownFailedAt: '2026-12-15T10:00:00Z', teardownTransactionId: 'txn-1' } }
  ];
  const pulse = { blocks: [
    { id: 'notice-p4-failed:abc', noticeId: 'failed:abc', projectId: 'p4', text: 'Web: The last deploy failed' },
    { id: 'notice-p4-drift:def', noticeId: 'drift:def', projectId: 'p4', text: 'Web: Drift on a security group' },
    { id: 'notice-p4-incident:ghi', noticeId: 'incident:ghi', projectId: 'p4', text: 'Web: IBM Cloud incident' },
    { id: 'self-destruct-p1', text: 'not a project notice' }
  ] };
  await n.scan({ projects, pulse, teardownMode: 'on' });
  await n.scan({ projects, pulse, teardownMode: 'on' });
  await n.idle();
  assert.equal(sent.length, 6, sent.join('\n'));
  assert.ok(sent.some((t) => /Sandbox self-destructs in \d+ minutes/.test(t)));
  assert.ok(sent.some((t) => /txn-1/.test(t)));
});

// ── Secrets ───────────────────────────────────────────────────────────────────

test('notify secrets on Code Engine: saved through the API with If-Match and read back at once (cache cleared)', async () => {
  const { store } = await memoryStore();
  const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: '/tmp/unused', CE_PROJECT_ID: 'proj-1', NOTIFY_SECRET_NAME: 'ts-notify', IBM_REGION: 'eu-de', SLACK_WEBHOOK_URL: SLACK }); // pragma: allowlist secret
  let remote = { data: { WORKPLANE_NOTIFY: 'v1' }, entity_tag: '1' };
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', ifMatch: opts.headers?.['If-Match'] });
    if ((opts.method || 'GET') === 'PUT') {
      remote = { data: JSON.parse(opts.body).data, entity_tag: String(Number(remote.entity_tag) + 1) };
      return new Response(JSON.stringify(remote), { status: 200 });
    }
    return new Response(JSON.stringify(remote), { status: 200 });
  };
  assert.equal(ceSecretUrl(config), 'https://api.eu-de.codeengine.cloud.ibm.com/v2/projects/proj-1/secrets/ts-notify?version=2026-06-01');
  const s = createNotifySecrets({ config, store, iamClient: iam, fetchImpl });
  assert.equal(s.mode, 'code-engine');
  assert.deepEqual((await s.get()).slack, { url: SLACK, source: 'deploy' }, 'deploy input until something is saved');
  await s.set('teams', { url: TEAMS });
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.ifMatch, '1');
  assert.equal((await s.get()).teams.url, TEAMS, 'a save applies at once');
  await s.set('slack', { url: 'https://hooks.slack.com/services/T1/B1/zzzz' });
  assert.equal((await s.get()).slack.source, 'customize');
  await s.clear('slack');
  assert.equal((await s.get()).slack.source, 'deploy', 'clearing falls back to the deploy input');
  assert.equal(remote.data.WORKPLANE_NOTIFY, 'v1');
});

test('notify secrets locally: encrypted at rest, never in plain text in the bucket', async () => {
  const { store, config, dir } = await memoryStore();
  const s = createNotifySecrets({ config, store, iamClient: iam });
  assert.equal(s.mode, 'encrypted');
  await s.set('webhook', { url: 'https://hooks.example/in', secret: 'shared-secret-0123456789abcdef' }); // pragma: allowlist secret
  const raw = await fs.readFile(path.join(dir, '_meta/notification-secrets.json'), 'utf8');
  assert.ok(!raw.includes('hooks.example') && !raw.includes('shared-secret'));
  const again = createNotifySecrets({ config, store, iamClient: iam });
  assert.equal((await again.get()).webhook.secret, 'shared-secret-0123456789abcdef');
});

// ── Event Notifications ───────────────────────────────────────────────────────

const EN_CRN = 'crn:v1:bluemix:public:event-notifications:us-south:a/0123456789abcdef0123456789abcdef:11111111-2222-3333-4444-555555555555::';

function fakeEn() {
  const state = { topics: [{ id: 't-other', name: 'payments-alerts' }], destinations: [{ id: 'd-other', name: 'ops-pager', type: 'webhook' }, { id: 'd-ts', name: 'workplane-slack', type: 'slack' }], subscriptions: [], calls: [] };
  const fetchImpl = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    const p = new URL(url).pathname.replace(/^.*\/instances\/[^/]+/, '');
    state.calls.push(`${method} ${p}`);
    const body = opts.body ? JSON.parse(opts.body) : null;
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
    if (p === '/notifications') return (state.lastEvent = body), json({ notification_id: body.id }, 202);
    if (p === '/topics' && method === 'GET') return json({ topics: state.topics });
    if (p === '/topics' && method === 'POST') return state.topics.push({ id: `t-${state.topics.length}`, ...body }), json(state.topics.at(-1), 201);
    if (p === '/destinations' && method === 'GET') return json({ destinations: state.destinations });
    if (p === '/destinations' && method === 'POST') return state.destinations.push({ id: `d-${state.destinations.length}`, ...body }), json(state.destinations.at(-1), 201);
    if (p.startsWith('/destinations/') && method === 'DELETE') return (state.destinations = state.destinations.filter((d) => `/destinations/${d.id}` !== p)), new Response(null, { status: 204 });
    if (p === '/subscriptions' && method === 'GET') return json({ subscriptions: state.subscriptions });
    if (p === '/subscriptions' && method === 'POST') return state.subscriptions.push({ id: `s-${state.subscriptions.length}`, ...body }), json(state.subscriptions.at(-1), 201);
    return json({}, 404);
  };
  return { state, fetchImpl };
}

test('Event Notifications publish: a CloudEvent from Workplane’s API source, nothing else touched', async () => {
  const { state, fetchImpl } = fakeEn();
  const config = { enInstanceCrn: EN_CRN, enSourceId: 'src-1', enManageDestinations: false };
  assert.equal(enBaseUrl(config), 'https://us-south.event-notifications.cloud.ibm.com/event-notifications/v1/instances/11111111-2222-3333-4444-555555555555');
  const en = createEventNotifications({ config, iamClient: iam, fetchImpl });
  assert.equal(en.manage, false);
  await en.publish({ deliveryId: 'd1', type: 'team.redAlert', group: 'team', time: '2026-12-15T00:00:00Z', severity: 'HIGH', summary: 'Red Alert', url: 'https://ts.example/' }, { teamName: 'Platform Team' });
  assert.equal(state.lastEvent.specversion, '1.0');
  assert.equal(state.lastEvent.ibmensourceid, 'src-1');
  assert.equal(state.lastEvent.type, 'workplane.team.redAlert');
  assert.equal(state.lastEvent.data.group, 'team');
  assert.ok(state.lastEvent.ibmendefaultshort && state.lastEvent.ibmendefaultlong);
  // Publisher only: no topic, destination or subscription calls at all.
  await assert.rejects(en.ensureGroupRoute('team'), (e) => e.statusCode === 403);
  await assert.rejects(en.listDestinations(), (e) => e.statusCode === 403);
  assert.deepEqual(state.calls, ['POST /notifications']);
});

test('Event Notifications manage mode: lazy workplane- topic per group, only workplane- objects listed or removed', async () => {
  const { state, fetchImpl } = fakeEn();
  const en = createEventNotifications({ config: { enInstanceCrn: EN_CRN, enSourceId: 'src-1', enManageDestinations: true }, iamClient: iam, fetchImpl });
  assert.deepEqual((await en.listDestinations()).map((d) => d.name), ['workplane-slack']);
  assert.equal(state.calls.filter((c) => c.startsWith('POST /topics')).length, 0, 'no topics up front');
  const r = await en.ensureGroupRoute('approvals');
  assert.equal(r.topicName, 'workplane-approvals');
  const topic = state.topics.find((t) => t.name === 'workplane-approvals');
  assert.equal(topic.sources[0].id, 'src-1');
  assert.equal(topic.sources[0].rules[0].notification_filter, "$.data.group == 'approvals'");
  assert.equal(state.subscriptions.length, 1);
  assert.equal(state.subscriptions[0].destination_id, 'd-ts', 'only workplane- destinations are subscribed');
  await en.ensureGroupRoute('approvals');
  assert.equal(state.topics.filter((t) => t.name === 'workplane-approvals').length, 1, 'created once');
  assert.equal(state.subscriptions.length, 1);
  const d = await en.createDestination('teams', 'Ops channel', TEAMS);
  assert.equal(d.name, 'workplane-ops-channel');
  assert.equal(state.destinations.at(-1).type, 'msteams');
  await assert.rejects(en.deleteDestination('d-other'), (e) => e.statusCode === 404);
  assert.ok(state.destinations.some((x) => x.id === 'd-other'), 'foreign destinations are never removed');
  await en.deleteDestination(d.id);
  assert.ok(!state.destinations.some((x) => x.id === d.id));
});

// ── API ───────────────────────────────────────────────────────────────────────

test('API: Admins only; URLs and the signing secret are never returned; Send test reports 202 as sent', async () => {
  const sent = [];
  const transport = async (url) => (sent.push(url), { status: 202, headers: {} });
  const srv = await startServer({ ...PROD_ENV }, { iamService: fakeIamService(), notifierOptions: { transport, sleep: async () => {} } });
  const call = async (who, pathname, { method = 'GET', body } = {}) => {
    const res = await fetch(`${srv.baseUrl}${pathname}`, { method, headers: { Cookie: srv.cookieFor(who, who === ADMIN ? 'admin' : 'user'), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, text, data: JSON.parse(text || 'null') };
  };
  try {
    assert.equal((await call(USER, '/api/notifications')).status, 403);
    assert.equal((await call(USER, '/api/notifications/channels/teams', { method: 'PUT', body: { url: TEAMS } })).status, 403);
    const bad = await call(ADMIN, '/api/notifications/channels/teams', { method: 'PUT', body: { url: 'https://contoso.webhook.office.com/webhookb2/x' } });
    assert.equal(bad.status, 400);
    assert.match(bad.data.error, /retired/);
    const saved = await call(ADMIN, '/api/notifications/channels/teams', { method: 'PUT', body: { url: TEAMS } });
    assert.equal(saved.status, 200, saved.text);
    assert.ok(!saved.text.includes('s3cr3tsig') && !saved.text.includes('0123abcd'), 'URL not echoed');
    assert.equal(saved.data.channels.find((c) => c.id === 'teams').configured, true);
    const noSecret = await call(ADMIN, '/api/notifications/channels/webhook', { method: 'PUT', body: { url: 'https://hooks.example/in' } });
    assert.equal(noSecret.status, 400);
    const hook = await call(ADMIN, '/api/notifications/channels/webhook', { method: 'PUT', body: { url: 'https://hooks.example/in', secret: 'shared-secret-0123456789abcdef' } }); // pragma: allowlist secret
    assert.ok(!hook.text.includes('shared-secret'));
    const ssrf = await call(ADMIN, '/api/notifications/channels/webhook', { method: 'PUT', body: { url: 'https://169.254.169.254/latest', secret: 'shared-secret-0123456789abcdef' } }); // pragma: allowlist secret
    assert.equal(ssrf.status, 400);
    const t = await call(ADMIN, '/api/notifications/test', { method: 'POST', body: { channel: 'teams' } });
    assert.deepEqual(t.data, { ok: true, status: 202, error: '' });
    assert.deepEqual(sent, [TEAMS]);
    const overview = await call(ADMIN, '/api/notifications');
    assert.ok(!overview.text.includes('s3cr3tsig') && !overview.text.includes('shared-secret'));
    assert.equal(overview.data.recent[0].ok, true);
    // Routing saves through PUT /api/config like every Customize setting; the config never holds a URL.
    const routes = { ...defaultRoutes(), 'team.memberInvited': ['teams'] };
    assert.equal((await call(ADMIN, '/api/config', { method: 'PUT', body: { notifications: { enabled: true, routes } } })).status, 200);
    const cfg = await call(ADMIN, '/api/config');
    assert.deepEqual(cfg.data.notifications.routes['team.memberInvited'], ['teams']);
    assert.ok(!cfg.text.includes('logic.azure.com'));
    const removed = await call(ADMIN, '/api/notifications/channels/teams', { method: 'DELETE' });
    assert.equal(removed.data.channels.find((c) => c.id === 'teams').configured, false);
  } finally {
    await srv.close();
  }
});

test('fleet policy can lock notifications off', async () => {
  const srv = await startServer({ ...PROD_ENV, FLEET_POLICY: JSON.stringify({ defaults: { 'notifications.enabled': false }, locked: ['notifications.enabled'] }) }, { iamService: fakeIamService() });
  try {
    await srv.fleetPolicyReady;
    const res = await fetch(`${srv.baseUrl}/api/config`, { method: 'PUT', headers: { Cookie: srv.cookieFor(ADMIN, 'admin'), 'Content-Type': 'application/json' }, body: JSON.stringify({ notifications: { enabled: true, routes: defaultRoutes() } }) });
    assert.equal(res.status, 403);
    assert.equal((await srv.store.getConfig()).notifications.enabled, false);
  } finally {
    await srv.close();
  }
});
