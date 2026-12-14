import test from 'node:test';
import assert from 'node:assert/strict';
import { activityHeadline, activityMeta, activitySource } from '../public/activityText.js';
import { activityForAgents } from '../src/context.js';

test('activity headings name the change, from action + detail', () => {
  const cases = [
    [{ action: 'edit', detail: 'Updated brand colors' }, 'Updated brand colors'],
    [{ action: 'edit', detail: 'Sample: included watsonx.ai on Home' }, 'Included watsonx.ai on Home'],
    [{ action: 'mcp-token-create', detail: 'Created MCP key "watsonx Orchestrate" (tc_mcp_ab12) to replace tc_mcp_zz99' }, 'Created MCP key “watsonx Orchestrate” (regenerated)'],
    [{ action: 'broadcast-clear', detail: 'Cleared Red Alert: Database maintenance tonight' }, 'Cleared the Red Alert broadcast “Database maintenance tonight”'],
    [{ action: 'agent-action', detail: 'Bob: started project demo from team catalog', agent: { label: 'Bob' } }, 'Started project demo from team catalog'],
    [{ action: 'apply', detail: 'push: "Add catalog item" by ana', commitSha: 'abc1234' }, 'Applied “Add catalog item” from the repo'],
    [{ action: 'background-sync', detail: 'synced console.json and notes.md' }, 'Synced console.json and notes.md with the repo'],
    [{ action: 'connect', detail: 'org/repo@main:teamspace (pull-request)' }, 'Connected the repo org/repo@main:teamspace'],
    [{ action: 'export', detail: 'direct commit: apps and notes' }, 'Saved apps and notes to the repo'],
    [{ action: 'allowance-request', detail: 'Asked for more AI tokens (used 900 this month). Raise it in Customize → AI.' }, 'Asked for more AI tokens (used 900 this month)'],
    [{ action: 'edit', detail: 'Invited ana@corp.example as a member' }, 'Invited as a member'],
    [{ action: 'edit' }, 'Changed in Teamspace'],
    [{ action: 'disconnect' }, 'Disconnected the repo']
  ];
  for (const [entry, want] of cases) assert.equal(activityHeadline(entry), want, JSON.stringify(entry));
  for (const [entry] of cases) assert.doesNotMatch(activityHeadline(entry), /tc_mcp_|@corp/);
});

test('the secondary line carries actor, source and time', () => {
  assert.equal(activitySource({ action: 'deploy-config', actor: 'Deployment' }), 'deployment');
  assert.equal(activitySource({ action: 'apply' }), 'repo');
  assert.equal(activitySource({ action: 'agent-action', agent: { label: 'Bob' } }), 'agent');
  assert.equal(activitySource({ action: 'edit' }), 'teamspace');
  assert.equal(activityMeta({ action: 'edit', actor: 'Ana' }, { time: '2m ago' }), 'Ana · Teamspace · 2m ago');
});

test('MCP get_recent_activity entries carry the same summary', () => {
  const [e] = activityForAgents([{ at: new Date().toISOString(), action: 'edit', actor: 'Ana', detail: 'Updated brand colors' }]);
  assert.equal(e.summary, 'Updated brand colors');
  assert.equal(e.source, 'teamspace');
});
