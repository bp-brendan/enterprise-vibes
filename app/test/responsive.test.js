import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { RESPONSIVE_RULES, buildAgentGuideMarkdown, buildBobSkillMarkdown, buildLlmsTxt } from '../src/agent-guide.js';
import { createDesignGate, getCarbonTemplate, listCarbonTemplates, validateCarbon } from '../src/carbon/index.js';
import { buildCarbonSystemPrompt, selectFamilies } from '../src/carbon/prompt.js';
import { RESPONSIVE_PROMPT_SHORT, checkResponsive, responsiveViolations } from '../src/responsive.js';
import { createApp } from '../src/server.js';
import { createWatsonxClient } from '../src/watsonx.js';

const VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1">';
const page = (head, body = '<main><h1>x</h1></main>') => `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`;

function rules(html, opts) {
  const out = [];
  checkResponsive(html, (rule, message) => out.push([rule, message]), opts);
  return out.map(([r]) => r);
}

test('responsive check: viewport tag and fixed-width page frames', () => {
  assert.deepEqual(rules(page(VIEWPORT)), []);
  assert.deepEqual(rules(page('')), ['viewport']);
  assert.deepEqual(rules(page('<meta name="viewport" content="initial-scale=1">')), ['viewport']);
  assert.deepEqual(rules(page('')), ['viewport']);
  assert.deepEqual(rules('<div>fragment</div>', { fragment: true }), []);

  const flagged = [
    'body { width: 960px; }',
    'html,body{min-width:1024px}',
    'main { width: 1200px !important }',
    '.container { width: 980px; }',
    '#app { min-width: 600px; }',
    '.page-wrapper .x, .wrapper { width: 700px }'
  ];
  for (const css of flagged) assert.deepEqual(rules(page(`${VIEWPORT}<style>${css}</style>`)), ['fixed-width'], css);

  const fine = [
    'body { max-width: 1200px; margin: 0 auto; }',
    'body { width: 100%; }',
    '.container { width: 480px; }',
    '.card { width: 600px; }',
    'main { width: calc(100% - 2rem); }',
    '@media (min-width: 66rem) { .page { width: 1000px; } }',
    '/* body { width: 2000px } */'
  ];
  for (const css of fine) assert.deepEqual(rules(page(`${VIEWPORT}<style>${css}</style>`)), [], css);

  assert.deepEqual(rules(page(VIEWPORT, '<main style="width: 800px">x</main>')), ['fixed-width']);
  assert.deepEqual(rules(page(VIEWPORT, '<div class="container" style="min-width:1100px">x</div>')), ['fixed-width']);
  assert.deepEqual(rules(page(VIEWPORT, '<div class="card" style="width:800px">x</div>')), []);
  const v = responsiveViolations(page('<style>body{width:900px}</style>'), { path: 'a.html' });
  assert.deepEqual(v.map((x) => [x.rule, x.severity, x.path]), [['viewport', 'warn', 'a.html'], ['fixed-width', 'warn', 'a.html']]);
  assert.match(v[0].fix, /width=device-width, initial-scale=1/);
});

test('Carbon validator: viewport and fixed widths are errors in enforce mode, warnings in report mode', () => {
  const tpl = getCarbonTemplate('form-page').html;
  const noViewport = tpl.replace(/<meta name="viewport"[^>]*>/, '');
  const enforce = validateCarbon(noViewport, { mode: 'enforce' });
  assert.deepEqual(enforce.violations.map((x) => [x.rule, x.severity]), [['viewport', 'error']]);
  assert.equal(enforce.ok, false);
  const report = validateCarbon(noViewport, { mode: 'report' });
  assert.deepEqual(report.violations.map((x) => [x.rule, x.severity]), [['viewport', 'warn']]);
  const fixed = validateCarbon(tpl.replace('</style>', '  .page { width: 1280px; }\n  </style>'), { mode: 'enforce' });
  assert.deepEqual(fixed.violations.map((x) => x.rule), ['fixed-width']);
  assert.equal(validateCarbon('<cds-button>x</cds-button>', { mode: 'enforce', fragment: true }).violations.some((x) => x.rule === 'viewport'), false);

  // Every template (including the Vibes Data ones) is clean in enforce mode, uses the grid breakpoints and
  // keeps wide tables in a scrolling container.
  for (const meta of listCarbonTemplates()) {
    const { html } = getCarbonTemplate(meta.name);
    assert.deepEqual(validateCarbon(html, { mode: 'enforce' }).violations, [], meta.name);
    assert.match(html, /cds--sm:col-span-4/, meta.name);
    assert.match(html, /cds--md:col-span-8/, meta.name);
    if (/<cds-table /.test(html)) assert.match(html, /overflow-x: auto/, `${meta.name} table scrolls inside its container`);
  }
  for (const name of ['request-form', 'team-tracker']) {
    const { html, data } = getCarbonTemplate(name);
    assert.match(html, /<script src="_data\/client\.js"><\/script>/, `${name} loads the data client relatively`);
    assert.doesNotMatch(html, /innerHTML/, `${name} renders with textContent`);
    assert.ok(data?.collection && data?.access, `${name} declares its collection`);
  }
});

