import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const PUBLIC = new URL('../public/', import.meta.url);
const read = (name) => fs.readFile(new URL(name, PUBLIC), 'utf8');
// The browser scripts attach to `self`; run them the same way here.
async function load(name, key) {
  const self = {};
  vm.runInNewContext(await read(name), { self });
  // Results come from another realm: copy them into this one so deepEqual compares values only.
  const api = self[key];
  return Object.fromEntries(Object.entries(api).map(([k, v]) => [k, typeof v === 'function' ? (...args) => JSON.parse(JSON.stringify(v(...args))) : v]));
}

test('header layout: lowest-priority actions overflow first', async () => {
  const { overflowItems } = await load('header-layout.js', 'HeaderLayout');
  const items = [
    { id: 'upload', width: 48 }, { id: 'code', width: 48 }, { id: 'ai', width: 48 },
    { id: 'share', width: 48 }, { id: 'open', width: 48 }
  ];
  assert.deepEqual(overflowItems(items, 1000), []);
  assert.deepEqual(overflowItems(items, 240), []);
  assert.deepEqual(overflowItems(items, 239), ['open']);
  assert.deepEqual(overflowItems(items, 150), ['share', 'open']);
  assert.deepEqual(overflowItems(items, 47), ['upload', 'code', 'ai', 'share', 'open']);
  assert.deepEqual(overflowItems(items, 0), ['upload', 'code', 'ai', 'share', 'open']);
  // Uneven widths: still strictly from the end, never skipping a wide item to keep a later one.
  assert.deepEqual(overflowItems([{ id: 'a', width: 50 }, { id: 'b', width: 200 }, { id: 'c', width: 10 }], 255), ['c']);
  assert.deepEqual(overflowItems([{ id: 'a', width: 50 }, { id: 'b', width: 200 }, { id: 'c', width: 10 }], 200), ['b', 'c']);
});

test('header layout: every label drops to an icon before anything overflows', async () => {
  const { planActions } = await load('header-layout.js', 'HeaderLayout');
  const items = [
    { id: 'upload', full: 97, compact: 48 }, { id: 'code', full: 86, compact: 48 },
    { id: 'ai', full: 112, compact: 48 }, { id: 'share', full: 144, compact: 48 }, { id: 'open', full: 48, compact: 48 }
  ];
  assert.deepEqual(planActions(items, 500), { compact: false, overflow: [] });
  assert.deepEqual(planActions(items, 487), { compact: false, overflow: [] });
  assert.deepEqual(planActions(items, 486), { compact: true, overflow: [] });
  assert.deepEqual(planActions(items, 200), { compact: true, overflow: ['open'] });
  assert.deepEqual(planActions(items, 100), { compact: true, overflow: ['ai', 'share', 'open'] });
  assert.deepEqual(planActions(items, 0), { compact: true, overflow: ['upload', 'code', 'ai', 'share', 'open'] });
});

test('header layout: the stored drag order wins and new actions keep their default slot', async () => {
  const { mergeOrder } = await load('header-layout.js', 'HeaderLayout');
  const defaults = ['upload', 'code', 'ai', 'share', 'people', 'open'];
  assert.deepEqual(mergeOrder(null, defaults), defaults);
  assert.deepEqual(mergeOrder(['share', 'upload', 'code', 'ai', 'people'], defaults), ['share', 'upload', 'code', 'ai', 'people', 'open']);
  assert.deepEqual(mergeOrder(['ai', 'gone', 'ai'], defaults), ['upload', 'code', 'ai', 'share', 'people', 'open']);
  // An order saved by an earlier version may name buttons that are gone or now live in ⋮.
  assert.deepEqual(mergeOrder(['open', 'code', 'share', 'upload', 'ai', 'people'], ['ai', 'history', 'people', 'open']), ['open', 'history', 'ai', 'people']);
  assert.deepEqual(mergeOrder(['open', 'ai'], defaults), ['upload', 'code', 'open', 'share', 'people', 'ai'], 'stored relative order kept');
});

test('AI tokens: what is left is never rounded to a misleading 100% or 0%', async () => {
  const { describe } = await load('token-meter.js', 'TokenMeter');
  const at = (used, extra = {}) => describe({ used, limit: 300000, month: '2026-12', ...extra });
  const brief = (m) => [m.left, m.tone, m.usedUp];
  assert.deepEqual(brief(at(0)), ['100%', 'green', false]);
  assert.deepEqual(brief(at(1)), ['99%', 'green', false]);
  assert.deepEqual(brief(at(6430)), ['98%', 'green', false]);
  assert.deepEqual(brief(at(209999)), ['30%', 'green', false]);
  assert.deepEqual(brief(at(210000)), ['30%', 'yellow', false]);
  assert.deepEqual(brief(at(285000)), ['5%', 'red', false]);
  assert.deepEqual(brief(at(299999)), ['under 1%', 'red', false]);
  assert.deepEqual(brief(at(300000)), ['0%', 'red', true]);
  assert.deepEqual(brief(at(310000)), ['0%', 'red', true]);
  assert.deepEqual(brief(at(500, { blocked: true })), ['0%', 'red', true], 'other apps used the account’s allowance');
  assert.equal(at(6430).numbers, '6,430 of 300,000 used this month');
  assert.equal(at(6430).resets, '2027-01-01', 'midnight UTC on the 1st, like the server’s count');
  assert.equal(describe({ month: '2026-02' }).resets, '2026-03-01');
  assert.deepEqual([at(0), at(220000), at(290000), at(300000)].map((m) => m.status), ['Plenty left', 'Running low', 'Almost used up', 'Used up']);
});

