// Carbon design-system mode: manifest/rules integrity, validator fixtures, robustness, write gate,
// AI grounding + repair, MCP tools, studio API and asset serving.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createDesignGate, getCarbonTemplate, listCarbonTemplates, validateCarbon } from '../src/carbon/index.js';
import { parseHtml, tokenize } from '../src/carbon/html.js';
import { CARBON_VERSION, ENTRIES, OTHER_TAGS, TAGS, hasTag } from '../src/carbon/manifest.js';
import { buildCarbonSystemPrompt, buildRepairPrompt, getCarbonComponent, pickTemplateForPrompt, selectFamilies } from '../src/carbon/prompt.js';
import { FAMILIES, GLOBAL_ATTRIBUTES } from '../src/carbon/rules.js';
import { createApp } from '../src/server.js';
import { createZip } from '../src/zip.js';

const FIXTURES = new URL('./carbon/', import.meta.url);
const APP_ROOT = new URL('../', import.meta.url);
const JSON_HEADERS = { 'Content-Type': 'application/json' };

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evibes-carbon-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function startTestServer(overrides = {}, deps = {}) {
  const app = createApp(overrides, deps);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  return {
    ...app,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        app.server.closeAllConnections?.();
        app.server.close(resolve);
      })
  };
}

const rulesOf = (report) => new Set(report.violations.map((v) => v.rule));

// ---------------------------------------------------------------------------
// Manifest + hand-authored rules integrity (never invent tags/attributes)
// ---------------------------------------------------------------------------

test('components.json: generated from custom-elements.json, vendored entries exist on disk', async () => {
  assert.match(CARBON_VERSION, /^\d+\.\d+\.\d+$/);
  assert.ok(Object.keys(TAGS).length > 80, 'expected the vendored tag set');
  for (const [tag, spec] of Object.entries(TAGS)) {
    assert.match(tag, /^cds-[a-z0-9-]+$/);
    assert.ok(ENTRIES.includes(spec.entry), `${tag} entry ${spec.entry} is vendored`);
  }
  const base = new URL(`public/_carbon/${CARBON_VERSION}/`, APP_ROOT);
  for (const entry of ENTRIES) {
    await fs.access(new URL(`js/${entry}.min.js`, base));
  }
  for (const f of ['carbon.js', 'carbon.css', 'LICENSE-carbon.txt', 'LICENSE-IBM-Plex.txt', 'VENDOR.json', 'fonts/IBMPlexSans-Regular-Latin1.woff2']) {
    await fs.access(new URL(f, base));
  }
  const vendor = JSON.parse(await fs.readFile(new URL('VENDOR.json', base), 'utf8'));
  assert.equal(vendor.webComponentsVersion, CARBON_VERSION);
  assert.ok(vendor.totalBytes < 4 * 1024 * 1024, `vendored size ${vendor.totalBytes} stays reasonable`);
});

