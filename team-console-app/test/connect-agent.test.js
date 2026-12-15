import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';
import {
  AUTO_KEY_TTL_DAYS,
  autoKeyLabel,
  autoKeyRequest,
  claudeCodeCommand,
  clientAction,
  CONNECT_CLIENTS,
  connectionBaseline,
  cursorInstallUrl,
  findNewConnection,
  POLL_INTERVAL_MS,
  POLL_MAX_MS,
  shouldKeepPolling,
  vscodeInstallUrl
} from '../public/connectAgent.js';

const URL_ = 'https://workplane.example/mcp';
const read = (f) => fs.readFile(new URL(`../public/${f}`, import.meta.url), 'utf8');

test('Connect an agent: the picker clients, in order, with one action each', () => {
  assert.deepEqual(CONNECT_CLIENTS.map((c) => c.id), ['claude-code', 'cursor', 'vscode', 'bob', 'orchestrate', 'other']);
  assert.deepEqual(clientAction('claude-code', { mcpUrl: URL_ }), { kind: 'command', text: `claude mcp add --transport http workplane ${URL_}` });
  assert.equal(clientAction('cursor', { mcpUrl: URL_ }).label, 'Add to Cursor');
  assert.equal(clientAction('vscode', { mcpUrl: URL_ }).label, 'Add to VS Code');
  const bob = clientAction('bob', { mcpUrl: URL_ });
  assert.equal(bob.kind, 'json');
  assert.equal(bob.file, '.bob/mcp.json');
  assert.deepEqual(JSON.parse(bob.text), { mcpServers: { workplane: { type: 'streamable-http', url: URL_ } } }, 'IBM Bob: streamable HTTP, OAuth, no key');
  assert.doesNotMatch(bob.text, /token|Authorization|tc_mcp_/i);
  assert.deepEqual(clientAction('other', { mcpUrl: URL_ }), { kind: 'url', text: URL_ });
  assert.deepEqual(clientAction('orchestrate', { mcpUrl: URL_ }), { kind: 'key' });
  assert.deepEqual(clientAction('nope', { mcpUrl: URL_ }), { kind: 'url', text: URL_ }, 'unknown → Other');
  // Sign-in off: every client needs a key.
  for (const c of CONNECT_CLIENTS) assert.equal(clientAction(c.id, { mcpUrl: URL_, oauth: false }).kind, 'key');
});

test('Deep links: Cursor (base64 mcp.json entry) and VS Code (URL-encoded JSON) install links', () => {
  assert.equal(claudeCodeCommand(URL_), 'claude mcp add --transport http workplane https://workplane.example/mcp');
  const cursor = new URL(cursorInstallUrl(URL_));
  assert.equal(`${cursor.protocol}//${cursor.host}${cursor.pathname}`, 'cursor://anysphere.cursor-deeplink/mcp/install');
  assert.equal(cursor.searchParams.get('name'), 'workplane');
  assert.deepEqual(JSON.parse(Buffer.from(cursor.searchParams.get('config'), 'base64').toString()), { url: URL_ });
  const vs = vscodeInstallUrl(URL_);
  assert.ok(vs.startsWith('vscode:mcp/install?'));
  assert.deepEqual(JSON.parse(decodeURIComponent(vs.slice('vscode:mcp/install?'.length))), { name: 'workplane', type: 'http', url: URL_ });
});

test('Auto-generated keys: read-only, 7 days, labelled client + date; write only when asked and allowed', () => {
  const date = new Date('2026-12-14T10:00:00Z');
  assert.equal(autoKeyLabel('watsonx Orchestrate', date), 'watsonx Orchestrate · 14 Dec 2026');
  assert.equal(AUTO_KEY_TTL_DAYS, 7);
  assert.deepEqual(autoKeyRequest('CI', { date }), { label: 'CI · 14 Dec 2026', ttlDays: 7, access: 'read' });
  assert.equal(autoKeyRequest('CI', { date, write: true }).access, 'read', 'write needs Admin policy');
  assert.equal(autoKeyRequest('CI', { date, write: true, writeAllowed: true }).access, 'write');
  assert.equal(autoKeyRequest('CI', { date, replaceOldestUnused: true }).replaceOldestUnused, true);
});

