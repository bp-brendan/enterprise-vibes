import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { ACTIVITY_TYPE_IDS, activityTypes, cleanActivityTypes, SETTING_TYPES, typeShown } from '../public/activityTypes.js';
import { MEMBER_HIDDEN_ACTIONS, memberActivity, memberEntries } from '../src/activityView.js';
import { activityForAgents } from '../src/context.js';
import { configPatchFromConsoleJson, consoleJsonFromConfig } from '../src/repo/export.js';
import { CONSOLE_SCHEMA, validate } from '../src/repo/schemas.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';
import { installDom } from './dom-shim.js';

installDom();
const ui = await import('../public/components.js');
const { AGENT_ACTION_GROUPS, AGENT_ACTION_LABELS, agentActionsSettings, initAgentUi } = await import('../public/agentActions.js');

const ME = 'user@corp.example';
const ADMIN = 'admin@corp.example';
const serverJs = await fs.readFile('src/server.js', 'utf8');
const appJs = await fs.readFile('public/app.js', 'utf8');
const others = (action, detail, extra = {}) => ({ action, detail, actor: 'Ana', actorEmail: 'ana@corp.example', ...extra });

test('activity types: the wording Workplane writes maps to one type, and names people typed never decide it', () => {
  const cases = [
    [['projects'], 'edit', 'Started project web from Starter (Quickstart) validated first'],
    [['projects'], 'edit', 'Started project x in the team catalog from Starter'],
    [['projects'], 'edit', 'Extended the self-destruct timer on web'],
    [['projects'], 'edit', 'Undid the timer extension on web'],
    [['projects'], 'edit', 'Added project web'],
    [['projects'], 'edit', 'Pin cos_bucket'],
    [['projects'], 'project-deploy', 'One click deploy: web is deployed'],
    [['projects'], 'project-owner', 'Changed the owner of web to Bo'],
    [['look'], 'edit', 'Update apps, shortcuts and theme'],
    [['look'], 'edit', 'Update the sign-in page'],
    [['look', 'skills'], 'edit', 'Update brand colors and AI assistant'],
    [['notes'], 'edit', 'Update team notes'],
    [['notes'], 'broadcast-post', 'Info until Friday: the team catalog moves'],
    [['skills'], 'edit', 'Turn off the catch-me-up skill'],
    [['setup', 'skills'], 'export-pr', 'propose the release-notes skill'],
    [['catalog'], 'edit', 'Add Object Storage to the team catalog'],
    [['catalog'], 'edit', 'Stop the self-destruct timer on cos in the team catalog'],
    [['catalog'], 'edit', 'Update Web app in the team catalog to v1.4.0'],
    [['catalog'], 'edit', 'Finished importing Web app into the team catalog'],
    [['catalog'], 'edit', 'Kept Web app at v1.2.0 (skipped v1.3.0)'],
    [['people'], 'team-member', 'Invited bo@corp.example as a Member'],
    [['people'], 'edit', 'Update Activity visibility'],
    [['agents'], 'mcp-token-create', 'Created MCP key "CI"'],
    [['agents', 'notes'], 'edit', 'Updated team notes', { agent: { label: 'Claude Code' } }],
    [['agents', 'projects'], 'agent-action', 'update team notes: start project "x" from the team catalog template cos', { agent: { label: 'update team notes' } }],
    [['agents', 'skills'], 'agent-request', 'Bot asks to propose the triage skill. Waiting for an Admin.', { agent: { label: 'Bot' } }],
    [['agents', 'notes'], 'agent-request', 'Denied Bot (Bo): clear the broadcast banner', { agent: { label: 'Bot' } }],
    [['agents', 'skills'], 'agent-request', 'Denied x): pin z (Bo): propose the triage skill', { agent: { label: 'x): pin z' } }],
    [['agents', 'unknown'], 'agent-request', 'Denied Renamed (Bo): pin z', { agent: { label: 'Bot' } }],
    [['agents', 'look'], 'agent-undo', 'Undid Bot: reorder their apps (2 moved)', { agent: { label: 'Bot' } }],
    [['look', 'setup'], 'export', 'direct commit: update apps'],
    [['catalog', 'notes', 'setup'], 'background-sync', 'synced notes.md and catalog.json'],
    [['setup', 'skills'], 'apply', 'Sample: applied workplane/skills from the team repo'],
    [['catalog', 'setup'], 'apply', 'webhook: "Workplane: add Object Storage to the team catalog (by Ana)" by Ana'],
    [['setup', 'unknown'], 'apply', 'webhook: "Quarterly tidy-up" by Ana'],
    [['look', 'setup'], 'rollback', 'restored before "update apps"'],
    [['setup', 'skills'], 'rollback', 'restored before "turn off the triage skill" (12/14/2026, 9:30:00 AM)'],
    [['setup', 'unknown'], 'rollback', 'restored workplane/ to 1a2b3c4'],
    [['setup', 'unknown'], 'rollback-pr', 'restore workplane/ to 1a2b3c4'],
    [['notes', 'setup'], 'export-pr', 'roll back to before "update team notes"'],
    [['setup', 'unknown'], 'export-pr', 'roll back to before "add Object Storage for the platform team to the team cata'],
    [['setup', 'unknown'], 'export-pr', 'export the current console'],
    [['catalog', 'setup'], 'apply', 'webhook: "Workplane: remove cos from the team catalog (by Ana (Platform)) (#12)" by Ana (Platform)'],
    [['look', 'notes', 'setup'], 'apply', 'sync: "Workplane: sync apps and team notes (by Ana)" by Ana'],
    [['setup', 'skills'], 'apply-failed', 'webhook: skills/triage/SKILL.md /name is required'],
    [['catalog', 'setup'], 'apply-failed', 'sync: catalog.json /offerings/0/version must match the pattern'],
    [['setup', 'unknown'], 'apply-failed', 'webhook: console.json /apps/0/name is required'],
    [['setup', 'unknown'], 'background-sync', 'synced console.json'],
    [['projects'], 'edit', 'Started web with a 24-hour self-destruct timer'],
    [['projects'], 'project-create', 'Started project web from Starter (Quickstart), no self-destruct timer'],
    [['projects'], 'edit', "Add the live architecture link to web's IBM Cloud project description"],
    [['catalog'], 'edit', 'Add Object Storage to the Team Catalog'],
    [['look'], 'edit', 'Update brand colours'],
    [['setup'], 'notifications', 'Set the Slack notification channel'],
    [['unknown'], 'something-new', 'A change nobody has mapped yet']
  ];
  for (const [want, action, detail, extra] of cases) assert.deepEqual(activityTypes({ action, detail, ...extra }).sort(), [...want].sort(), `${action}: ${detail}`);
  for (const e of [null, {}, { action: 'edit' }]) assert.ok(activityTypes(e).length >= 1, 'every entry has a type');
  assert.deepEqual(cleanActivityTypes(['setup', 'nope', 'projects', 'projects']), ['projects', 'setup']);
  assert.deepEqual(cleanActivityTypes('projects'), []);
});