test('rules.js: every tag, attribute and relationship exists in components.json; snippets validate cleanly', () => {
  assert.ok(FAMILIES.length >= 28, 'covers ~30 core component families');
  const isKnownAttr = (tag, attr) =>
    Boolean(TAGS[tag]?.attrs?.[attr]) || GLOBAL_ATTRIBUTES.has(attr) || attr.startsWith('aria-') || attr.startsWith('data-');
  for (const fam of FAMILIES) {
    assert.ok(fam.useWhen && fam.snippet && fam.keywords.length, `${fam.id} has guidance, keywords and a snippet`);
    for (const [tag, rule] of Object.entries(fam.tags)) {
      assert.ok(hasTag(tag), `${fam.id}: <${tag}> exists in components.json`);
      for (const rel of [...(rule.parents || []), ...(rule.ancestors || []), ...(rule.children || []).flat()]) {
        assert.ok(hasTag(rel), `${tag}: related tag <${rel}> exists`);
      }
      for (const a of [...(rule.required || []), ...(rule.recommended || []), ...Object.keys(rule.enums || {})]) {
        assert.ok(isKnownAttr(tag, a), `${tag}: attribute ${a} exists`);
      }
      for (const n of rule.name || []) {
        if (n.startsWith('attr:')) assert.ok(isKnownAttr(tag, n.slice(5)), `${tag}: name attribute ${n} exists`);
        if (n.startsWith('child:')) assert.ok(hasTag(n.slice(6)), `${tag}: name child ${n} exists`);
      }
    }
    const report = validateCarbon(fam.snippet, { fragment: true, mode: 'enforce' });
    assert.deepEqual(report.violations, [], `${fam.id} snippet is clean`);
    for (const m of fam.snippet.matchAll(/<(cds-[a-z0-9-]+)/g)) assert.ok(hasTag(m[1]), `${fam.id} snippet uses real tag ${m[1]}`);
  }
  // Spot-check the core components the product owner listed.
  for (const tag of [
    'cds-header', 'cds-side-nav', 'cds-button', 'cds-link', 'cds-text-input', 'cds-textarea', 'cds-number-input', 'cds-select',
    'cds-select-item', 'cds-dropdown', 'cds-dropdown-item', 'cds-combo-box', 'cds-checkbox', 'cds-radio-button-group',
    'cds-radio-button', 'cds-toggle', 'cds-search', 'cds-form', 'cds-form-group', 'cds-fluid-form', 'cds-table', 'cds-table-head',
    'cds-table-header-row', 'cds-table-header-cell', 'cds-table-body', 'cds-table-row', 'cds-table-cell', 'cds-table-toolbar',
    'cds-pagination', 'cds-modal', 'cds-modal-header', 'cds-modal-heading', 'cds-modal-body', 'cds-modal-footer',
    'cds-modal-footer-button', 'cds-tabs', 'cds-tab', 'cds-accordion', 'cds-accordion-item', 'cds-tile', 'cds-clickable-tile',
    'cds-inline-notification', 'cds-toast-notification', 'cds-actionable-notification', 'cds-tag', 'cds-breadcrumb',
    'cds-structured-list', 'cds-loading', 'cds-inline-loading', 'cds-progress-indicator', 'cds-progress-step'
  ]) {
    assert.ok(FAMILIES.some((f) => f.tags[tag]), `rules cover ${tag}`);
  }
});

// ---------------------------------------------------------------------------
// Validator: fixtures
// ---------------------------------------------------------------------------

test('validator: good fixtures have zero violations', async () => {
  const dir = new URL('good/', FIXTURES);
  const files = await fs.readdir(dir);
  assert.ok(files.length >= 3);
  for (const f of files) {
    const report = validateCarbon(await fs.readFile(new URL(f, dir), 'utf8'), { mode: 'enforce' });
    assert.deepEqual(report.violations, [], `${f} is clean`);
    assert.equal(report.ok, true);
  }
});

test('validator: bad fixtures report exactly the expected rules with the expected severities', async () => {
  const dir = new URL('bad/', FIXTURES);
  const files = await fs.readdir(dir);
  assert.ok(files.length >= 10);
  for (const f of files) {
    const html = await fs.readFile(new URL(f, dir), 'utf8');
    const expected = (html.match(/<!-- expect: ([^>]*?) -->/) || [])[1];
    assert.ok(expected, `${f} declares its expected rules`);
    const report = validateCarbon(html);
    for (const item of expected.split(',').map((x) => x.trim())) {
      const [rule, severity] = item.split(':');
      const hits = report.violations.filter((v) => v.rule === rule);
      assert.ok(hits.length > 0, `${f}: expected ${rule}, got ${[...rulesOf(report)].join(', ')}`);
      assert.ok(hits.every((v) => v.severity === severity), `${f}: ${rule} is ${severity}`);
      assert.ok(hits.every((v) => Number.isInteger(v.line) && v.line >= 1 && typeof v.fix === 'string'), `${f}: ${rule} has line + fix`);
    }
  }
});