test('Agent Connect: one prompt with the MCP URL and the key exactly once', async () => {
  const { buildAgentPrompt, defaultKeyName, DEFAULT_TTL_DAYS } = await load('agent-prompt.js', 'AgentPrompt');
  const token = 'ev_agent_abc123SECRET';
  const prompt = buildAgentPrompt({ origin: 'https://studio.example.com/', token });
  assert.equal(prompt.split(token).length - 1, 1, 'token appears once');
  assert.match(prompt, /POST https:\/\/studio\.example\.com\/api\/mcp/);
  assert.match(prompt, /"url":"https:\/\/studio\.example\.com\/api\/mcp"/);
  assert.match(prompt, /streamable-http/);
  assert.match(prompt, /"Authorization":"Bearer ev_agent_abc123SECRET"/);
  for (const word of ['get_agent_guide', 'read_file', 'write_file', 'validate_carbon', 'list_versions', 'restore_version', 'I do that in the studio', 'GET https://studio.example.com/api/agent-guide']) {
    assert.ok(prompt.includes(word), word);
  }
  assert.match(prompt, /out of site files and commits/);
  const lines = prompt.split('\n').length;
  assert.ok(lines >= 8 && lines <= 12, `${lines} lines`);
  assert.match(buildAgentPrompt({ origin: 'https://x', token, carbon: true }), /Run validate_carbon before every save/);
  assert.equal(DEFAULT_TTL_DAYS, 30);
  assert.equal(defaultKeyName(new Date(2026, 11, 12)), 'Agent – 2026-12-12');
});

test('Agent Connect: 30-day default, key never stored, shown only in the prompt', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const panel = html.slice(html.indexOf('<section id="agentPanel"'), html.indexOf('</section>', html.indexOf('<details class="panel-details">')));
  assert.match(panel, /One prompt connects IBM Bob, Claude Code, Cursor or any MCP agent to your studio\./);
  assert.match(panel, /<select id="tokenTtlSelect" class="bx-select">\s*<option value="7">7 days<\/option>\s*<option value="30" selected>30 days<\/option>\s*<option value="90">90 days<\/option>/);
  assert.match(panel, /<button id="createTokenBtn" class="bx-btn bx-btn--primary" type="submit">Generate prompt<\/button>/);
  assert.match(panel, /<textarea id="agentPromptText"[^>]*readonly/);
  assert.match(panel, /Copy prompt/);
  assert.match(panel, /Shown once\. Revoke anytime below\./);
  assert.match(panel, /<details id="agentKeysDetails" class="panel-details">\s*<summary>Active keys \(<span id="activeKeyCount">0<\/span>\)<\/summary>/);
  assert.match(panel, /<summary>Advanced<\/summary>/);
  assert.doesNotMatch(panel, /id="newTokenValue"|id="copyNewTokenBtn"/);
  // The same owner-only create call; the key goes only into the prompt textarea.
  assert.match(js, /apiJson\('\/api\/agent\/tokens', \{\s*method: 'POST'/);
  assert.match(js, /els\.agentPromptText\.value = window\.AgentPrompt\.buildAgentPrompt\(\{\s*origin: window\.location\.origin,\s*token: created\.token/);
  assert.doesNotMatch(js, /newlyMintedToken/);
  for (const m of js.matchAll(/localStorage\.setItem\(([^;]*)\);/g)) assert.doesNotMatch(m[1], /token|prompt|created/i, `localStorage.setItem(${m[1]})`);
  assert.doesNotMatch(js, /console\.\w+\([^)]*created\.token/);
  assert.doesNotMatch(js, /\?[^'"`]*token=\$\{created/);
});

test('Upload: one line, Choose file, and "Working with AI?" opens AI builder on Agent Connect', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const panel = html.slice(html.indexOf('<section id="uploadPanel"'), html.indexOf('<section id="repoPanel"'));
  assert.match(panel, /<div class="dropzone-title">Drop an HTML file or a ZIP of your site\.<\/div>/);
  assert.match(panel, /<button id="chooseFileBtn" class="bx-btn bx-btn--primary" type="button">Choose file<\/button>/);
  assert.match(panel, /<button id="workingWithAiBtn" class="bx-btn bx-btn--secondary" type="button"[^>]*>Working with AI\?<\/button>/);
  assert.match(panel, /Up to 20 MB\. A ZIP replaces your whole site; every upload saves a version\./);
  assert.doesNotMatch(panel, /\.woff2,\.xml" hidden \/>[\s\S]*\.woff|wrapper|100 files|You can also drop/);
  assert.match(js, /els\.workingWithAiBtn\.addEventListener\('click', \(\) => setFlyout\('agent'\)\)/);
  assert.match(js, /agent: \{ panel: els\.aiFlyout, view: els\.agentPanel, toggle: els\.aiToggle \}/);
});

test('Read-only values are plain text, not outlined badges', async () => {
  const css = await read('studio.css');
  const rule = css.slice(css.lastIndexOf('.tag, .tag--green'));
  assert.match(rule, /^\.tag, \.tag--green, \.tag--blue, \.tag--purple, \.tag--gray, \.design-badge--enforce, \.version-deploy-tag \{[^}]*border: 0;[^}]*background: none;/);
});