test('plain (non-Carbon) saves get report-only responsive warnings and are never blocked', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evibes-resp-'));
  const app = createApp({ localDataDir: dir, storageMode: 'local', designSystem: 'none' });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const put = (content) => fetch(`${base}/api/site/file`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'index.html', content }) });
    const bad = await put(page('<style>body{width:1024px}</style>'));
    assert.equal(bad.status, 200);
    const body = await bad.json();
    assert.equal(body.designReport.designSystem, 'none');
    assert.equal(body.designReport.errors, 0);
    assert.deepEqual(body.designReport.violations.map((x) => x.rule), ['viewport', 'fixed-width']);
    const good = await (await put(page(VIEWPORT))).json();
    assert.equal(good.designReport, undefined);
  } finally {
    app.server.closeAllConnections?.();
    await new Promise((r) => app.server.close(r));
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('watsonx.ai prompts require responsive pages in both modes; the mock footer stays fluid', async () => {
  const carbon = buildCarbonSystemPrompt({ targetPath: 'index.html', families: selectFamilies('a form') });
  for (const needle of ['360 px', '768 px', 'width=device-width, initial-scale=1', '480px', 'cds--sm:col-span-4', 'overflow-x: auto']) {
    assert.ok(carbon.includes(needle), `Carbon prompt mentions ${needle}`);
  }
  assert.match(RESPONSIVE_PROMPT_SHORT, /360px.*768px/);
  assert.match(RESPONSIVE_PROMPT_SHORT, /width=device-width, initial-scale=1/);

  const sent = [];
  const fetchImpl = async (url, init) => {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: 'Done.\n```html\n<p>x</p>\n```' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
  };
  const storage = { getTokenUsage: async () => ({ totalTokens: 0 }), addTokenUsage: async () => {}, recordTokenUsage: async () => {} };
  const wx = createWatsonxClient(
    { watsonxEnabled: true, watsonxMock: false, watsonxProjectId: 'p', watsonxUrl: 'https://wx.test', watsonxModelId: 'ibm/granite-3-3-8b-instruct', watsonxMonthlyTokenLimit: 300000, designSystem: 'none' },
    { iamClient: { getAccessToken: async () => 't' }, storage, fetchImpl }
  );
  try {
    await wx.generateEdit({ prompt: 'add a footer', filePath: 'index.html', fileContent: '<p>x</p>' });
  } catch {
    // only the request matters here
  }
  assert.equal(sent.length, 1, 'the chat request was sent');
  const system = sent[0].messages.find((m) => m.role === 'system').content;
  assert.ok(system.includes(RESPONSIVE_PROMPT_SHORT), 'plain prompt carries the responsive rule');

  const mock = createWatsonxClient({ watsonxEnabled: true, watsonxMock: true, designSystem: 'none', watsonxMonthlyTokenLimit: 300000 }, { iamClient: { getAccessToken: async () => 't' }, storage });
  const out = await mock.generateEdit({ prompt: 'a very long prompt '.repeat(10), filePath: 'index.html', fileContent: page(VIEWPORT) });
  assert.match(out.code, /<footer style="[^"]*max-width:100%/);
  assert.match(out.code, /overflow-wrap:anywhere/);
  assert.deepEqual(responsiveViolations(out.code), []);
});

test('agent guides, llms.txt and the Bob skill carry the responsive rules', () => {
  const cfg = { shareMode: 'link', designSystem: 'none' };
  for (const text of [buildLlmsTxt(cfg, 'https://s.example'), buildAgentGuideMarkdown(cfg, 'https://s.example'), buildBobSkillMarkdown(cfg, 'https://s.example')]) {
    assert.match(text, /Responsive pages \(required\)/);
    for (const rule of RESPONSIVE_RULES) assert.ok(text.includes(rule));
  }
  const gate = createDesignGate({ designSystem: 'carbon', designEnforcement: 'enforce' });
  assert.throws(() => gate.check([['index.html', Buffer.from(getCarbonTemplate('landing').html.replace(/<meta name="viewport"[^>]*>/, ''))]]), (e) => e.statusCode === 422);
});