test('validator: enforce mode escalates raw elements to errors; fragment mode skips page checks', async () => {
  const raw = await fs.readFile(new URL('bad/raw-controls.html', FIXTURES), 'utf8');
  const report = validateCarbon(raw, { mode: 'report' });
  const enforced = validateCarbon(raw, { mode: 'enforce' });
  assert.equal(report.ok, true);
  assert.equal(enforced.ok, false);
  assert.ok(enforced.violations.filter((v) => v.rule === 'raw-element').every((v) => v.severity === 'error'));
  assert.equal(enforced.violations.filter((v) => v.rule === 'raw-element').length, 6, 'hidden inputs are not flagged');

  const frag = validateCarbon('<cds-button>Save</cds-button>', { fragment: true });
  assert.deepEqual(frag.violations, []);
  assert.ok(rulesOf(validateCarbon('<cds-button>Save</cds-button>')).has('assets-missing-js'));
});

test('validator: precise messages, line numbers and fixes', () => {
  const html = [
    '<div>', // 1
    '  <cds-text-input label-text="Name"></cds-text-input>', // 2
    '  <cds-button kind="danger-loud">Delete</cds-button>', // 3
    '  <cds-table-row></cds-table-row>', // 4
    '  <style>', // 5
    '    .x {', // 6
    '      color: #bada55;', // 7
    '    }', // 8
    '  </style>', // 9
    '  <cds-navbar></cds-navbar>', // 10
    '</div>'
  ].join('\n');
  const r = validateCarbon(html, { fragment: true });
  const by = (rule) => r.violations.find((v) => v.rule === rule);
  assert.equal(by('unknown-attribute').line, 2);
  assert.match(by('unknown-attribute').fix, /label/);
  assert.equal(by('missing-accessible-name').line, 2);
  assert.equal(by('invalid-attribute-value').line, 3);
  assert.match(by('invalid-attribute-value').fix, /primary, secondary/);
  assert.equal(by('invalid-parent').line, 4);
  assert.equal(by('non-token-color').line, 7);
  assert.equal(by('unknown-component').line, 10);
  assert.match(by('unknown-component').fix, /cds-header/);
});

test('validator: never throws and stays fast on malformed, truncated and huge input', () => {
  const tpl = getCarbonTemplate('shell-dashboard').html;
  for (let cut = 0; cut < tpl.length; cut += 97) {
    const r = validateCarbon(tpl.slice(0, cut));
    assert.equal(typeof r.ok, 'boolean');
  }
  const nasty = [
    '', '<', '</', '<cds-', '<cds-button', '<cds-button kind="', '<!--', '<script>', '<style>a{', '<<<>>>', '<a b=c d=\'e', '\u0000\u0001<x',
    '<cds-button =x ==y>', '<!doctype', '<?xml ?>', '&#99999999;&bogus;', '<p><p><p></div></span>', '<cds-tabs><cds-tab></cds-tabs>',
    null, undefined, 42, { toString: () => '<cds-button>x</cds-button>' }
  ];
  for (const input of nasty) {
    const r = validateCarbon(input);
    assert.equal(typeof r.ok, 'boolean', `handles ${String(input).slice(0, 20)}`);
  }
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const alphabet = '<>/="\' cds-button-table-row abc\n{}:;#!-';
  for (let i = 0; i < 300; i += 1) {
    let s = '';
    const n = Math.floor(rand() * 200);
    for (let k = 0; k < n; k += 1) s += alphabet[Math.floor(rand() * alphabet.length)];
    validateCarbon(s);
  }

  const big = tpl.repeat(Math.ceil(1_600_000 / tpl.length));
  const t0 = performance.now();
  const r = validateCarbon(big);
  const ms = performance.now() - t0;
  assert.equal(r.stats.truncated, true);
  assert.ok(r.violations.some((v) => v.rule === 'too-large'));
  assert.ok(r.violations.length <= 201, 'violations are capped');
  assert.ok(ms < 5000, `1.5 MB validated in ${Math.round(ms)} ms`);

  const t1 = performance.now();
  validateCarbon(tpl);
  assert.ok(performance.now() - t1 < 100, 'a full template validates in well under 100 ms');
});

