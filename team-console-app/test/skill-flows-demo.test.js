import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parseFrontmatter, skillTextForAgents, skillUiMeta, validateSkillFile } from '../src/repo/schemas.js';
import { consoleJsonFromConfig, configPatchFromConsoleJson } from '../src/repo/export.js';
import { sortBySkillOrder } from '../src/store.js';
import { stepFallbackReply } from '../src/skillFallback.js';
import { sampleActivity, withSampleActivity } from '../src/sampleContent.js';
import { inputsToSend, normalizeCatalogConfigVars, normalizeCatalogInput, oneClickFlavors, MAX_DEFAULT_BYTES } from '../src/services/ibmCatalog.js';
import { designTokensCss } from '../public/brandTokens.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';

async function withServer(fn, env = {}, overrides = {}) {
  const srv = await startServer({ ...PROD_ENV, ...env }, { iamService: fakeIamService(), ...overrides });
  const call = async (who, pathname, { method = 'GET', body } = {}) => {
    const res = await fetch(`${srv.baseUrl}${pathname}`, {
      method,
      headers: { Cookie: srv.cookieFor(who, who === ADMIN ? 'admin' : 'user'), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
  };
  try {
    await fn({ srv, call });
  } finally {
    await srv.close();
  }
}

const STEPPED = [
  '---',
  'name: two-steps',
  'description: A two step flow.',
  'steps:',
  '  - title: First',
  '    prompt: Do the first thing. Then check it.',
  '    open: work-with-ai',
  '  - title: Second',
  '    prompt: Do the second thing.',
  '    link: https://cloud.ibm.com/projects',
  '    link_label: Open Projects',
  '---',
  '',
  '# Two steps',
  ''
].join('\n');

test('SKILL.md steps: parsed, validated, shown to the UI and spelled out for agents', () => {
  const fm = parseFrontmatter(STEPPED);
  assert.equal(fm.steps.length, 2);
  assert.deepEqual(validateSkillFile('two-steps', STEPPED).errors, []);
  const { steps } = skillUiMeta(STEPPED);
  assert.deepEqual(steps[0], { title: 'First', prompt: 'Do the first thing. Then check it.', open: 'work-with-ai' });
  assert.deepEqual(steps[1], { title: 'Second', prompt: 'Do the second thing.', link: 'https://cloud.ibm.com/projects', linkLabel: 'Open Projects' });
  // A single step, a bad link or an unknown open target is refused by the schema.
  const bad = validateSkillFile('x', '---\nname: x\ndescription: y\nsteps:\n  - title: Only\n    prompt: one\n    link: http://insecure\n    open: elsewhere\n---\nbody');
  assert.ok(bad.errors.some((e) => e.path === '/steps'));
  assert.ok(bad.errors.some((e) => e.path === '/steps/0/link'));
  assert.ok(bad.errors.some((e) => e.path === '/steps/0/open'));
  // An empty key still parses as an empty string, as before.
  assert.equal(parseFrontmatter('---\nname: x\ndescription:\n---\nb').description, '');
  const agents = skillTextForAgents(STEPPED);
  assert.match(agents, /## Steps\nRun these one at a time, in order; finish each before the next\.\n1\. \*\*First\*\*: Do the first thing\. Then check it\.\n2\. \*\*Second\*\*: Do the second thing\. \(https:\/\/cloud\.ibm\.com\/projects\)/);
  assert.equal(skillTextForAgents('---\nname: x\ndescription: y\n---\nbody'), '---\nname: x\ndescription: y\n---\nbody');
  assert.equal(stepFallbackReply({ ...steps[0], index: 0, total: 2 }), '**Step 1 of 2: First**\n\n### Do this\n- Do the first thing.\n- Then check it.');
});

test('default skills that describe a sequence are step-by-step flows', async () => {
  for (const name of ['connect-coding-agent', 'catch-me-up', 'deploy-first-project', 'onboard-teammate']) {
    const text = await fs.readFile(new URL(`../default-skills/${name}/SKILL.md`, import.meta.url), 'utf8');
    assert.ok(skillUiMeta(text).steps.length >= 3, `${name} has steps`);
  }
});

test('chat runs one step at a time: step meta, step actions, $0 step fallback, bad step refused; MCP lists steps', async () => {
  await withServer(async ({ srv, call }) => {
    assert.equal((await call(ADMIN, '/api/skills/two-steps', { method: 'PUT', body: { content: STEPPED } })).status, 200);
    const list = (await call(USER, '/api/skills')).data.skills.find((s) => s.name === 'two-steps');
    assert.equal(list.steps.length, 2);

    // No watsonx.ai here: every step falls back to its own instructions at no cost.
    const one = await call(USER, '/api/chat', { method: 'POST', body: { skill: 'two-steps', prompt: '', step: 0 } });
    assert.equal(one.status, 200);
    assert.deepEqual(one.data.step, { index: 0, total: 2, title: 'First', open: 'work-with-ai' });
    assert.equal(one.data.fallback.mode, 'steps');
    assert.match(one.data.reply, /^\*\*Step 1 of 2: First\*\*/);
    assert.deepEqual(one.data.actions.map((a) => a.type), ['open-connect-ai']);
    const two = await call(USER, '/api/chat', { method: 'POST', body: { skill: 'two-steps', prompt: '', step: 1 } });
    assert.deepEqual(two.data.actions, [{ type: 'external', label: 'Open Projects', url: 'https://cloud.ibm.com/projects' }]);
    assert.equal((await call(USER, '/api/chat', { method: 'POST', body: { skill: 'two-steps', prompt: '', step: 2 } })).status, 400);
    assert.equal((await call(USER, '/api/chat', { method: 'POST', body: { skill: 'two-steps', prompt: '', step: 'x' } })).status, 400);

    // Ask off: stepped skills still run (each step has a $0 fallback).
    await srv.store.updateConfig({ aiEnabled: false });
    const off = await call(USER, '/api/chat', { method: 'POST', body: { skill: 'two-steps', prompt: '', step: 1 } });
    assert.equal(off.status, 200);
    assert.equal(off.data.fallback.reason, 'ask-off');

    const tool = async (name, args) => JSON.parse((await srv.mcp.handlePayload({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result.content[0].text);
    assert.deepEqual((await tool('list_team_skills', {})).skills.find((s) => s.name === 'two-steps').steps, ['First', 'Second']);
    assert.match((await tool('get_team_skill', { name: 'two-steps' })).content, /## Steps/);
  });
});

test('mock replies for a step answer only that step', async () => {
  const { mockSkillReply, stepInstruction } = await import('../src/services/watsonx.js');
  const step = { title: 'First', prompt: 'Do it.', index: 0, total: 3 };
  assert.match(mockSkillReply({ name: 'x', step }).reply, /^\*\*First\*\*\n\n### Do this\n- Do it\./);
  assert.match(stepInstruction(step), /Answer ONLY step 1 of 3: "First"/);
});

test('skill order: sorted everywhere, sanitized, synced as an everyday edit and lockable by fleet policy', async () => {
  assert.deepEqual(sortBySkillOrder(['a', 'b', 'c', 'd'], ['c', 'gone', 'a']), ['c', 'a', 'b', 'd']);
  const exported = consoleJsonFromConfig({ title: 'T', apps: [], shortcuts: [], skillOrder: ['b', 'a'] });
  assert.deepEqual(exported.skillOrder, ['b', 'a']);
  assert.deepEqual(configPatchFromConsoleJson({ version: 1, title: 'T', skillOrder: ['x'] }, {}).skillOrder, ['x']);

  await withServer(async ({ call }) => {
    const saved = await call(ADMIN, '/api/config', { method: 'PUT', body: { skillOrder: ['what-needs-attention', 'Bad Name!', 'catch-me-up', 'catch-me-up'] } });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.data.skillOrder, ['what-needs-attention', 'catch-me-up']);
    const names = (await call(USER, '/api/skills')).data.skills.map((s) => s.name);
    assert.deepEqual(names.slice(0, 2), ['what-needs-attention', 'catch-me-up']);
    assert.equal((await call(USER, '/api/config', { method: 'PUT', body: { skillOrder: [] } })).status, 403, 'Admins only');
  });

  await withServer(async ({ call }) => {
    const res = await call(ADMIN, '/api/config', { method: 'PUT', body: { skillOrder: ['summarize-projects'] } });
    assert.equal(res.status, 403);
    assert.match(res.data.error, /Team skill order is locked/);
  }, { FLEET_POLICY: JSON.stringify({ defaults: { skillOrder: ['catch-me-up'] }, locked: ['skillOrder'] }) });
});

test('Demo mode: sample notes, broadcast and Activity on top of real content, never stored, gone when off', async () => {
  const now = new Date('2026-12-14T12:00:00Z');
  assert.ok(sampleActivity(now).every((e) => e.sample && !e.snapshotId));
  assert.deepEqual(withSampleActivity([{ at: '2026-12-14T11:59:00Z', action: 'edit' }], { on: false, now }).length, 1);
  const merged = withSampleActivity([{ at: '2026-12-14T11:59:00Z', action: 'edit' }], { on: true, now, limit: 3 });
  assert.equal(merged.length, 3);
  assert.equal(merged[0].sample, undefined, 'newest first');

  await withServer(async ({ srv, call }) => {
    assert.equal((await call(ADMIN, '/api/notes')).data.sample, undefined);
    assert.equal((await call(ADMIN, '/api/config', { method: 'PUT', body: { sampleData: true } })).status, 200);
    const notes = (await call(USER, '/api/notes')).data;
    assert.equal(notes.sample, true);
    assert.match(notes.markdown, /sample/i);
    const b = (await call(USER, '/api/broadcast')).data.broadcast;
    assert.equal(b.sample, true);
    assert.equal(b.dismissible, true);
    assert.equal((await call(USER, '/api/broadcast/dismiss', { method: 'POST', body: {} })).data.dismissed, true);
    assert.equal((await call(USER, '/api/broadcast')).data.broadcast.dismissed, true);
    const activity = (await call(ADMIN, '/api/activity')).data.entries;
    assert.ok(activity.some((e) => e.sample));
    // Nothing sample is ever stored.
    assert.equal((await srv.store.getNotes()).markdown, '');
    assert.equal(await srv.store.getBroadcast(), null);
    assert.ok(!(await srv.store.getAuditLog(100)).some((e) => e.sample));
    // Real content wins over the samples.
    await call(ADMIN, '/api/notes', { method: 'PUT', body: { title: 'Ours', markdown: '- real note' } });
    assert.equal((await call(USER, '/api/notes')).data.sample, undefined);
    // Off: every sample goes.
    await call(ADMIN, '/api/config', { method: 'PUT', body: { sampleData: false } });
    assert.equal((await call(USER, '/api/broadcast')).data.broadcast, null);
    assert.ok(!(await call(ADMIN, '/api/activity')).data.entries.some((e) => e.sample));
  });
});

test('index.html is served with the team look inline (tokens, title, uploaded logo), escaped and no-cache', async () => {
  const css = designTokensCss({ light: { '--tc-header-bg': '#123456', '--tc-x': 'red;}</style><script>' }, dark: {}, shared: {} });
  assert.match(css, /--tc-header-bg: #123456;/);
  assert.doesNotMatch(css, /script|<\/style>/);

  await withServer(async ({ srv }) => {
    await srv.store.updateConfig({ title: 'Ops <Team>', tokens: { light: { '--tc-header-bg': '#123456' } } });
    let res = await fetch(`${srv.baseUrl}/`, { headers: { Cookie: srv.cookieFor(USER, 'user') } });
    let html = await res.text();
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    assert.match(html, /<style id="tc-dynamic-tokens">:root \{[^<]*--tc-header-bg: #123456;/);
    assert.match(html, /<title>Ops &lt;Team&gt;<\/title>/);
    assert.match(html, /id="tc-brand-title">Ops &lt;Team&gt;<\/span>/);
    assert.match(html, /<html lang="en" data-theme-mode="light" class="tc-brand-pending">/, 'built-in glyphs: the mark waits for the page');

    const png = 'data:image/png;base64,iVBORw0KGgo=';
    await srv.store.updateConfig({ brandIcon: 'custom', customBrandIconUrl: png });
    html = await (await fetch(`${srv.baseUrl}/`, { headers: { Cookie: srv.cookieFor(USER, 'user') } })).text();
    assert.match(html, new RegExp(`<img src="${png.replace(/[+/=.]/g, '\\$&')}" alt="" />`));
    assert.match(html, /<link rel="icon" id="tc-favicon" href="data:image\/png/);
    assert.doesNotMatch(html, /tc-brand-pending/);
    assert.doesNotMatch(html, /data-icon-pack|modulepreload/, 'Carbon (default) needs no pack');

    // A team icon pack is named on <html> and preloaded (versioned), so icons draw once in that pack.
    await srv.store.updateConfig({ iconPack: 'lucide' });
    html = await (await fetch(`${srv.baseUrl}/`, { headers: { Cookie: srv.cookieFor(USER, 'user') } })).text();
    assert.match(html, /<html lang="en" data-theme-mode="light" data-icon-pack="lucide">/);
    assert.match(html, /<link rel="modulepreload" href="iconPacks\/lucide\.js\?v=[a-f0-9]{12}" \/>/);
    const pack = await fetch(`${srv.baseUrl}/iconPacks/lucide.js`);
    assert.equal(pack.status, 200);
    assert.match(pack.headers.get('content-type'), /javascript/);
  });
});

test('catalog inputs: one normalized model (types, secrets, read-only, options, full defaults, no 32 cap)', () => {
  const secret = normalizeCatalogInput({ key: 'api_key', type: 'password', default_value: 's3cret', required: true }); // pragma: allowlist secret
  assert.equal(secret.kind, 'secret');
  assert.equal(secret.sensitive, true);
  assert.equal(secret.hasDefault, true);
  assert.equal('default' in secret, false, 'a secret value is never kept');
  assert.equal(normalizeCatalogInput({ key: 'k', secure: true, default_value: 'x' }).default, undefined);
  assert.equal(normalizeCatalogInput({ key: 'k', type: 'multiline_secure_value' }).kind, 'secret');

  const ro = normalizeCatalogInput({ key: 'rg', default_value: 'team', custom_config: { config_constraints: { readonly: true } } });
  assert.equal(ro.readOnly, true);
  const sel = normalizeCatalogInput({ key: 'size', default_value: 'small', options: [{ displayname: 'Small', value: 'small' }, 'large'] });
  assert.equal(sel.kind, 'select');
  assert.deepEqual(sel.options, [{ label: 'Small', value: 'small' }, { label: 'large', value: 'large' }]);
  assert.equal(normalizeCatalogInput({ key: 'n', type: 'int', default_value: 3 }).kind, 'number');
  assert.equal(normalizeCatalogInput({ key: 'b', type: 'boolean', default_value: false }).default, false);
  assert.deepEqual(normalizeCatalogInput({ key: 'tags', type: 'array', default_value: ['a', 'b'] }).default, ['a', 'b']);
  assert.equal(normalizeCatalogInput({ key: 'd', description: 'Help text' }).description, 'Help text');

  const long = 'x'.repeat(500);
  assert.equal(normalizeCatalogInput({ key: 'l', default_value: long }).default, long, 'no silent truncation');
  const huge = normalizeCatalogInput({ key: 'h', default_value: 'y'.repeat(MAX_DEFAULT_BYTES + 1) });
  assert.equal(huge.defaultTooLarge, true);
  assert.equal('default' in huge, false);
  assert.equal(normalizeCatalogConfigVars(Array.from({ length: 60 }, (_, i) => ({ key: `v${i}` }))).length, 60);
  // Idempotent: a normalized input normalizes to itself.
  assert.deepEqual(normalizeCatalogInput(sel), sel);
  assert.deepEqual(normalizeCatalogInput(secret), secret);

  // One click uses the same model: a required secret with no default isn't one click.
  assert.deepEqual(oneClickFlavors({ flavors: [{ label: 'A', configuration: [{ key: 'pw', type: 'password', required: true }] }] }), []);
  assert.deepEqual(oneClickFlavors({ flavors: [{ label: 'A', configuration: [{ key: 'pw', type: 'password', required: true, default_value: 'x' }] }] }), ['A']);
});

test('catalog inputs on create: only changed values, typed and checked; read-only refused; secrets passed only when set', () => {
  const vars = normalizeCatalogConfigVars([
    { key: 'prefix', default_value: 'team' },
    { key: 'count', type: 'int', default_value: 2 },
    { key: 'on', type: 'boolean', default_value: false },
    { key: 'tags', type: 'array', default_value: ['a'] },
    { key: 'size', default_value: 'small', options: ['small', 'large'] },
    { key: 'rg', default_value: 'team-rg', read_only: true },
    { key: 'pw', type: 'password' }
  ]);
  assert.deepEqual(inputsToSend(vars, { prefix: 'team', count: '2', on: 'false', tags: '["a"]', size: 'small', rg: 'team-rg', pw: '' }), {}, 'nothing changed: nothing sent');
  assert.deepEqual(inputsToSend(vars, { prefix: 'ops', count: '5', on: 'true', tags: '["a","b"]', size: 'large', pw: 'hunter2', extra: 'dropped' }), { // pragma: allowlist secret
    prefix: 'ops', count: 5, on: true, tags: ['a', 'b'], size: 'large', pw: 'hunter2' // pragma: allowlist secret
  });
  assert.throws(() => inputsToSend(vars, { rg: 'other' }), /set by your catalog/);
  assert.throws(() => inputsToSend(vars, { count: 'many' }), /must be a number/);
  assert.throws(() => inputsToSend(vars, { tags: '[oops' }), /valid JSON/);
  assert.throws(() => inputsToSend(vars, { size: 'huge' }), /must be one of/);
});

test('project create sends only changed inputs to IBM Cloud Projects', async () => {
  const sent = [];
  const projectsService = {
    listProjects: async () => [],
    createProject: async (body) => (sent.push(body), { id: 'p1', name: body.name, outputs: [] })
  };
  await withServer(async ({ srv, call }) => {
    await srv.store.updateConfig({ teamCatalogDAs: [{ id: 'web-app', name: 'web-app', label: 'Web app', variables: [{ key: 'prefix', default: 'team' }, { key: 'rg', default: 'team-rg', readOnly: true }, { key: 'pw', type: 'password' }, { key: 'existing_resource_group_name', default: 'Default' }] }] });
    const ok = await call(USER, '/api/projects', { method: 'POST', body: { name: 'web-dev', offeringId: 'web-app', inputs: { prefix: 'team', rg: 'team-rg', pw: 'x1' } } }); // pragma: allowlist secret
    assert.equal(ok.status, 201);
    // The resource group input is filled with Workplane's group (team-rg) whatever the template's default.
    assert.deepEqual(sent[0].inputs, { pw: 'x1', existing_resource_group_name: 'team-rg' }); // pragma: allowlist secret
    assert.equal(JSON.stringify(await srv.store.getConfig()).includes('x1'), false, 'the secret is never stored'); // pragma: allowlist secret
    const bad = await call(USER, '/api/projects', { method: 'POST', body: { name: 'web-dev2', offeringId: 'web-app', inputs: { rg: 'mine' } } });
    assert.equal(bad.status, 400);
  }, {}, { projectsService });
});

test('app.js: skills order, tab row, editor actions, two-click delete, whole-bar toggles, step flow, demo mode, template summary', async () => {
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const comp = await fs.readFile(new URL('../public/components.js', import.meta.url), 'utf8');
  assert.match(comp, /export function disclosure\(/);
  assert.doesNotMatch(js, /el\('details'/, 'every expandable bar is a button');
  assert.match(js, /class: 'tc-skills-tabrow'/);
  assert.match(js, /'Click again to delete'/);
  const delHandler = js.slice(js.indexOf('const delSkillBtn'), js.indexOf('const saveSkillBtn'));
  assert.doesNotMatch(delHandler, /confirm\(/);
  assert.match(js, /saveConfigPatch\(\{ skillOrder: names \}/);
  assert.match(js, /ui\.reorderControls\(\{ label: title, index: idx, total, disabled: locked, onMove: move/);
  assert.match(js, /Step \$\{flow\.index \+ 1\} of \$\{flow\.total\}/);
  assert.match(js, /text: 'Demo mode'/);
  assert.match(js, /labels: \['Edit settings', 'Show summary'\]/);
  assert.match(js, /'Set by your catalog'/);
  assert.doesNotMatch(js, /DEMO_MODE/);
  const css = await fs.readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.tc-disclosure-btn \{[^}]*min-height: 44px/);
});

test('Customize: every section starts collapsed when a tab opens, kept open across save redraws', async () => {
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const drawer = js.slice(js.indexOf('function openSettingsDrawer('), js.indexOf('function createColorTokenControl('));
  // One section kind (ui.collapsibleSection via settingsAccordion), one open-state set, cleared on a tab change without unsaved edits.
  assert.match(drawer, /open: openSections\.has\(title\)/);
  assert.match(drawer, /onToggle: \(isOpen\) => \(isOpen \? openSections\.add\(title\) : openSections\.delete\(title\)\)/);
  assert.match(drawer, /if \(open && focusSection\) openSections\.add\(title\)/, 'only a deep link opens a section');
  assert.match(drawer, /ui\.collapsibleSection\(/);
  assert.doesNotMatch(drawer, /foldSections|tc-settings-fold|MutationObserver/, 'no second, retrofitted section kind');
  assert.match(drawer, /if \(!unsaved\) openSections\.clear\(\)/);
  const css = await fs.readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.tc-disclosure-btn \{[^}]*min-height: 44px/);
});

test('catch-me-up with nothing new since the last catch-up answers at $0 without a model call', async () => {
  await withServer(async ({ call }) => {
    await call(USER, '/api/me/seen', { method: 'POST', body: { reason: 'brief' } });
    const seen = await call(USER, '/api/me/seen');
    assert.equal(seen.data.newEvents, 0);
    const r = await call(USER, '/api/chat', { method: 'POST', body: { skill: 'catch-me-up', prompt: '' } });
    assert.equal(r.status, 200);
    assert.equal(r.data.modelUsed, 'none');
    assert.equal(r.data.fallback.reason, 'nothing-new');
    assert.match(r.data.reply, /Nothing new since/);
  });
});

test('the Catch me up pill rests (aria-disabled, muted, all-caught-up label) when nothing changed, and wakes on the next count', async () => {
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /function catchUpIdle\(\) \{\n\s*return catchUpCount\(\) === 0 && Boolean\(state\.caughtUp \|\| state\.seen\?\.lastSeenAt\);/);
  assert.match(js, /You're all caught up — nothing new since \$\{when\}/);
  assert.match(js, /pill\.setAttribute\('aria-disabled', 'true'\)/);
  assert.match(js, /pill\.removeAttribute\('aria-disabled'\)/);
  assert.match(js, /if \(pill\.getAttribute\('aria-disabled'\) === 'true'\) \{\n\s*e\.preventDefault\(\);\n\s*e\.stopImmediatePropagation\(\);/);
  assert.match(js, /if \(pill\) paintCatchUpPill\(pill, label, text\);/, 'every count refresh repaints the pill');
  assert.match(js, /if \(state\.seen\) loadSeen\(\);/, 'the count is polled');
  const css = await fs.readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.tc-skill-chip\.is-inactive \{/);
});