test('Live status: a new sign-in or key use by this person since the panel opened; polling stops after 10 minutes', () => {
  const me = 'me@corp.example';
  const before = [
    { id: 'a', active: true, ownerEmail: me, lastUsedAt: '2026-12-14T09:00:00Z' },
    { id: 'b', active: true, ownerEmail: 'other@corp.example', lastUsedAt: null }
  ];
  const base = connectionBaseline(before, me);
  assert.deepEqual(base, { a: '2026-12-14T09:00:00Z' });
  assert.equal(findNewConnection(base, before, me), null);
  // Someone else's agent doesn't count; a new OAuth sign-in that hasn't called yet doesn't either.
  const later = [...before, { id: 'b2', active: true, ownerEmail: 'other@corp.example', lastUsedAt: '2026-12-14T10:00:00Z' }, { id: 'c', active: true, ownerEmail: me, source: 'oauth', lastUsedAt: null }];
  assert.equal(findNewConnection(base, later, me), null);
  later[3] = { ...later[3], lastUsedAt: '2026-12-14T10:01:00Z', clientName: 'Claude Code' };
  assert.equal(findNewConnection(base, later, 'ME@corp.example').id, 'c');
  // A key used again counts too.
  assert.equal(findNewConnection(base, [{ ...before[0], lastUsedAt: '2026-12-14T10:05:00Z' }], me).id, 'a');
  assert.equal(POLL_INTERVAL_MS, 3000);
  assert.equal(POLL_MAX_MS, 600000);
  assert.equal(shouldKeepPolling({ startedAt: 0, now: 599999 }), true);
  assert.equal(shouldKeepPolling({ startedAt: 0, now: 600000 }), false);
  assert.equal(shouldKeepPolling({ startedAt: 0, now: 1, open: false }), false);
  assert.equal(shouldKeepPolling({ startedAt: 0, now: 1, connected: true }), false);
});