test('html tokenizer: attributes, raw text, entities, implicit closes', () => {
  const toks = tokenize('<a href="x&amp;y" data-n=1 hidden>t</a><script>if (a<b) {}</script>');
  assert.equal(toks[0].attrs[0].value, 'x&y');
  assert.equal(toks[0].attrs[1].value, '1');
  assert.equal(toks[0].attrs[2].hasValue, false);
  assert.ok(toks.some((t) => t.type === 'raw' && t.text.includes('a<b')));
  const { elements } = parseHtml('<ul><li>a<li>b</ul><cds-tag>x</div>');
  assert.equal(elements.filter((e) => e.name === 'li').length, 2);
  assert.equal(elements.find((e) => e.name === 'li').parent.name, 'ul');
  assert.equal(elements.find((e) => e.name === 'cds-tag').implicitlyClosed, true);
});

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

test('templates: complete, valid (zero errors and warnings in enforce mode), responsive, version-pinned', () => {
  const list = listCarbonTemplates();
  assert.deepEqual(list.map((t) => t.name).sort(), ['data-table', 'form-page', 'landing', 'request-form', 'shell-dashboard', 'team-tracker']);
  for (const meta of list) {
    const t = getCarbonTemplate(meta.name);
    const r = validateCarbon(t.html, { mode: 'enforce' });
    assert.deepEqual(r.violations, [], `${meta.name} is clean`);
    assert.match(t.html, new RegExp(`/_carbon/${CARBON_VERSION.replace(/\./g, '\\.')}/carbon\\.css`));
    assert.match(t.html, /<meta name="viewport"/);
    assert.match(t.html, /<html lang="en">/);
    assert.match(t.html, /cds--css-grid/);
    assert.equal((t.html.match(/<h1[\s>]/g) || []).length, 1, `${meta.name} has one h1`);
    for (const c of meta.components) assert.ok(t.html.includes(`<${c}`), `${meta.name} uses ${c}`);
  }
  assert.equal(getCarbonTemplate('nope'), null);
});

// ---------------------------------------------------------------------------
// Write gate (unit)
// ---------------------------------------------------------------------------

test('design gate: off / report / enforce, HTML only, ungated restore sources', () => {
  const bad = Buffer.from('<cds-buton>x</cds-buton>');
  // Without a design system only the report-only responsive check runs: warnings, never errors or blocking.
  const plain = createDesignGate({ designSystem: 'none', designEnforcement: 'enforce' }).check([['index.html', bad]]);
  assert.equal(plain.designSystem, 'none');
  assert.equal(plain.ok, true);
  assert.equal(plain.errors, 0);
  assert.deepEqual(plain.violations.map((v) => [v.rule, v.severity]), [['viewport', 'warn']]);
  const fine = Buffer.from('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><cds-buton>x</cds-buton></body></html>');
  assert.equal(createDesignGate({ designSystem: 'none' }).check([['index.html', fine]]), null);
  assert.equal(createDesignGate({ designSystem: 'carbon', designEnforcement: 'off' }).check([['index.html', bad]]), null);

  const report = createDesignGate({ designSystem: 'carbon', designEnforcement: 'report' }).check([
    ['index.html', bad],
    ['app.css', Buffer.from('body{color:#123456}')]
  ]);
  assert.equal(report.ok, false);
  assert.equal(report.files.length, 1, 'non-HTML files are not gated');
  assert.equal(report.violations[0].path, 'index.html');

  const enforce = createDesignGate({ designSystem: 'carbon', designEnforcement: 'enforce' });
  assert.throws(
    () => enforce.check([['pages/a.html', bad]]),
    (err) => err.statusCode === 422 && err.designReport.errors > 0 && /pages\/a\.html/.test(err.message)
  );
  assert.equal(enforce.check([['index.html', bad]], { source: 'restore' }), null);
  assert.equal(enforce.check([['logo.svg', bad]]), null);
  assert.equal(enforce.evaluate([['index.html', bad]]).ok, false, 'evaluate never throws');
});

// ---------------------------------------------------------------------------
// AI grounding
// ---------------------------------------------------------------------------

