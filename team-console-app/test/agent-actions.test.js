import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fakeGithub, fakeIamService, loadRepoFixture, PROD_ENV, repoEnv, startServer } from './helpers.js';
import {
  AGENT_ACTION_KEYS,
  AGENT_ROUTE_TOOLS,
  agentsPolicyOf,
  createRateLimiter,
  modeFor,
  mutatingRoutesFromSource,
  PEOPLE_ONLY,
  WRITE_TOOL_DEFINITIONS
} from '../src/agentActions.js';

const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';
const TRACE = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';

function api(srv, path, { method = 'GET', body, email = ADMIN, role = 'admin' } = {}) {
  return fetch(`${srv.baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor(email, role) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
}

async function mintKey(srv, { email = ADMIN, role = 'admin', access = 'write', ttlDays = 7, label = 'Ops agent' } = {}) {
  const res = await api(srv, '/api/mcp-tokens', { method: 'POST', email, role, body: { label, ttlDays, access } });
  assert.equal(res.status, 201, await res.clone().text());
  return (await res.json()).token;
}

let rpcId = 0;
async function mcp(srv, token, method, params = {}) {
  const res = await fetch(`${srv.baseUrl}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, traceparent: TRACE, agent_id: 'agent-9' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params })
  });
  return (await res.json()).result;
}
const call = async (srv, token, name, args = {}) => {
  const r = await mcp(srv, token, 'tools/call', { name, arguments: args });
  return { isError: r.isError, data: r.isError ? r.content[0].text : JSON.parse(r.content[0].text) };
};
const toolNames = async (srv, token) => (await mcp(srv, token, 'tools/list')).tools.map((t) => t.name);

async function setAgents(srv, agents) {
  const res = await api(srv, '/api/config', { method: 'PUT', body: { agents } });
  assert.equal(res.status, 200, await res.clone().text());
}
const allActions = (mode) => Object.fromEntries(AGENT_ACTION_KEYS.map((k) => [k, mode]));

test('every mutating /api route is mapped to an agent tool or listed as people only', async () => {
  const src = (await Promise.all(['server.js', 'cards/routes.js'].map((f) => fs.readFile(new URL(`../src/${f}`, import.meta.url), 'utf8')))).join('\n');
  const routes = mutatingRoutesFromSource(src);
  assert.ok(routes.length > 30, 'route scan found the routes');
  const unmapped = routes.filter((r) => !AGENT_ROUTE_TOOLS[r] && !PEOPLE_ONLY.has(r));
  assert.deepEqual(unmapped, [], 'add the route to AGENT_ROUTE_TOOLS (with an MCP tool and policy key) or PEOPLE_ONLY in src/agentActions.js');
  const stale = [...Object.keys(AGENT_ROUTE_TOOLS), ...PEOPLE_ONLY].filter((r) => !routes.includes(r));
  assert.deepEqual(stale, [], 'mapped routes that no longer exist');
  for (const r of Object.keys(AGENT_ROUTE_TOOLS)) assert.ok(!PEOPLE_ONLY.has(r), `${r} is both`);
  // Every policy key has a route, a tool and descriptions (Orchestrate needs them).
  assert.deepEqual([...new Set(Object.values(AGENT_ROUTE_TOOLS))].sort(), [...AGENT_ACTION_KEYS].sort());
  for (const t of WRITE_TOOL_DEFINITIONS) {
    assert.ok(t.description.length > 20, t.name);
    for (const [k, p] of Object.entries(t.inputSchema.properties)) assert.ok(p.description, `${t.name}.${k}`);
  }
});

test('policy matrix: off by default, kill switch, per-action modes and Admin-only actions', () => {
  const def = agentsPolicyOf({});
  assert.equal(def.writeEnabled, false);
  for (const k of AGENT_ACTION_KEYS) assert.equal(modeFor(def, k, 'admin'), 'off');
  const on = agentsPolicyOf({ agents: { writeEnabled: true, actions: { add_team_note: 'allowed', pin_project_output: 'off', post_broadcast: 'allowed' } } });
  assert.equal(modeFor(on, 'add_team_note', 'user'), 'allowed');
  assert.equal(modeFor(on, 'pin_project_output', 'admin'), 'off');
  assert.equal(modeFor(on, 'extend_self_destruct', 'user'), 'approval');
  assert.equal(modeFor(on, 'post_broadcast', 'admin'), 'allowed');
  assert.equal(modeFor(on, 'post_broadcast', 'user'), 'off');
  const killed = agentsPolicyOf({ agents: { ...on, readOnly: true } });
  for (const k of AGENT_ACTION_KEYS) assert.equal(modeFor(killed, k, 'admin'), 'off');
});

