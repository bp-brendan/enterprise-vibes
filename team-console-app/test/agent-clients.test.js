import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { AGENT_CLIENTS, agentClientFor, agentClientId, normalizeClientName, PICKER_CLIENTS } from '../public/agentClients.js';

// clientInfo.name (MCP initialize), OAuth client_name and key labels → the agent product shown in the UI.

test('normalizes clientInfo.name and OAuth client_name spellings to one client id', () => {
  const cases = {
    'claude-code': ['claude-code', 'Claude Code', 'claude_code', 'Claude-Code/2.1.0', 'claudecode'],
    claude: ['claude-ai', 'Claude', 'Claude Desktop'],
    cursor: ['cursor', 'Cursor', 'cursor-vscode', 'Cursor (anysphere)'],
    vscode: ['vscode', 'Visual Studio Code', 'VS Code', 'Visual Studio Code - Insiders', 'code-oss'],
    copilot: ['GitHub Copilot', 'copilot-cli', 'github-copilot'],
    codex: ['codex', 'codex-mcp-client', 'Codex CLI'],
    bob: ['IBM Bob', 'bob', 'IBM Bob on my laptop'],
    orchestrate: ['watsonx Orchestrate', 'watsonx Orchestrate (deploy)', 'watsonx Orchestrate (write)', 'wxo-agent']
  };
  for (const [id, names] of Object.entries(cases)) for (const n of names) assert.equal(agentClientId(n), id, n);
  for (const n of ['', 'mcp', 'my script', 'workplane-connection-test', 'bobcat', 'precursor', 'decode']) assert.equal(agentClientId(n), '', n);
  assert.equal(normalizeClientName('Claude-Code/1.2'), 'claude code 1 2');
});

test('agentClientFor: first known name wins; unknown clients keep their own name in text; "mcp" is never shown', () => {
  assert.equal(agentClientFor('claude-code', 'Cursor').id, 'claude-code');
  assert.equal(agentClientFor('', 'Cursor', 'my key').id, 'cursor');
  assert.equal(agentClientFor('mcp', '', 'IBM Bob on my laptop').name, 'IBM Bob');
  const other = agentClientFor('mcp', 'Acme Agent');
  assert.equal(other.id, 'other');
  assert.equal(other.name, 'Acme Agent');
  assert.equal(agentClientFor('mcp').name, 'Other MCP client');
  assert.equal(agentClientFor(null, undefined).id, 'other');
});

test('no vendor marks ship: every client is a Carbon icon plus its product name, and the review is recorded', async () => {
  for (const c of AGENT_CLIENTS) {
    assert.equal(c.mark, null, `${c.id}: no vendor mark without written approval`);
    assert.ok(c.name && c.icon, c.id);
  }
  for (const id of PICKER_CLIENTS) assert.ok(AGENT_CLIENTS.some((c) => c.id === id), id);
  assert.equal(AGENT_CLIENTS.find((c) => c.id === 'vscode').name, 'Visual Studio Code');
  const notice = await fs.readFile(new URL('../public/icons/NOTICE.md', import.meta.url), 'utf8');
  for (const url of ['anthropic.com/legal/trademark-guidelines', 'cursor.com/brand', 'openai.com/brand', 'brand.github.com', 'code.visualstudio.com/brand']) assert.ok(notice.includes(url), url);
  const icons = await fs.readFile(new URL('../public/icons.js', import.meta.url), 'utf8');
  assert.match(icons, /terminal: `<svg/);
  assert.match(icons, /code: `<svg/);
});

test('UI: the client shows in the picker, Connected agents, MCP keys and Activity', async () => {
  const app = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const actions = await fs.readFile(new URL('../public/agentActions.js', import.meta.url), 'utf8');
  assert.match(app, /ui\.filterChips\(\{ label: 'Sign in \(recommended\)'/);
  assert.match(app, /label: 'Use a key',/);
  assert.match(app, /agentClientFor\(t\.lastClientName, t\.clientName, t\.label\)/);
  assert.match(app, /agentClientTag\(agentClientFor\(g\.calls\[0\]\?\.clientName, g\.calls\[0\]\?\.tokenLabel\)/, 'Activity: the folded agent row shows its client');
  assert.match(actions, /h\.agentClientFor\(agent\.clientName, agent\.label\)/);
});

test('UI: Connect shows three accordion sections (Sign in open) and deep links preselect a client', async () => {
  const app = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /groupBlock\('Sign in \(recommended\)', [^)]*signInGroup, true\)/);
  assert.match(app, /ui\.collapsibleSection\(\{\s*title: 'Prefer files\?'/);
  assert.match(app, /block\.setOpen\?\.\(true\)/, 'picking a client opens its section');
  assert.match(app, /initialTab\.startsWith\('connect:'\)/);
  assert.doesNotMatch(app, /tc-connect-group is-/, 'tinted bands removed');
});