test('AI grounding: 6–10 relevant component cards, template picking, repair prompt', () => {
  const ids = (p, f = '') => selectFamilies(p, f).map((x) => x.id);
  for (const p of ['Build a sign up form', 'Show orders in a sortable table with pagination', 'dark admin dashboard with sidebar', 'x']) {
    const n = ids(p).length;
    assert.ok(n >= 6 && n <= 10, `${p}: ${n} cards`);
  }
  assert.ok(ids('Build a sign up form').includes('form'));
  assert.ok(ids('Show orders in a sortable table with pagination').includes('data-table'));
  assert.ok(ids('Show orders in a sortable table with pagination').includes('pagination'));
  assert.ok(ids('add a confirmation modal').includes('modal'));
  assert.ok(ids('tweak copy', '<cds-accordion><cds-accordion-item title="a"></cds-accordion-item></cds-accordion>').includes('accordion'), 'tags already in the file are retrieved');

  const prompt = buildCarbonSystemPrompt({ targetPath: 'index.html', families: selectFamilies('Build a sign up form') });
  assert.match(prompt, /\/_carbon\/\d+\.\d+\.\d+\/carbon\.js/);
  assert.match(prompt, /cds-text-input/);
  assert.match(prompt, /Never invent cds-\* tags/);
  assert.ok(prompt.length < 16000, 'system prompt stays compact');

  assert.equal(pickTemplateForPrompt('a customer table'), 'data-table');
  assert.equal(pickTemplateForPrompt('contact form'), 'form-page');
  assert.equal(pickTemplateForPrompt('ops dashboard'), 'shell-dashboard');
  assert.equal(pickTemplateForPrompt('a page about cats'), 'landing');

  const repair = buildRepairPrompt(validateCarbon('<cds-buton>x</cds-buton>'));
  assert.match(repair, /line 1/);
  assert.match(repair, /cds-button/);

  const card = getCarbonComponent('cds-text-input');
  assert.equal(card.id, 'text-input');
  assert.ok(card.tags[0].attributes.label);
  assert.equal(getCarbonComponent('modal').tags.length, 9);
  assert.equal(getCarbonComponent('definitely-not-a-component'), null);
});

test('watsonx in Carbon mode: grounded prompt, validation, one repair round counted against the budget', async () => {
  await withTempDir(async (dir) => {
    const crPath = path.join(dir, 'cr-token');
    await fs.writeFile(crPath, 'mock-cr-jwt', 'utf8');
    const goodPage = getCarbonTemplate('landing').html.replace('Answers from your data in minutes', 'Vibe Updated');
    const badPage = goodPage.replace('<cds-accordion>', '<cds-acordion>').replace('</cds-accordion>', '</cds-acordion>');
    const calls = [];
    const mockFetch = async (url, init) => {
      if (url === 'https://iam.cloud.ibm.com/identity/token') {
        return new Response(JSON.stringify({ access_token: 'wx-iam-token', expires_in: 3600 }), { status: 200 });
      }
      if (url.startsWith('https://us-south.ml.cloud.ibm.com/ml/v1/text/chat')) {
        const body = JSON.parse(init.body);
        calls.push(body);
        const page = calls.length === 1 ? badPage : goodPage;
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: `Updated the hero.\n\`\`\`html\n${page}\n\`\`\`` } }],
            usage: { prompt_tokens: 1000, completion_tokens: 500 }
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };
    const srv = await startTestServer(
      {
        localDataDir: dir,
        trustedProfileId: 'Profile-wx',
        crTokenPath: crPath,
        watsonxEnabled: true,
        watsonxMock: false,
        watsonxUrl: 'https://us-south.ml.cloud.ibm.com',
        watsonxProjectId: 'wx-proj-123',
        watsonxMonthlyTokenLimit: 300000,
        designSystem: 'carbon',
        designEnforcement: 'enforce'
      },
      { fetchImpl: mockFetch }
    );
    try {
      const res = await fetch(`${srv.baseUrl}/api/vibe`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ prompt: 'Change the hero title and add an FAQ accordion', filePath: 'index.html', fileContent: getCarbonTemplate('landing').html })
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(calls.length, 2, 'one repair round');
      assert.match(calls[0].messages[0].content, /Carbon Design System/);
      assert.match(calls[0].messages[0].content, /### Accordion/);
      assert.match(calls[1].messages[3].content, /cds-acordion/);
      assert.equal(data.carbon.repaired, true);
      assert.equal(data.designReport.ok, true);
      assert.match(data.code, /Vibe Updated/);
      assert.equal(data.usage.totalTokens, 3000, 'both calls are counted');

      // Start from a template: empty file + template name
      calls.length = 0;
      const tplRes = await fetch(`${srv.baseUrl}/api/vibe`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ prompt: 'Rename the product', filePath: 'new.html', fileContent: '', template: 'form-page' })
      });
      assert.equal(tplRes.status, 200);
      const tplData = await tplRes.json();
      assert.equal(tplData.carbon.template, 'form-page');
      assert.match(calls[0].messages[1].content, /Request access/, 'the template is sent as the current file');

      // A refused suggestion comes back with its errors: the model is told both, before the new request.
      calls.length = 1; // the next answer is the good page
      const again = await fetch(`${srv.baseUrl}/api/vibe`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ prompt: 'Fix the errors', filePath: 'index.html', fileContent: badPage, problems: validateCarbon(badPage).violations })
      });
      assert.equal(again.status, 200);
      const asked = calls[1].messages[1].content;
      assert.match(asked, /<cds-acordion>/, 'the suggestion');
      assert.match(asked, /last suggestion\. It was not saved\.[\s\S]*\[error\] line \d+: [\s\S]*Requested change: Fix the errors/);
      const odd = await fetch(`${srv.baseUrl}/api/vibe`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ prompt: 'Change the title', filePath: 'index.html', fileContent: badPage, problems: 'none' })
      });
      assert.equal(odd.status, 200);
      assert.doesNotMatch(calls[2].messages[1].content, /last suggestion/);

      const unknownTpl = await fetch(`${srv.baseUrl}/api/vibe`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ prompt: 'x', filePath: 'index.html', fileContent: '', template: 'nope' })
      });
      assert.equal(unknownTpl.status, 400);
    } finally {
      await srv.close();
    }
  });
});

