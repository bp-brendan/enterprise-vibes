import test from 'node:test';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { configForAgents, pulseForAgents, stripSecrets } from '../src/agentViews.js';
import { createAgentWriteRunner, EXPIRED_MESSAGES, policyRefusal, agentsPolicyOf } from '../src/agentActions.js';
import { MAX_TOKEN_RECORDS, pruneTokenRecords } from '../src/auth.js';
import { revokeAuditDetail } from '../src/server.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { PROD_ENV, TEST_SESSION_SECRET, fakeIamService, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';
const NOTE_CANARY = 'NOTE-CANARY-42';
const APPS = [
  { id: 'inc-app', name: 'Included Tool', url: 'https://cloud.ibm.com/inc', visibility: 'included' },
  { id: 'exc-app', name: 'Excluded Tool', url: 'https://cloud.ibm.com/exc', visibility: 'excluded' }
];
const SHORTCUTS = [
  { id: 'team-sc', label: 'Team docs', url: 'https://cloud.ibm.com/docs', adminOnly: false },
  { id: 'admin-sc', label: 'Admin runbook', url: 'https://cloud.ibm.com/iam', adminOnly: true }
];

function api(srv, path, { method = 'GET', body, email = ADMIN, role = 'admin' } = {}) {
  return fetch(`${srv.baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor(email, role) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
}
async function mintKey(srv, { email = ADMIN, role = 'admin', access = 'read', ttlDays = 30, label = 'Reader' } = {}) {
  const res = await api(srv, '/api/mcp-tokens', { method: 'POST', email, role, body: { label, ttlDays, access } });
  assert.equal(res.status, 201, await res.clone().text());
  return (await res.json()).token;
}
let rpcId = 0;
async function rpc(srv, token, method, params = {}, headers = {}) {
  const res = await fetch(`${srv.baseUrl}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params })
  });
  return res.json();
}
/** The text an agent gets back: tool text, resource text, an error message, or the listing. */
function answerText(resp) {
  if (resp.error) return resp.error.message;
  const r = resp.result;
  if (r.content) return r.content.map((c) => c.text).join('\n');
  if (r.contents) return r.contents.map((c) => c.text).join('\n');
  return JSON.stringify(r);
}