test('rate limiter allows a burst per minute and per hour', () => {
  let t = 0;
  const lim = createRateLimiter({ perMinute: 2, perHour: 3, now: () => t });
  assert.ok(lim.take('k'));
  assert.ok(lim.take('k'));
  assert.equal(lim.take('k'), false);
  t = 61_000;
  assert.ok(lim.take('k'));
  assert.equal(lim.take('k'), false);
  assert.ok(lim.take('other'));
});

test('write keys: at most 7 days, owned by a person, blocked from /api/*, and read keys never write', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const off = await api(srv, '/api/mcp-tokens', { method: 'POST', body: { label: 'x', ttlDays: 7, access: 'write' } });
    assert.equal(off.status, 403, 'no write keys while agent actions are off');
    await setAgents(srv, { writeEnabled: true });
    const bad = await api(srv, '/api/mcp-tokens', { method: 'POST', body: { label: 'x', ttlDays: 30, access: 'write' } });
    assert.equal(bad.status, 400);
    const write = await mintKey(srv);
    await setAgents(srv, { writeEnabled: false });
    const list = await (await api(srv, '/api/mcp-tokens')).json();
    assert.equal(list.tokens.find((t) => t.label === 'Ops agent').access, 'write');
    const blocked = await fetch(`${srv.baseUrl}/api/notes`, { method: 'PUT', headers: { Authorization: `Bearer ${write}`, 'Content-Type': 'application/json' }, body: '{"markdown":"x"}' });
    assert.equal(blocked.status, 403);

    // Writes are off by default: no write tools listed, and calls refused.
    assert.ok(!(await toolNames(srv, write)).includes('add_team_note'));
    assert.match((await call(srv, write, 'add_team_note', { text: 'hi' })).data, /turned off/);

    await setAgents(srv, { writeEnabled: true, actions: { add_team_note: 'allowed' } });
    const read = await mintKey(srv, { access: 'read', ttlDays: 30, label: 'Reader' });
    assert.ok(!(await toolNames(srv, read)).includes('add_team_note'));
    assert.match((await call(srv, read, 'add_team_note', { text: 'hi' })).data, /read-only/);
    assert.ok((await toolNames(srv, write)).includes('add_team_note'));
  } finally {
    await srv.close();
  }
});

test('allowed action: same code path, agent-badged audit with trace ids, and one-click undo', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    await setAgents(srv, { writeEnabled: true, actions: { add_team_note: 'allowed', pin_project_output: 'allowed' } });
    const key = await mintKey(srv);
    const before = (await srv.store.getNotes()).markdown;
    const out = await call(srv, key, 'add_team_note', { text: '- Deploy freeze Friday' });
    assert.equal(out.isError, false, out.data);
    assert.equal(out.data.status, 'applied');
    assert.ok(out.data.undoable);
    assert.ok((await srv.store.getNotes()).markdown.endsWith('- Deploy freeze Friday'));

    const log = await srv.store.getAuditLog(10);
    const entry = log.find((e) => e.agentActionId === out.data.actionId);
    assert.ok(entry, 'activity entry for the agent action');
    assert.equal(entry.agent.label, 'Ops agent');
    assert.equal(entry.agent.traceparent, TRACE);
    assert.equal(entry.agent.agentId, 'agent-9');
    assert.equal(entry.actorEmail, ADMIN);
    const rec = (await srv.store.getAgentActions())[0];
    assert.equal(rec.before.markdown, before);
    assert.equal(rec.outcome, 'applied');

    // A member can't undo someone else's agent action; the Admin can.
    assert.equal((await api(srv, `/api/agent-actions/${out.data.actionId}/undo`, { method: 'POST', email: USER, role: 'user' })).status, 403);
    const undo = await api(srv, `/api/agent-actions/${out.data.actionId}/undo`, { method: 'POST' });
    assert.equal(undo.status, 200, await undo.clone().text());
    assert.equal((await srv.store.getNotes()).markdown, before);
    assert.equal((await api(srv, `/api/agent-actions/${out.data.actionId}/undo`, { method: 'POST' })).status, 409);

    // Pins: applied through the pins route's function, and undone.
    const pin = await call(srv, key, 'pin_project_output', { project_id: 'proj-1', output_key: 'url' });
    assert.equal(pin.data.status, 'applied');
    assert.deepEqual((await srv.store.getConfig()).pinnedOutputs['proj-1'], ['url']);
    await api(srv, `/api/agent-actions/${pin.data.actionId}/undo`, { method: 'POST' });
    assert.deepEqual((await srv.store.getConfig()).pinnedOutputs['proj-1'] || [], []);
  } finally {
    await srv.close();
  }
});