// ---------------------------------------------------------------------------
// End-to-end: studio API, uploads, MCP, posture, assets
// ---------------------------------------------------------------------------

test('Carbon report mode: saves go through with a designReport; starter page is a valid Carbon template', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({ localDataDir: dir, designSystem: 'carbon', designEnforcement: 'report', watsonxMock: true });
    try {
      const site = await (await fetch(`${srv.baseUrl}/api/site`)).json();
      assert.equal(validateCarbon(site.contents['index.html']).ok, true, 'Carbon starter page is valid');

      const put = await fetch(`${srv.baseUrl}/api/site/file`, {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ path: 'index.html', content: '<!doctype html><html lang="en"><body><button>Hi</button></body></html>' })
      });
      assert.equal(put.status, 200);
      const body = await put.json();
      assert.equal(body.ok, true);
      assert.equal(body.designReport.enforcement, 'report');
      assert.ok(body.designReport.violations.some((v) => v.rule === 'raw-element' && v.severity === 'warn'));
      assert.ok(body.designReport.violations.some((v) => v.rule === 'assets-missing-css'));
      assert.equal(body.manifest.designReport, undefined, 'report is not persisted into the manifest');

      const css = await (await fetch(`${srv.baseUrl}/api/site/file`, {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ path: 'app.css', content: 'body{color:#123456}' })
      })).json();
      assert.equal(css.designReport, undefined, 'non-HTML files are not checked');

      const posture = await (await fetch(`${srv.baseUrl}/api/posture`)).json();
      assert.equal(posture.designSystem, 'carbon');
      assert.equal(posture.designEnforcement, 'report');
      assert.equal(posture.carbon.version, CARBON_VERSION);

      const mock = await (await fetch(`${srv.baseUrl}/api/vibe`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ prompt: 'Add a note', filePath: 'index.html', fileContent: getCarbonTemplate('landing').html })
      })).json();
      assert.equal(mock.mocked, true);
      assert.equal(mock.designReport.ok, true, 'mock Carbon edit stays valid');
      assert.match(mock.code, /cds-inline-notification/);
    } finally {
      await srv.close();
    }
  });
});