/** Local file entries of a ZIP that createZip wrote (stored or deflated). */
function readZipEntries(buf) {
  const out = new Map();
  let i = 0;
  while (i + 30 <= buf.length && buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8);
    const size = buf.readUInt32LE(i + 18);
    const nameLen = buf.readUInt16LE(i + 26);
    const extraLen = buf.readUInt16LE(i + 28);
    const name = buf.subarray(i + 30, i + 30 + nameLen).toString('utf8');
    const start = i + 30 + nameLen + extraLen;
    const data = buf.subarray(start, start + size);
    out.set(name, (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8'));
    i = start + size;
  }
  return out;
}
/** What the same key reads on a REST agent route: the document, or every file name and file in a ZIP. */
async function restText(srv, token, path) {
  const res = await fetch(`${srv.baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (path.endsWith('.zip') && res.status === 200) {
    return [...readZipEntries(Buffer.from(await res.arrayBuffer()))].map(([name, text]) => `${name}\n${text}`).join('\n');
  }
  return res.text();
}
const REST_ROUTES = ['/api/docs/AGENTS.md', '/api/docs/WORKSPACE.md', '/api/docs/DESIGN.md', '/AGENTS.md', '/WORKSPACE.md', '/api/agent-kit.zip', '/api/skills/bundle.zip'];

const TOOLS = [
  ['list_projects_and_exports', {}],
  ['get_project_outputs', { project_id: 'proj-radio' }],
  ['get_project_resources', { project_id: 'proj-radio' }],
  ['get_project_architecture', { project_id: 'proj-radio' }],
  ['get_recent_activity', {}],
  ['get_ibm_cloud_status', {}],
  ['list_team_catalog', {}],
  ['list_team_apps_and_shortcuts', {}],
  ['list_team_skills', {}],
  ['get_team_skill', { name: 'catch-me-up' }],
  ['get_team_notes', {}],
  ['get_urgent_status', {}],
  ['get_team_repo', {}],
  ['list_config_history', {}]
];
const RESOURCES = ['team://config', 'team://status', 'team://projects', 'team://notes', 'team://docs/AGENTS.md', 'team://docs/WORKSPACE.md', 'team://docs/DESIGN.md', 'team://skills/catch-me-up'];
const LISTINGS = ['tools/list', 'resources/list', 'prompts/list'];

/** Forbidden content per caller and scope. Each entry: [label, test(text) → true when it leaks]. */
function forbidden({ role, scopesOn }) {
  const rules = [
    ['a full MCP key', (t) => /tc_mcp_[A-Za-z0-9_-]{20,}/.test(t)],
    ['the session secret', (t) => t.includes(TEST_SESSION_SECRET)],
    ['a key hash', (t) => /"hash"\s*:/.test(t)],
    ['a localhost link', (t) => /localhost:\d+/.test(t)]
  ];
  if (role === 'member') {
    rules.push(
      ['an excluded app', (t) => t.includes('Excluded Tool') || t.includes('exc-app')],
      ['an Admin-only shortcut', (t) => t.includes('Admin runbook') || t.includes('admin-sc')],
      ['Admin settings', (t) => /"(aiEnabled|agents|notifications|mcpUserTokensEnabled|ephemeral|aiMonthlyTokensPerPerson)"\s*:/.test(t)],
      ['fleet policy values', (t) => /"defaults"\s*:/.test(t)]
    );
  }
  if (!scopesOn) {
    rules.push(
      ['project data', (t) => /proj-radio|prod-internal-radio|"pinnedOutputs"|"projectRepos"|"projectId"|"projectNotices"/.test(t)],
      ['team notes', (t) => t.includes(NOTE_CANARY)],
      ['team skills', (t) => /catch-me-up|"enabledSkills"|"skillLabels"/.test(t) && !/turned off team skills/.test(t)],
      ['diagrams', (t) => /"diagrams"\s*:/.test(t)]
    );
  }
  return rules;
}

test('MCP never shows a caller more than its role and the MCP scope allow (every tool, resource and listing)', async () => {
  const projectsService = createProjectsService(loadConfig({ DEMO_MODE: 'true', STORAGE_MODE: 'local' }));
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), projectsService });
  try {
    await srv.store.updateConfig({ apps: APPS, shortcuts: SHORTCUTS, pinnedOutputs: { 'proj-radio': ['app_url'] } });
    await srv.store.saveNotes({ title: 'Team notes', markdown: `Rotation: ${NOTE_CANARY}` }, 'Admin');
    const keys = { admin: await mintKey(srv), member: await mintKey(srv, { email: USER, role: 'user', label: 'Member reader' }) };
    const leaks = [];
    for (const scopesOn of [true, false]) {
      await srv.store.updateConfig({ mcpScope: { projects: scopesOn, notes: scopesOn, skills: scopesOn, diagrams: scopesOn } });
      for (const role of ['admin', 'member']) {
        const rules = forbidden({ role, scopesOn });
        const check = (what, text) => {
          for (const [label, leaked] of rules) if (leaked(text)) leaks.push(`${role}, scopes ${scopesOn ? 'on' : 'off'}: ${what} shows ${label}`);
        };
        for (const [name, args] of TOOLS) check(name, answerText(await rpc(srv, keys[role], 'tools/call', { name, arguments: args })));
        for (const uri of RESOURCES) check(uri, answerText(await rpc(srv, keys[role], 'resources/read', { uri })));
        for (const method of LISTINGS) check(method, answerText(await rpc(srv, keys[role], method)));
        check('prompts/get catch-me-up', answerText(await rpc(srv, keys[role], 'prompts/get', { name: 'catch-me-up', arguments: {} })));
        // The REST agent routes the same key may call follow the same role and scope.
        for (const path of REST_ROUTES) check(`GET ${path}`, await restText(srv, keys[role], path));
      }
    }
    assert.deepEqual(leaks, []);

    // And the Admin view still has what an Admin needs.
    await srv.store.updateConfig({ mcpScope: { projects: true, notes: true, skills: true, diagrams: true } });
    const adminCfg = JSON.parse(answerText(await rpc(srv, keys.admin, 'resources/read', { uri: 'team://config' })));
    assert.equal(adminCfg.viewer, 'admin');
    assert.ok(adminCfg.apps.some((a) => a.id === 'exc-app'));
    assert.ok(adminCfg.shortcuts.some((s) => s.id === 'admin-sc'));
    assert.equal(typeof adminCfg.aiEnabled, 'boolean');
    assert.deepEqual(adminCfg.pinnedOutputs['proj-radio'], ['app_url']);
    const memberCfg = JSON.parse(answerText(await rpc(srv, keys.member, 'resources/read', { uri: 'team://config' })));
    assert.equal(memberCfg.viewer, 'member');
    assert.ok(memberCfg.apps.some((a) => a.id === 'inc-app'));
    assert.deepEqual(memberCfg.pinnedOutputs['proj-radio'], ['app_url']);
    // With projects on, the pulse names the failing project; off, it doesn't (covered above).
    assert.match(answerText(await rpc(srv, keys.member, 'tools/call', { name: 'get_urgent_status', arguments: {} })), /prod-internal-radio/);
  } finally {
    await srv.close();
  }
});

test('an Admin-owned key reads as a member once its owner is no longer an Admin, and the deploy-time key always does', async () => {
  let demoted = false;
  const iamService = fakeIamService({ resolveMembership: async (email) => (email === ADMIN ? (demoted ? 'user' : 'admin') : email === USER ? 'user' : 'none') });
  const srv = await startServer({ ...PROD_ENV, ORCHESTRATE_MCP_KEY: `tc_mcp_${'d'.repeat(32)}` }, { iamService });
  try {
    await srv.deployKeyReady;
    await srv.store.updateConfig({ apps: APPS, shortcuts: SHORTCUTS });
    const key = await mintKey(srv);
    const viewer = async (token) => JSON.parse(answerText(await rpc(srv, token, 'resources/read', { uri: 'team://config' }))).viewer;
    assert.equal(await viewer(key), 'admin');
    demoted = true;
    assert.equal(await viewer(key), 'member');
    assert.equal(await viewer(`tc_mcp_${'d'.repeat(32)}`), 'member');
  } finally {
    await srv.close();
  }
});

test('team://docs/* link to the Workplane URL from the request, never localhost', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const key = await mintKey(srv);
    const headers = { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'workplane.abc123.us-south.codeengine.appdomain.cloud' };
    for (const doc of ['AGENTS.md', 'WORKSPACE.md']) {
      const text = answerText(await rpc(srv, key, 'resources/read', { uri: `team://docs/${doc}` }, headers));
      assert.match(text, /https:\/\/workplane\.abc123\.us-south\.codeengine\.appdomain\.cloud/, doc);
      assert.doesNotMatch(text, /localhost/, doc);
    }
  } finally {
    await srv.close();
  }
});

