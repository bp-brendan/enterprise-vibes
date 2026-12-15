import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEMES } from '../public/themes.js';
import { loadConfig } from '../src/config.js';
import { DOCS_BEGIN, DOCS_END, fleetSettingsTable } from '../src/fleetDocs.js';
import { applyFleetPolicy, parseFleetPolicy } from '../src/policy.js';
import { ADMIN_SETTINGS, CONSOLE_SCHEMA, DEPLOY_SETTINGS, FLEET_EXCLUDED_PATHS, FLEET_KEYS } from '../src/repo/schemas.js';
import { createStore } from '../src/store.js';
import { makeTempDir } from './helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

/** Every console.json setting path: walk the schema until a path is a fleet key or excluded; leaves must be one. */
function uncoveredPaths(schema = CONSOLE_SCHEMA, prefix = '') {
  const out = [];
  for (const [k, sub] of Object.entries(schema.properties || {})) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (FLEET_KEYS.includes(p) || p in FLEET_EXCLUDED_PATHS) continue;
    if (sub.properties) out.push(...uncoveredPaths(sub, p));
    else out.push(p);
  }
  return out;
}

test('every console.json setting is a fleet_policy key (or excluded with a reason)', () => {
  assert.deepEqual(uncoveredPaths(), [], 'add the new setting to ADMIN_SETTINGS in src/repo/schemas.js');
  for (const [p, why] of Object.entries(FLEET_EXCLUDED_PATHS)) {
    assert.ok(why.length > 10, `${p} says why it is excluded`);
    assert.ok(!FLEET_KEYS.includes(p));
  }
  for (const key of Object.keys(ADMIN_SETTINGS)) assert.ok(ADMIN_SETTINGS[key].schema, `${key} has a value schema from CONSOLE_SCHEMA`);
  for (const key of ['brand.theme', 'brand.fonts.text', 'brand.fonts.headings', 'brand.fonts.code', 'notesMode', 'sampleData', 'skillOrder', 'assistant.model', 'apps', 'homeLayout.order', 'ephemeral.allowNever', 'agents.readOnly', 'mcp.userTokens', 'orchestrate.autoRegister']) {
    assert.ok(FLEET_KEYS.includes(key), key);
  }
});

test('every fleet key is in the Terraform variable descriptions, the catalog input descriptions and the docs table', () => {
  const tfDescription = (file) => {
    const m = read(file).match(/variable "fleet_policy" \{[\s\S]*?description = "((?:[^"\\]|\\.)*)"/);
    assert.ok(m, `${file} has variable "fleet_policy"`);
    return m[1];
  };
  const descriptions = {
    'solutions/team-console/variables.tf': tfDescription('solutions/team-console/variables.tf'),
    'modules/team-console-core/variables.tf': tfDescription('modules/team-console-core/variables.tf')
  };
  const catalog = JSON.parse(read('ibm_catalog.json'));
  const tc = catalog.products.find((p) => p.name === 'team-console');
  for (const flavor of tc.flavors) {
    const input = (flavor.configuration || []).find((c) => c.key === 'fleet_policy');
    assert.ok(input, `${flavor.name} has the fleet_policy input`);
    descriptions[`ibm_catalog.json ${flavor.name}`] = input.description;
  }
  const missing = [];
  for (const [where, text] of Object.entries(descriptions)) {
    const listed = new Set(text.match(/[A-Za-z][A-Za-z0-9_.]+/g));
    for (const key of FLEET_KEYS) if (!listed.has(key)) missing.push(`${where}: ${key}`);
  }
  assert.deepEqual(missing, [], 'list every key (src/fleetDocs.js fleetKeysText())');

  const docs = read('docs/team-console.md');
  const block = docs.slice(docs.indexOf(DOCS_BEGIN), docs.indexOf(DOCS_END) + DOCS_END.length);
  assert.equal(block, fleetSettingsTable(), 'run: node team-console-app/scripts/fleet-docs.js --write');
});

test('the docs example fleet_policy is valid, and Terraform reads orchestrate.autoRegister from it', () => {
  const docs = read('docs/team-console.md');
  const example = docs.slice(docs.indexOf('**Example: a customized fleet.**')).match(/```json\n([\s\S]*?)```/)[1];
  const policy = parseFleetPolicy(example);
  assert.deepEqual(policy.errors, []);
  assert.ok(policy.locked.includes('brand.theme'));
  assert.match(read('modules/team-console-core/locals.tf'), /lookup\(local\.fleet_policy_defaults, "orchestrate\.autoRegister", var\.auto_register_orchestrate\)/);
  assert.equal(DEPLOY_SETTINGS['orchestrate.autoRegister'].input, 'auto_register_orchestrate');
});