test('Carbon enforce mode: PUT, HTML/ZIP upload and MCP writes are rejected with violations; nothing is saved', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({ localDataDir: dir, designSystem: 'carbon', designEnforcement: 'enforce' });
    const bad = '<!doctype html><html lang="en"><head><title>x</title></head><body><cds-buton>x</cds-buton></body></html>';
    const good = getCarbonTemplate('data-table').html;
    const mcp = async (name, args) => {
      const r = await fetch(`${srv.baseUrl}/api/mcp`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
      });
      return (await r.json()).result;
    };
    try {
      const before = (await (await fetch(`${srv.baseUrl}/api/site`)).json()).contents['index.html'];

      const put = await fetch(`${srv.baseUrl}/api/site/file`, {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ path: 'index.html', content: bad })
      });
      assert.equal(put.status, 422);
      const putBody = await put.json();
      assert.match(putBody.error, /Carbon design check failed/);
      assert.ok(putBody.designReport.violations.some((v) => v.rule === 'unknown-component' && v.line === 1 && v.fix));

      const upload = await fetch(`${srv.baseUrl}/api/site/upload`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ fileName: 'page.html', dataBase64: Buffer.from(bad).toString('base64') })
      });
      assert.equal(upload.status, 422);

      const zip = createZip(new Map([['index.html', Buffer.from(good)], ['about.html', Buffer.from(bad)], ['app.css', Buffer.from('a{}')]]));
      const zipRes = await fetch(`${srv.baseUrl}/api/site/upload`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ fileName: 'site.zip', dataBase64: zip.toString('base64') })
      });
      assert.equal(zipRes.status, 422);
      const zipBody = await zipRes.json();
      assert.ok(zipBody.designReport.violations.every((v) => v.path === 'about.html'));
      assert.equal(zipBody.designReport.files.length, 2);

      const mcpBad = await mcp('write_file', { path: 'index.html', content: bad });
      assert.equal(mcpBad.isError, true);
      const mcpBadBody = JSON.parse(mcpBad.content[0].text);
      assert.ok(mcpBadBody.designReport.errors > 0);

      const after = (await (await fetch(`${srv.baseUrl}/api/site`)).json()).contents['index.html'];
      assert.equal(after, before, 'rejected writes changed nothing');

      // Valid writes and non-HTML files go through.
      const okPut = await (await fetch(`${srv.baseUrl}/api/site/file`, {
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ path: 'index.html', content: good })
      })).json();
      assert.equal(okPut.designReport.ok, true);
      const mcpOk = await mcp('write_file', { path: 'styles.css', content: 'body{}' });
      assert.equal(mcpOk.isError, undefined);
      const mcpHtml = JSON.parse((await mcp('write_file', { path: 'table.html', content: good })).content[0].text);
      assert.equal(mcpHtml.designReport.ok, true);

      // Restoring a snapshot is never blocked.
      const versions = (await (await fetch(`${srv.baseUrl}/api/site/versions`)).json()).versions;
      const restore = await fetch(`${srv.baseUrl}/api/site/versions/${versions.at(-1).versionId}/restore`, { method: 'POST', headers: JSON_HEADERS, body: '{}' });
      assert.equal(restore.status, 200);
    } finally {
      await srv.close();
    }
  });
});