test('views: secrets are stripped, the pulse drops projects with the scope, and the member config is an allowlist', () => {
  assert.deepEqual(
    stripSecrets({ a: 1, clientSecret: 'x', nested: { webhookUrl: 'https://hooks.slack.com/services/T/B/C', ok: 'fine', k: `tc_mcp_${'a'.repeat(30)}` }, list: ['ghp_abc', 'keep'], tokens: { light: {} } }),
    { a: 1, nested: { ok: 'fine' }, list: ['keep'], tokens: { light: {} } }
  );
  const pulse = {
    blocks: [
      { id: 'notice-p1-x', tone: 'red', projectId: 'p1', projectName: 'Prod', text: 'Prod: failed', actionType: 'outputs' },
      { id: 'projects-unavailable', tone: 'yellow', text: 'Projects down' },
      { id: 'cloud-3', tone: 'yellow', text: 'Maintenance', detail: 'Affects Prod', affects: [{ project: 'Prod' }] },
      { id: 'operational-summary', tone: 'green', badge: '3 Apps & 1 Projects', text: 'operational' }
    ],
    counts: { urgent: 1, attention: 2, healthy: 1 },
    projectNotices: { p1: [] },
    projectsError: 'x',
    noticeFilter: { applied: true, regions: ['us-south'] }
  };
  const off = pulseForAgents(pulse, { projects: false });
  assert.doesNotMatch(JSON.stringify(off), /Prod|p1|us-south|Projects down/);
  assert.deepEqual(off.counts, { urgent: 0, attention: 1 });
  assert.equal(pulseForAgents(pulse, { projects: true }), pulse);

  const cfg = { title: 'T', aiEnabled: true, agents: {}, apps: APPS, shortcuts: SHORTCUTS, pinnedOutputs: { p: ['k'] }, fleetPolicy: { locked: [], lockedFields: [], defaults: { 'ai.enabled': true } } };
  const member = configForAgents(cfg, { admin: false, scope: { projects: false, notes: true, skills: true, diagrams: true } });
  assert.equal(member.title, 'T');
  assert.equal('aiEnabled' in member || 'agents' in member || 'pinnedOutputs' in member || 'defaults' in member.fleetPolicy, false);
  assert.deepEqual(member.shortcuts.map((s) => s.id), ['team-sc']);
  assert.deepEqual(member.apps.map((a) => a.id), ['inc-app']);
});