test('owner limits: a member key can never do more than the member could in the UI', async () => {
  const roles = { [ADMIN]: 'admin', [USER]: 'user', 'lead@corp.example': 'admin' };
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService({ resolveMembership: async (e) => roles[e] || 'none' }) });
  try {
    await setAgents(srv, { writeEnabled: true, actions: allActions('allowed') });
    const memberKey = await mintKey(srv, { email: USER, role: 'user' });
    const tools = await toolNames(srv, memberKey);
    assert.ok(!tools.includes('post_broadcast') && !tools.includes('clear_broadcast'), 'broadcast tools are Admin-owned keys only');
    assert.match((await call(srv, memberKey, 'post_broadcast', { text: 'x', severity: 'info' })).data, /Admin/);

    // notesMode = admins: the member can't edit notes in the UI, so their agent can't either.
    await api(srv, '/api/config', { method: 'PUT', body: { notesMode: 'admins' } });
    assert.match((await call(srv, memberKey, 'add_team_note', { text: 'x' })).data, /Only Admins/);

    // Personal app order changes only the owner's prefs.
    const apps = (await srv.store.getConfig()).apps.map((a) => a.id);
    const re = await call(srv, memberKey, 'reorder_apps', { app_ids: [apps[2]] });
    assert.equal(re.data.status, 'applied');
    assert.equal((await srv.store.getUserPrefs(USER)).appOrder[0], apps[2]);
    assert.deepEqual((await srv.store.getUserPrefs(ADMIN)).appOrder, []);

    // An Admin-owned key loses Admin powers as soon as its owner is demoted (role is resolved per call),
    // and stops working when they leave the team.
    const leadKey = await mintKey(srv, { email: 'lead@corp.example', role: 'admin' });
    assert.ok((await toolNames(srv, leadKey)).includes('post_broadcast'));
    roles['lead@corp.example'] = 'user';
    assert.ok(!(await toolNames(srv, leadKey)).includes('post_broadcast'));
    assert.match((await call(srv, leadKey, 'add_team_note', { text: 'x' })).data, /Only Admins/);
    roles['lead@corp.example'] = 'none';
    assert.match((await call(srv, leadKey, 'pin_project_output', { project_id: 'p', output_key: 'k' })).data, /no longer on the team/);
  } finally {
    await srv.close();
  }
});

test('approval queue: pending request, status pulse item, approve applies as the owner, deny and double-decide', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    await setAgents(srv, { writeEnabled: true, actions: { add_team_note: 'approval', post_broadcast: 'approval' } });
    const key = await mintKey(srv, { email: USER, role: 'user', label: 'Member bot' });
    const pending = await call(srv, key, 'add_team_note', { text: 'Needs a look' });
    assert.equal(pending.data.status, 'pending_approval');
    assert.ok(!(await srv.store.getNotes()).markdown.includes('Needs a look'));

    const queue = await (await api(srv, '/api/agent-requests')).json();
    assert.equal(queue.requests[0].status, 'pending');
    assert.equal(queue.requests[0].agent.label, 'Member bot');
    const pulse = await (await api(srv, '/api/status')).json();
    assert.ok(pulse.blocks.some((b) => b.id === 'agent-requests'));
    const ownerPulse = await (await api(srv, '/api/status', { email: USER, role: 'user' })).json();
    assert.ok(ownerPulse.blocks.some((b) => b.id.startsWith('agent-request-')));

    // Members can't approve.
    assert.equal((await api(srv, `/api/agent-requests/${pending.data.requestId}/approve`, { method: 'POST', email: USER, role: 'user' })).status, 403);
    const ok = await api(srv, `/api/agent-requests/${pending.data.requestId}/approve`, { method: 'POST' });
    assert.equal(ok.status, 200, await ok.clone().text());
    assert.ok((await srv.store.getNotes()).markdown.includes('Needs a look'));
    assert.equal((await api(srv, `/api/agent-requests/${pending.data.requestId}/approve`, { method: 'POST' })).status, 409);
    const status = await call(srv, key, 'get_agent_request', { request_id: pending.data.requestId });
    assert.equal(status.data.status, 'approved');
    const entry = (await srv.store.getAuditLog(20)).find((e) => e.agent?.requestId === pending.data.requestId);
    assert.equal(entry.agent.approvedBy, 'admin');

    const second = await call(srv, key, 'add_team_note', { text: 'Nope' });
    const denied = await api(srv, `/api/agent-requests/${second.data.requestId}/deny`, { method: 'POST', body: { reason: 'not now' } });
    assert.equal(denied.status, 200);
    assert.equal((await call(srv, key, 'get_agent_request', { request_id: second.data.requestId })).data.status, 'denied');
    assert.ok(!(await srv.store.getNotes()).markdown.includes('Nope'));

    // Requests expire after 7 days.
    await srv.store.updateAgentRequests((list) => list.map((r) => ({ ...r, status: 'pending', expiresAt: new Date(Date.now() - 1000).toISOString() })));
    assert.equal((await call(srv, key, 'get_agent_request', { request_id: second.data.requestId })).data.status, 'expired');
    assert.equal((await api(srv, `/api/agent-requests/${second.data.requestId}/approve`, { method: 'POST' })).status, 409);

    // A skill proposal with no team repo always waits for an Admin, even when the action is Allowed.
    await setAgents(srv, { writeEnabled: true, actions: { propose_skill: 'allowed' } });
    const adminKey = await mintKey(srv);
    const skill = await call(srv, adminKey, 'propose_skill', { name: 'triage', content: '---\nname: triage\ndescription: Triage incidents.\n---\n\n# Triage\n' });
    assert.equal(skill.data.status, 'pending_approval', JSON.stringify(skill.data));
  } finally {
    await srv.close();
  }
});

