import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBroadcast, isStale, viewForAgents, viewForMember } from '../src/broadcast.js';
import { buildTeamContextMd } from '../src/context.js';
import { createMcpHandler } from '../src/mcp.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';

async function withServer(env, fn) {
  const srv = await startServer({ ...PROD_ENV, ...env }, { iamService: fakeIamService() });
  const call = async (who, pathname, { method = 'GET', body } = {}) => {
    const res = await fetch(`${srv.baseUrl}${pathname}`, {
      method,
      headers: { Cookie: srv.cookieFor(who, who === ADMIN ? 'admin' : 'user'), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  try {
    await fn({ srv, call });
  } finally {
    await srv.close();
  }
}

test('buildBroadcast checks input, applies expiry presets and defaults sharing by severity', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  assert.throws(() => buildBroadcast({ severity: 'loud', text: 'x' }, { actor: 'A', now }), /Severity/);
  assert.throws(() => buildBroadcast({ severity: 'info', text: '  ' }, { actor: 'A', now }), /message/);
  assert.throws(() => buildBroadcast({ severity: 'info', text: 'x'.repeat(281) }, { actor: 'A', now }), /280/);
  assert.throws(() => buildBroadcast({ severity: 'info', text: 'x', runbookUrl: 'http://x.example' }, { actor: 'A', now }), /https/);
  assert.throws(() => buildBroadcast({ severity: 'info', text: 'x', expiry: 'custom', expiresAt: '2026-12-12T09:00:00Z' }, { actor: 'A', now }), /future/);
  const w = buildBroadcast({ severity: 'warning', text: 'DB slow', expiry: '4h' }, { actor: 'Ana', now });
  assert.equal(w.expiresAt, '2026-12-12T14:00:00.000Z');
  assert.equal(w.shareWithAi, true);
  assert.equal(buildBroadcast({ severity: 'info', text: 'hi' }, { actor: 'Ana', now }).shareWithAi, true);
  const r = buildBroadcast({ severity: 'red_alert', text: 'Down', expiry: 'none', shareWithAi: false }, { actor: 'Ana', now });
  assert.equal(r.expiresAt, null);
  assert.equal(r.shareWithAi, false);
  assert.equal(viewForAgents(r), null);
  // Edits keep the id and first poster; an open-ended broadcast is stale after 72 hours.
  const edited = buildBroadcast({ severity: 'red_alert', text: 'Still down' }, { actor: 'Ben', prev: r, now: new Date('2026-12-12T11:00:00Z') });
  assert.equal(edited.id, r.id);
  assert.equal(edited.poster, 'Ana');
  assert.equal(isStale(edited, new Date('2026-12-15T10:59:00Z')), false);
  assert.equal(isStale(edited, new Date('2026-12-15T11:00:00Z')), true);
  assert.equal(isStale(w, new Date('2027-01-01T00:00:00Z')), false);
  assert.equal(viewForMember(edited).dismissible, false);
  assert.equal(viewForMember(edited).stale, undefined, 'members never see the staleness nudge');
});

test('the Ask context leads with a shared broadcast', () => {
  const md = buildTeamContextMd({ broadcast: { label: 'Red Alert', text: 'Prod is down', runbookUrl: 'https://runbook.example', postedBy: 'Ana', postedAt: 'now', expiresAt: null }, sections: ['apps'] });
  assert.match(md, /^## Team broadcast/);
  assert.match(md, /\[Red Alert\] Prod is down · Runbook: https:\/\/runbook\.example/);
});

test('Admins post, edit and clear; members see it, dismiss Info only; audit, AI and MCP follow', async () => {
  await withServer({}, async ({ srv, call }) => {
    assert.equal((await call(USER, '/api/broadcast', { method: 'PUT', body: { severity: 'info', text: 'x' } })).status, 403);

    let r = await call(ADMIN, '/api/broadcast', { method: 'PUT', body: { severity: 'info', text: 'Lunch talk at noon', expiry: '1h' } });
    assert.equal(r.status, 200);
    assert.equal(r.data.broadcast.shareWithAi, true);
    let seen = await call(USER, '/api/broadcast');
    assert.equal(seen.data.broadcast.text, 'Lunch talk at noon');
    assert.equal(seen.data.history, undefined, 'members get no audit trail');
    assert.equal((await call(USER, '/api/broadcast/dismiss', { method: 'POST', body: {} })).data.dismissed, true);
    assert.equal((await call(USER, '/api/broadcast')).data.broadcast.dismissed, true);

    // Editing brings a dismissed Info banner back.
    await call(ADMIN, '/api/broadcast', { method: 'PUT', body: { severity: 'info', text: 'Lunch talk moved to 1pm', expiry: '1h' } });
    assert.equal((await call(USER, '/api/broadcast')).data.broadcast.dismissed, false);

    // Red Alert: not dismissible, shared with AI & MCP by default.
    r = await call(ADMIN, '/api/broadcast', { method: 'PUT', body: { severity: 'red_alert', text: 'Prod down', runbookUrl: 'https://runbook.example/prod' } });
    assert.equal(r.data.broadcast.shareWithAi, true);
    assert.equal((await call(USER, '/api/broadcast/dismiss', { method: 'POST', body: {} })).status, 400);
    const mcp = createMcpHandler({ store: srv.store, statusService: { getStatusPulse: async () => ({ blocks: [] }) }, config: srv.config });
    const urgent = await mcp.handlePayload({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_urgent_status', arguments: {} } });
    const parsed = JSON.parse(urgent.result.content[0].text);
    assert.equal(parsed.broadcast.severity, 'red_alert');
    assert.equal(parsed.broadcast.runbookUrl, 'https://runbook.example/prod');

    const admin = await call(ADMIN, '/api/broadcast');
    assert.deepEqual(admin.data.history.map((h) => h.action), ['broadcast-edit', 'broadcast-edit', 'broadcast-post']);
    assert.equal(admin.data.broadcast.stale, false);

    assert.equal((await call(ADMIN, '/api/broadcast', { method: 'DELETE' })).status, 200);
    assert.equal((await call(USER, '/api/broadcast')).data.broadcast, null);
    assert.equal((await call(ADMIN, '/api/broadcast')).data.history[0].action, 'broadcast-clear');
    const after = await mcp.handlePayload({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_urgent_status', arguments: {} } });
    assert.equal(JSON.parse(after.result.content[0].text).broadcast, undefined);
    // Stored directly, never through the repo.
    assert.ok(await srv.store.backend.getObject('_meta/audit-log.json'));
  });
});

test('fleet_policy can turn broadcasts off and lock them', async () => {
  const policy = JSON.stringify({ defaults: { 'broadcasts.enabled': false }, locked: ['broadcasts.enabled'] });
  await withServer({ FLEET_POLICY: policy }, async ({ call }) => {
    const r = await call(ADMIN, '/api/broadcast', { method: 'PUT', body: { severity: 'warning', text: 'x' } });
    assert.equal(r.status, 403);
    assert.match(r.data.error, /turned off by the Platform Team/);
    const got = await call(ADMIN, '/api/broadcast');
    assert.equal(got.data.enabled, false);
    assert.equal(got.data.lockedBy, 'Platform Team');
    assert.equal((await call(ADMIN, '/api/config', { method: 'PUT', body: { broadcastsEnabled: true } })).status, 403);
  });
});

test('triage: a Warning broadcast is Yellow and a Red Alert is Red, in the context and the demo skill reply', async () => {
  const { mockSkillReply } = await import('../src/services/watsonx.js');
  const warning = viewForAgents(buildBroadcast({ severity: 'warning', text: 'Slow builds today' }, { actor: 'Ana' }));
  assert.equal(warning.tone, 'yellow');
  const reply = mockSkillReply({ name: 'what-needs-attention' }, { broadcast: warning, projects: [] }).reply;
  assert.match(reply, /### Yellow\n- \*\*Warning:\*\* Slow builds today/);
  assert.doesNotMatch(reply, /### Red/);
  const red = viewForAgents(buildBroadcast({ severity: 'red_alert', text: 'Prod down' }, { actor: 'Ana' }));
  assert.match(mockSkillReply({ name: 'what-needs-attention' }, { broadcast: red, projects: [] }).reply, /### Red\n- \*\*Red Alert:\*\* Prod down/);
  const info = viewForAgents(buildBroadcast({ severity: 'info', text: 'Lunch at noon' }, { actor: 'Ana' }));
  assert.match(mockSkillReply({ name: 'what-needs-attention' }, { broadcast: info, projects: [] }).reply, /^\*\*All clear\*\*/);
  assert.match(buildTeamContextMd({ broadcast: warning }), /Triage: counts as YELLOW \(not red\)/);
});

test('project states read as plain words everywhere ("deploy_failed" → "Deploy failed")', async () => {
  const { stateLabel } = await import('../src/services/ibmProjects.js');
  assert.equal(stateLabel('deploy_failed'), 'Deploy failed');
  assert.equal(stateLabel('INSTALLED_FAILED'), 'Install failed');
  assert.equal(stateLabel('some_new_state'), 'Some new state');
  assert.equal(stateLabel(''), 'Unknown');
});