test('key store pruning keeps every active key (deploy key included) and drops revoked or expired ones, oldest first', () => {
  const nowMs = Date.parse('2026-12-15T00:00:00Z');
  const day = 86400000;
  const iso = (ms) => new Date(ms).toISOString();
  const isActive = (r) => !r.revokedAt && Date.parse(r.expiresAt) > nowMs;
  const active = Array.from({ length: 25 }, (_, i) => ({ id: `act${i}`, createdAt: iso(nowMs - (200 + i) * day), expiresAt: iso(nowMs + day) }));
  active.push({ id: 'deploy', source: 'deploy', createdAt: iso(nowMs - 300 * day), expiresAt: iso(nowMs + 65 * day) });
  const dead = Array.from({ length: 50 }, (_, i) => ({ id: `dead${i}`, createdAt: iso(nowMs - i * day), expiresAt: iso(nowMs + day), ...(i % 2 ? { revokedAt: iso(nowMs) } : { expiresAt: iso(nowMs - 1) }) }));
  // Newest first, as the store keeps them, with the active keys at the end (where slice(0, 60) used to cut).
  const list = [...dead, ...active];
  const kept = pruneTokenRecords(list, isActive);
  assert.equal(kept.length, MAX_TOKEN_RECORDS);
  for (const a of active) assert.ok(kept.includes(a), `${a.id} kept`);
  // The oldest inactive records went first; the order is unchanged.
  assert.deepEqual(kept.filter((r) => !isActive(r)).map((r) => r.id), dead.slice(0, MAX_TOKEN_RECORDS - active.length).map((r) => r.id));
  assert.deepEqual(kept, list.filter((r) => kept.includes(r)));
  // All active and over the cap: nothing active is ever dropped.
  const many = Array.from({ length: 70 }, (_, i) => ({ id: `k${i}`, createdAt: iso(nowMs - i), expiresAt: iso(nowMs + day) }));
  assert.equal(pruneTokenRecords(many, isActive).length, 70);
});

test('Activity names a revoked key by label and owner, keeping its id', () => {
  const text = revokeAuditDetail({ id: 'mcp_abc123', label: 'Ops agent', prefix: 'tc_mcp_ab…', ownerName: 'Robin', ownerEmail: 'robin@workplane.example' });
  assert.match(text, /^Revoked MCP key "Ops agent" owned by Robin \(id mcp_abc123, tc_mcp_ab…\)$/);
  assert.doesNotMatch(text, /@/);
  assert.match(revokeAuditDetail({ id: 'mcp_d', label: 'Orchestrate', source: 'deploy' }), /owned by the deployment/);
  assert.match(revokeAuditDetail({ id: 'mcp_o', label: 'Claude Code', source: 'oauth', ownerName: 'Sam' }), /^Revoked agent sign-in "Claude Code" owned by Sam/);
});

/* ---------- Approvals: rules at approval time, lifetime capped by the key ---------- */

function memoryStore(initialCfg) {
  let cfg = initialCfg;
  let requests = [];
  let tokens = [];
  const audit = [];
  return {
    setConfig: (c) => (cfg = c),
    setTokens: (t) => (tokens = t),
    getConfig: async () => cfg,
    getMcpTokens: async () => tokens,
    getAgentRequests: async () => requests,
    updateAgentRequests: async (fn) => {
      const next = await fn(requests);
      if (Array.isArray(next)) requests = next;
      return next;
    },
    appendAudit: async (e) => audit.push(e),
    appendAgentAction: async () => {},
    getAgentActions: async () => [],
    audit
  };
}

function runnerFixture({ keyExpiresAt, mode = 'approval' } = {}) {
  let t = Date.parse('2026-12-15T00:00:00Z');
  const store = memoryStore({ agents: { writeEnabled: true, readOnly: false, actions: { add_team_note: mode, post_broadcast: mode } } });
  const owner = { email: ADMIN, name: 'Alex', role: 'admin' };
  let ownerRole = 'admin';
  const applied = [];
  const actions = {
    add_team_note: { describe: (a) => `add "${a.text}" to team notes`, apply: async (a) => (applied.push(a.text), { result: { ok: true } }) },
    post_broadcast: { describe: () => 'post a broadcast', apply: async () => (applied.push('broadcast'), { result: { ok: true } }) }
  };
  const runner = createAgentWriteRunner({ store, actions, ownerSession: async () => ({ ...owner, role: ownerRole }), now: () => t });
  const key = { id: 'mcp_k1', label: 'Ops agent', ownerEmail: ADMIN, createdAt: new Date(t).toISOString(), expiresAt: keyExpiresAt || new Date(t + 7 * 86400000).toISOString(), revokedAt: null };
  store.setTokens([key]);
  const session = { scope: 'mcp-write', tokenId: key.id, name: key.label, ownerEmail: ADMIN, expiresAt: key.expiresAt };
  return {
    store, runner, session, key, applied,
    advance: (ms) => (t += ms),
    demote: () => (ownerRole = 'user'),
    setAgents: (agents) => store.setConfig({ agents })
  };
}