test('kill switch hides and refuses every write; rate limit per key', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), agentRateLimiter: createRateLimiter({ perMinute: 2, perHour: 10 }) });
  try {
    await setAgents(srv, { writeEnabled: true, actions: { add_team_note: 'allowed' } });
    const key = await mintKey(srv);
    assert.equal((await call(srv, key, 'add_team_note', { text: 'one' })).isError, false);
    assert.equal((await call(srv, key, 'add_team_note', { text: 'two' })).isError, false);
    assert.match((await call(srv, key, 'add_team_note', { text: 'three' })).data, /Too many/);

    await setAgents(srv, { readOnly: true });
    assert.ok(!(await toolNames(srv, key)).includes('add_team_note'));
    assert.match((await call(srv, key, 'add_team_note', { text: 'four' })).data, /read-only/);
  } finally {
    await srv.close();
  }
});

test('fleet_policy can lock agent actions off', async () => {
  const POLICY = JSON.stringify({ defaults: { 'agents.writeEnabled': false }, locked: ['agents.writeEnabled'] });
  const srv = await startServer({ ...PROD_ENV, FLEET_POLICY: POLICY }, { iamService: fakeIamService() });
  try {
    await srv.fleetPolicyReady;
    const res = await api(srv, '/api/config', { method: 'PUT', body: { agents: { writeEnabled: true } } });
    assert.equal(res.status, 403);
    assert.equal((await srv.store.getConfig()).agents.writeEnabled, false);
  } finally {
    await srv.close();
  }
});

test('propose_skill always opens a pull request with a team repo, and never changes the skill locally', async () => {
  const github = fakeGithub({ files: await loadRepoFixture('valid') });
  const srv = await startServer(repoEnv(), { iamService: fakeIamService(), githubFetch: github.fetch, repoSyncDelayMs: 0 });
  try {
    await srv.repoSync.importNow();
    await setAgents(srv, { writeEnabled: true, actions: { propose_skill: 'allowed' } });
    const key = await mintKey(srv);
    const out = await call(srv, key, 'propose_skill', { name: 'triage-bot', content: '---\nname: triage-bot\ndescription: Triage incidents for the team.\n---\n\n# Triage\n' });
    assert.equal(out.isError, false, out.data);
    assert.equal(out.data.status, 'pending-review', JSON.stringify(out.data));
    assert.ok(out.data.result.pendingReview.number);
    await assert.rejects(srv.store.getSkill('triage-bot'));
  } finally {
    await srv.close();
  }
});

test('Suggest a skill: a member asks through propose_skill, an Admin approves; members get the read-only Skills view', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    assert.equal((await api(srv, '/api/skills/suggest', { method: 'POST', email: USER, role: 'user', body: { name: 'Standup', description: '' } })).status, 400);
    const res = await api(srv, '/api/skills/suggest', { method: 'POST', email: USER, role: 'user', body: { name: 'Daily standup', description: 'Summarize yesterday for the standup.' } });
    assert.equal(res.status, 200, await res.clone().text());
    const out = await res.json();
    assert.equal(out.status, 'pending_approval');
    assert.ok(!(await srv.store.listSkills()).some((s) => s.name === 'daily-standup'));
    const ok = await api(srv, `/api/agent-requests/${out.requestId}/approve`, { method: 'POST' });
    assert.equal(ok.status, 200, await ok.clone().text());
    assert.ok((await srv.store.listSkills()).some((s) => s.name === 'daily-standup'));
  } finally {
    await srv.close();
  }
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /if \(!canManageSkills\(\)\) \{\s*skel\.remove\(\);\s*memberSkillsView\(panel\);\s*return;/);
  const view = app.slice(app.indexOf('function memberSkillsView('), app.indexOf('async function renderSkillsTab('));
  for (const word of ['Try in Ask', 'Copy ', 'View', 'Suggest a skill']) assert.ok(view.includes(word), word);
  for (const route of ['/enabled', "method: 'DELETE'", "method: 'PUT'"]) assert.ok(!view.includes(route), route);
});