test('locked look settings: a locked theme fixes the colors, fonts and title refuse changes, deploy keys are ignored by the app', async () => {
  const dir = await makeTempDir('tc-fleet-look-');
  try {
    const raw = JSON.stringify({
      defaults: { 'brand.theme': 'dusk', 'brand.fonts.text': 'atkinson', title: 'Fleet', 'homeLayout.hidden': ['glance'], 'orchestrate.autoRegister': true },
      locked: ['brand.theme', 'brand.fonts.text', 'homeLayout.hidden', 'orchestrate.autoRegister']
    });
    const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'false', FLEET_POLICY: raw });
    const store = createStore(cfg);
    assert.equal((await applyFleetPolicy({ policy: store.fleetPolicy, config: cfg, store })).applied, true);
    let c = await store.getConfig();
    assert.equal(c.theme, 'dusk');
    assert.deepEqual(c.tokens.light, THEMES.dusk.light);
    assert.equal(c.fonts.text, 'atkinson');
    assert.equal(c.title, 'Fleet', 'an unlocked default applies once');
    assert.deepEqual(c.homeLayout.hidden, ['glance']);
    assert.ok(c.fleetPolicy.lockedFields.includes('tokens'), 'a locked theme locks the colors');
    assert.ok(!c.fleetPolicy.lockedFields.includes(undefined), 'deploy keys have no console field');

    // Customize sends every field: unchanged locked values pass, changes are refused.
    c = await store.updateConfig({ title: 'Ours', theme: 'dusk', tokens: structuredClone(c.tokens), fonts: { ...c.fonts, code: 'jetbrains-mono' } });
    assert.equal(c.title, 'Ours');
    assert.equal(c.fonts.code, 'jetbrains-mono');
    await assert.rejects(store.updateConfig({ theme: 'sand' }), (err) => err.statusCode === 403 && /Theme is locked/.test(err.message));
    const tweaked = structuredClone(c.tokens);
    tweaked.light['--tc-accent-blue'] = '#000000';
    await assert.rejects(store.updateConfig({ tokens: tweaked }), (err) => err.statusCode === 403 && /Colors is locked/.test(err.message));
    await assert.rejects(store.updateConfig({ fonts: { text: 'inter' } }), (err) => err.statusCode === 403 && /Text font is locked/.test(err.message));
    await assert.rejects(store.updateConfig({ homeLayout: { order: c.homeLayout.order, hidden: [] } }), (err) => err.statusCode === 403);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('back-compat: auto_register_orchestrate and orchestrate_write_access still exist everywhere and map to the fleet keys', () => {
  const locals = read('modules/team-console-core/locals.tf');
  assert.match(locals, /lookup\(local\.fleet_policy_defaults, "orchestrate\.autoRegister", var\.auto_register_orchestrate\)/);
  assert.match(locals, /lookup\(local\.fleet_policy_defaults, "orchestrate\.writeAccess", var\.orchestrate_write_access\)/);
  assert.equal(DEPLOY_SETTINGS['orchestrate.writeAccess'].input, 'orchestrate_write_access');
  for (const f of ['modules/team-console-core/variables.tf', 'solutions/team-console/variables.tf']) {
    for (const v of ['auto_register_orchestrate', 'orchestrate_write_access']) assert.match(read(f), new RegExp(`variable "${v}"`), `${f}: ${v}`);
  }
  assert.match(read('solutions/team-console/main.tf'), /auto_register_orchestrate\s+= var\.auto_register_orchestrate/);
  assert.match(read('solutions/team-console/main.tf'), /orchestrate_write_access\s+= var\.orchestrate_write_access/);
  const main = read('modules/team-console-core/main.tf');
  assert.match(main, /name {2}= "ORCHESTRATE_WRITE_ACCESS"\n\s+value = tostring\(local\.orchestrate_register && local\.orchestrate_write_access\)/);
  const catalog = JSON.parse(read('ibm_catalog.json'));
  const tc = catalog.products.find((p) => p.name === 'team-console');
  for (const flavor of tc.flavors) {
    const keys = flavor.configuration.map((c) => c.key);
    for (const v of ['auto_register_orchestrate', 'orchestrate_write_access']) assert.ok(keys.includes(v), `${flavor.name}: ${v}`);
  }
});