test('activity types: every settings name Workplane writes has a type, and so do its direct edits', () => {
  const block = serverJs.slice(serverJs.indexOf('const CONFIG_FIELD_LABELS = {'), serverJs.indexOf('/** "update apps and shortcuts"'));
  const labels = [...block.matchAll(/^ {2}\w+: '([^']+)'/gm)].map((m) => m[1]);
  assert.ok(labels.length > 30);
  assert.deepEqual(labels.filter((l) => !SETTING_TYPES[l]), [], 'add the new label to SETTING_TYPES in public/activityTypes.js');
  // Template literals with their names filled in: only the wording around them may decide.
  const fill = (t) => t.replace(/\$\{[^{}?]*\? '([^']*)' : '[^']*'\}/g, '$1').replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, 'x1');
  const edits = [...serverJs.matchAll(/^\s*what: (?:'([^']+)'|`([^\n]+)`),$/gm)].map((m) => fill(m[1] || m[2]));
  // recordEdit without an action of its own; ones that start with a variable are covered by the cases above.
  edits.push(...[...serverJs.matchAll(/recordEdit\(session, (?:'([^']+)'|`([^`]+)`)\)/g)].map((m) => fill(m[1] || m[2])).filter((t) => !t.startsWith('x1')));
  assert.ok(edits.length >= 15, `${edits.length} edits found`);
  for (const what of edits) assert.ok(!activityTypes({ action: 'edit', detail: what }).some((t) => t === 'setup' || t === 'unknown'), `"${what}" needs a type in public/activityTypes.js`);
});

test('members: nothing hidden by default; hiding narrows; own actions stay; Admin-only entries never show', () => {
  const entries = [
    others('edit', 'Update team notes'),
    others('edit', 'Started project web from Starter', { agent: { label: 'Claude Code' } }),
    others('edit', 'Started project api from Starter'),
    { action: 'team-member', detail: 'Invited bo@corp.example as a Member', actor: 'Me', actorEmail: 'User@corp.example' },
    ...[...MEMBER_HIDDEN_ACTIONS].map((a) => ({ action: a, detail: a, actor: 'Me', actorEmail: ME }))
  ];
  const mcpCalls = [{ tool: 'a', owner: ME }, { tool: 'b', owner: 'ana@corp.example' }];
  const details = (hidden) => memberActivity({ entries, mcpCalls }, ME, hidden).entries.map((e) => e.detail);
  assert.deepEqual(memberActivity({ entries, mcpCalls }, ME, []), memberActivity({ entries, mcpCalls }, ME));
  assert.equal(details([]).length, 4, 'fleet policy, sign-ins and the rest stay hidden, even your own');
  assert.deepEqual(details(['agents']), ['Update team notes', 'Started project api from Starter', 'Invited bo@corp.example as a Member']);
  assert.deepEqual(details(['projects']), ['Update team notes', 'Invited bo@corp.example as a Member'], 'an agent’s project needs both types');
  assert.deepEqual(details(ACTIVITY_TYPE_IDS), ['Invited bo@corp.example as a Member'], 'your own always show');
  assert.deepEqual(memberActivity({ mcpCalls }, ME, ['agents']).mcpCalls.map((c) => c.tool), ['a']);
  assert.deepEqual(memberEntries(entries, { activityAdminsOnly: true }, ME), [], 'Admins only: nothing anywhere');
});

test('console.json: activity.hiddenTypes validates, round-trips, and is written only when set', () => {
  const json = (cfg) => consoleJsonFromConfig({ title: 'T', ...cfg }).activity;
  assert.equal(json({}), undefined);
  assert.deepEqual(json({ activityHiddenTypes: ['agents', 'people'] }), { hiddenTypes: ['people', 'agents'] });
  assert.deepEqual(configPatchFromConsoleJson({ title: 'T', activity: { hiddenTypes: ['catalog'] } }).activityHiddenTypes, ['catalog']);
  assert.deepEqual(configPatchFromConsoleJson({ title: 'T' }).activityHiddenTypes, [], 'removed from the repo: everything shows again');
  assert.equal(validate(CONSOLE_SCHEMA.properties.activity, { hiddenTypes: ['people'] }).length, 0);
  assert.ok(validate(CONSOLE_SCHEMA.properties.activity, { hiddenTypes: ['rollback'] }).length);
});

test('server: the panel, the changes count, the docs and a member’s agent all follow the hidden types', async () => {
  const srv = await startServer({ ...PROD_ENV, WATSONX_ENABLED: 'true' }, { iamService: fakeIamService() });
  const call = (email, path, { method = 'GET', body } = {}) => fetch(`${srv.baseUrl}${path}`, {
    method,
    headers: { Cookie: srv.cookieFor(email, email === ADMIN ? 'admin' : 'user'), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const keyFor = async (email) => {
    const r = await call(email, '/api/mcp-tokens', { method: 'POST', body: { label: `${email.split('@')[0]} agent`, ttlDays: 7 } });
    assert.ok(r.ok, `key for ${email}: ${r.status}`);
    return (await r.json()).token;
  };
  const mcpCall = async (token, name) => {
    const r = await fetch(`${srv.baseUrl}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { limit: 50 } } }) });
    return JSON.parse((await r.json()).result.content[0].text);
  };
  try {
    const myKey = await keyFor(ME);
    const adminKey = await keyFor(ADMIN);
    await call(ME, '/api/me/seen', { method: 'POST', body: { reason: 'active' } });
    await new Promise((r) => setTimeout(r, 5));
    await srv.store.appendAudit(others('team-member', 'Invited bo@corp.example as a Member'));
    await srv.store.appendAudit(others('edit', 'Add Object Storage to the team catalog'));
    await srv.store.appendAudit(others('edit', 'Update team notes'));
    await srv.store.appendAudit({ action: 'edit', actor: 'Me', actorEmail: ME, detail: 'Add My template to the team catalog' });
    await srv.store.appendAudit({ action: 'fleet-policy', actor: 'Deployment', detail: 'Applied fleet policy' });

    const panel = async (email) => (await call(email, '/api/activity')).json();
    const details = (list) => list.map((e) => e.detail.replace(/\[email hidden\]/, 'bo@corp.example'));
    const count = async () => (await (await call(ME, '/api/me/seen')).json()).newEvents;
    const before = await panel(ME);
    assert.equal(before.typesHidden, false);
    assert.equal(await count(), 3, 'three team changes; fleet policy is Admin-only everywhere');
    assert.ok(!details(before.entries).includes('Applied fleet policy'));
    const strip = (list) => details(list).filter((d) => !/MCP key/.test(d));
    assert.deepEqual(strip((await mcpCall(myKey, 'get_recent_activity')).entries), strip(before.entries), 'the agent reads what the person sees');

    const put = await call(ADMIN, '/api/config', { method: 'PUT', body: { activityHiddenTypes: ['catalog', 'agents', 'nope'] } });
    assert.equal(put.status, 200);
    assert.deepEqual((await srv.store.getConfig()).activityHiddenTypes, ['catalog', 'agents']);
    assert.equal((await call(ME, '/api/config', { method: 'PUT', body: { activityHiddenTypes: [] } })).status, 403, 'members can’t change it');

    const after = await panel(ME);
    assert.equal(after.typesHidden, true);
    assert.ok(!details(after.entries).includes('Add Object Storage to the team catalog'));
    assert.ok(details(after.entries).includes('Add My template to the team catalog'), 'my own change');
    assert.ok(details(after.entries).some((d) => /Created MCP key "user agent"/.test(d)), 'my own key');
    assert.ok(!details(after.entries).some((d) => /admin agent/.test(d)));
    assert.equal(await count(), 3, 'notes, my template and the settings change');
    const agent = await mcpCall(myKey, 'get_recent_activity');
    assert.match(agent.note, /hide some types/);
    assert.deepEqual(strip(agent.entries), strip(after.entries));
    assert.doesNotMatch(JSON.stringify(agent), /@corp\.example|tc_mcp_/);
    const docs = await (await call(ME, '/api/docs/WORKSPACE.md')).text();
    assert.match(docs, /My template/);
    assert.doesNotMatch(docs, /Object Storage to the team catalog|fleet policy/i);
    const keyDocs = await (await fetch(`${srv.baseUrl}/api/docs/WORKSPACE.md`, { headers: { Authorization: `Bearer ${myKey}` } })).text();
    assert.match(keyDocs, /My template/);
    assert.doesNotMatch(keyDocs, /Object Storage to the team catalog/);

    // Admins, and their agents, keep the full picture.
    const admin = await panel(ADMIN);
    assert.ok(details(admin.entries).includes('Add Object Storage to the team catalog'));
    assert.equal(admin.typesHidden, undefined);
    assert.ok(details((await mcpCall(adminKey, 'get_recent_activity')).entries).includes('Add Object Storage to the team catalog'));

    await srv.store.updateConfig({ activityAdminsOnly: true });
    assert.equal(await count(), 0);
    const off = await mcpCall(myKey, 'get_recent_activity');
    assert.equal(off.available, false);
    assert.deepEqual(off.entries, []);
    assert.doesNotMatch(await (await call(ME, '/api/docs/WORKSPACE.md')).text(), /My template/);
    assert.equal((await mcpCall(adminKey, 'get_recent_activity')).available, true);
  } finally {
    await srv.close();
  }
});

test('server: Catch me up without AI lists only what the member may see', async () => {
  const srv = await startServer({ ...PROD_ENV, WATSONX_ENABLED: 'false' }, { iamService: fakeIamService() });
  try {
    await srv.store.updateConfig({ activityHiddenTypes: ['people'] });
    await srv.store.appendAudit(others('team-member', 'Made bo an Admin'));
    await srv.store.appendAudit(others('edit', 'Update Activity visibility'));
    await srv.store.appendAudit(others('edit', 'Update team notes'));
    await srv.store.appendAudit({ action: 'deploy-config', actor: 'Deployment', detail: 'Applied deployment settings' });
    const r = await fetch(`${srv.baseUrl}/api/chat`, { method: 'POST', headers: { Cookie: srv.cookieFor(ME), 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: 'Catch me up', skill: 'catch-me-up' }) });
    assert.equal(r.status, 200);
    const { reply } = await r.json();
    assert.match(reply, /Update team notes/);
    assert.doesNotMatch(reply, /Activity visibility|deployment settings|an Admin/);
  } finally {
    await srv.close();
  }
});

test('fleet_policy locks activity.hiddenTypes', async () => {
  const FLEET_POLICY = JSON.stringify({ defaults: { 'activity.hiddenTypes': ['people'] }, locked: ['activity.hiddenTypes'] });
  const srv = await startServer({ ...PROD_ENV, FLEET_POLICY }, { iamService: fakeIamService() });
  try {
    await srv.fleetPolicyReady;
    const cfg = await srv.store.getConfig();
    assert.deepEqual(cfg.activityHiddenTypes, ['people']);
    assert.ok(cfg.fleetPolicy.lockedFields.includes('activityHiddenTypes'));
    await assert.rejects(srv.store.updateConfig({ activityHiddenTypes: [] }), (err) => err.statusCode === 403);
  } finally {
    await srv.close();
  }
});

test('Customize → Activity: the types sit under the switch with their lock; the panel has one quiet line for members', () => {
  const sec = appJs.slice(appJs.indexOf('function renderActivitySettingsSection('), appJs.indexOf('/** Customize → Style: reorder'));
  assert.match(sec, /ACTIVITY_TYPES\.map\(typeRow\)/);
  assert.match(sec, /activityTypeChoices\.set\(t\.id, input\.checked\)/, 'ticks go through the queue');
  assert.match(sec, /policyLocked\('activityHiddenTypes'\) \|\| repoReadOnly\(\)/);
  assert.match(sec, /policyLockBadge\('activityHiddenTypes'\)/);
  assert.equal(appJs.match(/tc-activity-hidden-note/g).length, 1);
});

test('Agent actions: every action once, in groups, with its select last and the lock under the text', () => {
  const locked = 'agents.actions.propose_skill';
  initAgentUi({ el: ui.el, ui, saveConfigPatch() {}, policyLocked: (f) => f === locked, policyLockBadge: (f) => ui.lockBadge(f === locked), repoReadOnly: () => false });
  const node = agentActionsSettings({ agents: { writeEnabled: true, actions: { propose_skill: 'approval' } } }, { settingsAccordion: (t, s, children) => ui.el('section', {}, children) });
  assert.deepEqual(AGENT_ACTION_GROUPS.flatMap(([, keys]) => keys).sort(), Object.keys(AGENT_ACTION_LABELS).sort());
  const rows = node.querySelectorAll('.tc-agent-mode');
  assert.equal(rows.length, Object.keys(AGENT_ACTION_LABELS).length);
  for (const row of rows) {
    assert.equal(row.children.length, 2, 'text and select only');
    assert.equal(row.children[1].tagName.toLowerCase(), 'select');
  }
  const skill = [...rows].find((r) => /Propose a team skill/.test(r.textContent));
  assert.match(skill.children[0].textContent, /^Propose a team skillAlways reviewedLocked by Platform Team$/);
  assert.equal(skill.children[1].hasAttribute('disabled'), true);
});

test('Agent cards: the same lines in the same order, the expiry once, no stray separators', () => {
  const card = ui.keyRow({ label: 'Laptop', client: ui.agentClientTag({ name: 'Cursor' }), tags: [ui.el('span', { class: 'tc-tag', text: 'Key' }), null], prefix: 'tc_mcp_ab…', meta: ['Ana', 'Read-only'], status: { text: 'Active 2h ago', tone: 'recent' }, expiry: { text: 'Expires in 6 days', warn: true } });
  assert.deepEqual([...card.children[0].children].map((n) => n.textContent), ['LaptopCursor', 'Key', 'Ana · Read-only', 'Active 2h ago', 'Expires in 6 daystc_mcp_ab…']);
  const oauth = ui.keyRow({ label: 'Claude Code', meta: 'Ana · Read-only', expiry: { text: 'Sign-in ends in 6 days' } });
  assert.deepEqual([...oauth.children[0].children].map((n) => n.textContent), ['Claude Code', 'Ana · Read-only', 'Sign-in ends in 6 days']);
});

test('Customize → AI names Style once, at the end', () => {
  const tab = appJs.slice(appJs.indexOf('function renderWorkspaceTab('), appJs.indexOf('    function renderPanel() {'));
  const code = tab.replace(/^\s*\/\/.*$/gm, '');
  assert.equal(code.match(/set in Style/g).length, 1);
  assert.equal(code.match(/'Open Style'/g).length, 1);
  assert.doesNotMatch(code, /Edit in Style/);
  assert.match(code, /connectAiRow, styleNote\);/);
});

test('hiding a type also hides rollbacks, repo entries and failed imports that name it, and anything that can’t be placed', () => {
  const hiddenBy = (type, action, detail) => {
    const entry = others(action, detail);
    assert.equal(memberActivity({ entries: [entry] }, ME, []).entries.length, 1, `shown by default: ${detail}`);
    assert.equal(memberActivity({ entries: [entry] }, ME, [type]).entries.length, 0, `${type} hidden: ${detail}`);
  };
  hiddenBy('skills', 'rollback', 'restored before "update the triage skill" (12/14/2026, 9:30:00 AM)');
  hiddenBy('skills', 'apply-failed', 'webhook: skills/triage/SKILL.md /name is required');
  hiddenBy('catalog', 'apply', 'webhook: "Workplane: add cos to the team catalog (by Ana (Platform))" by Ana (Platform)');
  hiddenBy('notes', 'export-pr', 'roll back to before "update team notes"');
  hiddenBy('people', 'rollback-pr', 'restore workplane/ to 1a2b3c4');
  hiddenBy('people', 'apply', 'webhook: "Quarterly tidy-up" by Ana');
  hiddenBy('people', 'something-new', 'A change nobody has mapped yet');
  assert.equal(typeShown(others('rollback', 'restored before "update apps" (12/14/2026)'), ['skills']), true, 'a placed one still shows');
});

test('MCP scope: with projects off, project changes stay out even when they never say "project"', () => {
  const entries = [
    others('project-owner', 'Changed the owner of web to Bo', { at: '2026-12-15T10:00:00Z' }),
    others('project-deploy', 'One click: web is live', { at: '2026-12-15T09:00:00Z' }),
    others('edit', 'Pin cos_bucket', { at: '2026-12-15T08:00:00Z' }),
    others('broadcast-post', 'Info: release notes are out', { at: '2026-12-15T07:00:00Z' }),
    others('edit', 'Update theme', { at: '2026-12-15T06:00:00Z' })
  ];
  const all = { projects: true, notes: true, skills: true, diagrams: true };
  assert.equal(activityForAgents(entries, { scope: all }).length, 5);
  assert.deepEqual(activityForAgents(entries, { scope: { ...all, projects: false } }).map((e) => e.action), ['broadcast-post', 'edit']);
});

test('keys nobody owns keep the team-wide changes, minus hidden types, and never count as the first Admin', async () => {
  const MCP_API_TOKEN = 'shared-agent-token-0123456789abcdef'; // pragma: allowlist secret
  const srv = await startServer({ ...PROD_ENV, MCP_API_TOKEN, ADMIN_EMAIL: ADMIN }, { iamService: fakeIamService() });
  const headers = { Authorization: `Bearer ${MCP_API_TOKEN}`, 'Content-Type': 'application/json', Accept: 'application/json' };
  const activity = async () => {
    const r = await fetch(`${srv.baseUrl}/mcp`, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_recent_activity', arguments: {} } }) });
    return JSON.parse((await r.json()).result.content[0].text);
  };
  const doc = async () => (await fetch(`${srv.baseUrl}/api/docs/WORKSPACE.md`, { headers })).text();
  try {
    assert.equal(srv.config.adminEmail, ADMIN);
    await srv.store.appendAudit({ action: 'edit', actor: 'Admin', actorEmail: ADMIN, detail: 'Add Object Storage to the team catalog' });
    await srv.store.appendAudit(others('edit', 'Update theme'));
    await srv.store.appendAudit(others('team-member', 'Invited Bo as a Member'));
    await srv.store.appendAudit({ action: 'deploy-config', actor: 'Deployment', detail: 'Applied title, apps' });
    const details = async () => (await activity()).entries.map((e) => e.detail);
    assert.deepEqual(await details(), ['Applied title, apps', 'Update theme', 'Add Object Storage to the team catalog'], 'what these keys read before hidden types existed');
    await srv.store.updateConfig({ activityHiddenTypes: ['catalog'] });
    assert.deepEqual(await details(), ['Applied title, apps', 'Update theme'], 'the first Admin’s change isn’t its own');
    const md = await doc();
    assert.match(md, /Update theme/);
    assert.doesNotMatch(md, /Object Storage to the team catalog/);
    await srv.store.updateConfig({ activityAdminsOnly: true, activityHiddenTypes: [] });
    assert.equal((await details()).length, 3, 'Admins only is about people');
    assert.match(await doc(), /Object Storage to the team catalog/);
  } finally {
    await srv.close();
  }
});
