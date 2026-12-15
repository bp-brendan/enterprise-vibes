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
    [{ action: 'connect', detail: 'org/repo@main:workplane (pull-request)' }, 'Connected the repo org/repo@main:workplane'],
    [{ action: 'export', detail: 'direct commit: apps and notes' }, 'Saved apps and notes to the repo'],
    [{ action: 'allowance-request', detail: 'Asked for more AI tokens (used 900 this month). Raise it in Customize → AI.' }, 'Asked for more AI tokens (used 900 this month)'],
    [{ action: 'edit', detail: 'Invited ana@corp.example as a member' }, 'Invited as a member'],
    [{ action: 'edit' }, 'Changed in Workplane'],
    [{ action: 'disconnect' }, 'Disconnected the repo']
  ];
  for (const [entry, want] of cases) assert.equal(activityHeadline(entry), want, JSON.stringify(entry));
  for (const [entry] of cases) assert.doesNotMatch(activityHeadline(entry), /tc_mcp_|@corp/);
});

test('the secondary line carries actor, source and time', () => {
  assert.equal(activitySource({ action: 'deploy-config', actor: 'Deployment' }), 'deployment');
  assert.equal(activitySource({ action: 'apply' }), 'repo');
  assert.equal(activitySource({ action: 'agent-action', agent: { label: 'Bob' } }), 'agent');
  assert.equal(activitySource({ action: 'edit' }), 'workplane');
  assert.equal(activityMeta({ action: 'edit', actor: 'Ana' }, { time: '2m ago' }), 'Ana · Workplane · 2m ago');
});

test('MCP get_recent_activity entries carry the same summary', () => {
  const [e] = activityForAgents([{ at: new Date().toISOString(), action: 'edit', actor: 'Ana', detail: 'Updated brand colors' }]);
  assert.equal(e.summary, 'Updated brand colors');
  assert.equal(e.source, 'workplane');
});

test('the view switcher dot keeps at least 3:1 against any header button (ring), with a vivid Admin fill', async () => {
  const { headerButtonTokens, hexContrast } = await import('../public/brandTokens.js');
  const headers = ['#FFFFFF', '#F4F4F4', '#161616', '#262626', '#0F62FE', '#002D9C', '#808080', '#FFB000', '#DA1E28', '#24A148', '#8A3FFC', '#004144', '#E0E0E0', '#6F6F6F'];
  for (const bg of headers) {
    const t = headerButtonTokens({ '--tc-header-bg': bg, '--tc-header-ink': '#FFFFFF' });
    assert.ok(hexContrast(t['--tc-hb-dot-ring'], t['--tc-hb-bg']) >= 3, `ring on ${bg}`);
    assert.ok(hexContrast(t['--tc-hb-dot-ring'], t['--tc-hb-hover']) >= 3, `ring on ${bg} hover`);
    assert.match(t['--tc-hb-dot-admin'], /^#(A56EFF|8A3FFC|6929C4|4589FF|0F62FE)$/i, 'purple or blue, never red/magenta/orange/yellow');
    assert.notEqual(t['--tc-hb-dot-admin'], t['--tc-hb-dot-regular']);
  }
});

test('agents never read the Home starter example as team notes', async () => {
  const { STARTER_NOTES, notesForAgents, isStarterOrEmptyNotes } = await import('../public/starterNotes.js');
  assert.equal(isStarterOrEmptyNotes(''), true);
  assert.equal(isStarterOrEmptyNotes(`  ${STARTER_NOTES.markdown.replace(/\n/g, '\n\n')} `), true, 'saved unchanged from the editor');
  const starter = notesForAgents({ heading: 'Team notes', title: 'x', markdown: STARTER_NOTES.markdown });
  assert.equal(starter.markdown, '');
  assert.equal(starter.message, 'No team notes yet.');
  const real = { markdown: '- Release Friday' };
  assert.equal(notesForAgents(real), real);
  const { buildTeamContextMd } = await import('../src/context.js');
  const md = String(buildTeamContextMd({ notes: { markdown: STARTER_NOTES.markdown }, sections: ['notes'] }));
  assert.doesNotMatch(md, /v1\.4 goes to production/, 'Ask and skills never see the starter as facts');
  assert.match(md, /No team notes yet/);
});

test('View switcher: Admin view shows a shield icon (no colored dot); User view keeps the slot hidden, members show none', async () => {
  const fs = await import('node:fs/promises');
  const html = await fs.readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const css = await fs.readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(html, /<svg class="tc-role-icon tc-role-icon-admin"[^>]*aria-hidden="true"/);
  assert.doesNotMatch(html, /tc-role-dot/);
  assert.match(css, /\.tc-header \.tc-role-icon \{ color: var\(--tc-hb-dot-ring/);
  assert.match(css, /\.tc-role-chip\.is-static \.tc-role-icon \{ display: none; \}/);
  assert.match(html, /<svg class="tc-role-icon tc-role-icon-user" width="14" height="14"/, 'User view: a person icon, same 14px slot: no width jump');
  assert.match(css, /\.tc-role-chip\.is-regular \.tc-role-icon-admin \{ display: none; \}/);
  assert.match(html, /tc-role-sizer" aria-hidden="true">Admin view<\/span><span class="tc-role-sizer" aria-hidden="true">User view</);
});