test('Carbon MCP tools, REST helpers and agent guide text', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({ localDataDir: dir, designSystem: 'carbon', designEnforcement: 'report' });
    const call = async (name, args = {}) => {
      const r = await fetch(`${srv.baseUrl}/api/mcp`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
      });
      const { result } = await r.json();
      return { ...result, data: result.isError ? result.content[0].text : JSON.parse(result.content[0].text) };
    };
    try {
      const list = await (await fetch(`${srv.baseUrl}/api/mcp`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      })).json();
      const names = list.result.tools.map((t) => t.name);
      for (const n of ['list_carbon_components', 'get_carbon_component', 'validate_carbon', 'list_carbon_templates', 'get_carbon_template']) {
        assert.ok(names.includes(n), `${n} is exposed`);
      }

      const comps = (await call('list_carbon_components')).data;
      assert.equal(comps.designSystem, 'carbon');
      assert.equal(comps.version, CARBON_VERSION);
      assert.ok(comps.families.some((f) => f.id === 'data-table'));

      const table = (await call('get_carbon_component', { name: 'data-table' })).data;
      assert.ok(table.tags.find((t) => t.tag === 'cds-table-row').parents.includes('cds-table-body'));
      assert.match(table.snippet, /<cds-table-header-cell>/);
      assert.equal((await call('get_carbon_component', { name: 'cds-wat' })).isError, true);

      const v = (await call('validate_carbon', { html: '<cds-button kind="nope">x</cds-button>', fragment: true })).data;
      assert.equal(v.ok, false);
      assert.equal(v.violations[0].rule, 'invalid-attribute-value');

      const tpls = (await call('list_carbon_templates')).data.templates;
      assert.equal(tpls.length, 6);
      const tpl = (await call('get_carbon_template', { name: 'landing' })).data;
      assert.match(tpl.html, /<cds-header /);

      const restTpl = await (await fetch(`${srv.baseUrl}/api/carbon/templates/form-page`)).json();
      assert.match(restTpl.html, /cds-form-group/);
      assert.equal((await fetch(`${srv.baseUrl}/api/carbon/templates/zzz`)).status, 404);
      const restVal = await (await fetch(`${srv.baseUrl}/api/carbon/validate`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ html: restTpl.html })
      })).json();
      assert.equal(restVal.ok, true);

      const llms = await (await fetch(`${srv.baseUrl}/llms.txt`)).text();
      assert.match(llms, /Design System: IBM Carbon \(enforcement: report\)/);
      assert.match(llms, /validate_carbon/);
      const guide = await (await fetch(`${srv.baseUrl}/api/agent-guide?format=json`)).json();
      assert.match(JSON.stringify(guide), /get_carbon_component/);
    } finally {
      await srv.close();
    }
  });
});

test('/_carbon assets: served by both roles with module-friendly MIME types, CORS and long cache', async () => {
  await withTempDir(async (dir) => {
    for (const role of ['studio', 'site']) {
      const srv = await startTestServer({ localDataDir: dir, appRole: role, shareMode: 'link', sessionSecret: 'carbon-test-secret' });
      try {
        const js = await fetch(`${srv.baseUrl}/_carbon/${CARBON_VERSION}/carbon.js`);
        assert.equal(js.status, 200, `${role} serves carbon.js`);
        assert.match(js.headers.get('content-type'), /javascript/);
        assert.equal(js.headers.get('access-control-allow-origin'), '*');
        assert.match(js.headers.get('cache-control'), /max-age=604800/);
        const entry = await fetch(`${srv.baseUrl}/_carbon/${CARBON_VERSION}/js/button.min.js`);
        assert.equal(entry.status, 200);
        const css = await fetch(`${srv.baseUrl}/_carbon/${CARBON_VERSION}/carbon.css`);
        assert.match(css.headers.get('content-type'), /text\/css/);
        assert.match(await css.text(), /IBM Plex Sans/);
        const font = await fetch(`${srv.baseUrl}/_carbon/${CARBON_VERSION}/fonts/IBMPlexSans-Regular-Latin1.woff2`);
        assert.equal(font.headers.get('content-type'), 'font/woff2');
        assert.equal((await fetch(`${srv.baseUrl}/_carbon/${CARBON_VERSION}/..%2f..%2fstudio.js`)).status, 404);
      } finally {
        await srv.close();
      }
    }
  });
});

test('studio UI: Carbon template picker and report list are wired without inline scripts', async () => {
  const html = await fs.readFile(new URL('public/studio.html', APP_ROOT), 'utf8');
  const js = await fs.readFile(new URL('public/studio.js', APP_ROOT), 'utf8');
  for (const id of ['carbonTemplateBtn', 'carbonTemplateModal', 'designReportBox', 'designReportList', 'wxDesignReport', 'wxTemplateSelect']) {
    assert.match(html, new RegExp(`id="${id}"`));
    assert.match(js, new RegExp(`\\$\\('${id}'\\)`));
  }
  assert.doesNotMatch(html, /<script>(?!\s*<\/script>)/, 'no inline scripts');
  assert.doesNotMatch(js, /innerHTML\s*=/, 'textContent only');
  assert.ok(!OTHER_TAGS.has('cds-button'));
});
