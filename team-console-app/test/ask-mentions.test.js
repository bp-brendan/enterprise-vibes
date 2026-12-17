// "@" mentions in Ask: the shared typeahead (grid combobox with row actions), server-side lookup that respects what
// the person can see (people by name and role only), and the page's token and chip rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { installDom } from './dom-shim.js';
import { cleanMentions, resolveMentions, MAX_MENTIONS } from '../src/mentions.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const doc = installDom();
const ui = await import('../public/components.js');
const appJs = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const key = (node, k, extra = {}) => node.dispatchEvent(Object.assign(new Event('keydown', { bubbles: true }), { key: k, stopImmediatePropagation() {}, ...extra }));

function setup({ withActions = true } = {}) {
  const host = ui.el('div');
  const input = ui.el('input', { type: 'text' });
  host.appendChild(input);
  doc.body.appendChild(host);
  const picked = [];
  const acted = [];
  const ran = [];
  const ta = ui.typeahead({ input, host, withActions, label: 'Mentions', onPick: (it) => picked.push(it.text), onAction: (it) => acted.push(it.text) });
  const items = [
    { text: 'dev-sandbox-vpc', secondary: 'us-south', action: { label: 'Details', run: (it) => ran.push(`details:${it.text}`) } },
    { text: 'gateway_url', tag: 'team-ai-gateway', action: { label: 'Copy', run: (it) => ran.push(`copy:${it.text}`) } }
  ];
  ta.update([{ label: 'Projects', items: [items[0]] }, { label: 'Outputs', items: [items[1]] }]);
  return { ta, input, host, picked, acted, ran };
}

test('typeahead (grid): combobox ARIA, groups, row action buttons with names; Enter picks', () => {
  const { ta, input, picked, ran } = setup();
  assert.equal(input.getAttribute('role'), 'combobox');
  assert.equal(input.getAttribute('aria-haspopup'), 'grid');
  assert.equal(input.getAttribute('aria-expanded'), 'true');
  assert.equal(ta.list.getAttribute('role'), 'grid');
  assert.equal(ta.list.querySelectorAll('[role="rowgroup"]').length, 2);
  const cells = ta.list.querySelectorAll('[data-ta-item]');
  assert.equal(cells[0].getAttribute('role'), 'gridcell');
  assert.equal(input.getAttribute('aria-activedescendant'), cells[0].id);
  const btn = ta.list.querySelector('.tc-typeahead-action');
  assert.equal(btn.getAttribute('aria-label'), 'Details dev-sandbox-vpc');
  assert.equal(cells[0].getAttribute('aria-describedby'), btn.id, 'the cell is described by its action');
  key(input, 'ArrowDown');
  assert.equal(input.getAttribute('aria-activedescendant'), cells[1].id);
  key(input, 'Enter');
  assert.deepEqual(picked, ['gateway_url']);
  assert.deepEqual(ran, []);
  assert.ok(ta.element.hidden);
});

test('typeahead (grid): Tab or Right arrow reaches the row action; Shift+Tab or Left goes back; Up/Down return', () => {
  const { ta, input } = setup();
  key(input, 'Tab');
  const btns = ta.list.querySelectorAll('.tc-typeahead-action');
  assert.equal(doc.activeElement, btns[0]);
  key(btns[0], 'Tab', { shiftKey: true });
  assert.equal(doc.activeElement, input);
  key(input, 'ArrowRight');
  assert.equal(doc.activeElement, btns[0]);
  key(btns[0], 'ArrowLeft');
  assert.equal(doc.activeElement, input);
  key(input, 'ArrowRight');
  key(btns[0], 'ArrowDown');
  assert.equal(doc.activeElement, input);
  assert.equal(input.getAttribute('aria-activedescendant'), ta.list.querySelectorAll('[data-ta-item]')[1].id);
});

test('typeahead (grid): clicking (or pressing) the row action runs it without picking the row', () => {
  const { ta, picked, acted, ran } = setup();
  ta.list.querySelectorAll('.tc-typeahead-action')[1].click();
  assert.deepEqual(ran, ['copy:gateway_url']);
  assert.deepEqual(acted, ['gateway_url']);
  assert.deepEqual(picked, [], 'no mention inserted');
  assert.ok(ta.element.hidden);
});

