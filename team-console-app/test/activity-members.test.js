import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';
import { canViewActivity, memberActivity, memberEntry } from '../src/activityView.js';

const ME = 'user@corp.example';

test('member Activity view: team work stays, key prefixes of others, sign-in events, Admin internals and Undo go', () => {
  assert.equal(canViewActivity({}, false), true, 'everyone by default');
  assert.equal(canViewActivity({ activityAdminsOnly: true }, false), false);
  assert.equal(canViewActivity({ activityAdminsOnly: true }, true), true);
  const entries = [
    { action: 'edit', actor: 'Ana', actorEmail: 'ana@corp.example', detail: 'Updated team notes', snapshotId: 'snap1' },
    { action: 'mcp-token-create', actor: 'Ana', actorEmail: 'ana@corp.example', detail: 'Created write MCP key "Laptop" (tc_mcp_EkUjyhx…)' },
    { action: 'mcp-token-create', actor: 'Me', actorEmail: ME, detail: 'Created MCP key "Mine" (tc_mcp_AbCdEf…)' },
    { action: 'sign-out-all', actor: 'Ana', actorEmail: 'ana@corp.example', detail: 'Signed everyone out' },
    { action: 'fleet-policy', actor: 'Platform', detail: 'Applied fleet policy' },
    { action: 'deploy-config', actor: 'Platform', detail: 'Applied deployment inputs' },
    { action: 'team-member', actor: 'Ana', actorEmail: 'ana@corp.example', detail: 'Added bo@corp.example as User' }
  ];
  const view = memberActivity({ entries, mcpCalls: [{ tool: 'list_projects', owner: 'ana@corp.example', tokenLabel: 'Laptop', prefix: 'tc_mcp_EkU…' }, { tool: 'x', owner: ME, prefix: 'tc_mcp_Ab…' }] }, ME);
  assert.deepEqual(view.entries.map((e) => e.action), ['edit', 'mcp-token-create', 'mcp-token-create', 'team-member']);
  assert.equal(view.entries[0].snapshotId, undefined, 'no Undo for members');
  assert.equal(view.entries[1].detail, 'Created write MCP key "Laptop"', 'label and access kept, prefix hidden');
  assert.match(view.entries[2].detail, /tc_mcp_AbCdEf…/, 'your own key keeps its prefix');
  assert.equal(view.entries[3].detail, 'Added bo@corp.example as User', 'team emails are fine inside the team');
  assert.equal(view.entries[1].actorEmail, 'ana@corp.example');
  assert.equal(view.mcpCalls[0].prefix, undefined);
  assert.equal(view.mcpCalls[0].tokenLabel, 'Laptop');
  assert.equal(view.mcpCalls[1].prefix, 'tc_mcp_Ab…');
  assert.equal(memberEntry({ action: 'sign-in' }, ME), null);
});

test('GET /api/activity: members get the member view; Admins-only restricts it; Admins keep the full view', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService({ resolveMembership: async (e) => (e === 'admin@corp.example' ? 'admin' : 'user') }) });
  const get = (email, role) => fetch(`${srv.baseUrl}/api/activity`, { headers: { Cookie: srv.cookieFor(email, role) } });
  try {
    await srv.store.appendAudit({ action: 'mcp-token-create', actor: 'Admin', actorEmail: 'admin@corp.example', detail: 'Created MCP key "CI" (tc_mcp_Zx12…)' });
    await srv.store.appendAudit({ action: 'sign-out-all', actor: 'Admin', actorEmail: 'admin@corp.example', detail: 'Signed everyone out' });
    const member = await (await get(ME, 'user')).json();
    assert.equal(member.member, true);
    assert.ok(member.entries.some((e) => e.detail === 'Created MCP key "CI"'));
    assert.ok(!member.entries.some((e) => e.action === 'sign-out-all'));
    const admin = await (await get('admin@corp.example', 'admin')).json();
    assert.ok(admin.entries.some((e) => /tc_mcp_Zx12…/.test(e.detail)));
    assert.ok(admin.entries.some((e) => e.action === 'sign-out-all'));
    await srv.store.updateConfig({ activityAdminsOnly: true });
    assert.equal((await get(ME, 'user')).status, 403);
    assert.equal((await get('admin@corp.example', 'admin')).status, 200);
  } finally {
    await srv.close();
  }
});
