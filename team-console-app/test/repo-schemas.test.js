import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelFromFiles, filesFromModel } from '../src/repo/export.js';
import { isAllowedCatalogSource, MAX_SKILL_FILES } from '../src/repo/schemas.js';
import { createCatalogService } from '../src/services/ibmCatalog.js';
import { jsonResponse, loadRepoFixture } from './helpers.js';

const EXAMPLE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'examples', 'workplane-repo', 'workplane');

async function readFolder(dir) {
  const files = new Map();
  async function walk(d) {
    for (const entry of await fs.readdir(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) await walk(full);
      else files.set(path.relative(dir, full).split(path.sep).join('/'), await fs.readFile(full, 'utf8'));
    }
  }
  await walk(dir);
  return files;
}

function folderFiles(fixture) {
  return new Map(Object.entries(fixture).map(([k, v]) => [k.replace(/^workplane\//, ''), v]));
}

test('the example repo folder in examples/workplane-repo is valid', async () => {
  const files = await readFolder(EXAMPLE_DIR);
  for (const f of ['console.json', 'notes.md', 'catalog.json', 'skills/deploy-review/SKILL.md']) assert.ok(files.has(f), f);
  const { model, errors, warnings } = modelFromFiles(files);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.equal(model.skills['deploy-review'].enabled, true);
  assert.equal(model.catalog.offerings[0].name, 'data-lake');
});

test('a model round-trips through the repo files unchanged', async () => {
  const { model } = modelFromFiles(folderFiles(await loadRepoFixture('valid')));
  const again = modelFromFiles(filesFromModel(model));
  assert.deepEqual(again.errors, []);
  assert.deepEqual(again.model, model);
});

test('console.json must use https URLs and known fields', async () => {
  const { errors } = modelFromFiles(folderFiles(await loadRepoFixture('invalid')));
  const where = errors.map((e) => `${e.file}${e.path}: ${e.message}`);
  assert.ok(where.some((w) => w.startsWith('console.json/apps/0/url') && w.includes('https')), where.join('\n'));
  assert.ok(where.some((w) => w.startsWith('console.json/unknownField')));
  assert.ok(modelFromFiles(new Map([['console.json', '{not json']])).errors[0].message.includes('not valid JSON'));
});

test('catalog sources must be https tarballs on GitHub or IBM Cloud', () => {
  for (const ok of [
    'https://github.com/acme/app/archive/refs/tags/v1.0.0.tar.gz',
    'https://github.com/acme/app/releases/download/v1.0.0/app.tgz',
    'https://codeload.github.com/acme/app/tar.gz/refs/tags/v1.0.0',
    'https://s3.us-south.cloud-object-storage.appdomain.cloud/bucket/app-1.0.0.tar.gz'
  ]) {
    assert.equal(isAllowedCatalogSource(ok), true, ok);
  }
  for (const bad of [
    'http://github.com/acme/app/archive/refs/tags/v1.0.0.tar.gz',
    'https://evil.example.com/app.tar.gz',
    'https://github.com/acme/app',
    'https://github.com.evil.example/acme/app/archive/v1.tar.gz',
    'https://user:pass@github.com/acme/app/archive/refs/tags/v1.tar.gz' // pragma: allowlist secret
  ]) {
    assert.equal(isAllowedCatalogSource(bad), false, bad);
  }
});

test('skills need frontmatter matching their folder, and file limits are enforced', async () => {
  const base = folderFiles(await loadRepoFixture('valid'));
  const mismatch = new Map(base);
  mismatch.set('skills/other/SKILL.md', '---\nname: something-else\ndescription: x\n---\n\nBody\n');
  assert.ok(modelFromFiles(mismatch).errors.some((e) => e.path === '/name'));

  const big = new Map(base);
  big.set('notes.md', `# Big\n\n${'x'.repeat(256 * 1024)}`);
  assert.ok(modelFromFiles(big).errors.some((e) => e.file === 'notes.md' && /256 KB/.test(e.message)));

  const many = new Map(base);
  for (let i = 0; i <= MAX_SKILL_FILES; i += 1) many.set(`skills/s${i}/notes.txt`, 'x');
  assert.ok(modelFromFiles(many).errors.some((e) => e.file === 'skills/' && /limit is 200/.test(e.message)));
});

function catalogHarness(existing) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push({ method, url: String(url) });
    if (method === 'GET') return jsonResponse({ resources: existing });
    if (method === 'DELETE') return new Response(null, { status: 200 });
    return jsonResponse({ id: `new-${calls.length}` }, 201);
  };
  const service = createCatalogService(
    { demoMode: false, teamCatalogId: 'cat-1', catalogApiUrl: 'https://cm.example.test', region: 'us-south' },
    { iamClient: { isConfigured: () => true, getAccessToken: async () => 'iam-token' }, fetchImpl }
  );
  return { service, calls };
}

const EXISTING = [
  { id: 'o-old', name: 'old-offering', kinds: [] },
  { id: 'o-radio', name: 'radio-app', kinds: [{ versions: [{ version: '1.3.0', flavor: { name: 'quickstart' } }] }] },
  { id: 'o-vpc', name: 'deploy-arch-ibm-slz-vpc', kinds: [] }
];
const OFFERINGS = [
  { name: 'radio-app', label: 'Radio', source: 'https://github.com/acme/radio/archive/refs/tags/v1.4.0.tar.gz', version: 'v1.4.0', flavors: ['quickstart'] },
  { name: 'new-app', label: 'New', source: 'https://github.com/acme/new/archive/refs/tags/v0.1.0.tar.gz', version: 'v0.1.0' }
];

test('catalog sync is additive by default', async () => {
  const { service, calls } = catalogHarness(EXISTING);
  const result = await service.syncRepoOfferings({ offerings: OFFERINGS, prune: false });
  assert.equal(result.synced, true);
  assert.deepEqual(result.results.map((r) => [r.name, r.action]), [['radio-app', 'version-added'], ['new-app', 'created']]);
  assert.ok(calls.some((c) => c.method === 'POST' && c.url.includes('/offerings/o-radio/version?') && c.url.includes('targetVersion=1.4.0')));
  assert.ok(calls.some((c) => c.method === 'POST' && c.url.includes('/import/offerings?') && c.url.includes('zipurl=')));
  assert.equal(calls.filter((c) => c.method === 'DELETE').length, 0);
});

test('catalog sync with prune removes unlisted offerings but keeps console-added architectures', async () => {
  const { service, calls } = catalogHarness(EXISTING);
  const result = await service.syncRepoOfferings({ offerings: OFFERINGS, prune: true, keepNames: ['deploy-arch-ibm-slz-vpc'] });
  const deletes = calls.filter((c) => c.method === 'DELETE').map((c) => c.url);
  assert.deepEqual(deletes, ['https://cm.example.test/api/v1-beta/catalogs/cat-1/offerings/o-old']);
  assert.ok(result.results.some((r) => r.name === 'old-offering' && r.action === 'removed'));
});

test('catalog sync is skipped in demo mode', async () => {
  const service = createCatalogService({ demoMode: true, teamCatalogId: 'cat-1' }, {});
  const result = await service.syncRepoOfferings({ offerings: OFFERINGS });
  assert.equal(result.skipped, 'demo');
});

test('the demo flavor presets a valid self-destruct policy and starter templates that allow the timer', async () => {
  const catalogJson = JSON.parse(await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../ibm_catalog.json'), 'utf8'));
  const demo = catalogJson.products.find((p) => p.name === 'team-console').flavors.find((f) => f.name === 'demo');
  const preset = Object.fromEntries(demo.configuration.map((c) => [c.key, c.default_value]));
  assert.equal(preset.show_sample_data, true);
  assert.equal(preset.ephemeral_teardown_mode, 'on');
  assert.equal(preset.console_keep_warm, false, 'the demo flavor stays $0 by default');
  const { model, errors } = modelFromFiles(new Map([['console.json', JSON.stringify({ version: 1, title: 'Workplane', ...JSON.parse(preset.workplane_config) })], ['catalog.json', preset.team_catalog]]));
  assert.deepEqual(errors, []);
  assert.deepEqual(model.console.ephemeral, { defaultTtlHours: 24, maxTtlHours: 72, allowNever: false });
  assert.deepEqual(model.catalog.offerings.map((o) => [o.name, o.ephemeral]), [['serverless-ai-starter', true], ['regulated-microservice', true]]);
  for (const o of model.catalog.offerings) assert.equal(isAllowedCatalogSource(o.source), true, o.source);
});