test('approving re-checks the policy now: kill switch, writes off, action off or owner no longer Admin refuse and keep the request waiting', async () => {
  for (const [label, change, pattern] of [
    ['read-only', (f) => f.setAgents({ writeEnabled: true, readOnly: true, actions: { add_team_note: 'approval' } }), /read-only since this request/],
    ['writes off', (f) => f.setAgents({ writeEnabled: false, actions: { add_team_note: 'approval' } }), /Agent actions were turned off/],
    ['action off', (f) => f.setAgents({ writeEnabled: true, actions: { add_team_note: 'off' } }), /turned off the add_team_note action/]
  ]) {
    const f = runnerFixture();
    const out = await f.runner.run('add_team_note', { text: 'hello' }, { session: f.session });
    assert.equal(out.status, 'pending_approval');
    change(f);
    await assert.rejects(f.runner.decide(out.requestId, { role: 'admin', email: ADMIN, name: 'Alex' }, true), (err) => err.statusCode === 409 && pattern.test(err.message), label);
    assert.deepEqual(f.applied, [], label);
    const [req] = await f.runner.listRequests();
    assert.equal(req.status, 'pending', `${label}: still waiting`);
    // Deny still works, and turning the action back on lets an Admin approve.
    f.setAgents({ writeEnabled: true, actions: { add_team_note: 'approval' } });
    const ok = await f.runner.decide(out.requestId, { role: 'admin', email: ADMIN, name: 'Alex' }, true);
    assert.equal(ok.status, 'approved', label);
  }
  const f = runnerFixture();
  const out = await f.runner.run('post_broadcast', { text: 'x', severity: 'info' }, { session: f.session });
  f.demote();
  await assert.rejects(f.runner.decide(out.requestId, { role: 'admin', email: ADMIN }, true), /no longer an Admin/);
  assert.deepEqual(f.applied, []);
  assert.equal(policyRefusal(agentsPolicyOf({ agents: { writeEnabled: true } }), 'add_team_note', 'user'), '');
});

test("a request never outlives its key: expiry capped at the key's, and revoking the key cancels it", async () => {
  const day = 86400000;
  const short = runnerFixture({ keyExpiresAt: new Date(Date.parse('2026-12-15T00:00:00Z') + day).toISOString() });
  const out = await short.runner.run('add_team_note', { text: 'a' }, { session: short.session });
  assert.equal(out.expiresAt, short.key.expiresAt, 'capped at the key expiry, not 7 days');
  short.advance(day + 1);
  const [expired] = await short.runner.listRequests();
  assert.equal(expired.status, 'expired');
  assert.equal(expired.statusMessage, EXPIRED_MESSAGES['key-expired']);
  await assert.rejects(short.runner.decide(out.requestId, { role: 'admin', email: ADMIN }, true), (err) => err.statusCode === 409 && /expired: The key or agent sign-in that asked has expired/.test(err.message));

  const f = runnerFixture();
  const req = await f.runner.run('add_team_note', { text: 'b' }, { session: f.session });
  f.store.setTokens([{ ...f.key, revokedAt: new Date().toISOString() }]);
  const [cancelled] = await f.runner.listRequests();
  assert.equal(cancelled.status, 'expired');
  assert.equal(cancelled.expiredReason, 'key-revoked');
  // The agent hears why over MCP too (get_agent_request).
  const seen = await f.runner.run('get_agent_request', { request_id: req.requestId }, { session: f.session });
  assert.match(seen.statusMessage, /revoked or replaced/);
  await assert.rejects(f.runner.decide(req.requestId, { role: 'admin', email: ADMIN }, true), /revoked or replaced/);
  assert.deepEqual(f.applied, []);

  // Without a key expiry the usual 7 days apply; once those pass, the message says so.
  const g = runnerFixture({ keyExpiresAt: new Date(Date.parse('2026-12-15T00:00:00Z') + 30 * day).toISOString() });
  await g.runner.run('add_team_note', { text: 'c' }, { session: { ...g.session, expiresAt: undefined } });
  g.advance(7 * day + 1);
  const [timedOut] = await g.runner.listRequests();
  assert.equal(timedOut.expiredReason, 'timeout');
});