test('typeahead (listbox, the "/" skills): options, Tab picks, rows keep their height', async () => {
  const { ta, input, picked } = setup({ withActions: false });
  assert.equal(ta.list.getAttribute('role'), 'listbox');
  assert.equal(ta.list.querySelectorAll('[role="option"]').length, 2);
  assert.equal(ta.list.querySelector('button'), null, 'no controls inside options');
  key(input, 'Tab');
  assert.deepEqual(picked, ['dev-sandbox-vpc']);
  const css = await fs.readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.tc-popover-surface > \*, \[role="listbox"\] > \[role="option"\], \[role="menu"\] > \* \{ flex-shrink: 0; \}/);
  assert.match(appJs, /function attachSkillPicker\(input, onRun, onCard = null\) \{[\s\S]{0,400}ui\.typeahead\(/, 'the "/" list uses the shared typeahead');
});

/* ---------- Server ---------- */

const CTX = {
  consoleConfig: {
    apps: [{ id: 'grafana', name: 'Grafana', url: 'https://grafana.workplane.example', visibility: 'included' }, { id: 'secret-app', name: 'Hidden', url: 'https://x.example', visibility: 'excluded' }],
    shortcuts: [{ id: 'iam', label: 'Access groups', url: 'https://cloud.ibm.com/iam/groups' }, { id: 'billing', label: 'Billing', url: 'https://cloud.ibm.com/billing', adminOnly: true }]
  },
  projects: [{ id: 'p1', name: 'dev-sandbox-vpc', region: 'us-south', statusLabel: 'Deployed', outputs: [{ key: 'gateway_url', value: 'https://gw.workplane.example', sensitive: false }, { key: 'db_password', value: 'hunter2hunter2', sensitive: true }] }], // pragma: allowlist secret
  skills: [{ name: 'what-needs-attention', summary: 'Triage' }, { name: 'admin-only', visibility: 'admin' }],
  catalog: { privateOfferings: [{ id: 'vpc', label: 'VPC Landing Zone', shortDescription: 'A secure VPC' }] }
};
const MEMBERS = [{ email: 'maya@workplane.example', name: 'Maya Lopez', role: 'admin' }];

test('mentions: resolved from what the person can see; people by name and role, never email; sensitive outputs never', () => {
  const list = cleanMentions([
    { type: 'project', id: 'p1', label: 'dev-sandbox-vpc' },
    { type: 'output', id: 'p1:gateway_url', label: 'gateway_url' },
    { type: 'output', id: 'p1:db_password', label: 'db_password' },
    { type: 'app', id: 'grafana', label: 'Grafana' },
    { type: 'app', id: 'secret-app', label: 'Hidden' },
    { type: 'person', id: 'maya@workplane.example', label: 'Maya-Lopez' },
    { type: 'shortcut', id: 'billing', label: 'Billing' },
    { type: 'catalog', id: 'vpc', label: 'VPC' },
    { type: 'bogus', id: 'x' }
  ]);
  assert.equal(list.length, 8, 'unknown types dropped');
  const member = resolveMentions(list, { ctx: CTX, members: MEMBERS, admin: false });
  assert.deepEqual(member.resolved.map((r) => r.type), ['project', 'output', 'app', 'person', 'catalog']);
  assert.match(member.block, /Project dev-sandbox-vpc: us-south, Deployed/);
  assert.match(member.block, /Output gateway_url of project dev-sandbox-vpc: https:\/\/gw\.workplane\.example/);
  assert.match(member.block, /Teammate Maya Lopez \(Admin in this Workplane\)/);
  assert.ok(!member.block.includes('@workplane.example') || !member.block.includes('maya@'), 'no email');
  assert.ok(!member.block.includes('maya@workplane.example'));
  assert.ok(!member.block.includes('hunter2'), 'sensitive output never added');
  assert.ok(!member.block.includes('Hidden') && !member.block.includes('Billing'), 'hidden app and admin-only shortcut skipped for members');
  const admin = resolveMentions(list, { ctx: CTX, members: MEMBERS, admin: true });
  assert.ok(admin.block.includes('Billing') && admin.block.includes('Hidden'));
  assert.equal(cleanMentions(Array.from({ length: 20 }, (_, i) => ({ type: 'app', id: `a${i}` }))).length, MAX_MENTIONS);
  assert.throws(() => cleanMentions('x'), /list/);
  assert.equal(resolveMentions([], { ctx: CTX }).block, '');
});

test('Ask with mentions: details added for that question and listed back', async () => {
  const srv = await startServer({ ...PROD_ENV, WATSONX_MOCK: 'true' }, { iamService: fakeIamService({ listTeam: async () => ({ members: MEMBERS }) }) });
  try {
    const res = await fetch(`${srv.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { Cookie: srv.cookieFor('user@corp.example', 'user'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'What does @Maya-Lopez own?', mentions: [{ type: 'person', id: 'maya@workplane.example', label: 'Maya-Lopez' }, { type: 'app', id: 'nope', label: 'x' }] })
    });
    const data = await res.json();
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.deepEqual(data.mentions, [{ type: 'person', label: 'Maya Lopez' }]);
  } finally {
    await srv.close();
  }
});

/* ---------- Page rules ---------- */

test('"@" covers projects, outputs, apps, people, shortcuts and catalog (skills stay under "/"), from loaded state only', () => {
  assert.match(appJs, /const MENTION_GROUPS = \['Projects', 'Outputs', 'Apps', 'People', 'Shortcuts', 'Team catalog'\];/);
  const items = appJs.slice(appJs.indexOf('function mentionItems('), appJs.indexOf('const MENTION_GROUPS'));
  assert.ok(!/api\(|fetch\(/.test(items), 'no lookups while typing');
  assert.match(items, /!o\.sensitive/, 'sensitive outputs never listed');
  assert.ok(!/group: 'Skills'/.test(items));
});

test('mentions are atomic: select on first Backspace, delete on second, arrows jump, edits over a mention remove it whole', () => {
  const tray = appJs.slice(appJs.indexOf('function createMentionTray('), appJs.indexOf('/** Ask attachments are on:'));
  assert.match(tray, /e\.key === 'Backspace' \? all\.find\(\(x\) => x\.end === a\) : all\.find\(\(x\) => x\.start === a\)/);
  assert.match(tray, /if \(sp\) \{ e\.preventDefault\(\); select\(sp\); \}/);
  assert.match(tray, /if \(exact\) \{ e\.preventDefault\(\); replaceSelection\(''\); return; \}/);
  assert.match(tray, /const to = e\.key === 'ArrowLeft' \? sp\.start : sp\.end;/);
  assert.match(tray, /addEventListener\('beforeinput'/);
  assert.match(tray, /ui\.announce\(`@\$\{sp\.m\.label\} selected\. Press again to remove it\.`\)/);
});

test('chips: in the box a menu (action + Remove, Escape closes); in sent questions the action runs; Copy confirms near Ask', () => {
  const chip = appJs.slice(appJs.indexOf('function mentionChip('), appJs.indexOf('function createMentionTray('));
  assert.match(chip, /const activate = inBox \? openMenu : run;/);
  assert.match(chip, /role: 'menu'/);
  assert.match(chip, /if \(e\.key === 'Escape'\)/);
  assert.match(chip, /e\.pointerType !== 'touch'/, 'long-press on touch');
  assert.match(appJs, /const MENTION_CHIP_ACTION = \{ project: 'Open details', output: 'Copy value', app: 'Open app', person: 'View', shortcut: 'Open', catalog: 'Open' \};/);
  assert.match(appJs, /status\.textContent = text;/, 'Copied <name> next to the Ask box');
  const c = ui.fileChip({ name: '@grafana', onActivate: () => {}, activateLabel: '@grafana, app: open app', onRemove: () => {} });
  const [main, x] = c.querySelectorAll('button');
  assert.equal(main.getAttribute('aria-label'), '@grafana, app: open app');
  assert.equal(x.getAttribute('aria-label'), 'Remove @grafana');
});
