import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeActivity, readsHeadline } from '../public/activityText.js';

const at = (m) => new Date(Date.UTC(2026, 11, 14, 9, m)).toISOString();

test('Activity: agent actions sit inline with people, read-only calls fold per agent per hour, filter All/People/Agents', () => {
  const entries = [
    { at: at(50), action: 'edit', actor: 'Ana', detail: 'Updated brand colors' },
    { at: at(40), action: 'agent-action', actor: 'Ana', detail: 'Added to team notes', agent: { label: 'Claude Code' } }
  ];
  const calls = [
    ...Array.from({ length: 12 }, (_, i) => ({ at: at(i), tool: 'list_projects_and_exports', agentId: 'Claude Code', owner: 'ana@corp.example', ok: true })),
    { at: at(45), tool: 'add_team_note', agentId: 'Claude Code', owner: 'ana@corp.example', ok: true },
    { at: new Date(Date.UTC(2026, 11, 14, 10, 5)).toISOString(), tool: 'get_team_notes', clientName: 'Cursor', owner: 'bo@corp.example', ok: false }
  ];
  const all = mergeActivity(entries, calls, { writeTools: ['add_team_note'] });
  assert.deepEqual(all.map((i) => i.kind), ['reads', 'entry', 'entry', 'reads']);
  const claude = all.at(-1);
  assert.equal(readsHeadline(claude), 'Claude Code read 12 items');
  assert.equal(claude.at, at(11), 'the group sorts by its latest call');
  assert.equal(readsHeadline(all[0]), 'Cursor read 1 item');
  assert.equal(mergeActivity(entries, calls, { writeTools: ['add_team_note'], who: 'people' }).length, 1);
  assert.deepEqual(mergeActivity(entries, calls, { writeTools: ['add_team_note'], who: 'agents' }).map((i) => i.kind), ['reads', 'entry', 'reads']);
});