test('Key caps: at the cap the error offers the oldest unused key; replaceOldestUnused swaps it and audits', async () => {
  const USER = 'user@corp.example';
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService({ resolveMembership: async () => 'user' }) });
  const call = (body, method = 'POST', path = '/api/mcp-tokens') =>
    fetch(`${srv.baseUrl}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor(USER, 'user') }, ...(body ? { body: JSON.stringify(body) } : {}) });
  try {
    const first = await (await call(autoKeyRequest('MCP client'))).json();
    await (await call(autoKeyRequest('CI'))).json();
    const capped = await call(autoKeyRequest('watsonx Orchestrate'));
    assert.equal(capped.status, 400);
    const err = await capped.json();
    assert.equal(err.code, 'key_cap');
    assert.deepEqual(err.replace, { id: first.record.id, label: first.record.label });
    const res = await call(autoKeyRequest('watsonx Orchestrate', { replaceOldestUnused: true }));
    assert.equal(res.status, 201);
    const made = await res.json();
    assert.equal(made.replaced.id, first.record.id);
    assert.equal(made.record.access, 'read');
    assert.equal(Math.round((Date.parse(made.record.expiresAt) - Date.parse(made.record.createdAt)) / 86400000), 7);
    const active = (await (await call(null, 'GET')).json()).tokens.filter((t) => t.active).map((t) => t.id);
    assert.ok(!active.includes(first.record.id));
    assert.equal(active.length, 2);
    const audit = (await srv.store.getAuditLog(10)).map((e) => `${e.action}: ${e.detail}`);
    assert.ok(audit.some((a) => /^mcp-token-revoke: Replaced unused MCP key/.test(a)), audit.join('\n'));
  } finally {
    await srv.close();
  }
});

test('UI: one path, status polling, keys behind Other ways to connect, profile header not repeated', async () => {
  const app = await read('app.js');
  const fn = app.slice(app.indexOf('async function renderConnectTab('), app.indexOf('/*\n * Work with AI → Access'));
  assert.match(fn, /text: 'How do you want to connect\?'/);
  assert.match(fn, /clientAction\(id, \{ mcpUrl, oauth \}\)/);
  assert.match(fn, /connectSteps\(clientNameOf\(current\), n, \{ usedAgo \}\)/);
  assert.match(fn, /setStep\(current, 3, formatRelativeTime\(hit\.lastUsedAt\)\)/);
  assert.match(fn, /Try: ask your agent what needs attention in Workplane\./);
  assert.match(fn, /setTimeout\(\(\) => poll\(baseline, startedAt\), POLL_INTERVAL_MS\)/);
  assert.doesNotMatch(fn, /'Other ways to connect'/, 'every way is in the one picker');
  assert.match(fn, /err\.code === 'key_cap'/);
  assert.doesNotMatch(fn, /collapsiblePrompt\(/, 'no big prompt block');
  // Deep links that other screens use keep working.
  assert.match(app, /const WAI_DEEP_LINKS = \{ skills: 'skills', team: 'skills', starter: 'skills', connect: 'connect', access: 'access', connected: 'access', keys: 'access', tokens: 'access' \}/);
  // A new connection points to Access; key ways (Orchestrate, CI, no sign-in) are in the same picker.
  assert.match(fn, /text: 'See it in Access', onClick: onSeeAccess/);
  assert.match(app, /\{ id: 'ci', name: 'CI \/ scripts' \}/);
  assert.match(fn, /Agent Kit \(skills and docs as files\)/);
  assert.match(fn, /a\.kind === 'json'[\s\S]*ui\.codeBlock\(a\.text\)[\s\S]*Save it as \$\{a\.file\} in your project/);
  // Profile: name and email only in the drawer header (the avatar joins them there, see a11y.test.js).
  const prof = app.slice(app.indexOf('function openProfileDrawer('), app.indexOf('function openEditShortcutsDrawer('));
  assert.match(prof, /openDrawer\('profile', user\.name \|\| 'Your profile', user\.email \|\| ''/);
  assert.doesNotMatch(prof, /text: user\.name|text: user\.email/);
});

test('Copy and links: copy icon inside the grey box, always shown, pointer cursor; Markdown links have no ↗', async () => {
  const [comp, css, app] = await Promise.all([read('components.js'), read('styles.css'), read('app.js')]);
  assert.match(comp, /export function copyField\(/);
  assert.match(comp, /tc-code-block\$\{multi \? ' is-multiline' : ''\}/);
  assert.doesNotMatch(css, /cursor: copy/);
  assert.match(css, /\.tc-code-inline-copy \{ cursor: pointer;/);
  assert.match(css, /\.tc-code-copy \{ position: absolute; top: 50%; right: 0;[^}]*min-width: 44px; min-height: 44px;/);
  assert.match(css, /\.tc-code-block \.tc-md-code \{ margin: 0; padding-right: 3rem; \}/);
  assert.doesNotMatch(css, /\.tc-code-copy \{ opacity: 0/, 'always visible');
  assert.doesNotMatch(app, /createExternalLink\(lm\[2\], `\$\{lm\[1\]\} ↗`\)/);
  assert.equal((app.match(/opens in (a )?new tab\)'/g) || []).length, 1, 'the new-tab hint is added once, in createExternalLink');
});

test('Starter sets: each use case the app icons open is a real filter chip', async () => {
  const app = await read('app.js');
  const labels = app.slice(app.indexOf('const APP_CATEGORY_LABELS = {'), app.indexOf('};', app.indexOf('const APP_CATEGORY_LABELS = {')));
  const block = app.slice(app.indexOf('const APP_STARTER_SETS = ['), app.indexOf('function starterSets('));
  const cats = [...block.matchAll(/category: '([^']+)'/g)].map((m) => m[1]);
  assert.equal(cats.length, (block.match(/\{ id: '/g) || []).length, 'every set has a category');
  for (const c of cats) assert.ok(labels.includes(`${c.includes('-') ? `'${c}'` : c}:`), c);
});

test('Consistency guards: copyable values use ui.copyField / ui.copyButton, not hand-rolled Copy buttons', async () => {
  const app = await read('app.js');
  assert.doesNotMatch(app, /text: 'Copy', onClick: \(e\) => copyText\(/, 'a value with its own Copy button is ui.copyField');
  assert.doesNotMatch(app, /text: 'Copy',\n\s*onClick: \(e\) => copyText\(/);
  assert.match(app, /ui\.copyField\(webhook\.url \|\| '', \{ ariaLabel: 'Copy webhook URL' \}\)/);
  assert.match(app, /ui\.copyField\(cmd, \{ ariaLabel: `Copy \$\{label\}` \}\)/);
});

test('Members add apps with a "Show on my Home" toggle (aria-pressed), never "pin"', async () => {
  const [app, empty] = await Promise.all([read('app.js'), read('emptyStates.js')]);
  assert.match(app, /'aria-pressed': String\(onHome\),\n\s*'aria-label': onHome \? `Remove \$\{appItem\.name\} from my apps` : `Add \$\{appItem\.name\} to my apps`/);
  assert.match(app, /text: onHome \? 'On my Home' : 'Show on my Home'/);
  // Member-facing copy: no "pin" wording (Admin copy about project outputs may keep it).
  for (const t of ["'Pin to Home'", "'Pinned'", "'Pin'", 'Pin apps to show them', 'Pin Available ones', 'Pin available direct']) assert.ok(!app.includes(t), t);
  assert.doesNotMatch(empty, /pinned to Home|to pin the ones/);
});

test('Catalog tiles: one primary action, quiet tags, a ⋯ menu; one click deploy confirms with the defaults; flavor labels drop pricing', async () => {
  const app = await read('app.js');
  const card = app.slice(app.indexOf('    function daCard(item) {'), app.indexOf("    searchIn.addEventListener('input'"));
  assert.match(card, /text: 'Deploy'/);
  assert.match(card, /text: 'Configure & launch'/);
  assert.match(card, /ui\.overflowMenu\(\{/);
  assert.match(card, /text: 'Open in IBM Cloud catalog ↗', href: item\.consoleUrl/);
  assert.match(card, /text: 'Allow self-destruct timer', checked: Boolean\(item\.ephemeral\)/);
  assert.match(card, /text: 'Remove from team catalog', danger: true, confirmText: 'Click again to remove'/);
  assert.doesNotMatch(card, /tc-tag-green|tc-tag-blue|tc-tag-purple/, 'no colour-coded tags that look like buttons');
  const deploy = app.slice(app.indexOf('    function oneClickPayload(item) {'), app.indexOf('    function daCard(item) {'));
  assert.match(deploy, /inputs: \{\}/, 'defaults only');
  assert.match(deploy, /text: 'Change settings'/);
  assert.match(deploy, /label: 'Open project'/);
  assert.match(app, /text: 'Import a project'/);
  // The flavor clean-up, on the client and in the stored config (older entries too).
  const clean = app.slice(app.indexOf('function cleanFlavorLabel('), app.indexOf('function safeExternalUrl('));
  const fn = new Function(`${clean}; return cleanFlavorLabel;`)();
  assert.equal(fn('Quickstart ($0)'), 'Quickstart');
  assert.equal(fn('Standard (paid)'), 'Standard');
  assert.equal(fn('Full'), 'Full');
  const ui = await import('../public/components.js');
  assert.equal(typeof ui.overflowMenu, 'function');
});

test('Stored team catalog flavors lose their pricing on read and on save', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    await srv.store.updateConfig({ teamCatalogDAs: [{ id: 'x', name: 'x', label: 'X', flavor: 'Quickstart ($0)', consoleUrl: 'https://cloud.ibm.com/catalog/x' }] });
    assert.equal((await srv.store.getConfig()).teamCatalogDAs[0].flavor, 'Quickstart');
  } finally {
    await srv.close();
  }
});

test('Connect steps: ready → waiting → connected only on a real call from that client', async () => {
  const { connectSteps, clientConnection } = await import('../public/connectAgent.js');
  const states = (n) => connectSteps('watsonx Orchestrate', n).map((s) => s.state);
  assert.deepEqual(states(1), ['current', 'todo', 'todo']);
  assert.deepEqual(states(2), ['done', 'current', 'todo']);
  assert.deepEqual(states(3), ['done', 'done', 'done']);
  assert.equal(connectSteps('watsonx Orchestrate', 2)[1].label, 'Waiting for watsonx Orchestrate');
  assert.match(connectSteps('Cursor', 3, { usedAgo: '2 min ago' })[2].label, /Connected — Cursor used Workplane 2 min ago/);
  assert.ok(!connectSteps('X', 1).some((s) => /connected/i.test(s.label) && s.state !== 'todo'));
  const me = 'ana@workplane.example';
  const tokens = [
    { id: 'k1', active: true, ownerEmail: me, lastUsedAt: '' },
    { id: 'o1', active: true, ownerEmail: me, source: 'oauth', clientName: 'Cursor', lastUsedAt: '2026-12-14T10:00:00Z' },
    { id: 'k2', active: true, ownerEmail: 'other@workplane.example', lastUsedAt: '2026-12-14T11:00:00Z' }
  ];
  assert.equal(clientConnection(tokens, me, { tokenIds: ['k1'] }), null, 'an unused key is not connected');
  assert.equal(clientConnection(tokens, me, { tokenIds: ['k2'] }), null, "someone else's key never counts");
  assert.equal(clientConnection(tokens, me, { matches: (t) => t.clientName === 'Cursor' })?.id, 'o1');
  tokens[0].lastUsedAt = '2026-12-14T12:00:00Z';
  assert.equal(clientConnection(tokens, me, { tokenIds: ['k1'] })?.id, 'k1');
  const app = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.ok(!/r\.ok\s*\?\s*`Connected/.test(app), 'the self-test never says connected');
  assert.match(app, /Workplane is reachable — now finish in/);
});
