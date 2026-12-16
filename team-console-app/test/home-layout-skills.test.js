import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeHomeLayout } from '../src/store.js';
import { consoleJsonFromConfig, configPatchFromConsoleJson } from '../src/repo/export.js';
import { validate, CONSOLE_SCHEMA } from '../src/repo/schemas.js';
import { mockSkillReply } from '../src/services/watsonx.js';
import { startServer } from './helpers.js';

test('home layout keeps known sections only and fills in the rest in default order', () => {
  assert.deepEqual(sanitizeHomeLayout({ order: ['projects', 'bogus', 'ask', 'projects'], hidden: ['glance', 'nope'] }), {
    order: ['projects', 'ask', 'cards', 'glance', 'apps', 'shortcuts'],
    hidden: ['glance']
  });
  assert.deepEqual(sanitizeHomeLayout({}), { order: ['ask', 'cards', 'glance', 'apps', 'projects', 'shortcuts'], hidden: [] });
  // A team's own order stays: one saved before cards existed gets them under Ask, one that places them is left alone.
  assert.deepEqual(sanitizeHomeLayout({ order: ['apps', 'glance', 'ask', 'projects', 'shortcuts'] }).order, ['apps', 'glance', 'ask', 'cards', 'projects', 'shortcuts']);
  const own = ['ask', 'glance', 'apps', 'projects', 'cards', 'shortcuts'];
  assert.deepEqual(sanitizeHomeLayout({ order: own }).order, own);
});

test('home layout round-trips through console.json and passes its schema', () => {
  const cfg = { title: 'T', apps: [], shortcuts: [], homeLayout: { order: ['apps', 'ask', 'glance', 'projects', 'shortcuts'], hidden: ['shortcuts'] } };
  const json = consoleJsonFromConfig(cfg);
  assert.deepEqual(json.homeLayout, cfg.homeLayout);
  const errors = validate(CONSOLE_SCHEMA, json);
  assert.deepEqual(errors, []);
  assert.deepEqual(configPatchFromConsoleJson(json).homeLayout, cfg.homeLayout);
  assert.ok(validate(CONSOLE_SCHEMA, { ...json, homeLayout: { order: ['hero'] } }).length > 0);
});

test('only admins change the home layout; everyone gets it back', async () => {
  const srv = await startServer({ DEMO_MODE: 'true' });
  try {
    const put = (role) => fetch(`${srv.baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-demo-role': role },
      body: JSON.stringify({ homeLayout: { order: ['projects'], hidden: ['ask'] } })
    });
    assert.equal((await put('user')).status, 403);
    assert.equal((await put('admin')).status, 200);
    const cfg = await (await fetch(`${srv.baseUrl}/api/config`, { headers: { 'x-demo-role': 'user' } })).json();
    assert.deepEqual(cfg.homeLayout, { order: ['projects', 'ask', 'cards', 'glance', 'apps', 'shortcuts'], hidden: ['ask'] });
  } finally {
    await srv.close();
  }
});

test('chat runs an enabled team skill and refuses unknown or turned-off ones', async () => {
  const srv = await startServer({ DEMO_MODE: 'true', WATSONX_MOCK: 'true' });
  try {
    const skills = (await (await fetch(`${srv.baseUrl}/api/skills`, { headers: { 'x-demo-role': 'user' } })).json()).skills;
    const on = skills.find((s) => s.enabled);
    const off = skills.find((s) => !s.enabled);
    assert.ok(on, 'demo has an enabled skill');
    const chat = (body) => fetch(`${srv.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-demo-role': 'user' },
      body: JSON.stringify(body)
    });
    const ok = await chat({ prompt: '', skill: on.name });
    assert.equal(ok.status, 200);
    const data = await ok.json();
    assert.equal(data.skill?.name, on.name);
    assert.ok(typeof data.skill?.content === 'string' && data.skill.content.length > 0, 'returns skill content for expandable drawer');
    assert.doesNotMatch(data.reply, /^Running \*\*/);
    assert.equal((await chat({ prompt: 'x', skill: 'no-such-skill' })).status, 404);
    if (off) assert.equal((await chat({ prompt: 'x', skill: off.name })).status, 404);
  } finally {
    await srv.close();
  }
});

test('demo skill reply returns workspace-grounded output instead of echoing SKILL.md steps', () => {
  const generic = mockSkillReply({ name: 'demo', summary: 'S', content: '---\nname: demo\n---\n1. **First** step\n2. Second\n' }, { projects: [] });
  assert.doesNotMatch(generic.reply, /1\. \*\*First\*\* step/);
  assert.match(generic.reply, /no projects yet/i);

  const attention = mockSkillReply(
    { name: 'what-needs-attention', summary: 'Urgent' },
    { statusPulse: { blocks: [{ tone: 'red', badge: '1 Urgent', text: 'deploy_failed' }] }, projects: [{ name: 'p1', region: 'us-south', statusTone: 'red', statusLabel: 'Failed' }] }
  );
  assert.match(attention.reply, /deploy_failed/);
  assert.match(attention.reply, /p1/);

  const cleaned = mockSkillReply(
    { name: 'format-team-note', fallbackMode: 'raw_cleanup' },
    {},
    'Deploy freeze\n* freeze wednesday'
  );
  assert.match(cleaned.reply, /^### Deploy freeze/);
  assert.deepEqual(cleaned.actions.map((a) => a.type), ['save-team-note']);
});
