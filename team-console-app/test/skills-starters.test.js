import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createMcpHandler } from '../src/mcp.js';
import { SKILL_UI_KEYS, skillUiMeta, stripUiKeys, validateSkillFile } from '../src/repo/schemas.js';
import { eventsSince, rawCleanup } from '../src/skillFallback.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';

async function withServer(fn) {
  const srv = await startServer({ ...PROD_ENV }, { iamService: fakeIamService() });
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

const ADMIN_SKILL = '---\nname: ops-only\ndescription: For Admins.\nvisibility: admin\nbutton_label: Ops\n---\n\n1. Do ops things.\n';

test('SKILL.md frontmatter: UI keys validate, default sensibly and are stripped for agents', async () => {
  const text = await fs.readFile(new URL('../default-skills/catch-me-up/SKILL.md', import.meta.url), 'utf8');
  assert.deepEqual(validateSkillFile('catch-me-up', text).errors, []);
  const { steps, ...meta } = skillUiMeta(text);
  assert.deepEqual(meta, { buttonLabel: 'Catch me up', showInChatBox: true, visibility: 'all', starter: true, fallbackMode: 'event_list' });
  assert.deepEqual(steps.map((st) => st.title), ['Needs action', 'What changed', 'Next steps']);
  const note = await fs.readFile(new URL('../default-skills/format-team-note/SKILL.md', import.meta.url), 'utf8');
  assert.equal(skillUiMeta(note).fallbackMode, 'raw_cleanup');
  // Unset keys: shown in the chat box, for everyone, hidden while Ask is unavailable.
  assert.deepEqual(skillUiMeta('---\nname: x\ndescription: y\n---\nbody'), { buttonLabel: '', showInChatBox: true, visibility: 'all', starter: false, fallbackMode: 'hide', steps: [] });
  const bad = validateSkillFile('x', '---\nname: x\ndescription: y\nvisibility: team\nfallback_mode: magic\n---\nbody');
  assert.deepEqual(bad.errors.map((e) => e.path).sort(), ['/fallback_mode', '/visibility']);
  const stripped = stripUiKeys(text);
  for (const key of SKILL_UI_KEYS) assert.doesNotMatch(stripped, new RegExp(`^${key}:`, 'm'));
  assert.match(stripped, /^name: catch-me-up$/m);
  assert.match(stripped, /^description: /m);
  assert.match(stripped, /# Catch me up/);
});

test('$0 fallbacks: event list filters by time and audience; raw cleanup tidies without a model', () => {
  const entries = [
    { at: '2026-12-12T10:00:00Z', action: 'edit', actor: 'Ana', detail: 'Updated apps' },
    { at: '2026-12-12T09:00:00Z', action: 'allowance-request', actor: 'Ben', detail: 'Asked for more AI tokens' },
    { at: '2026-12-10T09:00:00Z', action: 'edit', actor: 'Ana', detail: 'Old change' }
  ];
  assert.deepEqual(eventsSince(entries, '2026-12-11T00:00:00Z').map((e) => e.detail), ['Updated apps']);
  assert.equal(eventsSince(entries, '2026-12-11T00:00:00Z', { admin: true }).length, 2);
  const out = rawCleanup('Standup notes\n\n\n* shipped v2   \n• fixed login\nnext: api_key=abc123', new Date('2026-12-12T00:00:00Z'));
  assert.match(out, /^### Standup notes \(2026-12-12\)/);
  assert.match(out, /^- shipped v2$/m);
  assert.match(out, /^- fixed login$/m);
  assert.doesNotMatch(out, /abc123/);
  assert.match(out, /Secrets were removed/);
  assert.doesNotMatch(out, /\n\n\n/);
  assert.equal(rawCleanup('   '), '');
});

test('Starter vs team skills: starters list, copy into the team, Admin-only visibility, MCP strips UI keys', async () => {
  await withServer(async ({ srv, call }) => {
    const starters = await call(ADMIN, '/api/skills/starters');
    assert.equal(starters.status, 200);
    const names = starters.data.starters.map((s) => s.name);
    assert.ok(names.includes('catch-me-up') && names.includes('format-team-note'));
    assert.equal(starters.data.starters.find((s) => s.name === 'catch-me-up').inTeam, true, 'seeded on first boot');
    assert.equal(starters.data.starters.find((s) => s.name === 'catch-me-up').buttonLabel, 'Catch me up');
    assert.match((await call(USER, '/api/skills/starters/format-team-note')).data.content, /fallback_mode: raw_cleanup/);

    // "Add to team" copies a starter with PUT; it then shows as in the team.
    await call(ADMIN, '/api/skills/onboard-teammate', { method: 'DELETE' });
    assert.equal((await call(ADMIN, '/api/skills/starters')).data.starters.find((s) => s.name === 'onboard-teammate').inTeam, false);
    const starter = (await call(ADMIN, '/api/skills/starters/onboard-teammate')).data;
    assert.equal((await call(ADMIN, '/api/skills/onboard-teammate', { method: 'PUT', body: { content: starter.content } })).status, 200);
    assert.equal((await call(ADMIN, '/api/skills/starters')).data.starters.find((s) => s.name === 'onboard-teammate').inTeam, true);

    // visibility: admin hides a skill from members, from their Ask and from MCP.
    assert.equal((await call(ADMIN, '/api/skills/ops-only', { method: 'PUT', body: { content: ADMIN_SKILL } })).status, 200);
    assert.ok((await call(ADMIN, '/api/skills')).data.skills.some((s) => s.name === 'ops-only' && s.visibility === 'admin' && s.buttonLabel === 'Ops'));
    assert.ok(!(await call(USER, '/api/skills')).data.skills.some((s) => s.name === 'ops-only'));
    assert.equal((await call(USER, '/api/chat', { method: 'POST', body: { skill: 'ops-only', prompt: '' } })).status, 404);

    const mcp = createMcpHandler({ store: srv.store, statusService: { getStatusPulse: async () => ({ blocks: [] }) }, config: srv.config });
    const list = await mcp.handlePayload({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_team_skills', arguments: {} } });
    const listed = JSON.parse(list.result.content[0].text).skills;
    assert.ok(!listed.some((s) => s.name === 'ops-only'));
    assert.ok(listed.every((s) => !('buttonLabel' in s) && !('fallbackMode' in s) && !('visibility' in s)));
    const one = await mcp.handlePayload({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_team_skill', arguments: { name: 'catch-me-up' } } });
    const body = JSON.parse(one.result.content[0].text).content;
    assert.doesNotMatch(body, /button_label|fallback_mode|show_in_chat_box|visibility:|starter:/);
    const res = await mcp.handlePayload({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'team://skills/format-team-note' } });
    assert.doesNotMatch(res.result.contents[0].text, /fallback_mode/);
    const hidden = await mcp.handlePayload({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_team_skill', arguments: { name: 'ops-only' } } });
    assert.ok(hidden.error);
  });
});

test('catch-me-up: last seen moves only on dismiss, brief or activity; $0 event list when Ask is off or unreachable', async () => {
  await withServer(async ({ srv, call }) => {
    // First load: nothing recorded, and reading it doesn't record anything.
    assert.equal((await call(USER, '/api/me/seen')).data.lastSeenAt, null);
    assert.equal((await call(USER, '/api/me/seen')).data.lastSeenAt, null);
    assert.equal((await call(USER, '/api/me/seen', { method: 'POST', body: { reason: 'load' } })).status, 400);
    const first = (await call(USER, '/api/me/seen', { method: 'POST', body: { reason: 'active' } })).data.lastSeenAt;
    assert.ok(first);

    await new Promise((r) => setTimeout(r, 5));
    await srv.store.appendAudit({ action: 'edit', actor: 'Ana', detail: 'Updated team notes' });
    await srv.store.appendAudit({ action: 'allowance-request', actor: 'Ben', detail: 'Asked for more AI tokens' });
    assert.equal((await call(USER, '/api/me/seen')).data.newEvents, 1, 'members see team changes only');

    // Ask is on but watsonx.ai is not configured here: catch-me-up falls back to the plain list, at no cost.
    // catch-me-up is step by step; its first step carries the $0 event list.
    const brief = await call(USER, '/api/chat', { method: 'POST', body: { skill: 'catch-me-up', prompt: '', step: 0 } });
    assert.equal(brief.status, 200);
    assert.equal(brief.data.modelUsed, 'none');
    assert.equal(brief.data.fallback.mode, 'event_list');
    assert.match(brief.data.reply, /Ana: Updated team notes/);
    assert.doesNotMatch(brief.data.reply, /AI tokens/);
    const usage = await srv.store.getTokenUsage();
    assert.equal(usage.totalTokens || 0, 0);
    // The brief counts as caught up.
    assert.equal((await call(USER, '/api/me/seen')).data.newEvents, 0);

    // Ask turned off: fallback skills still run, a plain question and hide-mode skills don't.
    await srv.store.updateConfig({ aiEnabled: false });
    assert.equal((await call(USER, '/api/chat', { method: 'POST', body: { prompt: 'hi' } })).status, 403);
    assert.equal((await call(USER, '/api/chat', { method: 'POST', body: { skill: 'summarize-projects', prompt: '' } })).status, 403);
    const tidy = await call(USER, '/api/chat', { method: 'POST', body: { skill: 'format-team-note', prompt: 'Retro\n* deploys slow\n* add cache' } });
    assert.equal(tidy.status, 200);
    assert.equal(tidy.data.fallback.reason, 'ask-off');
    assert.match(tidy.data.reply, /^### Retro/);
    assert.deepEqual(tidy.data.actions.map((a) => a.type), ['save-team-note']);
    const empty = await call(USER, '/api/chat', { method: 'POST', body: { skill: 'format-team-note', prompt: '' } });
    assert.match(empty.data.reply, /Paste your rough notes/);
  });
});

test('app.js: Starter vs team skills tabs mirror the catalog, with GitHub deep links and the catch-up rules', async () => {
  const src = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(src, /`Team skills \(\$\{state\.skills\.length\}\)`/);
  assert.match(src, /`Starter skills \(\$\{starters\.length\}\)`/);
  assert.match(src, /'\+ Add to team'/);
  assert.match(src, /'Edit in GitHub ↗'/);
  assert.match(src, /github\.com\/\$\{r\.repo\}\/edit\//);
  assert.match(src, /function skillViewer\(content\)/);
  // A page load never marks the person as caught up; running the catch-me-up skill resets the counter to 0.
  const load = src.slice(src.indexOf('async function loadSeen()'), src.indexOf('function renderCatchUpNudge()'));
  assert.doesNotMatch(load, /markCaughtUp\(/);
  assert.match(src, /data-catchup-badge/);
  assert.match(src, /markCaughtUp\('brief'\)/);
  assert.match(src, /type === 'save-team-note'/);
});
